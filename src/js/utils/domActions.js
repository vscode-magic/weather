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

// Capture phase on purpose: the action runs before other click listeners (like the old inline
// handlers, which ran on the element itself) and it still works inside Leaflet popups.
document.addEventListener('click', (event) => {
    const el = event.target instanceof Element ? event.target.closest('[data-sc-action]') : null;
    if (!el) return;
    const action = el.dataset.scAction;
    const handler = ACTIONS[action];
    if (!handler) return;
    // The trash button sits inside the city card: it must not trigger the card
    // (replaces event.stopPropagation() from the old inline handler).
    if (action === 'remove-city') event.stopPropagation();
    handler(el);
}, true);

// Image fallback: replaces onerror="..." on <img data-sc-fallback="...">.
// Error events do not bubble, so this listens in the capture phase.
document.addEventListener('error', (event) => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.dataset.scFallback !== undefined) {
        img.replaceWith(document.createTextNode(img.dataset.scFallback));
    }
}, true);