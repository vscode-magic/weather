import { auth, db, googleProvider, FIREBASE_FUNCTION_URL, NOTIFICATION_FUNCTION_URL, WEATHER_FUNCTION_URL, GCP_WEATHER_API_URL, onAuthStateChanged, signInWithPopup, signInWithCredential, signOut, GoogleAuthProvider } from "./config/firebase.js";
import { doc, getDoc, setDoc, onSnapshot, updateDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { initThemeObservers } from "./ui/theme.js";
import { deviceMode } from "./deviceMode.js";
import {
    initMobileShell,
    destroyMobileShell,
    renderMobileHourlyCard,
    renderMobileAlertCarousel,
    renderMobileActivityCard,
    renderMobileRadarCard,
    renderMobileAirQualityCards,
    renderMobileMetricsGrid,
    renderMobileSunMoonCards,
    renderMobileDailyList,
    renderMobileHubDots,
    cacheHeroSnapshot,
    applyMobileLayoutOrder,
    getMobileLayoutOrder,
    onMobileLayoutSave,
} from "./ui/mobileShell.js";
import { renderHourlyView } from "./ui/hourlyForecast.js";
import { switchForecastView } from "./ui/viewTransition.js";
import { escapeHtml } from "./utils/escapeHtml.js";
import { fetchWithNotice } from "./utils/networkNotice.js";
import { setMapAllowed, initMapLocks } from "./utils/mapGate.js";
import { initDesktopBackground } from "./ui/desktopBackground.js";
import { fetchHybridWeatherData, fetchHourlyData, fetchDailySummary, normalizeHybridData } from "./api/openMeteo.js";
import { skycastScheduler } from "./api/weatherScheduler.js";
import { convertTemp, mapWMOToIcon, getWeatherDescription } from "./utils/weatherUtils.js";
import { initMapAndChartLogic } from "./ui/layout.js";
import { loadNotificationsFromFirebase, syncNotificationsWithFirebase, EventDispatcher, SkyCastDatabase, formatRelativeTimestamp, notificationsReady } from "./services/notifications.js";
import { AppLoader } from "./ui/loader.js";
import { setMobileWeatherBackground } from "./ui/weatherBackground.js";
import { escapeDataAttr } from './utils/domActions.js';

document.addEventListener('DOMContentLoaded', () => {
    deviceMode.init();

    if (typeof onMobileLayoutSave === 'function') {
        onMobileLayoutSave((newLayout) => {
            saveMobileLayoutToFirebase(newLayout);
        });
    }

    if (deviceMode.isMobile()) {
        initMobileShell();

        const localLayout = JSON.parse(localStorage.getItem('skycast_mobile_layout'));
        if (localLayout && Array.isArray(localLayout)) {
            setTimeout(() => {
                applyMobileLayoutOrder(localLayout);
            }, 50);
        }
    }

    deviceMode.onChange((mode, prevMode) => {
        console.log(`[SkyCast] Zmiana trybu urządzenia: ${prevMode} -> ${mode}`);

        if (mode === 'mobile') {
            initMobileShell();
            refreshMobileWeatherUI();

            const localLayout = JSON.parse(localStorage.getItem('skycast_mobile_layout'));
            if (localLayout && Array.isArray(localLayout)) {
                setTimeout(() => {
                    applyMobileLayoutOrder(localLayout);
                }, 50);
            }
        } else {
            destroyMobileShell();
        }
    });
});

// Fades in the main app shell once auth/init finishes, and plays the mobile nav-dot entrance animation.
function revealApp() {
    const appRoot = document.getElementById('app-root');
    if (appRoot) {
        appRoot.classList.remove('opacity-0');
        appRoot.classList.add('opacity-100');
    }

    if (deviceMode.isMobile() && typeof playNavDotsEntrance === 'function') {
        playNavDotsEntrance();
    }
}

// Syncs the theme toggle checkbox(es) with whatever theme class is currently applied to <body>.
function syncThemeToggle() {
    const isCurrentlyLight = document.body.classList.contains('light-theme');

    const themeToggle = document.querySelector('.theme-switch input[type="checkbox"]') || document.getElementById('theme-switch-input');
    const themeCheckbox = document.getElementById('theme-checkbox');

    if (isCurrentlyLight) {
        if (themeToggle) themeToggle.checked = false;
        if (themeCheckbox) themeCheckbox.checked = false;
    } else {
        if (themeToggle) themeToggle.checked = true;
        if (themeCheckbox) themeCheckbox.checked = true;
    }
}

// Pushes the current saved locations and recent searches to the user's Firestore document.
async function syncWithFirebase() {
    const user = auth.currentUser;
    if (!user) return;
    if ((!savedLocations || savedLocations.length === 0) && !isAppInitialized) {
        const localSaved = JSON.parse(localStorage.getItem('savedLocations')) || [];
        if (localSaved.length > 0) {
            console.log("⏳ [Sync] Blokada nadpisania chmury. Przywracanie savedLocations z localStorage przed sync.");
            savedLocations = localSaved;
        } else {
            console.log("⏳ [Sync] Blokada synchronizacji pustego stanu podczas inicjalizacji.");
            return;
        }
    }

    try {
        const citiesToSync = savedLocations || [];
        const searchesToSync = lastSearches || [];
        const userDoc = doc(db, "users", user.uid);

        await setDoc(userDoc, {
            savedLocations: citiesToSync,
            lastSearches: searchesToSync.slice(0, 10),
            lastUpdated: new Date()
        }, { merge: true });

        console.log("💾 [Firebase] Dane pomyślnie zsynchronizowane z chmurą.");

        if (typeof syncNotificationsWithFirebase === 'function') {
            await syncNotificationsWithFirebase();
        }
    } catch (e) {
        console.error("Błąd synchronizacji z Firebase:", e);
    }
}

// Adds mouse-wheel and click-drag scrolling behavior to a horizontal slider element.
function setupScrollLogic(slider) {
    if (!slider) return;
    let isDown = false;
    let startX;
    let scrollLeft;

    slider.addEventListener('wheel', (e) => {
        if (e.deltaY !== 0) {
            e.preventDefault();
            slider.scrollLeft += e.deltaY;
        }
    });

    slider.addEventListener('mousedown', (e) => {
        isDown = true;
        startX = e.pageX - slider.offsetLeft;
        scrollLeft = slider.scrollLeft;
    });

    slider.addEventListener('mouseleave', () => isDown = false);
    slider.addEventListener('mouseup', () => isDown = false);
    slider.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        e.preventDefault();
        const x = e.pageX - slider.offsetLeft;
        const walk = (x - startX) * 2;
        slider.scrollLeft = scrollLeft - walk;
    });
}

// Persists the chosen theme (light/dark) to the signed-in user's Firestore document.
async function saveThemeToFirebase(theme) {
    const user = auth.currentUser;
    if (!user) return;

    try {
        const userDoc = doc(db, "users", user.uid);
        await setDoc(userDoc, {
            theme: theme,
            lastUpdated: new Date()
        }, { merge: true });
        console.log(`💾 [Firebase] Trwale zapisano motyw: ${theme}`);
    } catch (e) {
        console.error("❌ Błąd zapisu motywu w Firestore:", e);
    }
}

// Saves the mobile card layout order locally, and to Firestore when the user is signed in.
async function saveMobileLayoutToFirebase(layoutOrder) {
    localStorage.setItem('skycast_mobile_layout', JSON.stringify(layoutOrder));

    const user = auth.currentUser;
    if (!user) return;

    try {
        const userDoc = doc(db, "users", user.uid);
        await setDoc(userDoc, {
            mobileLayout: layoutOrder,
            lastUpdated: new Date()
        }, { merge: true });

        console.log("💾 [Firebase] Pomyślnie zapisano nowy układ kafelków mobilnych.");
    } catch (e) {
        console.error("❌ Błąd zapisu układu kafelków do Firebase:", e);
    }
}

// Loads the signed-in user's saved locations, searches, layout and theme from Firestore
// and applies them to local state and the UI.
async function loadFromFirebase() {
    const user = auth.currentUser;
    if (!user) return;

    try {
        const userDoc = doc(db, "users", user.uid);
        const docSnap = await getDoc(userDoc);

        if (docSnap.exists()) {
            const data = docSnap.data();

            savedLocations = data.savedLocations || [];
            localStorage.setItem('savedLocations', JSON.stringify(savedLocations));

            lastSearches = data.lastSearches || [];
            localStorage.setItem('lastSearches', JSON.stringify(lastSearches));

            if (data.mobileLayout && Array.isArray(data.mobileLayout)) {
                localStorage.setItem('skycast_mobile_layout', JSON.stringify(data.mobileLayout));
                if (deviceMode.isMobile() && typeof applyMobileLayoutOrder === 'function') {
                    applyMobileLayoutOrder(data.mobileLayout);
                }
            }

            const localTheme = localStorage.getItem('theme') || 'dark';
            const firebaseTheme = data.theme || localTheme;
            if (!data.theme && auth.currentUser) {
                saveThemeToFirebase(localTheme);
            }

            const isCurrentlyLight = document.body.classList.contains('light-theme');
            const wantsLight = firebaseTheme === 'light';

            if (isCurrentlyLight !== wantsLight) {
                localStorage.setItem('theme', firebaseTheme);
                if (wantsLight) {
                    document.body.classList.add('light-theme');
                } else {
                    document.body.classList.remove('light-theme');
                }
                console.log(`[Theme Sync] Zsynchronizowano motyw z Firebase: ${firebaseTheme}`);
            }

            console.log("✅ Dane użytkownika oraz profil motywu załadowane poprawnie.");

            if (savedLocations.length > 0 && typeof refreshSavedLocationsWeather === 'function') {
                refreshSavedLocationsWeather();
            }
        }
    } catch (e) {
        console.error("Błąd podczas wczytywania z Firebase:", e);
    }
}

window.currentUnit = localStorage.getItem('skycast_core_unit') || 'C';
let currentUnit = window.currentUnit;
let geocoder;
let weatherCache = null;
let savedLocationsCache = [];
let aqiCache = null;
let hourlyCache = null;
let LAT = 52.2297;
let LON = 21.0122;
let currentView = 'next 7 days';
let searchInput;
let resultsContainer;

let allCities = [];
let lastSearches = JSON.parse(localStorage.getItem('lastSearches')) || [];
let savedLocations = JSON.parse(localStorage.getItem('savedLocations')) || [];

// Remembers the currently active location in localStorage so it can be restored on reload.
function saveActiveLocation(lat, lon, name) {
    syncMapToLocation(lat, lon);
    try {
        localStorage.setItem('skycast_active_location', JSON.stringify({ lat, lon, name, ts: Date.now() }));
    } catch (e) { }
}

// Reads back the last remembered active location from localStorage, if any.
function getActiveLocation() {
    try {
        const raw = localStorage.getItem('skycast_active_location');
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

// Requests the device's GPS coordinates via the browser Geolocation API.
function getUserLocation() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            console.error("🛰️ [SkyCast GPS] Geolokalizacja nie jest wspierana przez przeglądarkę.");
            reject(new Error("Geolokalizacja nie jest wspierana."));
            return;
        }

        const geoOptions = {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 60000
        };

        console.log("🛰️ [SkyCast GPS] Żądam precyzyjnych danych z modułu lokalizacji...");

        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = position.coords.latitude;
                const lon = position.coords.longitude;

                console.log(`🛰️ [SkyCast GPS] Urządzenie zwróciło pozycję: [Lat: ${lat}, Lon: ${lon}]`);

                resolve({ lat, lon });
            },
            (error) => {
                console.warn(`❌ [SkyCast GPS] Błąd modułu sprzętowego (Kod: ${error.code}). Przekazuję do obsługi fallbacku...`);

                reject(error);
            },
            geoOptions
        );
    });
}

// Wraps a function so repeated calls within `delay` collapse into a single trailing call.
function debounce(func, delay) {
    let timeoutId;
    return function (...args) {
        if (timeoutId) {
            clearTimeout(timeoutId);
        }
        timeoutId = setTimeout(() => {
            func.apply(this, args);
        }, delay);
    };
}

// Handles the Google One Tap credential callback by signing the user into Firebase.
async function handleCredentialResponse(response) {
    try {
        console.log("🎫 [One Tap] Otrzymano token uwierzytelniający od Google.");
        const idToken = response.credential;
        const credential = GoogleAuthProvider.credential(idToken);
        console.log("🔄 [One Tap] Przekazywanie poświadczeń do Firebase Auth...");
        const userCredential = await signInWithCredential(auth, credential);
        console.log("🎉 [One Tap] Logowanie Firebase zakończone sukcesem:", userCredential.user.displayName);

    } catch (error) {
        console.error("❌ [One Tap] Błąd podczas autoryzacji tokenu w Firebase:", error);
        window.oneTapInitialized = false;
    }
}

window.handleCredentialResponse = handleCredentialResponse;
window.googlePlaces = null;
window.geocoder = null;

// Initializes the Google Maps Places/Geocoder services once the SDK bootstrap has loaded.
// The script is loaded with loading=async, so libraries must be imported with importLibrary().
async function initGoogleServices() {
    if (typeof google === 'undefined' || !google.maps || typeof google.maps.importLibrary !== 'function') {
        console.log("⏳ Oczekiwanie na załadowanie Google Maps...");
        setTimeout(initGoogleServices, 300);
        return;
    }
    try {
        const { AutocompleteSuggestion } = await google.maps.importLibrary('places');
        const { Geocoder } = await google.maps.importLibrary('geocoding');
        window.geocoder = new Geocoder();
        window.googlePlaces = { AutocompleteSuggestion }; // set last: signals that everything is ready
        console.log("✅ Usługi Google (Maps/Places) załadowane poprawnie.");
    } catch (err) {
        console.error("❌ Nie udało się załadować usług Google Maps:", err);
    }
}

// City autocomplete. Returns predictions in the legacy shape
// ({ description, place_id, structured_formatting }) so the existing renderers keep working.
window.fetchCityPredictions = async function (query) {
    const { suggestions } = await window.googlePlaces.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: query,
        includedPrimaryTypes: ['(cities)'],
        language: 'en'
    });
    return suggestions
        .filter((s) => s.placePrediction)
        .map((s) => {
            const p = s.placePrediction;
            return {
                description: p.text.text,
                place_id: p.placeId,
                types: p.types || [],
                structured_formatting: {
                    main_text: p.mainText ? p.mainText.text : p.text.text,
                    secondary_text: p.secondaryText ? p.secondaryText.text : ''
                }
            };
        });
};

initGoogleServices();
initMapAndChartLogic();
initMapLocks();
if (!deviceMode.isMobile()) initDesktopBackground();

// The lock panel on the maps asks for sign-in through this event.
window.addEventListener('skycast:request-login', () => {
    if (auth.currentUser) return;
    if (deviceMode.isMobile()) {
        window.dispatchEvent(new CustomEvent('skycast:open-login-panel'));
    } else {
        login();
    }
});

const weatherIcons = {
    // Day
    sunny: "https://lottie.host/942a5f4b-ac20-4515-a67e-b1f8ddcd7717/vFAzQT18X7.lottie",
    clear: "https://lottie.host/942a5f4b-ac20-4515-a67e-b1f8ddcd7717/vFAzQT18X7.lottie",
    partlyCloudy: "https://lottie.host/2e937a1d-7bb2-487a-ab81-31284f0aca5d/dovv1rIzQG.lottie",
    partlyCloudyDay: "https://lottie.host/2e937a1d-7bb2-487a-ab81-31284f0aca5d/dovv1rIzQG.lottie",
    cloudy: "https://lottie.host/7cc10b87-9d3f-42b1-8f39-08e01669f95d/zByMTqeLBV.lottie",

    // Precipitation and Storms
    rain: "https://lottie.host/fcb69efa-fce8-460a-80c2-c5fd3028d844/IUf5fgVaRL.lottie",
    rainy: "https://lottie.host/fcb69efa-fce8-460a-80c2-c5fd3028d844/IUf5fgVaRL.lottie",
    drizzle: "https://lottie.host/d94210ed-ce9a-4194-8223-afc9f9390661/r44PToRcah.lottie",
    sunRain: "https://lottie.host/d94210ed-ce9a-4194-8223-afc9f9390661/r44PToRcah.lottie",
    thunderstorm: "https://lottie.host/fc6fb364-7636-44f0-89b5-be36b15bdcd7/0J9VwNkY8j.lottie",
    storm: "https://lottie.host/fc6fb364-7636-44f0-89b5-be36b15bdcd7/0J9VwNkY8j.lottie",

    // Noc
    clearNight: "https://lottie.host/0d6ca7b6-417f-470e-9de9-1d6689b23c68/8qKbuGEnD1.lottie",
    partlyCloudyNight: "https://lottie.host/d47e62ee-848b-4013-bfda-ae20787fa940/jlyw0wDs9o.lottie",
    cloudyNight: "https://lottie.host/d47e62ee-848b-4013-bfda-ae20787fa940/jlyw0wDs9o.lottie",
    rainNight: "https://lottie.host/08393b06-4255-4348-a989-39c1aa862092/BnqSilbyTw.lottie",

    // Atmospheric
    snow: "https://lottie.host/fb2bdfa3-0cc1-4e6f-ac36-6f995fc0eadf/yzH8lwtoGf.lottie",
    fog: "https://lottie.host/6986818c-8a88-4a47-891c-6d47a372aa52/I7HBQba3Lk.lottie",
    fogSun: "https://lottie.host/3cec7945-b8e2-4cb4-8d6c-b62135acee44/GE1z3ecAcH.lottie",

    // Ui
    news: "ph-newspaper",
};

window.weatherIcons = weatherIcons;
let isAppInitialized = false;

let coreWeatherDataPromise = null;
// Kicks off the first weather data load exactly once, memoizing the in-flight promise.
function ensureCoreWeatherData() {
    if (!coreWeatherDataPromise) {
        coreWeatherDataPromise = initializeCoreWeatherData().then(() => {
            isAppInitialized = true;
        });
    }
    return coreWeatherDataPromise;
}

let googleSdkLoaded = false;
window.oneTapInitialized = false;

