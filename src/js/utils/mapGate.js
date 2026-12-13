// Sign-in gate for the maps (UX only: it saves needless tile and weather requests, it is not a
// security boundary). While nobody is signed in, every map shows a lock panel instead of tiles.
//
// window.__skycastMapAllowed: undefined = auth state not known yet, false = signed out, true = signed in.

export function setMapAllowed(allowed) {
    const value = !!allowed;
    if (window.__skycastMapAllowed === value) return;
    window.__skycastMapAllowed = value;
    window.dispatchEvent(new CustomEvent('skycast:map-access', { detail: { allowed: value } }));
}

function mountMapLock(host) {
    if (!host || host.querySelector(':scope > .skycast-map-lock')) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

    const lock = document.createElement('div');
    lock.className = 'skycast-map-lock';
    Object.assign(lock.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '2000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        textAlign: 'center',
        background: 'rgba(11, 18, 32, 0.9)',
        backdropFilter: 'blur(8px)',
        color: '#e5e7eb',
        borderRadius: 'inherit'
    });

    // Clicks and taps on the lock must never reach the map underneath.
    ['click', 'dblclick', 'mousedown', 'pointerdown', 'touchstart', 'wheel'].forEach((type) => {
        lock.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    });

    const content = document.createElement('div');
    Object.assign(content.style, { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' });

    const icon = document.createElement('i');
    icon.className = 'ph ph-lock-simple';
    icon.style.fontSize = '30px';

    const text = document.createElement('p');
    text.textContent = 'Sign in to use the map';
    Object.assign(text.style, { margin: '0', fontSize: '15px', fontWeight: '600' });

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Sign in';
    button.setAttribute('aria-label', 'Sign in to use the map');
    Object.assign(button.style, {
        padding: '8px 22px',
        borderRadius: '999px',
        border: 'none',
        background: '#b5d9fb',
        color: '#0b1220',
        fontSize: '14px',
        fontWeight: '700',
        cursor: 'pointer'
    });
    button.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('skycast:request-login'));
    });

    content.append(icon, text, button);
    lock.appendChild(content);
    host.appendChild(lock);

    const render = () => {
        const state = window.__skycastMapAllowed;
        lock.style.display = state === true ? 'none' : 'flex';
        content.style.visibility = state === false ? 'visible' : 'hidden';
    };
    render();
    window.addEventListener('skycast:map-access', render);
}

// Mounts the lock panel on the desktop map, the mobile search map and the mobile radar map.
export function initMapLocks() {
    const mount = () => {
        const desktopMap = document.getElementById('map');
        mountMapLock(desktopMap && desktopMap.parentElement);
        mountMapLock(document.getElementById('m-mobile-map'));
        mountMapLock(document.getElementById('m-radar-map'));
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    } else {
        mount();
    }
}