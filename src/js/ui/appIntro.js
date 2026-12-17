// Desktop intro: after the loading screen the interface builds itself, act by act:
//   1 header -> 2 forecast tiles 1..7 -> 3 rain chart -> 4 large cities -> 5 map
// The motion is CSS (see "DESKTOP INTRO" in load.css): animations are attached to selectors, so
// elements that are re-rendered or arrive late (tiles, markers, city cards) are animated as well.
// This module only decides WHEN to start (readiness gate), numbers the items for the stagger
// and takes the intro classes off when it is over.

const RUN_MS = 4200;  // how long the intro classes stay on
const LATE_MS = 1500; // items arriving later than this skip the wait for their act
const STAMP_ROOTS = ['#forecast-view', '.days-nav', '#chart-bars', '#chart-hours', '.js-scroll-content', '.leaflet-marker-pane'];

const html = document.documentElement;
const $ = (sel, root = document) => root.querySelector(sel);

let observer = null;
let endTimer = null;
let startedAt = 0;

function isDesktopShell() {
    const root = document.getElementById('app-root');
    return !!root && getComputedStyle(root).display !== 'none';
}

function waitFor(test, timeout) {
    return new Promise((resolve) => {
        const t0 = performance.now();
        (function poll() {
            let ok = false;
            try { ok = !!test(); } catch (_) { ok = false; }
            if (ok || performance.now() - t0 > timeout) return resolve();
            setTimeout(poll, 60);
        })();
    });
}

// READINESS GATE: never start the intro on a half-built page (but never wait for long either)
export function whenIntroReady() {
    if (!isDesktopShell()) return Promise.resolve();

    const saveData = navigator.connection && navigator.connection.saveData;
    const fonts = Promise.race([
        document.fonts ? document.fonts.ready : Promise.resolve(),
        new Promise((r) => setTimeout(r, 800))
    ]);

    return Promise.all([
        fonts,
        // real forecast tiles instead of the loading skeleton
        waitFor(() => document.querySelectorAll('#forecast-view > *').length > 0 && !document.querySelector('#forecast-view .animate-pulse'), 2500),
        // seasonal photo (it fades in together with the interface)
        saveData ? Promise.resolve() : waitFor(() => document.body.classList.contains('has-desktop-photo'), 1000),
        // city cards: short grace period only
        waitFor(() => $('.js-scroll-list-item.city'), 600)
    ]).then(() => new Promise((resolve) => setTimeout(resolve, 100)));
}

// Gives an item its position (--i) for the stagger. Late arrivals get no act-delay at all (--on: 0).
function stampNode(node, late) {
    if (node.nodeType !== 1 || !node.parentElement) return;
    const index = late ? 0 : Array.prototype.indexOf.call(node.parentElement.children, node);
    node.style.setProperty('--i', String(index));
    node.style.setProperty('--on', late ? '0' : '1');
}

function endIntro() {
    clearTimeout(endTimer);
    html.classList.remove('intro-run');
    if (observer) { observer.disconnect(); observer = null; }
}

export function startIntro() {
    // Always reveal the app, whatever happens next
    html.classList.remove('intro-pending');

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!isDesktopShell()) return; // mobile shell is active

    endIntro();
    startedAt = performance.now();

    observer = new MutationObserver((mutations) => {
        const late = performance.now() - startedAt > LATE_MS;
        mutations.forEach((m) => m.addedNodes.forEach((node) => stampNode(node, late)));
    });

    STAMP_ROOTS.forEach((selector) => {
        const root = $(selector);
        if (!root) return;
        Array.from(root.children).forEach((child) => stampNode(child, false));
        observer.observe(root, { childList: true });
    });

    html.classList.add('intro-run');
    endTimer = setTimeout(endIntro, RUN_MS);
}

// Debug / tuning helper: run window.__playAppIntro() in the console to replay it
window.__playAppIntro = () => {
    endIntro();
    void document.body.offsetWidth; // restart the CSS animations
    startIntro();
};