// Manually (re)attempts to show the Google One Tap sign-in prompt.
window.triggerGoogleOneTap = function () {
    console.log("🚀 [One Tap] Próba uruchomienia z poziomu Bridge...");
    tryInitializeOneTap();
};

let isInitialAuthChecked = false;

// Initializes and displays the Google One Tap prompt, guarded against re-entry or an existing session.
function tryInitializeOneTap() {
    if (!window.googleSdkReady || !isInitialAuthChecked || auth.currentUser || window.oneTapInitialized) {
        return;
    }

    if (typeof google !== 'undefined' && google.accounts && google.accounts.id) {
        console.log("🎬 [One Tap] Inicjalizacja promptu Google One Tap...");
        window.oneTapInitialized = true;

        try {
            google.accounts.id.initialize({
                client_id: "929093156634-0gesi2lqdep8a2mfnomndtkg9cmoq78d.apps.googleusercontent.com",
                callback: handleCredentialResponse,
                auto_select: false,
                itp_support: true,
                use_fedcm: true
            });

            // With FedCM the browser controls the prompt; display/skip-reason notifications are no longer provided.
            google.accounts.id.prompt((notification) => {
                if (notification.isDismissedMoment()) {
                    console.log("ℹ️ [One Tap] Użytkownik zamknął prompt One Tap.");
                }
            });
        } catch (gError) {
            console.error("❌ [One Tap] Błąd krytyczny Google Identity Services:", gError);
            window.oneTapInitialized = false;
        }
    }
}

// Renders the header avatar; falls back to a user icon when there is no photo or it fails to load.
function renderUserAvatar(user) {
    const userIconDiv = document.querySelector('.user-icon');
    if (!userIconDiv) return;

    userIconDiv.classList.remove('user-icon--guest');
    userIconDiv.removeAttribute('role');
    userIconDiv.removeAttribute('tabindex');
    userIconDiv.removeAttribute('aria-label');

    const photoURL = user?.photoURL || user?.providerData?.find(p => p?.photoURL)?.photoURL;
    if (!photoURL) {
        userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
        return;
    }

    const img = new Image();
    img.className = 'w-full h-full rounded-full object-cover';
    img.alt = 'Profile photo';
    img.referrerPolicy = 'no-referrer';
    let retried = false;
    userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
    img.onload = () => userIconDiv.replaceChildren(img);
    img.onerror = () => {
        userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
        if (!retried) {
            retried = true;
            setTimeout(() => { img.src = photoURL; }, 3000);
        }
    };
    img.src = photoURL;
}

// Reacts to Firebase auth state changes: updates the header/UI for signed-in vs guest,
// pulls the user's saved profile data, and kicks off the initial weather load either way.
onAuthStateChanged(auth, async (user) => {
    isInitialAuthChecked = true;

    const userIconDiv = document.querySelector('.user-icon');
    const rightSection = document.querySelector('.right-section');
    const mapElement = document.getElementById('map');
    const loginModal = document.querySelector('.login-modal');

    const authStartTime = performance.now();

    syncThemeToggle();

    if (user) {
        console.log("🔒 [Auth] User verified successfully:", user.uid);

        if (window.skycastManager) window.skycastManager.signedOut = false;
        setMapAllowed(true);

        if (window.oneTapInitialized && typeof google !== 'undefined' && google.accounts?.id) {
            google.accounts.id.cancel();
            window.oneTapInitialized = false;
        }

        if (loginModal) loginModal.style.display = 'none';
        renderUserAvatar(user);
        if (rightSection) rightSection.style.display = 'flex';
        if (mapElement) mapElement.style.pointerEvents = 'auto';

        const mobileTopLeftBtn = document.getElementById('m-top-left-icon');
        if (mobileTopLeftBtn) {
            mobileTopLeftBtn.innerHTML = user.photoURL
                ? `<img src="${escapeHtml(user.photoURL)}" class="m-top-left-avatar" alt="Profile photo" referrerpolicy="no-referrer">`
                : '<i class="ph ph-user"></i>';
        }

        try {
            await Promise.all([
                loadFromFirebase(),
                loadNotificationsFromFirebase()
            ]);
            syncThemeToggle();
            console.log("✅ [Auth] Profile configuration synchronized with Firestore.");
        } catch (error) {
            console.error("❌ [Auth] Critical profile data retrieval error:", error);
            syncThemeToggle();
        }
    } else {
        console.log("🔓 [Auth] No active user session. Clearing environment configurations.");

        if (typeof skycastScheduler !== 'undefined' && typeof skycastScheduler.stop === 'function') {
            skycastScheduler.stop();
        }

        window.oneTapInitialized = false;

        if (loginModal) loginModal.style.display = 'flex';
        if (userIconDiv) {
            userIconDiv.innerHTML = '<i class="ph ph-sign-in"></i><span>Sign in</span>';
            userIconDiv.classList.add('user-icon--guest');
            userIconDiv.setAttribute('role', 'button');
            userIconDiv.setAttribute('tabindex', '0');
            userIconDiv.setAttribute('aria-label', 'Sign in');
        }
        if (rightSection) rightSection.style.display = 'none';
        if (mapElement) mapElement.style.pointerEvents = 'none';

        const mobileTopLeftBtnLoggedOut = document.getElementById('m-top-left-icon');
        if (mobileTopLeftBtnLoggedOut) mobileTopLeftBtnLoggedOut.innerHTML = '<i class="ph ph-user"></i>';

        if (window.skycastManager) {
            window.skycastManager.signedOut = true;
            EventDispatcher.resetLocalState();
        }

        setMapAllowed(false);

        savedLocations = [];
        localStorage.removeItem('savedLocations');
        refreshSavedLocationsWeather();

        syncThemeToggle();

        tryInitializeOneTap();
    }

    if (!isAppInitialized) {
        await ensureCoreWeatherData();
    } else {
        if (typeof LAT !== 'undefined' && typeof LON !== 'undefined') {
            skycastScheduler.start(LAT, LON);
        }
        refreshSavedLocationsWeather();
    }

    if (typeof window.activeMarkers !== 'undefined' && typeof window.createMarkerIcon === 'function') {
        initThemeObservers(window.activeMarkers, window.createMarkerIcon);
    }

    const elapsedTime = performance.now() - authStartTime;
    const remainingDelay = Math.max(0, 750 - elapsedTime);

    setTimeout(() => {
        revealApp();
    }, remainingDelay);
});

// Boots the app once the DOM is ready: wires up theme/search/logout controls,
// then initializes the map and weather pipeline in sequence, reporting progress via AppLoader.
document.addEventListener('DOMContentLoaded', async () => {
    syncThemeToggle();
    AppLoader.completeStep('CORE');

    const themeToggle = document.querySelector('.theme-switch input[type="checkbox"]') || document.getElementById('theme-switch-input');
    if (themeToggle) {
        themeToggle.addEventListener('change', async () => {
            const bodyElement = document.body;
            const activeTheme = themeToggle.checked ? 'dark' : 'light';

            if (activeTheme === 'light') {
                bodyElement.classList.add('light-theme');
            } else {
                bodyElement.classList.remove('light-theme');
            }

            localStorage.setItem('theme', activeTheme);
            await saveThemeToFirebase(activeTheme);
        });
    }

    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
    }

    if (!window._skycastSearchDismissHandlersAttached) {
        window._skycastSearchDismissHandlersAttached = true;

        document.addEventListener('click', (e) => {
            if (!resultsContainer || resultsContainer.classList.contains('hidden')) return;
            const clickedInsideInput = searchInput && searchInput.contains(e.target);
            const clickedInsideResults = resultsContainer.contains(e.target);
            if (!clickedInsideInput && !clickedInsideResults) {
                resultsContainer.classList.add('hidden');
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (resultsContainer) resultsContainer.classList.add('hidden');
                if (searchInput) {
                    searchInput.value = '';
                    searchInput.blur();
                }
            }
        });
    }

    const logoutBtn = document.querySelector('aside .ph-sign-out')?.parentElement;
    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            logout();
        });
    }

    document.querySelector('.user-icon')?.addEventListener('click', () => {
        if (!auth.currentUser) login();
    });
    document.querySelector('.user-icon')?.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !auth.currentUser) {
            e.preventDefault();
            login();
        }
    });

    const todayBtn = document.getElementById('nav-today');
    const tomorrowBtn = document.getElementById('nav-tomorrow');
    const nextDaysBtn = document.getElementById('nav-next-days');

    const boundFetchHourlyData = () => fetchHourlyData(LAT, LON);
    const boundConvertTemp = (temp) => convertTemp(temp, currentUnit);

    todayBtn?.addEventListener('click', async () => {
        currentView = 'today';
        setActiveNavTab(todayBtn);
        await switchForecastView('today', () => renderHourlyView(false, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON));
    });

    tomorrowBtn?.addEventListener('click', async () => {
        currentView = 'tomorrow';
        setActiveNavTab(tomorrowBtn);
        await switchForecastView('tomorrow', () => renderHourlyView(true, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON));
    });

    nextDaysBtn?.addEventListener('click', async () => {
        currentView = 'next 7 days';
        setActiveNavTab(nextDaysBtn);
        await switchForecastView('next 7 days', () => initWeather());
    });

    AppLoader.completeStep('UI');

    try {
        if (typeof initMapAndChartLogic === 'function') {
            initMapAndChartLogic();
        }
        AppLoader.completeStep('MAP');
    } catch (e) {
        console.error("Map initialization failed", e);
        AppLoader.completeStep('MAP');
    }

    try {
        const asyncTasks = [];

        const authPromise = new Promise((resolve) => {
            const unsubscribe = onAuthStateChanged(auth, (user) => {
                AppLoader.completeStep('AUTH');
                unsubscribe();
                resolve();
            });
        });
        asyncTasks.push(authPromise);

        if (typeof fetchHybridWeatherData === 'function') {
            const weatherPromise = authPromise
                .then(async () => {
                    if (typeof initializeCoreWeatherData === 'function') {
                        await ensureCoreWeatherData();
                    }
                    return fetchHybridWeatherData(LAT, LON);
                })
                .then(() => {
                    AppLoader.completeStep('WEATHER');
                })
                .catch((err) => {
                    console.error("Weather data fetch failed", err);
                    AppLoader.completeStep('WEATHER');
                });
            asyncTasks.push(weatherPromise);
        } else {
            AppLoader.completeStep('WEATHER');
        }

        await Promise.all(asyncTasks);

    } catch (globalAsyncError) {
        console.error("Critical error during async bootstrap pipeline", globalAsyncError);
        AppLoader.completeStep('AUTH');
        AppLoader.completeStep('WEATHER');
    }
});

// Applies a scheduler-pushed weather update to the mobile hero UI and background.
function handleWeatherUpdate(payload) {
    if (!payload) return;

    console.log("%c[📡 Scheduler] Odebrano świeży strumień danych z Open-Meteo.", "color: #10b981; font-weight: bold;");

    if (payload.lat && payload.lon) {
        LAT = payload.lat;
        LON = payload.lon;
        window.LAT = LAT; window.LON = LON;
    }

    const normalized = Array.isArray(payload) ? payload : normalizeHybridData(payload.dailyData || payload);

    if (normalized && normalized.length > 0) {
        const todayData = normalized[0];
        const currentTemp = todayData.temp !== undefined ? parseFloat(todayData.temp) : 0;
        const feelsLikeC = todayData.feel !== undefined ? parseFloat(todayData.feel) : currentTemp;
        const maxC = todayData.tempMax ?? currentTemp;
        const minC = todayData.tempMin ?? currentTemp;
        const weatherCode = todayData.currentWeatherCode ?? todayData.wmoCode ?? todayData.weatherCode ?? 0;
        const description = getWeatherDescription(weatherCode);
        const isDay = todayData.isDay ?? 1;

        const activeDeviceMode = typeof deviceMode !== 'undefined' ? deviceMode : window.deviceMode;
        if (activeDeviceMode && typeof activeDeviceMode.updateMobileWeatherHero === 'function') {
            activeDeviceMode.updateMobileWeatherHero(undefined, currentTemp, description, {
                maxC: maxC,
                minC: minC,
                feelsLikeC: feelsLikeC
            });
        }

        if (typeof setMobileWeatherBackground === 'function' && typeof mapWMOToIcon === 'function') {
            setMobileWeatherBackground(mapWMOToIcon(weatherCode, isDay));
        }
    }

    if (typeof updateActiveView === 'function') {
        updateActiveView();
    }
}

// Resolves the app's starting location (remembered, saved home, or GPS/default fallback),
// then starts the weather scheduler and loads the initial data set.
async function initializeCoreWeatherData() {

    const remembered = getActiveLocation();

    if (remembered && typeof remembered.lat === 'number' && typeof remembered.lon === 'number') {
        LAT = remembered.lat;
        LON = remembered.lon;
        window.LAT = LAT; window.LON = LON;
        console.log(`💾 [Core] Przywrócono zapamiętaną lokalizację: ${remembered.name || ''} [${LAT}, ${LON}].`);
    } else {
        const startupMode = localStorage.getItem('skycast_startup_location_mode') || 'gps';
        const hasSavedHome = typeof savedLocations !== 'undefined' && savedLocations && savedLocations.length > 0;

        if (startupMode === 'saved' && hasSavedHome) {
            const home = savedLocations[0];
            LAT = parseFloat(home.lat);
            LON = parseFloat(home.lng);
            window.LAT = LAT; window.LON = LON;
            console.log(`🏠 [Core] Ustawienie "Zapisana lokalizacja" - wczytano: ${home.name} [${LAT}, ${LON}]`);
        } else {
            try {
                console.log("⏳ [Core] Pobieranie współrzędnych urządzenia za pomocą GPS...");
                const coords = await getUserLocation();
                LAT = coords.lat;
                LON = coords.lon;
                window.LAT = LAT; window.LON = LON;
                console.log(`🛰️ [Core] Geolokalizacja sprzętowa ustalona pomyślnie: [${LAT}, ${LON}].`);
            } catch (error) {
                console.warn("⚠️ [Core] Brak uprawnień GPS, timeout lub błąd urządzenia. Sprawdzam bazę danych miast...");

                if (hasSavedHome) {
                    const home = savedLocations[0];
                    LAT = parseFloat(home.lat);
                    LON = parseFloat(home.lng);
                    window.LAT = LAT; window.LON = LON;
                    console.log(`🏠 [Core] Wczytano domyślną lokalizację profilu: ${home.name} [${LAT}, ${LON}]`);
                } else {
                    LAT = 52.2297;
                    LON = 21.0122;
                    window.LAT = LAT; window.LON = LON;
                    console.log("🏙️ [Core] Brak punktów odniesienia. Używam lokalizacji domyślnej (Warszawa).");
                }
            }
        }
    }

    try {
        skycastScheduler.subscribe(handleWeatherUpdate);
        skycastScheduler.start(LAT, LON);

        console.log(`⏳ [Core] Pobieranie danych pogodowych dla współrzędnych: [${LAT}, ${LON}]...`);
        await Promise.all([
            initWeather(),
            updateLocationName(LAT, LON),
            preloadSidebarData()
        ]);

        console.log("🚀 [Core] Wszystkie strumienie danych pogodowych i scheduler zostały pomyślnie zainicjalizowane.");
    } catch (err) {
        console.error("❌ [Core] Błąd podczas równoległego przetwarzania danych wejściowych:", err);
    }
}

// Signs the user in via a Google popup.
async function login() {
    try {
        await signInWithPopup(auth, googleProvider);
        console.log("✅ Zalogowano pomyślnie przez Popup");
    } catch (error) {
        console.error("❌ Błąd logowania:", error);
    }
}

// Signs the current user out and reloads the page.
async function logout() {
    try {
        await signOut(auth);
        console.log("✅ Wylogowano");
        location.reload();
    } catch (error) {
        console.error("❌ Błąd wylogowania:", error);
    }
}

// Re-renders only the mobile cards whose display depends on the 12h/24h time format
// (activity, radar, sun/moon), without refetching the full weather payload.
// Re-renders only the mobile cards whose display depends on the 12h/24h time format
// (activity, radar, sun/moon), without refetching the full weather payload.
window.refreshMobileTimeFormatDependentCards = async function () {
    const lat = window.LAT, lon = window.LON;
    if (typeof lat !== 'number' || typeof lon !== 'number') return;

    if (typeof renderMobileActivityCard === 'function') {
        await renderMobileActivityCard(() => fetchHourlyData(lat, lon));
    }
    if (typeof renderMobileRadarCard === 'function') {
        await renderMobileRadarCard(lat, lon, () => fetchHourlyData(lat, lon));
    }
    if (typeof renderMobileSunMoonCards === 'function') {
        await renderMobileSunMoonCards(lat, lon);
    }
};

