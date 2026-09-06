/**
 * @file deviceMode.js
 * @module SkyCast/DeviceMode
 *
 * Single source of truth for runtime viewport classification ('mobile' | 'desktop') and responsive state orchestration.
 *
 * Core Architecture & Operational Lifecycle:
 * 1. Viewport Reconciliation: Monitors `window.matchMedia` query state changes to catch orientation shifts and resizes without triggering forced synchronous reflows or layout thrashing.
 * 2. Dynamic Asset Swapping & Prefetching: Swaps stylesheet availability via link element toggling and speculatively loads alternate viewport assets during `requestIdleCallback` periods to ensure instant transitions.
 * 3. Lazy Dependency Hydration: Code-splits animation dependencies (GSAP / ScrollTrigger) via dynamic ESM imports on mobile viewports, enforcing strict lifecycle teardown and inline style restoration when returning to desktop.
 * 4. State Subscriptions & DOM Mutations: Exposes an observer pattern interface (`onChange`) for decoupled view updates alongside direct node mutation helpers for mobile weather hero elements.
 */

import { convertTemp } from "./utils/weatherUtils.js";

const BREAKPOINT_PX = 768;
// Prevents layout thrashing by querying internal matchMedia state instead of innerWidth
const MEDIA_QUERY = `(max-width: ${BREAKPOINT_PX}px)`;

const listeners = new Set();
let currentMode = null;
let mql = null;
let prefetched = false;
let mobileScrollTriggerInstance = null;

function resolveMode() {
    return mql.matches ? 'mobile' : 'desktop';
}

function applyModeToDocument(mode) {
    const root = document.documentElement;
    root.classList.toggle('is-mobile', mode === 'mobile');
    root.classList.toggle('is-desktop', mode === 'desktop');
    window.SKYCAST_DEVICE = mode;

    const desktopStyles = document.getElementById('theme-desktop-styles');
    const mobileStyles = document.getElementById('theme-mobile-styles');

    if (desktopStyles && mobileStyles) {
        if (mode === 'mobile') {
            desktopStyles.disabled = true;
            mobileStyles.disabled = false;
        } else {
            desktopStyles.disabled = false;
            mobileStyles.disabled = true;
        }
    }
}

function prefetchOppositeAssets() {
    if (prefetched) return;
    prefetched = true;

    // Yields asset prefetching to main-thread idle periods
    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
    idle(() => {
        const oppositeCss = currentMode === 'mobile' ? 'css/style.css' : 'css/style-mobile.css';

        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.as = 'style';
        link.href = oppositeCss;
        document.head.appendChild(link);

        document.dispatchEvent(new CustomEvent('skycast:prefetch-opposite', {
            detail: { opposite: currentMode === 'mobile' ? 'desktop' : 'mobile' }
        }));
    });
}

// Dynamic ESM code-splitting for GSAP with explicit ScrollTrigger lifecycle teardown
async function handleMobileScrollEffects(mode) {
    if (mode === 'mobile') {
        try {
            const { default: gsap } = await import("https://cdn.jsdelivr.net/npm/gsap@3.12.5/index.js");
            const { ScrollTrigger } = await import("https://cdn.jsdelivr.net/npm/gsap@3.12.5/ScrollTrigger.js");

            gsap.registerPlugin(ScrollTrigger);

            const mainContent = document.querySelector('main');
            if (!mainContent) return;

            gsap.set(mainContent, { clearProps: "all" });

            mobileScrollTriggerInstance = ScrollTrigger.create({
                trigger: document.body,
                start: "top top",
                end: "bottom center",
                scrub: 1,
                invalidateOnRefresh: true,
                animation: gsap.to(mainContent, {
                    opacity: 0.12,
                    scale: 0.95,
                    y: -25,
                    ease: "power1.out"
                })
            });
        } catch (error) {
            console.error('[SkyCast][deviceMode] Dynamic GSAP import failed:', error);
        }
    } else {
        if (mobileScrollTriggerInstance) {
            mobileScrollTriggerInstance.kill(true);
            mobileScrollTriggerInstance = null;
        }

        const mainContent = document.querySelector('main');
        if (mainContent) {
            mainContent.style.opacity = '';
            mainContent.style.transform = '';
        }
    }
}

function handleChange() {
    const newMode = resolveMode();
    if (newMode === currentMode) return;

    const prevMode = currentMode;
    currentMode = newMode;
    applyModeToDocument(currentMode);

    handleMobileScrollEffects(currentMode);

    listeners.forEach((cb) => {
        try {
            cb(currentMode, prevMode);
        } catch (err) {
            console.error('[SkyCast][deviceMode] Isolated subscriber execution error:', err);
        }
    });
}

export const deviceMode = {
    init() {
        if (mql) return currentMode;

        mql = window.matchMedia(MEDIA_QUERY);
        currentMode = resolveMode();
        applyModeToDocument(currentMode);

        handleMobileScrollEffects(currentMode);

        if (mql.addEventListener) {
            mql.addEventListener('change', handleChange);
        } else {
            mql.addListener(handleChange);
        }

        prefetchOppositeAssets();
        return currentMode;
    },

    get() {
        return currentMode;
    },

    isMobile() {
        return currentMode === 'mobile';
    },

    isDesktop() {
        return currentMode === 'desktop';
    },

    onChange(callback) {
        listeners.add(callback);
        return () => listeners.delete(callback);
    },

    updateMobileWeatherHero(locationName, tempC, weatherDescription, extra = {}) {
        const activeUnit = window.currentUnit || 'C';

        const mobileCity = document.getElementById('m-city-name');
        if (mobileCity && locationName) {
            mobileCity.innerText = locationName;
        }

        const mobileTemp = document.getElementById('m-current-temperature');
        if (mobileTemp && tempC !== undefined) {
            const displayTemp = convertTemp(tempC, activeUnit);
            mobileTemp.innerText = `${displayTemp}°`;
        }

        const mobileDesc = document.getElementById('m-current-description');
        if (mobileDesc && weatherDescription) {
            mobileDesc.innerText = weatherDescription;
        }

        const maxEl = document.getElementById('m-temp-max');
        if (maxEl && extra.maxC !== undefined) {
            maxEl.innerText = `${convertTemp(extra.maxC, activeUnit)}°`;
        }

        const minEl = document.getElementById('m-temp-min');
        if (minEl && extra.minC !== undefined) {
            minEl.innerText = `${convertTemp(extra.minC, activeUnit)}°`;
        }

        const feelsEl = document.getElementById('m-feels-like');
        if (feelsEl && extra.feelsLikeC !== undefined) {
            feelsEl.innerText = `${convertTemp(extra.feelsLikeC, activeUnit)}°`;
        }
    }
};