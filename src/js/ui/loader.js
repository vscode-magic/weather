/**
 * SkyCast App Loader Manager (Monkeytype Style with Session Lock)
 */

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

export const AppLoader = {
    init() {
        // ✨ KEY SAFEGUARD: check whether the app has already been loaded once in this session
        if (sessionStorage.getItem('skycast_session_loaded') === 'true') {
            isBypassed = true;
            const loaderOverlay = document.getElementById('skycast-global-loader');
            if (loaderOverlay) loaderOverlay.remove();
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
        if (isBypassed) return; // Ignore if the session has already been loaded before
        if (!LOADER_STEPS[stepKey]) return;

        const step = LOADER_STEPS[stepKey];
        if (step.targetProgress > targetVisibleProgress) {
            targetVisibleProgress = step.targetProgress;
        }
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

        setTimeout(() => {
            loaderOverlay.style.opacity = '0';
            loaderOverlay.style.visibility = 'hidden';
            document.body.classList.remove('app-loading-state');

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