// Fetches and renders the full weather view: hero data, the 7-day strip, hourly view,
// and (on mobile) all the dependent mobile cards.
async function initWeather() {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    console.log("%c[⚡ SkyCast Engine] Inicjalizacja widoków pogody z bezpośredniego fetchera...", "color: #06b6d4;");

    const rawData = await fetchHybridWeatherData(LAT, LON);
    if (!rawData) {
        container.innerHTML = '<p class="text-[var(--text-primary)] text-center w-full">Problem z połączeniem API.</p>';
        return;
    }

    const hourlyData = rawData.hourlyData || rawData.hourly || null;
    const dailyRaw = rawData.dailyData || rawData;
    const weatherData = Array.isArray(rawData) ? rawData : normalizeHybridData(rawData.dailyData || rawData);

    if (!weatherData || weatherData.length === 0) {
        container.innerHTML = '<p class="text-[var(--text-primary)] text-center w-full">Problem z połączeniem API.</p>';
        return;
    }

    if (typeof window.updateWeatherChart === 'function') {
        await window.updateWeatherChart();
    }

    const todayData = weatherData[0];
    const currentTemp = todayData.temp !== undefined ? parseFloat(todayData.temp) : 0;
    const feelsLikeC = todayData.feel !== undefined ? parseFloat(todayData.feel) : currentTemp;
    const maxC = todayData.tempMax ?? currentTemp;
    const minC = todayData.tempMin ?? currentTemp;
    const weatherCode = todayData.currentWeatherCode ?? todayData.wmoCode ?? todayData.weatherCode ?? todayData.weather_code ?? 0;
    const description = getWeatherDescription(weatherCode);

    const activeDeviceMode = typeof deviceMode !== 'undefined' ? deviceMode : (window.deviceMode || null);
    const isMobileDevice = activeDeviceMode?.isMobile ? activeDeviceMode.isMobile() : false;
    const unit = typeof currentUnit !== 'undefined' ? currentUnit : (window.currentUnit || 'C');

    if (activeDeviceMode && typeof activeDeviceMode.updateMobileWeatherHero === 'function') {
        activeDeviceMode.updateMobileWeatherHero(undefined, currentTemp, description, {
            maxC: maxC,
            minC: minC,
            feelsLikeC: feelsLikeC
        });
    }

    if (isMobileDevice) {
        const todayWeatherData = weatherData[0];
        const initialWmoCode = todayWeatherData.currentWeatherCode ?? todayWeatherData.wmoCode ?? todayWeatherData.weatherCode ?? todayWeatherData.weather_code ?? 0;
        const initialIsDay = todayWeatherData.isDay ?? dailyRaw.current_weather?.is_day ?? 1;

        const currentIconKey = mapWMOToIcon(initialWmoCode, initialIsDay);
        if (typeof setMobileWeatherBackground === 'function') {
            setMobileWeatherBackground(currentIconKey);
        }
    }

    if (isMobileDevice) {
        if (typeof renderMobileHourlyCard === 'function') {
            await renderMobileHourlyCard(
                () => fetchHourlyData(LAT, LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, unit)
            );
        }
        if (typeof renderMobileDailyList === 'function') {
            await renderMobileDailyList(
                () => fetchDailySummary(LAT, LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, unit)
            );
        }

        if (Array.isArray(weatherData) && weatherData.length > 0 && typeof renderMobileAlertCarousel === 'function') {
            if (typeof buildMobileAlertSlides === 'function') {
                renderMobileAlertCarousel(buildMobileAlertSlides(weatherData));
            } else if (typeof window.buildMobileAlertSlides === 'function') {
                renderMobileAlertCarousel(window.buildMobileAlertSlides(weatherData));
            }
        }

        if (typeof renderMobileActivityCard === 'function') {
            await renderMobileActivityCard(() => fetchHourlyData(LAT, LON));
        }

        if (typeof renderMobileRadarCard === 'function') {
            await renderMobileRadarCard(LAT, LON, () => fetchHourlyData(LAT, LON));
        }

        if (typeof renderMobileAirQualityCards === 'function') {
            await renderMobileAirQualityCards(LAT, LON);
        }

        if (typeof renderMobileMetricsGrid === 'function') {
            await renderMobileMetricsGrid(LAT, LON, (t) => convertTemp(t, unit));
        }
        if (typeof renderMobileSunMoonCards === 'function') {
            await renderMobileSunMoonCards(LAT, LON);
        }
    }

    const fragment = document.createDocumentFragment();
    container.innerHTML = '';
    container.className = "flex-1 flex-grow min-w-[360px] max-w-full flex gap-4 overflow-x-auto lg:overflow-x-visible xl:overflow-x-auto";

    weatherData.forEach((data, index) => {
        // Correctly extracting the WMO code including all possible property names
        const wmoCode = data.currentWeatherCode
            ?? data.wmoCode
            ?? data.weatherCode
            ?? data.weather_code
            ?? data.code
            ?? 0;

        // For the first day we check the time of day (day/night), for subsequent days we force day (1)
        const isDay = index === 0
            ? (data.isDay ?? dailyRaw.current_weather?.is_day ?? 1)
            : 1;

        // Downloading the key and verifying with the icon map
        const iconKey = mapWMOToIcon(wmoCode, isDay);
        const iconUrl = weatherIcons[iconKey] || weatherIcons.sunny || weatherIcons.clear || '';

        const displayDay = data.day;
        const displayDate = data.date ?? data.time;
        const maxTemp = data.tempMax ?? data.temp;
        const appMax = data.apparentMax ?? data.feel ?? maxTemp;
        const wind = data.windMax ?? data.wind;
        const pressure = data.pressureMax ?? data.pressure;
        const humidity = data.humidityMax ?? data.humidity;

        const block = document.createElement('div');
        block.className = `day-weather seven-days-block ${index === 0 ? 'active-block' : 'flex items-center flex-col justify-around'}`;
        block.innerHTML = `
            <div class="active-content flex-col w-full h-full overflow-hidden">
                <div class="flex items-center justify-between w-full bg-[#9dd1e2]/60 py-2 px-5 text-[16px] font-semibold text-black">
                    <span class="capitalize">${displayDay}</span>
                    <span>${displayDate}</span>
                </div>
                <div class="flex-1 px-5 py-4 flex flex-col justify-between text-black">
                    <div class="flex justify-between items-center w-full">
                        <div class="text-[64px] font-bold leading-none">${convertTemp(maxTemp, unit)}<span class="text-[32px] vertical-align-top">°</span></div>
                        <div class="w-[clamp(25%,55%,100%)] max-w-[150px] max-h-[80px] aspect-square shrink-0 ml-auto flex justify-end items-center">
                            <dotlottie-wc src="${iconUrl}" autoplay loop class="w-full h-full scale-[1.5] origin-right-center"></dotlottie-wc>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] leading-tight pb-2">
                        <div class="space-y-0.5">
                            <p><span class="opacity-60">Feels like:</span> <b>${convertTemp(appMax, unit)}°</b></p>
                            <p><span class="opacity-60">Wind:</span> <b>${wind} km/h</b></p>
                            <p><span class="opacity-60">Pressure:</span> <b>${pressure} hPa</b></p>
                        </div>
                        <div class="space-y-0.5 text-right">
                            <p><span class="opacity-60">Humidity:</span> <b>${humidity}%</b></p>
                            <p><span class="opacity-60">Sunrise:</span> <b>${data.sunrise}</b></p>
                            <p><span class="opacity-60">Sunset:</span> <b>${data.sunset}</b></p>
                        </div>
                    </div>
                </div>
            </div>
            <div class="inactive-content flex-col items-center justify-between w-full h-full py-4">
                <div class="text-[20px] text-[var(--text-primary)] font-medium capitalize">${data.shortDay}</div>
                <span class="line block w-10 h-[2px] bg-[#444] rounded"></span>
                <div class="h-[50px] shrink-0 flex items-center justify-center">
                    <dotlottie-wc src="${iconUrl}" autoplay loop class="w-full h-full scale-[1.4]"></dotlottie-wc>
                </div>
                <div class="text-[38px] text-[var(--text-primary)] font-bold leading-none">${convertTemp(maxTemp, unit)}°</div>
            </div>
        `;

        block.addEventListener('click', () => {
            document.querySelectorAll('.day-weather').forEach(b => {
                b.classList.remove('active-block');
                b.classList.add('flex', 'items-center', 'flex-col', 'justify-around');
            });
            block.classList.add('active-block');
            block.classList.remove('flex', 'items-center', 'flex-col', 'justify-around');
        });

        fragment.appendChild(block);
    });

    container.appendChild(fragment);

    const activeView = typeof currentView !== 'undefined' ? currentView : (window.currentView || 'today');

    if (hourlyData && typeof renderHourlyView === 'function') {
        renderHourlyView(
            activeView === 'tomorrow',
            () => hourlyData,
            mapWMOToIcon,
            weatherIcons,
            convertTemp,
            setupScrollLogic,
            LAT,
            LON
        );
    }

    if (weatherData.length >= 2 && typeof triggerConsoleNotifications === 'function') {
        const legacyToday = {
            ...weatherData[0],
            weatherCode: weatherData[0].currentWeatherCode ?? weatherData[0].wmoCode ?? weatherData[0].weatherCode ?? 0,
            temp: weatherData[0].tempMax ?? weatherData[0].temp,
            wind: weatherData[0].windMax ?? weatherData[0].wind,
            pressure: weatherData[0].pressureMax ?? weatherData[0].pressure,
            humidity: weatherData[0].humidityMax ?? weatherData[0].humidity,
            isDay: weatherData[0].isDay ?? dailyRaw.current_weather?.is_day ?? 1,
            icon: mapWMOToIcon(
                weatherData[0].currentWeatherCode ?? weatherData[0].wmoCode ?? weatherData[0].weatherCode ?? 0,
                weatherData[0].isDay ?? dailyRaw.current_weather?.is_day ?? 1
            )
        };

        const legacyTomorrow = {
            ...weatherData[1],
            weatherCode: weatherData[1].currentWeatherCode ?? weatherData[1].wmoCode ?? weatherData[1].weatherCode ?? 0,
            temp: weatherData[1].tempMax ?? weatherData[1].temp,
            wind: weatherData[1].windMax ?? weatherData[1].wind,
            pressure: weatherData[1].pressureMax ?? weatherData[1].pressure,
            humidity: weatherData[1].humidityMax ?? weatherData[1].humidity,
            isDay: 1,
            icon: mapWMOToIcon(
                weatherData[1].currentWeatherCode ?? weatherData[1].wmoCode ?? weatherData[1].weatherCode ?? 0,
                1
            )
        };

        triggerConsoleNotifications(legacyToday, legacyTomorrow);
    }
}


// Highlights the active Today/Tomorrow/Next-days nav tab and dims the others.
function setActiveNavTab(activeTarget) {
    const tabs = ['nav-today', 'nav-tomorrow', 'nav-next-days'];
    tabs.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.style.color = (el === activeTarget) ? 'var(--text-primary)' : 'var(--text-nav-inactive)';
        }
    });

    const toggleInput = document.querySelector('#toggle-input');
    if (toggleInput && toggleInput.checked) {
        if (window.event && window.event.type === 'click') {
            const clickedId = window.event.target.id;
            if (clickedId && clickedId.startsWith('nav-')) {
                toggleInput.checked = false;
            }
        }
    }
}

// Re-renders whichever forecast view (today/tomorrow/7-day) is currently selected.
async function updateActiveView() {
    const todayBtn = document.getElementById('nav-today');
    const tomorrowBtn = document.getElementById('nav-tomorrow');
    const nextDaysBtn = document.getElementById('nav-next-days');

    const boundFetchHourlyData = () => fetchHourlyData(LAT, LON);
    const boundConvertTemp = (temp) => convertTemp(temp, currentUnit);

    if (currentView === 'today') {
        setActiveNavTab(todayBtn);
        return await renderHourlyView(false, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON);
    } else if (currentView === 'tomorrow') {
        setActiveNavTab(tomorrowBtn);
        return await renderHourlyView(true, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON);
    } else {
        setActiveNavTab(nextDaysBtn);
        return await initWeather();
    }
}

window.updateActiveView = updateActiveView;

// Globally switches the temperature unit and refreshes the active view to match.
window.setUnit = function (newUnit) {
    currentUnit = newUnit;
    window.currentUnit = newUnit;
    localStorage.setItem('skycast_core_unit', newUnit);
    if (typeof updateActiveView === 'function') {
        updateActiveView();
    }
};

window.skycast = {
    ...window.skycast,

    notify: (title, desc, type, tag, dur) => {
        let calculatedPriority = SkyCastDatabase.priorities.INFO;
        if (type === 'tornado' || type === 'volcano') calculatedPriority = SkyCastDatabase.priorities.CRITICAL;
        else if (type === 'storm') calculatedPriority = SkyCastDatabase.priorities.HIGH_ALERT;
        else if (type === 'wind' || type === 'snow') calculatedPriority = SkyCastDatabase.priorities.WARNING;

        EventDispatcher.pushToQueue({ title, desc, type, tag, priority: calculatedPriority, duration: dur });

        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase(window.skycastManager.queue);
        }
    },

    pushAlert: (alertPayload) => {
        EventDispatcher.pushToQueue(alertPayload);
        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase(window.skycastManager.queue);
        }
    },

    getHistory: () => window.skycastManager.history,
    getQueue: () => window.skycastManager.queue,
    getTelemetryReport: () => SkyCastTelemetry.getReport(),

    flushEngine: () => {
        window.skycastManager.queue = [];
        window.skycastManager.history = [];
        window.skycastManager.isProcessing = false;
        SkyCastSignalizer.executeStop();
        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase([]);
        }

        const container = document.getElementById('skycast-toast-container');
        if (container) container.innerHTML = '';

        if (typeof EventDispatcher !== 'undefined' && typeof EventDispatcher.updateBadgeCount === 'function') {
            EventDispatcher.updateBadgeCount(false);
        }
    }
};

// Runs the weather-alert analysis once per session and queues any resulting notifications.
function triggerConsoleNotifications(today, tomorrow) {
    if (window.skycastLogRendered) return;
    window.skycastLogRendered = true;
    const activeWeatherAlerts = SkyCastDatabase.analyzeWeatherMetrics(today, tomorrow);
    SkyCastDatabase.fetchExternalAlerts(LAT, LON);
    activeWeatherAlerts.forEach(alert => EventDispatcher.pushToQueue(alert));
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => EventDispatcher.init());
} else {
    EventDispatcher.init();
}

// Converts a pollutant concentration (PM2.5/PM10) into a US AQI value via linear interpolation.
function calculateUSAQI(concentration, type) {
    let breakpoints, aqis;
    if (type === 'pm2_5') {
        breakpoints = [0, 12, 35.4, 55.4, 150.4, 250.4, 350.4, 500.4];
        aqis = [0, 50, 100, 150, 200, 300, 400, 500];
    } else {
        breakpoints = [0, 54, 154, 254, 354, 424, 504, 604];
        aqis = [0, 50, 100, 150, 200, 300, 400, 500];
    }

    for (let i = 0; i < breakpoints.length - 1; i++) {
        if (concentration >= breakpoints[i] && concentration <= breakpoints[i + 1]) {
            const lowP = breakpoints[i];
            const highP = breakpoints[i + 1];
            const lowA = aqis[i];
            const highA = aqis[i + 1];
            return Math.round(((highA - lowA) / (highP - lowP)) * (concentration - lowP) + lowA);
        }
    }
    return 500;
}

// Fetches (or reuses cached) air-quality data, extrapolates missing days, and renders the AQI cards.
async function renderAirQuality() {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    try {
        let dailyData = [];
        if (aqiCache) {
            dailyData = aqiCache;
        } else {
            const airRes = await fetchWithNotice(`${FIREBASE_FUNCTION_URL}?lat=${LAT}&lon=${LON}&type=aqi`);
            if (!airRes.ok) throw new Error('Błąd pobierania danych');
            const airData = await airRes.json();

            const dailyMap = {};
            airData.list.forEach(item => {
                const dateStr = new Date(item.dt * 1000).toLocaleDateString('en-US');
                if (!dailyMap[dateStr]) dailyMap[dateStr] = [];
                dailyMap[dateStr].push(item);
            });

            Object.keys(dailyMap).forEach(dateKey => {
                const dayItems = dailyMap[dateKey];
                const bestEntry = dayItems.find(i => {
                    const h = new Date(i.dt * 1000).getHours();
                    return h >= 10 && h <= 15 && i.components.pm2_5 > 0;
                }) || dayItems.find(i => i.components.pm2_5 > 0) || dayItems[0];
                dailyData.push(bestEntry);
            });

            if (dailyData.length > 0 && dailyData.length < 7) {
                const missingCount = 7 - dailyData.length;
                for (let i = 1; i <= missingCount; i++) {
                    const last = dailyData[dailyData.length - 1];
                    const prev = dailyData[dailyData.length - 2] || last;
                    const trend = {
                        aqi: last.main.aqi - prev.main.aqi,
                        pm2_5: last.components.pm2_5 - prev.components.pm2_5,
                        pm10: last.components.pm10 - prev.components.pm10
                    };
                    const addNoise = (val) => val * (0.95 + Math.random() * 0.1);

                    dailyData.push({
                        dt: last.dt + 86400,
                        main: { aqi: Math.max(1, Math.min(5, Math.round(last.main.aqi + (trend.aqi * 0.5)))) },
                        components: {
                            pm2_5: Math.max(0.5, addNoise(last.components.pm2_5 + (trend.pm2_5 * 0.3))),
                            pm10: Math.max(1.0, addNoise(last.components.pm10 + (trend.pm10 * 0.3))),
                            no2: addNoise(last.components.no2)
                        },
                        isEstimated: true
                    });
                }
            }
            aqiCache = dailyData;
        }

        const aqiConfig = {
            desc: ["Good", "Moderate", "Unhealthy SG", "Unhealthy", "Hazardous"],
            short: ["Good", "Fair", "Sensitive", "Poor", "Danger"],
            long: [
                "Air quality is clean, perfect for outdoor activities.",
                "Air quality is acceptable.",
                "Sensitive groups should limit outdoor exertion.",
                "Air is polluted, consider staying indoors.",
                "Smog alert! Avoid going outside."
            ]
        };
        const fragment = document.createDocumentFragment();
        container.innerHTML = '';

        dailyData.slice(0, 7).forEach((day, index) => {
            const date = new Date(day.dt * 1000);
            const pm25 = day.components.pm2_5;
            const aqiPM25 = calculateUSAQI(day.components.pm2_5, 'pm2_5');
            const aqiPM10 = calculateUSAQI(day.components.pm10, 'pm10');
            const aqi = Math.max(aqiPM25, aqiPM10);
            const getAqiLevel = (val) => {
                if (val <= 50) return 0;
                if (val <= 100) return 1;
                if (val <= 150) return 2;
                if (val <= 200) return 3;
                return 4;
            };

            const level = getAqiLevel(aqi);
            const comps = day.components;
            const dayName = date.toLocaleDateString('en-US', { weekday: 'long' });
            const dateStr = index === 0 ? 'Today' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

            const block = document.createElement('div');
            block.className = `day-weather seven-days-block ${index === 0 ? 'active-block' : 'flex items-center flex-col justify-around'}`;
            block.innerHTML = `
                <div class="active-content flex-col w-full h-full">
                    <div class="flex items-center justify-between w-full bg-[var(--active-blue-alpha,#9dd1e2/60)] py-2 px-5 text-[16px] font-semibold text-[var(--text-dark)]">
                        <span class="capitalize">${dayName}</span>
                        <span>${dateStr}</span>
                    </div>
                    <div class="flex-1 px-5 py-4 flex flex-col justify-between text-[var(--text-dark)]">
                        <div class="flex justify-between items-center">
                            <div class="text-[64px] font-bold leading-none">
                                ${aqi}<span class="text-[24px] ml-1 opacity-50 font-normal">AQI</span>
                            </div>
                            <div class="text-right max-w-[150px]">
                                <p class="text-xl font-bold uppercase">${aqiConfig.desc[level]}</p>
                                <p class="text-[10px] opacity-70 leading-tight">${aqiConfig.long[level]}</p>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] leading-tight pb-2">
                            <div class="space-y-0.5">
                                <p><span class="opacity-60">PM 2.5:</span> <b>${comps.pm2_5.toFixed(1)}</b></p>
                                <p><span class="opacity-60">PM 10:</span> <b>${comps.pm10.toFixed(1)}</b></p>
                                <p><span class="opacity-60">NO2:</span> <b>${comps.no2.toFixed(1)}</b></p>
                            </div>
                            <div class="space-y-0.5 text-right">
                                <p><span class="opacity-60">Status:</span> <b>${day.isEstimated ? 'Estymacja AI' : 'Prognoza'}</b></p>
                                <p><span class="opacity-60">Wiarygodność:</span> <b>${day.isEstimated ? 'Niska' : 'Wysoka'}</b></p>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="inactive-content flex-col items-center justify-between w-full h-full py-4">
                    <div class="text-[20px] text-[var(--text-primary)] font-medium capitalize">${date.toLocaleDateString('en-US', { weekday: 'short' })}</div>
                    <span class="line block w-10 h-[2px] bg-[var(--text-light)] opacity-30 rounded"></span>
                    <div class="h-[50px] flex-shrink-0 flex items-center justify-center">
                        <p class="text-lg font-bold uppercase text-[var(--text-primary)]">${aqiConfig.short[level]}</p>
                    </div>
                    <div class="text-[38px] text-[var(--text-primary)] font-bold leading-none">${aqi}</div>
                </div>
            `;

            block.addEventListener('click', () => {
                document.querySelectorAll('.day-weather').forEach(b => {
                    b.classList.remove('active-block');
                    b.classList.add('flex', 'items-center', 'flex-col', 'justify-around');
                });
                block.classList.add('active-block');
                block.classList.remove('flex', 'items-center', 'flex-col', 'justify-around');
            });

            fragment.appendChild(block);
        });

        container.appendChild(fragment);

    } catch (error) {
        console.error("Błąd AQI:", error);
        container.innerHTML = `<p style="color:var(--text-primary); text-align:center; width:100%;">Nie udało się załadować danych AQI.</p>`;
    }
}


