/**
 * SkyCast Mobile Shell Controller
 * Obsługuje interakcje wewnątrz #mobile-shell: przyciski w headerze
 * (menu, wyszukiwanie) oraz przełączanie paneli przez dolną nawigację.
 *
 * Eksportuje init()/destroy(), żeby dało się to bezpiecznie odpalić i zdemontować
 * przy każdym przełączeniu trybu (patrz deviceMode.js) bez duplikowania listenerów.
 */

let isInitialized = false;
const cleanupFns = [];

function on(el, event, handler) {
    if (!el) return;
    el.addEventListener(event, handler);
    cleanupFns.push(() => el.removeEventListener(event, handler));
}

/** Otwiera/zamyka pasek wyszukiwania pod headerem. */
function setupSearchToggle() {
    const searchBtn = document.getElementById('m-search-btn');
    const searchBar = document.getElementById('m-search-bar');
    const closeBtn = document.getElementById('m-search-close');
    const input = document.getElementById('m-search-input');

    on(searchBtn, 'click', () => {
        searchBar.classList.remove('hidden');
        input && input.focus();
    });

    on(closeBtn, 'click', () => {
        searchBar.classList.add('hidden');
        if (input) input.value = '';
    });
}

/** Na razie tylko hak pod przyszłe menu (saved locations / ustawienia) - do zbudowania osobno. */
function setupMenuButton() {
    const menuBtn = document.getElementById('m-menu-btn');
    on(menuBtn, 'click', () => {
        document.dispatchEvent(new CustomEvent('skycast:mobile-menu-open'));
    });
}

/** Przełączanie paneli (Pogoda / Mapa / Powiadomienia) przez dolną nawigację. */
function setupBottomNav() {
    const navItems = Array.from(document.querySelectorAll('#m-bottom-nav .m-nav-item'));

    navItems.forEach((btn) => {
        const handler = () => {
            const targetTab = btn.dataset.tab;
            if (!targetTab) return;

            navItems.forEach((b) => b.classList.toggle('active', b === btn));

            document.querySelectorAll('#m-content .m-panel').forEach((panel) => {
                const isTarget = panel.id === `m-panel-${targetTab}`;
                panel.classList.toggle('hidden', !isTarget);
            });

            document.dispatchEvent(new CustomEvent('skycast:mobile-tab-change', {
                detail: { tab: targetTab }
            }));
        };
        on(btn, 'click', handler);
    });
}

export function initMobileShell() {
    if (isInitialized) return; // zabezpieczenie przed podwójną inicjalizacją
    setupSearchToggle();
    setupMenuButton();
    setupBottomNav();
    isInitialized = true;
}

/** Zdejmuje wszystkie listenery - wywołać przy przełączeniu na desktop. */
export function destroyMobileShell() {
    cleanupFns.splice(0).forEach((fn) => fn());
    isInitialized = false;
}