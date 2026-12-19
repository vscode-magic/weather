/**
 * PWA: registers the service worker and shows an "Offline" pill with the time of the saved weather data.
 */
import './ui/searchMotion.js';

let savedAt = 0;
let pill;

const timeLabel = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function render() {
    if (!pill) {
        pill = document.createElement('div');
        pill.className = 'pwa-pill';
        pill.setAttribute('role', 'status');
        document.body.appendChild(pill);
    }
    const offline = !navigator.onLine;
    pill.innerHTML = `<i class="ph ph-wifi-slash"></i><span>Offline${savedAt ? ` · saved data from ${timeLabel(savedAt)}` : ' · showing saved data'}</span>`;
    pill.classList.toggle('is-visible', offline);
}

window.addEventListener('offline', render);
window.addEventListener('online', () => { savedAt = 0; render(); });

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data?.type !== 'skycast-saved-data') return;
        // the oldest saved response is the honest "last updated" time
        savedAt = savedAt ? Math.min(savedAt, event.data.savedAt) : event.data.savedAt;
        render();
    });
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('[PWA] Service worker registration failed:', err));
    });
}
if (!navigator.onLine) window.addEventListener('DOMContentLoaded', render);