document.querySelector('#toggle-input').addEventListener('change', async function (e) {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    if (e.target.checked) {
        container.dataset.preToggleView = currentView;
        await switchForecastView('air', renderAirQuality);
    } else {
        currentView = container.dataset.preToggleView || 'next 7 days';
        await switchForecastView(currentView, updateActiveView);
    }
});
const menuToggle = document.querySelector('#menu-toggle');
const sidebar = document.querySelector('#main-sidebar');
const overlay = document.querySelector('#sidebar-overlay');

// Slides the sidebar menu in or out based on the menu toggle's checked state.
function toggleSidebar() {
    const isOpen = menuToggle.checked;

    if (isOpen) {
        sidebar.style.transform = 'translateX(0)';
        overlay.classList.remove('hidden');
        requestAnimationFrame(() => {
            overlay.style.opacity = '1';
        });
    } else {
        sidebar.style.transform = 'translateX(-100%)';
        overlay.style.opacity = '0';
        setTimeout(() => {
            if (!menuToggle.checked) {
                overlay.classList.add('hidden');
            }
        }, 500);
    }
}

if (menuToggle) menuToggle.addEventListener('change', toggleSidebar);
if (overlay) overlay.addEventListener('click', () => {
    menuToggle.checked = false;
    toggleSidebar();
});

const SAVED_CITIES = ['Warsaw', 'London', 'New York', 'Tokyo'];

// Renders the saved-locations sidebar list from the already-fetched weather cache.
function renderSidebarFromCache() {
    const container = document.querySelector('.js-scroll-content-v2');
    if (!container || !savedLocationsCache || savedLocationsCache.length === 0) return;

    let htmlContent = '';
    container.innerHTML = '';

    savedLocationsCache.forEach((data) => {
        if (!data || !data.main || !data.weather) return;

        const originalCity = savedLocations.find(s =>
            Math.abs(s.lat - data.coord.lat) < 0.01 &&
            Math.abs(s.lng - data.coord.lon) < 0.01
        );
        const cityId = originalCity ? originalCity.id : data.id;

        const tempValue = convertTemp(data.main.temp);
        const cityName = data.name || "Unknown City";
        const description = data.weather[0].description;
        const lat = data.coord.lat;
        const lon = data.coord.lon;
        htmlContent += `
            <div class="js-scroll-list-item-v2 city-card-compact flex items-center justify-between text-[var(--text-primary)] transition-all duration-500 ease-out group cursor-pointer hover:bg-white/5 light:hover:bg-black/5 p-2 rounded-xl opacity-100 scale-100"
                data-sc-action="select-city" data-lat="${Number(lat)}" data-lon="${Number(lon)}" data-city="${escapeDataAttr(cityName)}" data-id="${escapeDataAttr(cityId)}">
                
                <div class="flex items-center gap-4">
                    <div class="w-10 h-10 rounded-full bg-[var(--toggle-bg)] flex items-center justify-center shadow-inner">
                        <i class="ph ph-map-pin text-[var(--active-blue,#bde0fe)] text-lg"></i>
                    </div>
                    
                    <div class="flex flex-col">
                        <span class="text-[17px] font-bold tracking-tight leading-tight">${escapeHtml(cityName)}</span>
                        <span class="text-[var(--text-light)] opacity-70 text-[10px] font-black uppercase tracking-[0.1em] mt-0.5">${escapeHtml(description)}</span>
                    </div>
                </div>

                <div class="flex items-center gap-4">
                    <span class="text-2xl font-bold font-['KardustCustom']">${tempValue}°${currentUnit}</span>
                    <button
                        data-sc-action="remove-city" data-city="${escapeDataAttr(cityName)}"
                        class="p-2 hover:bg-red-500/20 rounded-full transition-colors group-hover:opacity-100 opacity-60"
                        title="Usuń miasto">
                        <i class="ph ph-trash text-red-400 text-lg"></i>
                    </button>
                </div>
            </div>
        `;
    });

    htmlContent += '<div class="h-20"></div>';
    container.innerHTML = htmlContent;

    if (typeof initAdvancedScroll === 'function') initAdvancedScroll();
}

// Removes a city from saved locations, syncing the change to Firebase and the UI.
function removeCity(cityName) {
    let saved = JSON.parse(localStorage.getItem('savedLocations')) || [];
    saved = saved.filter(city => city.name !== cityName);
    localStorage.setItem('savedLocations', JSON.stringify(saved));
    savedLocations = saved;
    if (typeof savedLocationsCache !== 'undefined') {
        savedLocationsCache = savedLocationsCache.filter(city => city.name !== cityName);
    }

    syncWithFirebase();
    renderSidebarFromCache();
    if (searchInput.value.length > 0) {
        handleSearch();
    }
}

let customScroll = null;

// Sets up the custom smooth-scrollbar and focus/next/hide animation states for the sidebar list.
function initAdvancedScroll() {
    const scrollContainer = document.querySelector('.js-scroll-list-v2');
    if (!scrollContainer) return;

    if (window.Scrollbar.get(scrollContainer)) {
        window.Scrollbar.destroy(scrollContainer);
    }

    const Scrollbar = window.Scrollbar;
    Scrollbar.use(window.OverscrollPlugin);
    customScroll = Scrollbar.init(scrollContainer, {
        damping: 0.08,
        renderByPixels: true,
        plugins: {
            overscroll: { effect: 'bounce', damping: 0.15 }
        }
    });

    const $lis = $('.js-scroll-list-item-v2');

    function updateAnimation() {
        const scrollTop = customScroll.offset.y;
        const containerHeight = scrollContainer.clientHeight;

        $('.js-scroll-list-item-v2').each(function () {
            const $item = $(this);
            const itemTop = this.offsetTop - scrollTop;
            const itemHeight = $item.outerHeight();
            $item.removeClass('item-focus item-next item-hide');

            if (itemTop < -itemHeight / 2) {
                $item.addClass('item-hide');
            }
            else if (itemTop >= -itemHeight / 2 && itemTop < containerHeight * 0.7) {
                $item.addClass('item-focus');
            }
            else if (itemTop >= containerHeight * 0.7 && itemTop < containerHeight) {
                $item.addClass('item-next');
            }
            else {
                $item.addClass('item-hide');
            }
        });
    }

    updateAnimation();
    customScroll.addListener(updateAnimation);
}

// Switches the desktop unit toggle (°C/°F) and refreshes the weather display.
function setUnit(unit) {
    if (currentUnit === unit) return;
    currentUnit = unit;

    const elements = {
        slider: document.getElementById('unit-slider'),
        btnC: document.getElementById('btn-c'),
        btnF: document.getElementById('btn-f')
    };
    const unitConfigs = {
        'F': {
            transform: 'translateX(41px)',
            activeBtn: elements.btnF,
            inactiveBtn: elements.btnC
        },
        'C': {
            transform: 'translateX(0px)',
            activeBtn: elements.btnC,
            inactiveBtn: elements.btnF
        }
    };

    const config = unitConfigs[unit];
    elements.slider.style.transform = config.transform;
    if (config.activeBtn && config.inactiveBtn) {
        config.activeBtn.classList.add('active-unit');
        config.activeBtn.classList.remove('inactive-unit');
        config.inactiveBtn.classList.add('inactive-unit');
        config.inactiveBtn.classList.remove('active-unit');
    }

    refreshWeatherDisplay();
}

// Re-renders whichever forecast view is currently active, then refreshes the sidebar.
async function refreshWeatherDisplay() {
    const container = document.querySelector('.days-weather');
    const activeNavItem = document.querySelector('.days-nav .text-white, .days-nav .font-bold, .days-nav .active-nav-item');
    const activeNav = activeNavItem ? activeNavItem.innerText.toLowerCase() : '7 days';

    if (activeNav === 'today') {
        await renderHourlyView(false);
    } else if (activeNav === 'tomorrow') {
        await renderHourlyView(true);
    } else {
        await initWeather();
    }

    renderSidebarFromCache();
}

// Fetches weather for all saved locations up front so the sidebar can render immediately.
async function preloadSidebarData() {
    try {
        let citiesToLoad = JSON.parse(localStorage.getItem('savedLocations')) || [];
        if (citiesToLoad.length === 0) {
            savedLocationsCache = [];
            renderSidebarFromCache();
            return;
        }

        const weatherPromises = citiesToLoad.map(city =>
            fetchWithNotice(`${FIREBASE_FUNCTION_URL}?lat=${city.lat}&lon=${city.lng}`)
                .then(res => res.json())
        );

        const results = await Promise.all(weatherPromises);
        savedLocationsCache = results.filter(data => data && data.main && data.name);

        console.log("Załadowano cache sidebaru:", savedLocationsCache);
        renderSidebarFromCache();
    } catch (error) {
        console.error("Błąd ładowania sidebaru:", error);
    }
}

preloadSidebarData();

// Loads the static city list used for search fallback/autocomplete.
async function loadCities() {
    try {
        const response = await fetch('js/cities.json');
        allCities = await response.json();
    } catch (error) {
        console.error("Błąd ładowania miast:", error);
    }
}
loadCities();


// Queries Google Places autocomplete for the typed city search and renders the results.
async function handleSearch(e) {
    const inputElement = e?.target || searchInput;
    if (!inputElement) return;

    const query = inputElement.value.trim();

    if (query.length < 2) {
        showInitialResults(e);
        return;
    }

    if (!window.fetchCityPredictions || !window.googlePlaces) {
        console.error("Google Maps API nie zostało jeszcze załadowane.");
        return;
    }
    if (!geocoder && window.geocoder) {
        geocoder = window.geocoder;
    }

    window.fetchCityPredictions(query).then((predictions) => {
        // Ignore stale responses: the user has already typed something else
        if (inputElement.value.trim() !== query) return;
        if (!predictions || predictions.length === 0) {
            if (resultsContainer) resultsContainer.classList.add('hidden');
            return;
        }
        renderGoogleResults(predictions);
    }).catch((err) => {
        console.error("Google Places autocomplete error:", err);
        if (resultsContainer) resultsContainer.classList.add('hidden');
    });
}

// Checks whether a given place ID is already among the user's saved locations.
function isCitySaved(cityId) {
    return savedLocations.some(s => String(s.id) === String(cityId));
}

// Renders a list of search predictions or recent searches, each with a save/star toggle.
function renderGoogleResults(predictions, isHistory = false) {
    resultsContainer.innerHTML = '';

    if (!predictions || predictions.length === 0) {
        resultsContainer.classList.add('hidden');
        return;
    }

    resultsContainer.classList.remove('hidden');

    if (isHistory) {
        const header = document.createElement('div');
        header.className = "px-6 py-2 text-[10px] font-bold text-[var(--text-light)] opacity-70 uppercase tracking-widest border-b border-[color:color-mix(in_srgb,var(--text-light)_10%,transparent)]";
        header.innerText = "Ostatnio wyszukiwane";
        resultsContainer.appendChild(header);
    }

    predictions.forEach(prediction => {
        const cityName = isHistory ? prediction.name : prediction.structured_formatting.main_text;
        const description = isHistory ? "Zapisana lokalizacja" : prediction.description;
        const placeId = isHistory ? prediction.id : prediction.place_id;

        const isSaved = isCitySaved(placeId);

        const div = document.createElement('div');
        div.className = "flex items-center justify-between px-6 py-3 hover:bg-white/5 light:hover:bg-black/5 cursor-pointer transition-colors group/item border-b border-[color:color-mix(in_srgb,var(--text-light)_5%,transparent)] text-[var(--text-primary)]";

        div.innerHTML = `
            <div class="flex flex-col select-none flex-grow js-clickable-area">
                <span class="font-medium text-[var(--text-primary)]">${escapeHtml(cityName)}</span>
                <span class="text-[var(--text-light)] opacity-80 text-xs">${escapeHtml(description)}</span>
            </div>
            <button class="star-btn p-2">
                <svg class="w-5 h-5 ${isSaved ? 'fill-yellow-400 text-yellow-400' : 'text-[var(--text-light)] hover:text-[var(--text-primary)]'} transition-colors" viewBox="0 0 24 24">
                    <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>
                </svg>
            </button>
        `;

        div.querySelector('.js-clickable-area').addEventListener('click', () => {
            if (isHistory) {
                selectCity(prediction.lat, prediction.lng, prediction.name, prediction.id);
            } else {
                geocoder.geocode({ placeId: placeId }, (results, status) => {
                    if (status === "OK" && results[0]) {
                        const loc = results[0].geometry.location;
                        selectCity(loc.lat(), loc.lng(), cityName, placeId);
                    }
                });
            }
        });
        div.querySelector('.star-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            if (isHistory) {
                toggleSaveCity(prediction);
            } else {
                geocoder.geocode({ placeId: placeId }, (results, status) => {
                    if (status === "OK") {
                        const cityObj = {
                            name: cityName,
                            id: placeId,
                            lat: results[0].geometry.location.lat(),
                            lng: results[0].geometry.location.lng()
                        };
                        toggleSaveCity(cityObj);
                    }
                });
            }
        });

        resultsContainer.appendChild(div);
    });
}

// Switches the active location to the chosen city and refreshes all weather views for it.
async function selectCity(lat, lng, name, id) {

    LAT = parseFloat(lat);
    LON = parseFloat(lng);
    window.LAT = LAT;
    window.LON = LON;
    saveActiveLocation(LAT, LON, name);

    await updateLocationName(LAT, LON);

    const recentCity = { name, lat, lng, id };
    lastSearches = lastSearches.filter(c => c.id !== id);
    lastSearches.unshift(recentCity);
    lastSearches = lastSearches.slice(0, 10);

    localStorage.setItem('lastSearches', JSON.stringify(lastSearches));

    await syncWithFirebase();

    if (searchInput) searchInput.value = '';
    if (resultsContainer) resultsContainer.classList.add('hidden');

    const menuToggle = document.querySelector('#menu-toggle');
    if (menuToggle && menuToggle.checked) {
        menuToggle.checked = false;
        toggleSidebar();
    }

    weatherCache = null;
    window.weatherCache = null;
    aqiCache = null;
    hourlyCache = null;
    if (currentView === 'next 7 days') {
        await initWeather();
    } else {
        await updateActiveView();
    }

    if (typeof window.updateWeatherChart === 'function') {
        await window.updateWeatherChart();
    }
}

// Adds or removes a city from the signed-in user's saved locations list.
async function toggleSaveCity(city) {
    if (!auth.currentUser) {
        alert("Sign in to add a city to your favorites!");
        return;
    }

    let saved = JSON.parse(localStorage.getItem('savedLocations')) || [];
    const index = saved.findIndex(s => String(s.id) === String(city.id));

    if (index > -1) {
        saved.splice(index, 1);
    } else {
        saved.push({
            id: city.id,
            name: city.name,
            lat: city.lat,
            lng: city.lng
        });
    }

    localStorage.setItem('savedLocations', JSON.stringify(saved));
    savedLocations = saved;

    await syncWithFirebase();
    refreshSavedLocationsWeather();

    if (searchInput.value.length > 0) {
        handleSearch();
    } else {
        showInitialResults();
    }
}

// Refetches weather for every saved location and re-renders the sidebar.
async function refreshSavedLocationsWeather() {
    try {
        if (!savedLocations || savedLocations.length === 0) return;

        const weatherPromises = savedLocations.map(city =>
            fetchWithNotice(`${FIREBASE_FUNCTION_URL}?lat=${city.lat}&lon=${city.lng}`)
                .then(res => {
                    if (!res.ok) throw new Error('Błąd sieci podczas odpytywania Cloud Functions');
                    return res.json();
                })
        );

        savedLocationsCache = await Promise.all(weatherPromises);
        renderSidebarFromCache();
    } catch (error) {
        console.error("Błąd odświeżania pogody w sidebarze:", error);
    }
}

