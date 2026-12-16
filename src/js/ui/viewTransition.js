// Animated switching between the forecast views (Today / Tomorrow / Next 7 days / Air quality).
// The animation runs on the cards (children of #forecast-view), never on the container itself:
// opacity/filter on an ancestor would break the backdrop-filter (glass) of the cards.

const ORDER = { 'today': 0, 'tomorrow': 1, 'next 7 days': 2, 'air': 3 };
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

let lastKey = 'next 7 days'; // the view shown on startup
let ticket = 0;

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getCards(container) {
    return Array.from(container.children).filter((el) => el.nodeType === 1);
}

/**
 * Runs renderFn between an exit and an enter animation.
 * @param {string} viewKey 'today' | 'tomorrow' | 'next 7 days' | 'air'
 * @param {Function} renderFn async function that renders the new view into #forecast-view
 */
export async function switchForecastView(viewKey, renderFn) {
    const container = document.getElementById('forecast-view');
    const from = lastKey;
    lastKey = viewKey;

    if (!container || prefersReducedMotion() || from === viewKey) {
        return renderFn();
    }

    const dir = (ORDER[viewKey] ?? 0) >= (ORDER[from] ?? 0) ? 1 : -1;
    const mine = ++ticket;

    // 1) EXIT: old cards drift away and blur out
    const outs = getCards(container).map((el, i) =>
        el.animate(
            [
                { opacity: 1, transform: 'translate(0, 0) scale(1)', filter: 'blur(0px)' },
                { opacity: 0, transform: `translate(${-22 * dir}px, 0) scale(0.98)`, filter: 'blur(6px)' }
            ],
            { duration: 170, delay: Math.min(i, 6) * 16, easing: EASE_IN, fill: 'forwards' }
        )
    );
    await Promise.all(outs.map((a) => a.finished.catch(() => { })));

    // 2) RENDER the new view
    try {
        await renderFn();
    } finally {
        // If the old cards were not replaced (e.g. a failed fetch), make them visible again
        outs.forEach((a) => a.cancel());
    }

    if (mine !== ticket) return; // a newer switch took over

    // 3) ENTER: new cards glide in with a stagger
    getCards(container).forEach((el, i) => {
        el.animate(
            [
                { opacity: 0, transform: `translate(${34 * dir}px, 10px) scale(0.97)`, filter: 'blur(8px)' },
                { opacity: 1, transform: 'translate(0, 0) scale(1)', filter: 'blur(0px)' }
            ],
            { duration: 560, delay: Math.min(i, 8) * 45, easing: EASE_OUT, fill: 'backwards' }
        );
    });

    // Today / Tomorrow extras: hour columns cascade, the temperature curve draws itself
    container.querySelectorAll('.hour-column').forEach((el, i) => {
        el.animate(
            [
                { opacity: 0, transform: 'translateY(14px)' },
                { opacity: 1, transform: 'translateY(0)' }
            ],
            { duration: 420, delay: 160 + Math.min(i, 24) * 22, easing: EASE_OUT, fill: 'backwards' }
        );
    });

    const curve = container.querySelector('.hourly-track svg path');
    if (curve && typeof curve.getTotalLength === 'function') {
        const len = curve.getTotalLength();
        curve.animate(
            [
                { strokeDasharray: len, strokeDashoffset: len },
                { strokeDasharray: len, strokeDashoffset: 0 }
            ],
            { duration: 900, delay: 220, easing: EASE_OUT, fill: 'backwards' }
        );
    }

    container.querySelectorAll('.hourly-track svg circle').forEach((dot, i) => {
        dot.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 300,
            delay: 240 + Math.min(i, 24) * 22,
            fill: 'backwards'
        });
    });
}