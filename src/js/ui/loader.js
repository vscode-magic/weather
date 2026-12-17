/**
 * SkyCast App Loader Manager (Monkeytype Style with Session Lock)
 */

import { whenIntroReady, startIntro } from './appIntro.js';

const LOADER_STEPS = {
    CORE: { id: 'CORE', targetProgress: 20, name: 'Booting core systems' },
    UI: { id: 'UI', targetProgress: 40, name: 'Rendering application shell' },
    MAP: { id: 'MAP', targetProgress: 60, name: 'Configuring interactive layers' },
    AUTH: { id: 'AUTH', targetProgress: 80, name: 'Authenticating user session' },
    WEATHER: { id: 'WEATHER', targetProgress: 100, name: 'Fetching meteorological data' }
};

let currentVisibleProgress = 0;
let targetVisibleProgress = 0;
let progressInterval = null;
let isBypassed = false;
let revealing = false;

export const AppLoader = {
    init() {
        // ✨ KEY SAFEGUARD: check whether the app has already been loaded once in this session
        if (sessionStorage.getItem('skycast_session_loaded') === 'true') {
            isBypassed = true;
            const loaderOverlay = document.getElementById('skycast-global-loader');
            if (loaderOverlay) loaderOverlay.remove();

            // Wide screens: the <head> script marked the page 'intro-pending' (app hidden from the
            // first paint). Reveal it with the intro when ready, and in any case after 4 s.
            if (document.documentElement.classList.contains('intro-pending')) {
                document.body.classList.add('app-loading-state');
                setTimeout(() => this.revealBypassed(true), 4000);
            }
            return;
        }

        document.body.classList.add('app-loading-state');
        this.updateDOM(0, LOADER_STEPS.CORE.name);
        this.startSmoothPacing();
    },

    /**
     * Called from main.js at points of technical readiness.
     */
    completeStep(stepKey) {
        if (isBypassed) {
            if (stepKey === 'WEATHER') this.revealBypassed();
            return;
        }
        if (!LOADER_STEPS[stepKey]) return;

        const step = LOADER_STEPS[stepKey];
        if (step.targetProgress > targetVisibleProgress) {
            targetVisibleProgress = step.targetProgress;
        }
    },

    // Reload within the same session (no loading screen): wait until the page is ready, then reveal.
    async revealBypassed(force = false) {
        if (!document.documentElement.classList.contains('intro-pending')) return; // already revealed
        if (revealing && !force) return;
        revealing = true;
        try {
            if (!force) await whenIntroReady();
        } catch (_) { /* never stay hidden */ }
        document.body.classList.remove('app-loading-state');
        startIntro();
    },

    startSmoothPacing() {
        progressInterval = setInterval(() => {
            if (currentVisibleProgress < targetVisibleProgress) {
                currentVisibleProgress += 1;

                const currentStep = Object.values(LOADER_STEPS)
                    .find(s => currentVisibleProgress <= s.targetProgress);

                const statusName = currentStep ? currentStep.name : 'Ready';
                this.updateDOM(currentVisibleProgress, statusName);
            }

            if (currentVisibleProgress >= 100) {
                clearInterval(progressInterval);
                this.terminateLoader();
            }
        }, 20);
    },

    updateDOM(percentage, statusText) {
        requestAnimationFrame(() => {
            const fillElement = document.getElementById('loader-progress-fill');
            const labelElement = document.getElementById('loader-step-name');

            if (fillElement) fillElement.style.width = `${percentage}%`;
            if (labelElement && statusText) labelElement.innerText = `${statusText}...`;
        });
    },

    terminateLoader() {
        const loaderOverlay = document.getElementById('skycast-global-loader');
        if (!loaderOverlay) return;

        setTimeout(async () => {
            // Desktop: the bar waits at 100% until tiles, photo and fonts are ready,
            // so the intro never starts on a half-built page.
            try { await whenIntroReady(); } catch (_) { /* never block the reveal */ }

            loaderOverlay.style.opacity = '0';
            loaderOverlay.style.visibility = 'hidden';
            document.body.classList.remove('app-loading-state');
            startIntro();

            // Mark the session as complete, so the screen doesn't pop up again on subsequent actions/navigation
            sessionStorage.setItem('skycast_session_loaded', 'true');

            setTimeout(() => {
                loaderOverlay.remove();
            }, 500);
        }, 300);
    }
};

// Autostart on module load
AppLoader.init();