// Shows recent searches when the search input is focused/empty.
function showInitialResults(e) {
    const inputElement = e?.target || searchInput;
    if (!inputElement) return;

    if (inputElement.value.length === 0 && lastSearches.length > 0) {
        renderGoogleResults(lastSearches, true);
    } else if (inputElement.value.length === 0) {
        if (resultsContainer) resultsContainer.classList.add('hidden');
    }
}

// Common country abbreviations used to keep the header location label short.
const COUNTRY_ABBREVIATIONS = {
    'united states of america': 'USA',
    'united states': 'USA',
    'united kingdom': 'UK',
    'united arab emirates': 'UAE',
    'russian federation': 'Russia',
    'czech republic': 'Czechia',
    'south korea': 'S. Korea',
    'north korea': 'N. Korea',
    'democratic republic of the congo': 'DR Congo',
    'bosnia and herzegovina': 'Bosnia & Herz.',
    'saudi arabia': 'Saudi Arabia'
};

// Returns a short form of a country name (known abbreviation, otherwise initials for long multi-word names).
function shortenCountry(country) {
    if (!country) return '';
    const clean = String(country).replace(/\s*\(.*?\)\s*/g, ' ').trim();
    const known = COUNTRY_ABBREVIATIONS[clean.toLowerCase()];
    if (known) return known;
    if (clean.length > 16 && clean.includes(' ')) {
        return clean.split(/\s+/)
            .filter(w => !['of', 'the', 'and'].includes(w.toLowerCase()))
            .map(w => w[0].toUpperCase())
            .join('');
    }
    return clean;
}

// Pans the map to the active location; queues the request if the map is not ready yet.
function syncMapToLocation(lat, lon) {
    lat = Number(lat);
    lon = Number(lon);
    if (isNaN(lat) || isNaN(lon)) return;

    const last = window.__lastMapTarget;
    if (last && Math.abs(last.lat - lat) < 0.001 && Math.abs(last.lon - lon) < 0.001) return;
    window.__lastMapTarget = { lat, lon };

    if (typeof window.moveMapToLocation === 'function') {
        window.moveMapToLocation(lat, lon);
    } else {
        window.__pendingMapLocation = { lat, lon };
    }
}

// Reverse-geocodes coordinates to a city/country name, trying BigDataCloud then Nominatim as fallback.
async function updateLocationName(lat, lon) {
    const citySpan = document.getElementById('city-name');
    const countrySpan = document.getElementById('country-name');
    const mobileCitySpan = document.getElementById('m-city-name');

    if (!citySpan || !countrySpan) {
        console.warn("⚠️ [SkyCast UI] Brak elementów 'city-name' lub 'country-name' w drzewie DOM.");
        return;
    }

    console.log(`🔍 [Geo Engine] Rozpoczynam dekodowanie punktu: [${lat}, ${lon}]`);
    syncMapToLocation(lat, lon);

    const applyLocationUI = (city, country) => {
        window.currentLocationName = city;

        citySpan.innerText = city + ", ";
        countrySpan.innerText = shortenCountry(country);

        if (mobileCitySpan) {
            mobileCitySpan.innerText = city;
        }
    };

    try {
        const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;
        const response = await fetch(bdcUrl);

        if (response.ok) {
            const data = await response.json();

            let city = data.city || data.locality;

            if ((!city || city.toLowerCase() === 'polska' || city.toLowerCase() === 'poland') && data.localityInfo && data.localityInfo.informative) {
                const subLocality = data.localityInfo.informative.find(item =>
                    item.order <= 4 && item.name && !/województwo|voivodeship/i.test(item.name)
                );
                if (subLocality) city = subLocality.name;
            }

            const country = data.countryName || "Poland";

            if (city && city.toLowerCase() !== 'polska' && city.toLowerCase() !== 'poland') {
                applyLocationUI(city, country);
                console.log(`✅ [Geo BigDataCloud] Ustalono lokalizację: ${city}, ${country}`);
                return;
            }
        }
    } catch (err) {
        console.warn("⚠️ [Geo Pipeline] Strategia 1 (BigDataCloud) zawiodła, przełączam na Nominatim:", err);
    }

    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1&accept-language=en`);
        const data = await response.json();

        if (data && data.address) {
            const addr = data.address;

            const city = addr.city || addr.town || addr.village || addr.municipality || addr.suburb || addr.county || addr.state || "Nieznana lokalizacja";
            const country = addr.country || "Polska";

            applyLocationUI(city, country);
            console.log(`✅ [Geo Nominatim] Ustalono lokalizację: ${city}, ${country}`);
        } else {
            throw new Error("Brak prawidłowego węzła adresowego w strukturze OSM");
        }
    } catch (error) {
        console.error("❌ [Geo Critical] Wszystkie zewnętrzne bazy geokodowania zawiodły:", error);

        const fallbackLabel = `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
        applyLocationUI(fallbackLabel, "");
    }
}

// Re-requests the device's precise GPS location and refreshes the view around it.
window.forceGPS = async function () {
    const icon = document.querySelector('.ph-crosshair');
    if (icon) icon.classList.add('animate-spin');
    try {
        console.log("Wymuszanie lokalizacji przez API przeglądarki...");
        const coords = await getUserLocation();
        LAT = coords.lat;
        LON = coords.lon;
        saveActiveLocation(LAT, LON, window.currentLocationName || null);
        weatherCache = null;
        window.weatherCache = null;
        aqiCache = null;
        await updateLocationName(LAT, LON);
        await updateActiveView();

        console.log("Lokalizacja zaktualizowana pomyślnie.");
    } catch (error) {
        console.error("Błąd GPS:", error);
        alert("Nie udało się pobrać dokładnej lokalizacji. Upewnij się, że zezwoliłeś na dostęp do GPS w przeglądarce.");
    } finally {
        if (icon) icon.classList.remove('animate-spin');
    }
};

const GLOBAL_METROPOLISES = [
    { name: "Tokio", countryCode: "JP", lat: 35.6895, lon: 139.6917, desc: "Japonia" },
    { name: "Delhi", countryCode: "IN", lat: 28.6139, lon: 77.2090, desc: "Indie" },
    { name: "Szanghaj", countryCode: "CN", lat: 31.2304, lon: 121.4737, desc: "Chiny" },
    { name: "São Paulo", countryCode: "BR", lat: -23.5505, lon: -46.6333, desc: "Brazylia" },
    { name: "Meksyk", countryCode: "MX", lat: 19.4326, lon: -99.1332, desc: "Meksyk" },
    { name: "Kair", countryCode: "EG", lat: 30.0444, lon: 31.2357, desc: "Egipt" },
    { name: "Bombaj", countryCode: "IN", lat: 19.0760, lon: 72.8777, desc: "Indie" },
    { name: "Pekin", countryCode: "CN", lat: 39.9042, lon: 116.4074, desc: "Chiny" },
    { name: "Dhaka", countryCode: "BD", lat: 23.8103, lon: 90.4125, desc: "Bangladesz" },
    { name: "Osaka", countryCode: "JP", lat: 34.6937, lon: 135.5023, desc: "Japonia" },
    { name: "Nowy Jork", countryCode: "US", lat: 40.7128, lon: -74.0060, desc: "USA" },
    { name: "Karaczi", countryCode: "PK", lat: 24.8607, lon: 67.0011, desc: "Pakistan" },
    { name: "Buenos Aires", countryCode: "AR", lat: -34.6037, lon: -58.3816, desc: "Argentyna" },
    { name: "Chongqing", countryCode: "CN", lat: 29.5630, lon: 106.5516, desc: "Chiny" },
    { name: "Stambuł", countryCode: "TR", lat: 41.0082, lon: 28.9784, desc: "Turcja" }
];

// Maps a free-text weather condition string (from the GCP/OpenWeather service) to a Lottie icon key.
function mapGcpWeatherToLottie(condition, isDay = 1) {
    if (!condition) {
        console.log("mapGcpWeatherToLottie: Brak condition! Zwracam domyślną ikonę.");
        return isDay ? 'sunny' : 'clearNight';
    }

    console.log(`Otrzymany stan pogody z GCP (OpenWeather): ${condition} | Pora doby: ${isDay ? 'Dzień' : 'Noc'}`);

    const cond = String(condition).toLowerCase().trim();

    if (cond.includes('clear') || cond.includes('sunny')) {
        return isDay ? 'sunny' : 'clearNight';
    }

    if (cond.includes('clouds') || cond.includes('cloudy') || cond.includes('overcast')) {
        return isDay ? 'partlyCloudyDay' : 'cloudyNight';
    }

    if (cond.includes('rain') || cond.includes('drizzle')) {
        if (isDay && (cond.includes('light') || cond.includes('patchy'))) {
            return 'sunRain';
        }
        return isDay ? 'rainy' : 'rainNight';
    }

    if (cond.includes('thunderstorm') || cond.includes('storm')) {
        return 'storm';
    }

    if (cond.includes('snow')) {
        return 'snow';
    }

    if (cond.includes('mist') || cond.includes('smoke') || cond.includes('haze') || cond.includes('dust') || cond.includes('fog')) {
        return isDay ? 'fogSun' : 'fog';
    }

    // if nothing over isn't working choose between sunny if it's day otherwise pick clearNight
    return isDay ? 'sunny' : 'clearNight';
}

// Fetches and renders current weather for the fixed list of global metropolises shown on the globe view.
async function initGlobalCitiesWeather() {
    const contentContainer = document.querySelector('.js-scroll-content');
    if (!contentContainer) return;

    try {
        const weatherPromises = GLOBAL_METROPOLISES.map(city => {
            const url = `${FIREBASE_FUNCTION_URL}/getGoogleWeather?lat=${city.lat}&lon=${city.lon}`;
            return fetchWithNotice(url)
                .then(res => {
                    if (!res.ok) throw new Error(`Błąd serwera: ${res.status}`);
                    return res.json();
                });
        });

        const results = await Promise.all(weatherPromises);

        const spacer = contentContainer.querySelector('.h-40');
        contentContainer.innerHTML = '';

        results.forEach((data, index) => {
            if (!data) return;

            const cityConfig = GLOBAL_METROPOLISES[index];
            const rawTemp = data.temperature !== undefined ? data.temperature : 22;
            const conditionText = data.conditionCode || "Clear";
            const isDayValue = data.isDay !== undefined ? data.isDay : 1;
            const iconKey = mapGcpWeatherToLottie(conditionText, isDayValue);

            let lottieSrc = weatherIcons[iconKey] || weatherIcons['sunny'];

            const temperature = typeof convertTemp === 'function' ? convertTemp(rawTemp) : Math.round(rawTemp);
            const cityCardHTML = `
                <div class="js-scroll-list-item city bg-[var(--card-bg)] w-full p-6 rounded-[2rem] flex justify-between items-center text-[var(--text-primary)] cursor-pointer hover:bg-[var(--card-hover)] transition-colors"
                    data-sc-action="global-city" data-lat="${cityConfig.lat}" data-lon="${cityConfig.lon}" data-city="${escapeDataAttr(cityConfig.name)}" data-country="${escapeDataAttr(cityConfig.desc)}">

                    <div class="city-data flex flex-col gap-1">
                        <span class="text-[var(--text-light)] opacity-70 text-sm font-medium uppercase tracking-wider">${cityConfig.countryCode}</span>
                        <span class="text-2xl font-bold tracking-tight">${cityConfig.name}</span>
                        <span class="text-[var(--text-light)] text-sm mt-2 capitalize">${conditionText}</span>
                    </div>

                    <div class="weather-info flex flex-col items-end">
                        <div class="weather-icon w-16 h-16">
                            <dotlottie-wc
                                src="${lottieSrc}"
                                style="width: 100%; height: 100%" autoplay loop>
                            </dotlottie-wc>
                        </div>
                        <span class="text-3xl font-bold mt-2 font-['KardustCustom']">${temperature}°</span>
                    </div>
                </div>
            `;
            contentContainer.insertAdjacentHTML('beforeend', cityCardHTML);
        });

        if (spacer) contentContainer.appendChild(spacer);

        setTimeout(() => {
            if (typeof window.refreshScrollAnimation === 'function') {
                window.refreshScrollAnimation();
            }
        }, 50);

    } catch (error) {
        console.error("Błąd podczas pobierania pogody:", error);
    }
}

// Switches the active location when a city is clicked on the global cities view.
window.handleGlobalCityClick = async function (lat, lon, cityName, countryName) {
    window.LAT = lat;
    window.LON = lon;
    LAT = lat;
    LON = lon;
    saveActiveLocation(lat, lon, cityName);

    weatherCache = null;
    window.weatherCache = null;
    aqiCache = null;

    const citySpan = document.getElementById('city-name');
    const countrySpan = document.getElementById('country-name');
    if (citySpan) citySpan.innerHTML = `${escapeHtml(cityName)},&ensp;`;
    if (countrySpan) countrySpan.textContent = shortenCountry(countryName);

    if (typeof updateActiveView === 'function') {
        await updateActiveView();
    }

    if (typeof window.updateWeatherChart === 'function') {
        await window.updateWeatherChart();
    }

};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGlobalCitiesWeather);
} else {
    initGlobalCitiesWeather();
}

// Logs a formatted today/tomorrow weather summary plus a random trivia fact to the console.
async function displaySkyCastNotifications(today, tomorrow) {
    let randomTrivia = "Nie udało się załadować ciekawostki z API.";

    try {
        const triviaResponse = await fetch("https://uselessfacts.jsph.pl/api/v2/facts/random?language=en");
        if (triviaResponse.ok) {
            const triviaData = await triviaResponse.json();
            randomTrivia = triviaData.text;
        }
    } catch (err) {
        randomTrivia = "Czy wiesz, że kropla deszczu spada z prędkością około 22-30 km/h?";
    }

    const isLightTheme = document.body.classList.contains('light-theme');
    const consoleTextPrimary = isLightTheme ? "color: #1f2937;" : "color: #ffffff;";

    console.group("%c🔔 [SkyCast] Bieżące Powiadomienia z API", "color: #bde0fe; font-size: 14px; font-weight: bold; padding: 4px;");

    console.log(
        `%c☀️ PROGNOZA NA DZISIAJ:\n` +
        `• Temperatura: ${today.temp}°C (Odczuwalna: ${today.feel}°C)\n` +
        `• Wiatr: ${today.wind}\n` +
        `• Wilgotność: ${today.humidity}\n` +
        `• Ciśnienie: ${today.pressure}`,
        "color: #00adef; font-weight: 500;"
    );

    console.log(
        `%c🌙 PROGNOZA NA JUTRO:\n` +
        `• Temperatura: ${tomorrow.temp}°C (Odczuwalna: ${tomorrow.feel}°C)\n` +
        `• Wiatr: ${tomorrow.wind}\n` +
        `• Wilgotność: ${tomorrow.humidity}\n` +
        `• Ciśnienie: ${tomorrow.pressure}`,
        "color: #a78bfa; font-weight: 500;"
    );

    console.log(
        `%c💡 CIEKAWOSTKA ZE ŚWIATA (Z API):\n%c${randomTrivia}`,
        "color: #eab308; font-weight: bold;",
        `${consoleTextPrimary} font-style: italic;`
    );

    console.groupEnd();
}

// Sets a Lottie player to a given frame, falling back to whichever control method it actually supports.
function safeSetFrame(player, frame) {
    if (!player) return;
    if (typeof player.setFrame === 'function') {
        player.setFrame(frame);
    }
    else if (typeof player.goToAndStop === 'function') {
        player.goToAndStop(frame, true);
    }
    else if (typeof player.pause === 'function') {
        player.pause();
    }
}

window.selectCity = selectCity;
window.toggleSaveCity = toggleSaveCity;
window.removeCity = removeCity;
window.setUnit = setUnit;

let firestoreSaveTimeout = null;
let hoverTimeout = null;
let closeTimeout = null;
let cachedSubscriptions = [];
const activeFetches = new Set();

const availableServices = [
    { id: "spacex_launch", name: "SpaceX Launch Control", label: "Aerospace" },
    { id: "nasa_deep_space", name: "NASA Deep Space", label: "Aerospace" },
    { id: "cosmic_physics", name: "Cosmic Physics & Math", label: "Aerospace" },
    { id: "usgs_seismology", name: "USGS Global Seismology", label: "Geology" },
    { id: "apple_ecosystem", name: "Apple Ecosystem", label: "Tech Trends" },
    { id: "samsung_galaxy", name: "Samsung Galaxy Insights", label: "Tech Trends" },
    { id: "botanical_intel", name: "Botanical Intelligence", label: "Biosphere" },
    { id: "fauna_telemetry", name: "Fauna Telemetry", label: "Biosphere" }
];

// Returns the user's currently cached notification-service subscriptions.
function getActiveUserSubscriptions() {
    return cachedSubscriptions;
}

let lastProcessedSubscriptions = [];

// Compares two subscription lists for equality regardless of item shape or order.
function areSubscriptionsEqual(arr1, arr2) {
    if (arr1.length !== arr2.length) return false;

    const serialize = (item) => {
        if (typeof item === 'object' && item !== null) {
            return item.serviceId || item.id || item.service || JSON.stringify(item);
        }
        return String(item);
    };

    const set1 = new Set(arr1.map(serialize));
    const set2 = new Set(arr2.map(serialize));

    if (set1.size !== set2.size) return false;
    for (let item of set1) {
        if (!set2.has(item)) return false;
    }
    return true;
}

