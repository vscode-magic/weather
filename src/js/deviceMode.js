/**
 * SkyCast Device Mode Manager
 * Jedno źródło prawdy o tym, czy aplikacja działa w trybie 'mobile' czy 'desktop'.
 * Wykrywa próg przez matchMedia (łapie też obrót telefonu), pozwala widokom
 * subskrybować zmianę trybu i zajmuje się leniwym prefetchem drugiego zestawu
 * zasobów (CSS/JS), żeby przełączenie na żywo nie powodowało zauważalnego opóźnienia.
 *
 */

const BREAKPOINT_PX = 768; // próg mobile/desktop - do ustalenia razem z designem
const MEDIA_QUERY = `(max-width: ${BREAKPOINT_PX}px)`;

const listeners = new Set();
let currentMode = null; // 'mobile' | 'desktop'
let mql = null;
let prefetched = false;

/** Odczytuje aktualny tryb na podstawie matchMedia (nie na sztywno innerWidth, żeby złapać rotację). */
function resolveMode() {
    return mql.matches ? 'mobile' : 'desktop';
}

/** Ustawia klasy na <html>, globalną flagę oraz włącza/wyłącza odpowiednie arkusze CSS. */
function applyModeToDocument(mode) {
    const root = document.documentElement;
    root.classList.toggle('is-mobile', mode === 'mobile');
    root.classList.toggle('is-desktop', mode === 'desktop');
    window.SKYCAST_DEVICE = mode;

    // Znajdujemy tagi <link> z index.html za pomocą ich ID
    const desktopStyles = document.getElementById('theme-desktop-styles');
    const mobileStyles = document.getElementById('theme-mobile-styles');

    if (desktopStyles && mobileStyles) {
        if (mode === 'mobile') {
            desktopStyles.disabled = true;  // Wyłączamy style desktopowe
            mobileStyles.disabled = false;  // Aktywujemy style mobilne
        } else {
            desktopStyles.disabled = false; // Aktywujemy style desktopowe
            mobileStyles.disabled = true;   // Wyłączamy style mobilne
        }
    }
}

/** Doładowuje w tle zasoby DRUGIEGO trybu (ten, w którym aktualnie NIE jesteśmy). */
function prefetchOppositeAssets() {
    if (prefetched) return;
    prefetched = true;

    const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
    idle(() => {
        const oppositeCss = currentMode === 'mobile' ? 'css/style.css' : 'css/style-mobile.css';

        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.as = 'style';
        link.href = oppositeCss;
        document.head.appendChild(link);

        // Widoki JS dla przeciwnego trybu doładują się przez dynamic import()
        // w momencie pierwszej zmiany trybu - moduły ES są cache'owane przez
        // przeglądarkę, więc kolejne przełączenia są już natychmiastowe.
        document.dispatchEvent(new CustomEvent('skycast:prefetch-opposite', {
            detail: { opposite: currentMode === 'mobile' ? 'desktop' : 'mobile' }
        }));
    });
}

function handleChange() {
    const newMode = resolveMode();
    if (newMode === currentMode) return;

    const prevMode = currentMode;
    currentMode = newMode;
    applyModeToDocument(currentMode);

    listeners.forEach((cb) => {
        try {
            cb(currentMode, prevMode);
        } catch (err) {
            console.error('[SkyCast][deviceMode] Błąd w subskrybencie zmiany trybu:', err);
        }
    });
}

export const deviceMode = {
    /** Wywołać raz, jak najwcześniej (przed init() innych modułów widoku). */
    init() {
        if (mql) return currentMode; // już zainicjalizowane

        mql = window.matchMedia(MEDIA_QUERY);
        currentMode = resolveMode();
        applyModeToDocument(currentMode);

        // addEventListener('change') łapie też obrót ekranu na telefonie,
        // w odróżnieniu od samego 'resize'.
        if (mql.addEventListener) {
            mql.addEventListener('change', handleChange);
        } else {
            // Fallback dla starszych silników
            mql.addListener(handleChange);
        }

        prefetchOppositeAssets();
        return currentMode;
    },

    /** Zwraca aktualny tryb: 'mobile' | 'desktop'. */
    get() {
        return currentMode;
    },

    isMobile() {
        return currentMode === 'mobile';
    },

    isDesktop() {
        return currentMode === 'desktop';
    },

    /**
     * Subskrybuje zmianę trybu. Callback dostaje (newMode, prevMode).
     * Zwraca funkcję do odsubskrybowania.
     */
    onChange(callback) {
        listeners.add(callback);
        return () => listeners.delete(callback);
    }
};