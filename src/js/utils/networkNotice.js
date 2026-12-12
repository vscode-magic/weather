// Pokazuje krótki komunikat o braku sieci albo limicie zapytań (HTTP 429).
const MESSAGES = {
    offline: 'No connection. Check your internet and try again.',
    rate: 'Too many requests. Please try again in a minute.'
};

let noticeEl = null;
let hideTimer = null;
let currentKind = null;

function ensureNotice() {
    if (noticeEl) return noticeEl;

    noticeEl = document.createElement('div');
    noticeEl.id = 'network-notice';
    noticeEl.setAttribute('role', 'status');
    noticeEl.setAttribute('aria-live', 'polite');
    Object.assign(noticeEl.style, {
        position: 'fixed',
        left: '50%',
        bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
        transform: 'translateX(-50%)',
        maxWidth: '90vw',
        padding: '10px 16px',
        borderRadius: '12px',
        background: 'rgba(15, 23, 42, 0.95)',
        color: '#ffffff',
        fontSize: '14px',
        textAlign: 'center',
        zIndex: '99999',
        display: 'none'
    });
    document.body.appendChild(noticeEl);
    return noticeEl;
}

export function showNetworkNotice(kind) {
    if (!document.body) return;
    const el = ensureNotice();
    el.textContent = MESSAGES[kind] || MESSAGES.offline;
    currentKind = MESSAGES[kind] ? kind : 'offline';
    el.style.display = 'block';

    clearTimeout(hideTimer);
    if (kind === 'rate') {
        hideTimer = setTimeout(hideNetworkNotice, 10000);
    }
}

export function hideNetworkNotice() {
    clearTimeout(hideTimer);
    currentKind = null;
    if (noticeEl) noticeEl.style.display = 'none';
}

window.addEventListener('offline', () => showNetworkNotice('offline'));
window.addEventListener('online', hideNetworkNotice);


export async function fetchWithNotice(url, options) {
    try {
        const res = await fetch(url, options);
        if (res.status === 429) {
            showNetworkNotice('rate');
        } else if (currentKind === 'offline') {
            // Połączenie wróciło: schowaj stary komunikat o braku sieci
            hideNetworkNotice();
        }
        return res;
    } catch (err) {
        // fetch rzuca TypeError, gdy nie ma sieci
        if (err instanceof TypeError) showNetworkNotice('offline');
        throw err;
    }
}