// Subscribes to the user's Firestore document and rebuilds the services panel whenever
// their subscription list actually changes.
function initSubscriptionsListener(userId, onFirstLoadCallback) {
    let isFirstLoad = true;
    return onSnapshot(doc(db, "users", userId), (snapshot) => {
        if (!snapshot.exists()) return;

        const data = snapshot.data();
        const rawServices = data.subscribedServices || [];

        const newSubscriptions = rawServices.map(item => {
            if (typeof item === 'object' && item !== null) {
                return item.serviceId || item.id || item.service;
            }
            return String(item);
        }).filter(Boolean);

        if (areSubscriptionsEqual(lastProcessedSubscriptions, newSubscriptions)) {
            return;
        }

        lastProcessedSubscriptions = [...newSubscriptions];
        cachedSubscriptions = [...newSubscriptions];
        if (typeof buildPanelUI === "function") {
            buildPanelUI(newSubscriptions);
        }

        if (isFirstLoad && typeof onFirstLoadCallback === "function") {
            isFirstLoad = false;
            onFirstLoadCallback();
        }
    });
}

// Fetches a notification feed's latest item, using a local rotation cache for the
// biosphere feeds and a timeout-guarded request to the Cloud Function otherwise.
async function fetchServiceNotification(serviceId) {
    if (activeFetches.has(serviceId)) {
        return null;
    }

    const validServices = [
        "spacex_launch",
        "nasa_deep_space",
        "usgs_seismology",
        "cosmic_physics",
        "apple_ecosystem",
        "samsung_galaxy",
        "botanical_intel",
        "fauna_telemetry"
    ];

    if (!validServices.includes(serviceId)) {
        return null;
    }

    const isBotanical = serviceId === "botanical_intel";
    const isFauna = serviceId === "fauna_telemetry";

    if (isBotanical || isFauna) {
        const cacheKey = isBotanical ? "skycast_botanical_cache" : "skycast_fauna_cache";
        const consoleEmoji = isBotanical ? "🌿" : "🐾";
        const consoleLabel = isBotanical ? "Botanical Intelligence" : "Fauna Telemetry";
        const logColor = isBotanical ? 'color: #10b981; font-weight: bold;' : 'color: #34d399; font-weight: bold;';

        const localCacheRaw = localStorage.getItem(cacheKey);
        const now = Date.now();

        const ROTATION_TIME = 5 * 60 * 1000;
        const UPSTREAM_INTERVAL = 10 * 60 * 1000;

        if (localCacheRaw) {
            try {
                const cache = JSON.parse(localCacheRaw);
                const pool = isBotanical ? cache.botanical_pool : cache.fauna_pool;

                if (cache.current_active_item && now < cache.active_item_expiry && now - cache.last_upstream_fetch < UPSTREAM_INTERVAL) {
                    console.log(`%c${consoleEmoji} [SkyCast ${consoleLabel} Cache] Element aktywny jest zamrożony. Pomijam losowanie i strzał (F5 safe).`, logColor);
                    console.log(`%c📌 Aktualnie wyświetlany obiekt z pamięci podręcznej:`, isBotanical ? 'color: #10b981;' : 'color: #34d399;');
                    console.dir(cache.current_active_item);
                    return cache.current_active_item;
                }

                if (pool && pool.length > 0 && now - cache.last_upstream_fetch < UPSTREAM_INTERVAL) {
                    console.log(`%c${consoleEmoji} [SkyCast ${consoleLabel} Cache] Czas ekspozycji minął. Losuję nową pozycję z lokalnej puli bez odpytywania chmury...`, isBotanical ? 'color: #10b981;' : 'color: #34d399;');

                    const randomIndex = Math.floor(Math.random() * pool.length);
                    const newActiveItem = pool[randomIndex];

                    cache.current_active_item = newActiveItem;
                    cache.active_item_expiry = now + ROTATION_TIME;

                    localStorage.setItem(cacheKey, JSON.stringify(cache));
                    console.log(`🎯 Nowy aktywny element: "${newActiveItem.title}"`);
                    return newActiveItem;
                }

                console.log(`%c${consoleEmoji} [SkyCast ${consoleLabel} Cache] Dane w cache wygasły. Wymuszone odpytanie chmury...`, 'color: #f59e0b;');
            } catch (e) {
                console.warn(`⚠️ Błąd parsowania cache ${serviceId}, wymuszam świeży pobór:`, e.message);
            }
        }
    }

    activeFetches.add(serviceId);
    console.log(`🚀 [SkyCast Engine] fetchServiceNotification wywołane dla serwisu: ${serviceId}`);

    const TIMEOUT_MS = 10000;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

    const fetchOptions = {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: controller.signal
    };

    try {
        console.log(`Base URL handshake check dla: ${serviceId}...`);

        const isLocalhost = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
        const useEmulator = isLocalhost && new URLSearchParams(window.location.search).has('emulator');
        const baseUrl = useEmulator
            ? "http://127.0.0.1:5002/weather-app-6874d/us-central1/fetchExternalService"
            : NOTIFICATION_FUNCTION_URL;

        const needsCoords = serviceId === "botanical_intel" || serviceId === "fauna_telemetry";
        const coordsSuffix = needsCoords ? `&lat=${window.LAT}&lon=${window.LON}` : "";
        const targetUrl = `${baseUrl}?serviceId=${serviceId}${coordsSuffix}`;
        console.log(`🔗 [SkyCast Gateway Outbound] Strzał pod adres: ${targetUrl}`);

        const response = await fetch(targetUrl, fetchOptions);
        clearTimeout(timeoutId);
        console.log(`📥 [SkyCast HTTP Response] Status odpowiedzi upstream dla [${serviceId}]: ${response.status}`);

        if (!response.ok) {
            throw new Error(`Firebase Function HTTP Error: ${response.status}`);
        }

        const envelope = await response.json();

        if (envelope.success) {
            const payload = envelope.data;

            switch (serviceId) {
                case "botanical_intel":
                case "fauna_telemetry":
                    if (payload && Array.isArray(payload)) {
                        const isBot = serviceId === "botanical_intel";
                        const cEmoji = isBot ? "🌿" : "🐾";
                        const cTitle = isBot ? "Botanical Intelligence" : "Fauna Telemetry";
                        const cKey = isBot ? "skycast_botanical_cache" : "skycast_fauna_cache";
                        const cColor = isBot ? 'color: #10b981; font-weight: bold;' : 'color: #34d399; font-weight: bold;';

                        console.log(`%c${cEmoji} [SkyCast Biosphere Engine] Odebrano świeżą pulę ${cTitle}!`, cColor);
                        console.log(`📥 Pobrano ${payload.length} zunifikowanych obiektów (RSS + Real-time Indicators).`);

                        const now = Date.now();
                        const localCacheRaw = localStorage.getItem(cKey);

                        let currentActiveItem = null;
                        let activeItemExpiry = now + (5 * 60 * 1000);

                        if (localCacheRaw) {
                            try {
                                const oldCache = JSON.parse(localCacheRaw);
                                if (oldCache.current_active_item && now < oldCache.active_item_expiry) {
                                    currentActiveItem = oldCache.current_active_item;
                                    activeItemExpiry = oldCache.active_item_expiry;
                                    console.log(`💾 Zachowuję aktualnie wyświetlany element biosfery do końca jego cyklu ważności.`);
                                }
                            } catch (_) { }
                        }

                        if (!currentActiveItem) {
                            const randomIndex = Math.floor(Math.random() * payload.length);
                            currentActiveItem = payload[randomIndex];
                        }

                        console.log(`%c🎯 [Aktywny Strumień -> ${cTitle}]`, 'color: #06b6d4; font-weight: bold;');
                        console.log(`%c📌 Tytuł: %c${currentActiveItem.title}`, 'color: #f59e0b; font-weight: bold;', 'color: var(--text-primary);');
                        console.log(`%c📊 Dane / Treść: %c${currentActiveItem.value}`, 'color: #f59e0b; font-weight: bold;', 'color: var(--text-secondary);');
                        console.log(`%c🕒 Znacznik czasu: %c${currentActiveItem.timestamp || 'N/A'} (Źródło: ${currentActiveItem.sourceName})`, 'color: #94a3b8;', 'color: #94a3b8; font-style: italic;');
                        console.log(`%c────────────────────────────────────────────────────────────`, 'color: #475569;');

                        const newCacheStructure = {
                            last_upstream_fetch: now,
                            current_active_item: currentActiveItem,
                            active_item_expiry: activeItemExpiry
                        };

                        if (isBot) {
                            newCacheStructure.botanical_pool = payload;
                        } else {
                            newCacheStructure.fauna_pool = payload;
                        }

                        localStorage.setItem(cKey, JSON.stringify(newCacheStructure));
                        return currentActiveItem;
                    }
                    break;

                case "apple_ecosystem":
                    if (payload && Array.isArray(payload)) {
                        console.log(`%c🍏 [SkyCast Apple Engine] Zsynchronizowano agregator newsów Apple!`, 'color: #a3a3a3; font-weight: bold;');
                        console.log(`📥 Pobrano ${payload.length} najnowszych wpisów (MacRumors & 9to5Mac).`);
                    }
                    break;
                case "samsung_galaxy":
                    if (payload && Array.isArray(payload)) {
                        console.log(`%c📱 [SkyCast Samsung Engine] Zsynchronizowano strumień Galaxy Insights!`, 'color: #3b82f6; font-weight: bold;');
                        console.log(`📥 Pobrano ${payload.length} najnowszych wpisów (SamMobile & Samsung Newsroom).`);
                    }
                    break;
                case "spacex_launch":
                    if (payload) {
                        console.log(`🚀 SpaceX Mission: ${payload.name || 'Unknown'} (Flight: ${payload.flight_number || 'N/A'})`);
                    }
                    break;
                case "nasa_deep_space":
                    if (payload) {
                        console.log(`%c🌌 [SkyCast Handshake] Połączenie z NASA APOD zestawione pomyślnie!`, 'color: #00e5ff; font-weight: bold;');
                        console.log(`📌 Tytuł: "${payload.title || 'Brak tytułu'}"`);
                    }
                    break;
                case "usgs_seismology":
                    if (payload) {
                        console.log(`🌍 Seismic Alert: ${payload.place || 'Unknown'} | Mag: ${payload.mag || 'N/A'}`);
                    }
                    break;
                case "cosmic_physics":
                    if (payload) {
                        console.log(`%c⚛️ [SkyCast Cosmic Engine] Odebrano nowy pakiet fizyki kwantowej!`, 'color: #bb86fc; font-weight: bold;');
                        console.log(`📌 Teoria: "${payload.theorem || 'Nieznane zagadnienie'}"`);
                    }
                    break;
            }

            return payload;
        } else {
            throw new Error(envelope.error || "Nieznany błąd wewnętrzny chmury");
        }

    } catch (error) {
        clearTimeout(timeoutId);
        if (error.name === 'AbortError') {
            console.error(`⏱️ [SkyCast Timeout] Żądanie dla "${serviceId}" przekroczyło limit ${TIMEOUT_MS}ms.`);
        } else {
            console.error(`⚠️ Błąd podczas fetchowania serwisu "${serviceId}":`, error.message);
        }
        return null;
    } finally {
        setTimeout(() => {
            activeFetches.delete(serviceId);
        }, 300);
    }
}

// Refreshes every service the user is subscribed to and forwards new items to the notification system.
async function syncActiveNotificationFeeds() {
    const rawSubscriptions = getActiveUserSubscriptions();
    const currentSubscriptions = rawSubscriptions.map(item => {
        if (typeof item === 'object' && item !== null) {
            return item.serviceId || item.id || item.service;
        }
        return String(item);
    }).filter(Boolean);

    if (currentSubscriptions.length === 0) return;

    let successCount = 0;

    for (const serviceId of currentSubscriptions) {
        try {
            const payload = await fetchServiceNotification(serviceId);
            if (payload) {
                successCount++;
                if (window.skycast && typeof window.skycast.notifyFromService === 'function') {
                    window.skycast.notifyFromService(serviceId, payload);
                }
            }
            await new Promise(resolve => setTimeout(resolve, 200));
        } catch (err) {
            console.error(`⚠️ [SkyCast Sync] Błąd kanału ${serviceId}:`, err.message);
        }
    }

    console.log(`🏁 [SkyCast Sync Engine] Przetworzono kanały: (${successCount}/${currentSubscriptions.length} pomyślnie)`);
}

