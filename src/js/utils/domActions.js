// Central event delegation for elements rendered from HTML strings.
// Replaces inline onclick/onerror attributes: data goes into data-* attributes
// (never into JavaScript code inside an attribute) and handlers are looked up here.

export function escapeDataAttr(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

const ACTIONS = {
    'force-gps': () => window.forceGPS?.(),
    'select-city': (el) => window.selectCity?.(Number(el.dataset.lat), Number(el.dataset.lon), el.dataset.city, el.dataset.id),
    'remove-city': (el) => window.removeCity?.(el.dataset.city),
    'global-city': (el) => window.handleGlobalCityClick?.(Number(el.dataset.lat), Number(el.dataset.lon), el.dataset.city, el.dataset.country),
};

function findActionElement(event) {
    return event.target instanceof Element ? event.target.closest('[data-sc-action]') : null;
}

// remove-city runs in the capture phase so the click never reaches the parent card
// (this replaces event.stopPropagation() from the old inline handler).
document.addEventListener('click', (event) => {
    const el = findActionElement(event);
    if (!el || el.dataset.scAction !== 'remove-city') return;
    event.stopPropagation();
    ACTIONS['remove-city'](el);
}, true);

document.addEventListener('click', (event) => {
    const el = findActionElement(event);
    if (!el) return;
    const action = el.dataset.scAction;
    if (action === 'remove-city') return; // handled in the capture listener above
    const handler = ACTIONS[action];
    if (handler) handler(el);
});

// Image fallback: replaces onerror="..." on <img data-sc-fallback="...">.
// Error events do not bubble, so this listens in the capture phase.
document.addEventListener('error', (event) => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.dataset.scFallback !== undefined) {
        img.replaceWith(document.createTextNode(img.dataset.scFallback));
    }
}, true);