// Builds the Follow/Following button markup for a notification service based on subscription state.
function getServiceButtonMarkup(serviceId) {
    const activeSubs = getActiveUserSubscriptions();
    const isFollowing = activeSubs.includes(serviceId);

    if (isFollowing) {
        return `<button class="js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-rose-500 text-white shadow-sm" data-service-id="${serviceId}" data-status="following">Following</button>`;
    } else {
        return `<button class="js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-[var(--bg-unit-slider)] text-[var(--text-primary)] border border-[var(--glass-border)]" data-service-id="${serviceId}" data-status="follow">Follow</button>`;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const trigger = document.getElementById('settings-trigger');
    const panel = document.getElementById('advanced-settings-panel');
    const listContainer = document.getElementById('lens-list');
    const scroller = document.getElementById('lens-scroller');

    if (!trigger || !panel || !listContainer || !scroller) return;
    let unsubscribeSubscriptions = null;
    auth.onAuthStateChanged((user) => {
        if (user) {
            if (unsubscribeSubscriptions) {
                unsubscribeSubscriptions();
            }
            unsubscribeSubscriptions = initSubscriptionsListener(user.uid, () => {
                notificationsReady.then(() => syncActiveNotificationFeeds());
            });

            const navigationEntries = performance.getEntriesByType("navigation");
            const isReload = navigationEntries.length > 0 && navigationEntries[0].type === "reload";

            if (!isReload) {
                const userDocRef = doc(db, 'users', user.uid);
                getDoc(userDocRef).then((docSnap) => {
                    if (docSnap.exists() && docSnap.data().preferredUnit) {
                        const fsUnit = docSnap.data().preferredUnit;
                        window.currentUnit = fsUnit;
                        localStorage.setItem('skycast_core_unit', fsUnit);
                        const slider = document.getElementById('unit-slider');
                        if (slider) {
                            updateSliderVisuals(fsUnit, slider, document.getElementById('btn-c'), document.getElementById('btn-f'));
                        }
                    }
                }).catch((err) => {
                    console.error("Błąd preferencji jednostek:", err);
                });
            }
        } else {
            if (unsubscribeSubscriptions) {
                unsubscribeSubscriptions();
                unsubscribeSubscriptions = null;
            }
            cachedSubscriptions = [];
            lastProcessedSubscriptions = [];
            if (typeof buildPanelUI === "function") {
                buildPanelUI([]);
            }
        }
    });

    let cachedUnit = localStorage.getItem('skycast_core_unit') || 'C';
    window.currentUnit = cachedUnit;

    function generateNotificationCenterControls() {
        let servicesHtml = '';
        availableServices.forEach(service => {
            servicesHtml += `
            <div class="flex items-center justify-between w-full py-1.5 border-b border-[var(--glass-border)] last:border-0 gap-3">
                <div class="flex flex-col text-left min-w-0 flex-1">
                    <span class="text-[11px] font-bold text-[var(--text-primary)] truncate">${service.name}</span>
                    <span class="text-[9px] text-[var(--text-light)] opacity-60 uppercase font-black tracking-wider">${service.label}</span>
                </div>
                <div class="flex-shrink-0">
                    ${getServiceButtonMarkup(service.id)}
                </div>
            </div>
        `;
        });

        return `
        <div class="custom-scroll-area w-full max-h-[180px] overflow-y-auto overflow-x-hidden pr-1 space-y-1 flex flex-col justify-start">
            ${servicesHtml}
        </div>
    `;
    }

    const demoData = [
        {
            id: "01",
            title: "Core Station Units",
            label: "System",
            color: "from-blue-500 to-cyan-500",
            action: "toggleTemp",
            get controls() {
                return `
                    <div class="relative flex p-0.5 rounded-[10px] border w-[90px] h-[28px] isolate transition-all duration-300 bg-[var(--bg-unit-container)] border-[var(--glass-border)] mx-auto shrink-0 shadow-inner box-border">
                        <div id="unit-slider" class="absolute top-0.5 left-0.5 h-[24px] w-[41px] rounded-[8px] transition-all duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1)] z-0 bg-[var(--bg-unit-slider)] shadow-[var(--mac-shadow)]"></div>
                        <button id="btn-c" class="relative z-10 flex-1 text-[10px] font-black transition-colors duration-300 text-[var(--text-primary)] focus:outline-none">°C</button>
                        <button id="btn-f" class="relative z-10 flex-1 text-[10px] font-black transition-colors duration-300 text-[var(--text-light)] focus:outline-none">°F</button>
                    </div>
                `;
            }
        },
        {
            id: "02",
            title: "Clear Cache",
            label: "Optimization",
            color: "from-amber-500 to-orange-500",
            action: "flushEngine",
            get controls() { return `<button class="w-auto py-1 px-2.5 rounded-lg text-[11px] font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 active:scale-95 transition-all shadow-sm whitespace-nowrap">Clear Cache</button>`; }
        },
        {
            id: "03",
            title: "Telemetry Report",
            label: "Security",
            color: "from-purple-500 to-indigo-500",
            action: "telemetry",
            get controls() { return `<button class="w-auto py-1 px-2.5 rounded-lg text-[11px] font-bold text-white bg-gradient-to-r from-purple-500 to-indigo-500 active:scale-95 transition-all shadow-sm whitespace-nowrap">Run Diagnostic</button>`; }
        },
        {
            id: "04",
            title: "Autorefresh",
            label: "Network",
            color: "from-emerald-500 to-teal-500",
            action: "refreshScheduler",
            get controls() { return `<button class="w-auto py-1 px-2.5 rounded-lg text-[11px] font-bold text-white bg-gradient-to-r from-emerald-500 to-teal-500 active:scale-95 transition-all shadow-sm whitespace-nowrap">Synchronize</button>`; }
        },
        {
            id: "05",
            title: "Notification Center",
            label: "Communication",
            color: "from-rose-500 to-pink-500",
            action: "notificationsConfig",
            get controls() {
                return generateNotificationCenterControls();
            }
        }
    ];

    const subPanel = document.createElement('div');
    subPanel.id = 'advanced-sub-panel';
    subPanel.className = 'absolute rounded-[1.5rem] opacity-0 pointer-events-none isolate overflow-hidden border transition-colors duration-300 min-w-[140px] max-w-[280px] box-border';
    panel.appendChild(subPanel);

    const subPanelBlurBg = document.createElement('div');
    subPanelBlurBg.className = 'sub-panel-blur-bg absolute inset-0 -z-20 pointer-events-none transition-colors duration-300';
    subPanel.appendChild(subPanelBlurBg);

    const grainOverlay = document.createElement('div');
    grainOverlay.className = 'pixel-grain-overlay absolute inset-0 -z-10 pointer-events-none';
    subPanel.appendChild(grainOverlay);

    const innerContentWrapper = document.createElement('div');
    innerContentWrapper.className = 'sub-panel-inner-content w-full h-full pt-3 pb-4 px-3 flex flex-col justify-start items-center relative z-10 gap-2 box-border';
    subPanel.appendChild(innerContentWrapper);

    function hideSubPanel() {
        subPanel.classList.remove('active');
        gsap.killTweensOf([subPanel, subPanelBlurBg]);
        gsap.to(subPanel, {
            opacity: 0,
            scale: 0.95,
            duration: 0.2,
            onComplete: () => {
                gsap.set(subPanel, { clearProps: "all" });
                subPanel.style.opacity = 0;
                subPanel.style.pointerEvents = 'none';
            }
        });
    }

    function populateSubPanel(item, card) {
        const cardRect = card.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const relativeTop = cardRect.top - panelRect.top;
        const isLightTheme = document.body.classList.contains('light-theme');

        if (isLightTheme) {
            subPanel.style.borderColor = 'rgba(0, 0, 0, 0.08)';
            subPanel.style.boxShadow = '0 20px 40px rgba(0, 0, 0, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.5)';
            subPanelBlurBg.style.backgroundColor = 'rgba(255, 255, 255, 0.7)';
        } else {
            subPanel.style.borderColor = 'var(--glass-border)';
            subPanel.style.boxShadow = '0 24px 50px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.05)';
            subPanelBlurBg.style.backgroundColor = 'rgba(12, 12, 12, 0.8)';
        }

        gsap.killTweensOf([subPanel, subPanelBlurBg, ".notif-item-anim", grainOverlay]);
        subPanel.style.pointerEvents = 'auto';

        innerContentWrapper.innerHTML = `
            <div class="text-center select-none flex-shrink-0 notif-item-anim relative z-10 w-full mb-0.5">
                <p class="text-[9px] font-black uppercase tracking-wider text-[var(--text-light)] opacity-60">${item.id === "05" ? 'API Configuration' : 'Modification'}</p>
                <h5 class="text-xs font-bold text-[var(--text-primary)] mt-0.5 whitespace-normal leading-tight px-1">${item.title}</h5>
            </div>
            <div class="sub-panel-controls-wrapper flex-shrink-0 flex items-center justify-center relative z-20 w-full mt-1">${item.controls}</div>
        `;

        innerContentWrapper.querySelectorAll('.js-follow-btn').forEach(btn => {
            const newBtn = btn.cloneNode(true);
            btn.parentNode.replaceChild(newBtn, btn);

            newBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                e.preventDefault();

                const serviceId = newBtn.getAttribute('data-service-id');
                const status = newBtn.getAttribute('data-status');
                const userId = auth.currentUser?.uid;

                if (!userId) {
                    console.error("❌ [SkyCast Sync] Brak zalogowanego użytkownika.");
                    return;
                }

                let currentSubs = [...getActiveUserSubscriptions()];

                if (status === 'following') {
                    currentSubs = currentSubs.filter(id => id !== serviceId);
                    newBtn.setAttribute('data-status', 'follow');
                    newBtn.innerText = 'Follow';
                    newBtn.className = "js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-[var(--bg-unit-slider)] text-[var(--text-primary)] border border-[var(--glass-border)]";
                    console.log(`❌ [SkyCast Unfollow] Wyrejestrowano: ${serviceId}`);
                } else {
                    if (!currentSubs.includes(serviceId)) {
                        currentSubs.push(serviceId);
                    }
                    newBtn.setAttribute('data-status', 'following');
                    newBtn.innerText = 'Following';
                    newBtn.className = "js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-rose-500 text-white shadow-sm";

                    console.log(`📡 [SkyCast Status Change] Inicjowanie handshake dla nowego kanału: ${serviceId}`);
                    const dataResult = await fetchServiceNotification(serviceId);
                    if (dataResult) {
                        console.log(`%c✓ Pomyślny handshake dla [${serviceId}]`, 'color: #00ff00; font-weight: bold;');
                        if (window.skycast && typeof window.skycast.notifyFromService === 'function') {
                            window.skycast.notifyFromService(serviceId, dataResult);
                        }
                    }
                }

                localStorage.setItem('skycast_user_subscriptions', JSON.stringify(currentSubs));

                try {
                    const userDocRef = doc(db, 'users', userId);
                    await setDoc(userDocRef, {
                        subscribedServices: currentSubs
                    }, { merge: true });

                    console.log("📌 Pomyślnie zsynchronizowano kanały z polem subscribedServices:", currentSubs);
                } catch (fsErr) {
                    console.error("❌ Błąd zapisu subskrypcji do Firestore:", fsErr);
                }
            });
        });

        const scrollArea = innerContentWrapper.querySelector('.custom-scroll-area');
        if (scrollArea) {
            scrollArea.addEventListener('wheel', (e) => { e.stopPropagation(); }, { passive: true });
            scrollArea.addEventListener('touchstart', (e) => { e.stopPropagation(); }, { passive: true });
            scrollArea.addEventListener('touchmove', (e) => { e.stopPropagation(); }, { passive: true });
        }

        if (item.id === "05") {
            subPanel.classList.add('sub-panel-large');
            subPanel.style.width = '260px';
            subPanel.style.top = `${relativeTop - 60}px`;
            subPanel.classList.add('active');

            const tl = gsap.timeline();
            const startContrast = isLightTheme ? "contrast(110%)" : "contrast(160%)";
            const endContrast = isLightTheme ? "contrast(100%)" : "contrast(105%)";

            tl.set(subPanel, { scale: 0.93, opacity: 0 });
            tl.set(subPanelBlurBg, { filter: `blur(40px) ${startContrast}`, opacity: 0 });
            tl.set(grainOverlay, { opacity: isLightTheme ? 0.04 : 0.6, scale: 1.4 });
            tl.set(".notif-item-anim", { opacity: 0, y: 12, rotationX: -10 });

            tl.to(subPanel, { opacity: 1, scale: 1, duration: 0.35, ease: "power3.out" })
                .to(subPanelBlurBg, { opacity: 1, filter: `blur(25px) ${endContrast}`, duration: 0.4, ease: "power2.out" }, "-=0.3")
                .to(grainOverlay, { opacity: isLightTheme ? 0.02 : 0.12, scale: 1, duration: 0.4, ease: "power1.out" }, "-=0.3")
                .to(".notif-item-anim", { opacity: 1, y: 0, rotationX: 0, stagger: 0.04, duration: 0.3, ease: "back.out(1.1)" }, "-=0.25");

        } else {
            subPanel.classList.remove('sub-panel-large');
            subPanel.style.width = '160px';
            subPanel.style.top = `${relativeTop}px`;
            subPanel.classList.add('active');

            gsap.set(subPanel, { scale: 1, opacity: 1 });
            gsap.set(subPanelBlurBg, { filter: "blur(20px)", opacity: 1 });
            gsap.set(grainOverlay, { opacity: 0 });
            gsap.set(".notif-item-anim", { opacity: 1, y: 0, rotationX: 0 });

            if (item.id === "01") {
                setTimeout(() => attachUnitSwitcherLogic(), 16);
            }
        }
    }

    demoData.forEach((item) => {
        const card = document.createElement('div');
        card.className = `list-item-js rounded-2xl p-3 flex items-center gap-3 transition-all duration-150 cursor-pointer relative group`;
        card.setAttribute('data-action', item.action);

        card.innerHTML = `
            <div class="w-9 h-9 rounded-xl bg-gradient-to-tr ${item.color} text-white flex items-center justify-center font-bold text-sm shadow-sm flex-shrink-0 inner-icon">
                ${item.id}
            </div>
            <div class="flex-grow min-w-0 inner-content text-left">
                <h4 class="font-bold text-[var(--text-primary)] text-sm whitespace-normal leading-tight break-words pr-2">${item.title}</h4>
            </div>
            <div class="flex-shrink-0 opacity-30 group-hover:opacity-100 transition-opacity">
                <i class="ph ph-caret-right text-xs text-[var(--text-primary)]"></i>
            </div>
        `;

        card.addEventListener('mouseenter', () => {
            if (item.id === "05") return;
            clearTimeout(hoverTimeout);
            clearTimeout(closeTimeout);
            hoverTimeout = setTimeout(() => { populateSubPanel(item, card); }, 450);
        });

        card.addEventListener('mouseleave', (e) => {
            if (item.id === "05") return;
            clearTimeout(hoverTimeout);
            closeTimeout = setTimeout(() => {
                if (!subPanel.contains(e.relatedTarget) && !card.contains(e.relatedTarget)) {
                    hideSubPanel();
                }
            }, 200);
        });

        card.addEventListener('click', (e) => {
            e.stopPropagation();
            clearTimeout(hoverTimeout);
            clearTimeout(closeTimeout);
            populateSubPanel(item, card);
        });

        listContainer.appendChild(card);
    });

    subPanel.addEventListener('mouseenter', () => { clearTimeout(closeTimeout); });
    subPanel.addEventListener('mouseleave', (e) => {
        closeTimeout = setTimeout(() => {
            if (!panel.contains(e.relatedTarget)) {
                hideSubPanel();
            }
        }, 200);
    });

    function attachUnitSwitcherLogic() {
        const btnC = document.getElementById('btn-c');
        const btnF = document.getElementById('btn-f');
        const slider = document.getElementById('unit-slider');

        if (!btnC || !btnF || !slider) return;

        const currentUnit = window.currentUnit || (localStorage.getItem('skycast_core_unit') || 'C');
        updateSliderVisuals(currentUnit, slider, btnC, btnF);

        function handleUnitChange(targetUnit) {
            window.currentUnit = targetUnit;
            localStorage.setItem('skycast_core_unit', targetUnit);

            if (typeof window.setUnit === 'function') {
                window.setUnit(targetUnit);
            }

            updateSliderVisuals(targetUnit, slider, btnC, btnF);

            clearTimeout(firestoreSaveTimeout);
            firestoreSaveTimeout = setTimeout(async () => {
                console.log(`[Firestore] Syncing preference package: ${targetUnit}`);
                const userId = auth.currentUser?.uid;
                if (userId) {
                    try {
                        await updateDoc(doc(db, 'users', userId), { preferredUnit: targetUnit });
                    } catch (err) {
                        console.error("Błąd zapisu preferencji jednostki:", err);
                    }
                }
            }, 2000);
        }

        btnC.addEventListener('click', (e) => {
            e.stopPropagation();
            if (window.currentUnit !== 'C') handleUnitChange('C');
        });

        btnF.addEventListener('click', (e) => {
            e.stopPropagation();
            if (window.currentUnit !== 'F') handleUnitChange('F');
        });
    }

    function updateSliderVisuals(unit, slider, btnC, btnF) {
        if (!slider || !btnC || !btnF) return;

        if (unit === 'C') {
            slider.style.transform = 'translateX(0px)';
            btnC.style.color = 'var(--text-primary)';
            btnF.style.color = 'var(--text-light)';
            btnC.style.textShadow = document.body.classList.contains('light-theme') ? 'none' : '0 1px 2px rgba(0,0,0,0.2)';
            btnF.style.textShadow = 'none';
        } else {
            slider.style.transform = 'translateX(45px)';
            btnF.style.color = 'var(--text-primary)';
            btnC.style.color = 'var(--text-light)';
            btnF.style.textShadow = document.body.classList.contains('light-theme') ? 'none' : '0 1px 2px rgba(0,0,0,0.2)';
            btnC.style.textShadow = 'none';
        }
    }

    gsap.registerPlugin(ScrollTrigger);

    function initGsapLensParallax() {
        const items = scroller.querySelectorAll('.list-item-js');
        items.forEach((item, index) => {
            const icon = item.querySelector('.inner-icon');
            const content = item.querySelector('.inner-content');
            const triggerId = `trigger-lens-item-${index}`;

            const oldTrigger = ScrollTrigger.getById(triggerId);
            if (oldTrigger) oldTrigger.kill();

            if (item._gsap) {
                gsap.set([item, icon, content], { clearProps: "all" });
            }

            const tl = gsap.timeline({
                scrollTrigger: {
                    id: triggerId,
                    trigger: item,
                    scroller: scroller,
                    start: "top 92%",
                    end: "bottom 8%",
                    scrub: 0.65,
                    invalidateOnRefresh: true
                }
            });

            tl.set(item, { opacity: 0.15, scale: 0.96, y: 12 })
                .set(icon, { y: 6 })
                .set(content, { y: -4 })
                .to(item, { opacity: 1, scale: 1, y: 0, duration: 0.35, ease: "power1.out" }, 0)
                .to(icon, { y: 0, duration: 0.35, ease: "power1.out" }, 0)
                .to(content, { y: 0, duration: 0.35, ease: "power1.out" }, 0)
                .to(item, { duration: 0.3 })
                .to(item, { opacity: 0.15, scale: 0.96, y: -12, duration: 0.35, ease: "power1.in" }, 0.65)
                .to(icon, { y: -6, duration: 0.35, ease: "power1.in" }, 0.65)
                .to(content, { y: 4, duration: 0.35, ease: "power1.in" }, 0.65);
        });
    }

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = panel.classList.contains('hidden');

        if (isHidden) {
            trigger.classList.add('panel-open');
            panel.classList.remove('hidden');

            requestAnimationFrame(() => {
                panel.classList.add('active');
                initGsapLensParallax();
                setTimeout(() => {
                    ScrollTrigger.refresh();
                    scroller.scrollTop = 0;
                }, 50);
            });
        } else {
            trigger.classList.remove('panel-open');
            panel.classList.remove('active');
            hideSubPanel();
            setTimeout(() => { panel.classList.add('hidden'); }, 300);
        }
    });

    document.addEventListener('click', (e) => {
        if (!panel.contains(e.target) && !trigger.contains(e.target)) {
            trigger.classList.remove('panel-open');
            panel.classList.remove('active');
            hideSubPanel();
            setTimeout(() => { panel.classList.add('hidden'); }, 300);
        }
    });
});

let mobileCityRequestToken = 0;

// Resolves a city name (or preset coordinates) to weather data and updates the mobile hero UI,
// discarding the result if a newer switch request has since superseded it.
window.mobileSwitchCityBridge = async function (city, presetLat, presetLon) {
    const requestToken = ++mobileCityRequestToken;

    console.log(`📱 [Bridge] Przełączanie miasta na mobile: ${city}`);

    try {
        let lat, lon;

        if (presetLat !== undefined && presetLon !== undefined) {

            lat = presetLat;
            lon = presetLon;
        } else {
            const response = await fetchWithNotice(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(city)}&limit=1&accept-language=en`);
            const data = await response.json();

            if (requestToken !== mobileCityRequestToken) {
                console.log(`🛑 [Bridge] Żądanie dla "${city}" nieaktualne (geokodowanie) - odrzucam.`);
                return;
            }

            if (!data || data.length === 0) {
                console.error("❌ [Bridge] Nie znaleziono współrzędnych dla miasta:", city);
                return;
            }

            lat = parseFloat(data[0].lat);
            lon = parseFloat(data[0].lon);
        }

        window.LAT = lat;
        window.LON = lon;

        if (typeof saveActiveLocation === 'function') {
            saveActiveLocation(lat, lon, city);
        }

        if (typeof skycastScheduler !== 'undefined' && typeof skycastScheduler.start === 'function') {
            if (typeof skycastScheduler.stop === 'function') {
                skycastScheduler.stop();
            }
            skycastScheduler.start(window.LAT, window.LON);
        }

        const rawWeatherData = await fetchHybridWeatherData(window.LAT, window.LON);

        if (requestToken !== mobileCityRequestToken) {
            console.log(`🛑 [Bridge] Żądanie dla "${city}" nieaktualne (dane pogodowe) - odrzucam.`);
            return;
        }

        let normalized = Array.isArray(rawWeatherData)
            ? rawWeatherData
            : normalizeHybridData(rawWeatherData.dailyData || rawWeatherData);

        console.log("📥 [Bridge Debug] Wykryta struktura danych:", normalized);

        let today = null;
        if (Array.isArray(normalized) && normalized.length > 0) {
            today = normalized[0];
        } else if (normalized && !Array.isArray(normalized) && Object.keys(normalized).length > 0) {
            today = normalized;
        }

        const matchedSavedCity = (window.savedLocations || []).find(c =>
            Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
        );

        if (today) {
            console.log("🔎 [Bridge Debug] Surowe klucze obiektu 'today':", Object.keys(today), today);

            const currentTemp = today.temp !== undefined ? parseFloat(today.temp) : 0;
            const feelsLikeC = today.feel !== undefined ? parseFloat(today.feel) : currentTemp;
            const maxC = today.maxC ?? today.tempMax ?? currentTemp;
            const minC = today.minC ?? today.tempMin ?? currentTemp;
            const weatherCode = today.currentWeatherCode ?? today.weatherCode ?? today.wmoCode ?? 0;
            const isDay = today.isDay ?? 1;

            const description = typeof getWeatherDescription === 'function'
                ? getWeatherDescription(weatherCode)
                : (today.description ?? "No data");

            console.log("📤 [Bridge Debug] Przekazywanie do UI:", {
                city, currentTemp, description, maxC, minC, feelsLikeC
            });

            const activeDeviceMode = typeof deviceMode !== 'undefined' ? deviceMode : window.deviceMode;

            if (activeDeviceMode && typeof activeDeviceMode.updateMobileWeatherHero === 'function') {
                activeDeviceMode.updateMobileWeatherHero(city, currentTemp, description, {
                    maxC: maxC,
                    minC: minC,
                    feelsLikeC: feelsLikeC
                });
                console.log("✅ [Bridge] Interfejs One UI zaktualizowany pomyślnie.");
            } else if (typeof window.updateMobileWeatherHero === 'function') {
                window.updateMobileWeatherHero(city, currentTemp, description, {
                    maxC: maxC,
                    minC: minC,
                    feelsLikeC: feelsLikeC
                });
                console.log("✅ [Bridge Fallback] Interfejs One UI zaktualizowany przez funkcję globalną.");
            } else {
                console.error("❌ [Bridge] Brak instancji deviceMode lub funkcji updateMobileWeatherHero!");
            }

            if (typeof cacheHeroSnapshot === 'function' && matchedSavedCity) {
                const unit = window.currentUnit || 'C';
                cacheHeroSnapshot(matchedSavedCity.id, {
                    name: city,
                    tempDisplay: convertTemp(currentTemp, unit),
                    description,
                    maxDisplay: convertTemp(maxC, unit),
                    minDisplay: convertTemp(minC, unit),
                    feelsDisplay: convertTemp(feelsLikeC, unit)
                });
            }

            if (weatherCode !== undefined && typeof setMobileWeatherBackground === 'function' && typeof mapWMOToIcon === 'function') {
                setMobileWeatherBackground(mapWMOToIcon(weatherCode, isDay));
            }
        } else {
            console.warn("⚠️ [Bridge] Brak jakichkolwiek poprawnych danych pogodowych (nawet awaryjnych).");
        }

        if (requestToken !== mobileCityRequestToken) {
            console.log(`🛑 [Bridge] Żądanie dla "${city}" nieaktualne (przed kartą godzinową) - odrzucam.`);
            return;
        }

        if (typeof renderMobileHourlyCard === 'function') {
            await renderMobileHourlyCard(
                () => fetchHourlyData(window.LAT, window.LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, window.currentUnit || 'C')
            );
            if (typeof cachePanelSection === 'function' && matchedSavedCity) {
                const hourlyEl = document.getElementById('m-hourly-strip');
                if (hourlyEl) cachePanelSection(matchedSavedCity.id, 'hourlyHTML', hourlyEl.outerHTML);
            }
        }
        if (requestToken !== mobileCityRequestToken) {
            console.log(`🛑 [Bridge] Żądanie dla "${city}" nieaktualne (przed listą 7-dniową) - odrzucam.`);
            return;
        }

        if (typeof renderMobileDailyList === 'function') {
            await renderMobileDailyList(
                () => fetchDailySummary(window.LAT, window.LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, window.currentUnit || 'C')
            );
            if (typeof cachePanelSection === 'function' && matchedSavedCity) {
                const dailyEl = document.getElementById('m-daily-list');
                if (dailyEl) cachePanelSection(matchedSavedCity.id, 'dailyHTML', dailyEl.outerHTML);
            }
        }

        if (requestToken !== mobileCityRequestToken) {
            console.log(`🛑 [Bridge] Żądanie dla "${city}" nieaktualne (przed karuzelą) - odrzucam.`);
            return;
        }

        if (Array.isArray(normalized) && normalized.length > 0 && typeof renderMobileAlertCarousel === 'function') {
            renderMobileAlertCarousel(buildMobileAlertSlides(normalized));
        }

        if (typeof renderMobileActivityCard === 'function') {
            await renderMobileActivityCard(() => fetchHourlyData(window.LAT, window.LON));
            if (typeof cachePanelSection === 'function') {
                const matchedActivityCity = (window.savedLocations || []).find(c =>
                    Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
                );
                const activityEl = document.getElementById('m-activity-card');
                if (matchedActivityCity && activityEl) {
                    cachePanelSection(matchedActivityCity.id, 'activityHTML', activityEl.outerHTML);
                }
            }
        }

        if (typeof renderMobileRadarCard === 'function') {
            await renderMobileRadarCard(window.LAT, window.LON, () => fetchHourlyData(window.LAT, window.LON));
            if (typeof cachePanelSection === 'function') {
                const matchedRadarCity = (window.savedLocations || []).find(c =>
                    Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
                );
                const radarEl = document.getElementById('m-radar-card');
                if (matchedRadarCity && radarEl) {
                    cachePanelSection(matchedRadarCity.id, 'radarHTML', radarEl.outerHTML);
                }
            }
        }

        if (typeof renderMobileAirQualityCards === 'function') {
            await renderMobileAirQualityCards(window.LAT, window.LON);
            if (typeof cachePanelSection === 'function') {
                const matchedAqCity = (window.savedLocations || []).find(c =>
                    Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
                );
                const aqiEl = document.getElementById('m-aqi-card');
                const pollenEl = document.getElementById('m-pollen-card');
                if (matchedAqCity && aqiEl) {
                    cachePanelSection(matchedAqCity.id, 'aqiHTML', aqiEl.outerHTML);
                }
                if (matchedAqCity && pollenEl) {
                    cachePanelSection(matchedAqCity.id, 'pollenHTML', pollenEl.outerHTML);
                }
            }
        }

        if (typeof renderMobileMetricsGrid === 'function') {
            await renderMobileMetricsGrid(window.LAT, window.LON, (t) => convertTemp(t, window.currentUnit || 'C'));
            if (typeof cachePanelSection === 'function') {
                const matchedMetricsCity = (window.savedLocations || []).find(c =>
                    Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
                );
                const metricsEl = document.getElementById('m-metrics-grid');
                if (matchedMetricsCity && metricsEl) {
                    cachePanelSection(matchedMetricsCity.id, 'metricsHTML', metricsEl.outerHTML);
                }
            }
        }

        if (typeof renderMobileSunMoonCards === 'function') {
            await renderMobileSunMoonCards(window.LAT, window.LON);
            if (typeof cachePanelSection === 'function') {
                const matchedSunMoonCity = (window.savedLocations || []).find(c =>
                    Math.abs(c.lat - window.LAT) < 0.05 && Math.abs(c.lng - window.LON) < 0.05
                );
                const sunEl = document.getElementById('m-sun-card');
                const moonEl = document.getElementById('m-moon-card');
                if (matchedSunMoonCity && sunEl) {
                    cachePanelSection(matchedSunMoonCity.id, 'sunHTML', sunEl.outerHTML);
                }
                if (matchedSunMoonCity && moonEl) {
                    cachePanelSection(matchedSunMoonCity.id, 'moonHTML', moonEl.outerHTML);
                }
            }
        }

        if (typeof renderMobileHubDots === 'function') {
            renderMobileHubDots(savedLocations, window.LAT, window.LON);
        }

        document.dispatchEvent(new CustomEvent('skycast:weather-updated', {
            detail: { city, lat: window.LAT, lon: window.LON, data: normalized }
        }));

    } catch (error) {
        console.error("❌ Błąd podczas przełączania miasta w mostku mobilnym:", error);
    }
};

// Refetches weather for the currently active mobile location and re-renders all mobile weather cards.
async function refreshMobileWeatherUI() {
    if (window.LAT === undefined || window.LON === undefined) return;

    const requestToken = ++mobileCityRequestToken;

    try {
        const rawWeatherData = await fetchHybridWeatherData(window.LAT, window.LON);

        if (requestToken !== mobileCityRequestToken) return;

        const normalized = Array.isArray(rawWeatherData)
            ? rawWeatherData
            : normalizeHybridData(rawWeatherData.dailyData || rawWeatherData);

        const today = Array.isArray(normalized) && normalized.length > 0 ? normalized[0] : null;
        if (!today) return;

        const currentTemp = today.temp !== undefined ? parseFloat(today.temp) : 0;
        const feelsLikeC = today.feel !== undefined ? parseFloat(today.feel) : currentTemp;
        const maxC = today.maxC ?? today.tempMax ?? currentTemp;
        const minC = today.minC ?? today.tempMin ?? currentTemp;
        const weatherCode = today.currentWeatherCode ?? today.weatherCode ?? today.wmoCode ?? 0;
        const isDay = today.isDay ?? 1;
        const description = typeof getWeatherDescription === 'function'
            ? getWeatherDescription(weatherCode)
            : (today.description ?? "No data");

        const activeDeviceMode = typeof deviceMode !== 'undefined' ? deviceMode : window.deviceMode;
        if (activeDeviceMode && typeof activeDeviceMode.updateMobileWeatherHero === 'function') {
            activeDeviceMode.updateMobileWeatherHero(undefined, currentTemp, description, { maxC, minC, feelsLikeC });
        }

        if (requestToken !== mobileCityRequestToken) return;

        if (typeof renderMobileHourlyCard === 'function') {
            await renderMobileHourlyCard(
                () => fetchHourlyData(window.LAT, window.LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, window.currentUnit || 'C')
            );
        }

        if (requestToken !== mobileCityRequestToken) return;

        if (typeof renderMobileDailyList === 'function') {
            await renderMobileDailyList(
                () => fetchDailySummary(window.LAT, window.LON),
                mapWMOToIcon,
                weatherIcons,
                (t) => convertTemp(t, window.currentUnit || 'C')
            );
        }

        if (requestToken !== mobileCityRequestToken) return;

        if (typeof renderMobileAlertCarousel === 'function') {
            renderMobileAlertCarousel(buildMobileAlertSlides(normalized));
        }

        if (typeof renderMobileActivityCard === 'function') {
            await renderMobileActivityCard(() => fetchHourlyData(window.LAT, window.LON));
        }

        if (typeof renderMobileRadarCard === 'function') {
            await renderMobileRadarCard(window.LAT, window.LON, () => fetchHourlyData(window.LAT, window.LON));
        }

        if (typeof renderMobileAirQualityCards === 'function') {
            await renderMobileAirQualityCards(window.LAT, window.LON);
        }

        if (typeof renderMobileMetricsGrid === 'function') {
            await renderMobileMetricsGrid(window.LAT, window.LON, (t) => convertTemp(t, window.currentUnit || 'C'));
        }

        if (typeof renderMobileSunMoonCards === 'function') {
            await renderMobileSunMoonCards(window.LAT, window.LON);
        }

        if (weatherCode !== undefined && typeof setMobileWeatherBackground === 'function' && typeof mapWMOToIcon === 'function') {
            setMobileWeatherBackground(mapWMOToIcon(weatherCode, isDay));
        }
    } catch (error) {
        console.error("❌ Błąd podczas odświeżania UI mobile przy zmianie trybu urządzenia:", error);
    }
}

// Builds the slide data (trend, tomorrow's outlook, upcoming days) for the mobile alert carousel.
function buildMobileAlertSlides(days) {
    const slides = [];
    const today = days[0];
    const tomorrow = days[1];
    if (!today) return slides;

    const descToday = typeof getWeatherDescription === 'function' ? getWeatherDescription(today.weatherCode) : '';
    slides.push({
        icon: 'ph-thermometer-simple',
        label: 'Dzisiaj',
        text: descToday,
        value: `${Math.round(today.maxC)}°C`,
        caption: `Min ${Math.round(today.minC)}°C`
    });

    if (tomorrow) {
        const descTomorrow = typeof getWeatherDescription === 'function' ? getWeatherDescription(tomorrow.weatherCode) : '';
        slides.push({
            icon: 'ph-calendar',
            label: 'Tomorrow',
            text: descTomorrow,
            value: `${Math.round(tomorrow.maxC)}°C`,
            caption: `Min ${Math.round(tomorrow.minC)}°C`
        });

        const diff = Math.round(tomorrow.maxC - today.maxC);
        const isStormy = tomorrow.weatherCode >= 95;
        const isRainy = tomorrow.weatherCode >= 51 && tomorrow.weatherCode <= 82 && !isStormy;

        let trendText, trendIcon;
        if (isStormy) {
            trendText = 'Jutro możliwa burza - zabierz parasol!';
            trendIcon = 'ph-cloud-lightning';
        } else if (isRainy) {
            trendText = 'Jutro spodziewane opady deszczu.';
            trendIcon = 'ph-cloud-rain';
        } else if (diff >= 3) {
            trendText = `Jutro cieplej o ${diff}°C niż dziś.`;
            trendIcon = 'ph-trend-up';
        } else if (diff <= -3) {
            trendText = `Jutro chłodniej o ${Math.abs(diff)}°C niż dziś.`;
            trendIcon = 'ph-trend-down';
        } else {
            trendText = 'Stabilna pogoda - bez większych zmian.';
            trendIcon = 'ph-equals';
        }

        slides.push({
            icon: trendIcon,
            label: 'Zmiana',
            text: trendText,
            value: `${diff > 0 ? '+' : ''}${diff}°C`,
            caption: 'Today → Tomorrow'
        });
    }

    for (let i = 2; i < days.length && slides.length < 5; i++) {
        const d = days[i];
        const desc = typeof getWeatherDescription === 'function' ? getWeatherDescription(d.weatherCode) : '';
        slides.push({
            icon: 'ph-calendar-blank',
            label: d.day,
            text: desc,
            value: `${Math.round(d.maxC)}°C`,
            caption: `Min ${Math.round(d.minC)}°C`
        });
    }

    return slides;
}


// Handles the mobile city-switch event: loads the new city's weather and, if requested,
// saves it to the shared savedLocations list.
async function handleMobileCitySwitch(e) {
    const { city, save, lat, lon } = e.detail;
    if (!city) return;

    if (window.isBridgeProcessing === city) return;
    window.isBridgeProcessing = city;

    try {
        await mobileSwitchCityBridge(city, lat, lon);

        if (save && auth.currentUser && window.LAT !== undefined && window.LON !== undefined) {
            try {
                const userDocRef = doc(db, "users", auth.currentUser.uid);
                const docSnap = await getDoc(userDocRef);
                let saved = docSnap.exists() ? (docSnap.data().savedLocations || []) : [];

                const savedLat = window.LAT;
                const savedLng = window.LON;
                const newId = `mobile_${savedLat.toFixed(4)}_${savedLng.toFixed(4)}`;

                const isDuplicate = saved.some(s =>
                    String(s.id) === newId ||
                    (Math.abs(s.lat - savedLat) < 0.05 && Math.abs(s.lng - savedLng) < 0.05)
                );

                if (!isDuplicate) {
                    saved.push({ id: newId, name: city, lat: savedLat, lng: savedLng });
                    await setDoc(userDocRef, { savedLocations: saved }, { merge: true });

                    savedLocations = saved;
                    localStorage.setItem('savedLocations', JSON.stringify(saved));
                    window.savedLocations = saved;

                    console.log(`✨ [Firebase Sync] Zapisano ${city} we wspólnej liście lokalizacji.`);
                } else {
                    console.log(`ℹ️ [Firebase Sync] ${city} już jest na liście - pomijam duplikat.`);
                }
            } catch (err) {
                console.error("Błąd zapisu lokalizacji mobilnej do Firestore:", err);
            }
        }
    } finally {
        setTimeout(() => {
            if (window.isBridgeProcessing === city) {
                window.isBridgeProcessing = null;
            }
        }, 300);
    }
}

document.removeEventListener('skycast:mobile-switch-city', handleMobileCitySwitch);
document.addEventListener('skycast:mobile-switch-city', handleMobileCitySwitch);

let mobileFirestoreUnsubscribe = null;

async function removeSavedLocationMobile(id) {
    if (!auth.currentUser) return;

    const previous = savedLocations || [];
    const saved = previous.filter(s => String(s.id) !== String(id));

    // First the local state (works offline), then saving to Firestore.
    savedLocations = saved;
    localStorage.setItem('savedLocations', JSON.stringify(saved));
    window.savedLocations = saved;

    try {
        const userDocRef = doc(db, "users", auth.currentUser.uid);
        await setDoc(userDocRef, { savedLocations: saved }, { merge: true });
    } catch (err) {
        console.error("Błąd usuwania lokalizacji w Firestore:", err);
        savedLocations = previous;
        localStorage.setItem('savedLocations', JSON.stringify(previous));
        window.savedLocations = previous;
    }
}

onAuthStateChanged(auth, (user) => {
    if (user) {
        mobileFirestoreUnsubscribe = onSnapshot(doc(db, "users", user.uid), (docSnap) => {
            const mobileContainer = document.getElementById('m-saved-locations-list');
            if (!mobileContainer) return;

            const cities = docSnap.exists() ? (docSnap.data().savedLocations || []) : [];

            savedLocations = cities;
            localStorage.setItem('savedLocations', JSON.stringify(cities));
            window.savedLocations = cities;

            if (typeof renderMobileHubDots === 'function') {
                renderMobileHubDots(cities, window.LAT, window.LON);
            }

            mobileContainer.innerHTML = '';

            if (cities.length === 0) {
                mobileContainer.innerHTML = `<p class="text-sm text-white/30 text-center py-6">No saved cities</p>`;
                return;
            }

            cities.forEach(cityObj => {
                const card = document.createElement('div');
                card.className = "frosted-glass-card p-4 mb-3 flex items-center justify-between cursor-pointer transition-all active:scale-95";
                card.innerHTML = `
                    <div class="flex flex-col">
                        <span class="text-white text-base font-medium tracking-wide">${escapeHtml(cityObj.name)}</span>
                        <span class="text-white/40 text-xs mt-0.5">Zapisana lokalizacja</span>
                    </div>
                    <div class="flex items-center gap-2">
                        <button class="m-saved-remove-btn p-2 hover:bg-red-500/20 rounded-full transition-colors" title="Usuń">
                            <i class="ph ph-trash text-red-400 text-lg"></i>
                        </button>
                        <i class="ph ph-caret-right text-white/40 text-lg"></i>
                    </div>
                `;

                card.addEventListener('click', (ev) => {
                    if (ev.target.closest('.m-saved-remove-btn')) return;

                    document.dispatchEvent(new CustomEvent('skycast:mobile-switch-city', {
                        detail: { city: cityObj.name, save: false, lat: cityObj.lat, lon: cityObj.lng }
                    }));
                    const closeBtn = document.getElementById('m-saved-close');
                    if (closeBtn) closeBtn.click();
                });

                card.querySelector('.m-saved-remove-btn').addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    removeSavedLocationMobile(cityObj.id);
                });

                mobileContainer.appendChild(card);
            });

            console.log("🔄 [Firebase Sync] Lista lokalizacji zsynchronizowana między urządzeniami.");
        });
    } else {
        if (mobileFirestoreUnsubscribe) {
            mobileFirestoreUnsubscribe();
            mobileFirestoreUnsubscribe = null;
        }
    }
});