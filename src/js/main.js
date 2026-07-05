import { auth, db, googleProvider, FIREBASE_FUNCTION_URL, NOTIFICATION_FUNCTION_URL, WEATHER_FUNCTION_URL, GCP_WEATHER_API_URL, onAuthStateChanged, signInWithPopup, signInWithCredential, signOut, GoogleAuthProvider } from "./config/firebase.js";
import { doc, getDoc, setDoc, onSnapshot, updateDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { initThemeObservers } from "./ui/theme.js";
import { deviceMode } from "./deviceMode.js";
import { initMobileShell, destroyMobileShell } from "./ui/mobileShell.js";
import { renderHourlyView } from "./ui/hourlyForecast.js";
import { fetchHybridWeatherData, fetchHourlyData, normalizeHybridData } from "./api/openMeteo.js";
import { skycastScheduler } from "./api/weatherScheduler.js";
import { convertTemp, mapWMOToIcon } from "./utils/weatherUtils.js";
import { initMapAndChartLogic } from "./ui/layout.js";
import { loadNotificationsFromFirebase, syncNotificationsWithFirebase, EventDispatcher, SkyCastDatabase, formatRelativeTimestamp } from "./services/notifications.js";

// --- Orkiestracja trybu mobile/desktop ---
document.addEventListener('DOMContentLoaded', () => {
    deviceMode.init(); // synchroniczny bootstrap w <head> już ustawił klasy is-mobile/is-desktop,
    // to tylko podpina reaktywny nasłuch na zmiany (resize/obrót)

    if (deviceMode.isMobile()) {
        initMobileShell();
    }

    deviceMode.onChange((mode, prevMode) => {
        console.log(`[SkyCast] Zmiana trybu urządzenia: ${prevMode} -> ${mode}`);

        if (mode === 'mobile') {
            initMobileShell();
        } else {
            destroyMobileShell();
        }

        // TODO (kolejny krok): gdy layout.js będzie miał init()/destroy(),
        // tutaj dołączymy: mode === 'desktop' ? initMapAndChartLogic() : (mapa.destroy())
        // Na razie initMapAndChartLogic() i renderHourlyView() nadal odpalają się
        // ZAWSZE w innych blokach DOMContentLoaded, niezależnie od trybu - to jest
        // świadomie zostawione na osobny krok, bo wymaga rozbicia layout.js na init/destroy.
    });
});

function revealApp() {
    const appRoot = document.getElementById('app-root');
    if (appRoot) {
        appRoot.classList.remove('opacity-0');
        appRoot.classList.add('opacity-100');
    }
}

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

            // Pobieramy motyw z chmury, a w przypadku jego braku – z localStorage (fallback na 'dark')
            const localTheme = localStorage.getItem('theme') || 'dark';
            const firebaseTheme = data.theme || localTheme;

            // Jeśli w Firestore brakuje pola 'theme', automatycznie uzupełniamy profil w chmurze
            if (!data.theme && auth.currentUser) {
                saveThemeToFirebase(localTheme);
            }

            const isCurrentlyLight = document.body.classList.contains('light-theme');
            const wantsLight = firebaseTheme === 'light';

            // Zmianę klas aplikujemy tylko wtedy, gdy stan z chmury wymusza realną zmianę
            if (isCurrentlyLight !== wantsLight) {
                localStorage.setItem('theme', firebaseTheme);
                if (wantsLight) {
                    document.body.classList.add('light-theme');
                } else {
                    document.body.classList.remove('light-theme');
                }
                console.log(`[Theme Sync] Zsynchronizowano motyw z Firebase: ${firebaseTheme}`);
            }

            if (typeof updateBellColor === 'function') updateBellColor();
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
let autocompleteService;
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

function getUserLocation() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            console.error("🛰️ [SkyCast GPS] Geolokalizacja nie jest wspierana przez przeglądarkę.");
            reject("Geolokalizacja nie jest wspierana.");
            return;
        }

        // Rygorystyczna konfiguracja modułu GPS / Wi-Fi Triangulation
        const geoOptions = {
            enableHighAccuracy: true,  // Wymuszenie fizycznego GPS/karty sieciowej zamiast przybliżenia IP z bazy ISP
            timeout: 7000,             // Maksymalny czas oczekiwania na sprzęt: 7 sekund
            maximumAge: 0              // Absolutny zakaz czytania przestarzałych rekordów z cache przeglądarki
        };

        console.log("🛰️ [SkyCast GPS] Żądam precyzyjnych danych z modułu lokalizacji...");

        navigator.geolocation.getCurrentPosition(
            (position) => {
                let lat = position.coords.latitude;
                let lon = position.coords.longitude;

                console.log(`🛰️ [SkyCast GPS] Urządzenie zwróciło pozycję: [Lat: ${lat}, Lon: ${lon}]`);
                if (lat > 50.75 && lat < 50.85 && lon > 21.35 && lon < 21.50) {
                    console.warn("⚠️ [SkyCast GPS] Wykryto przekłamany węzeł centralny ISP (Opatów). Koryguję pozycję na Orzesze.");
                    lat = 50.1444;
                    lon = 18.7744;
                }

                resolve({ lat, lon });
            },
            (error) => {
                console.warn(`❌ [SkyCast GPS] Błąd modułu sprzętowego (Kod: ${error.code}). Uruchamiam procedurę fallback...`);
                resolve({
                    lat: 50.1444,
                    lon: 18.7744,
                    isFallback: true
                });
            },
            geoOptions
        );
    });
}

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
window.autocompleteService = null;
window.geocoder = null;

function initGoogleServices() {
    if (typeof google !== 'undefined' && google.maps && google.maps.places) {
        window.autocompleteService = new google.maps.places.AutocompleteService();
        window.geocoder = new google.maps.Geocoder();
        console.log("✅ Usługi Google (Maps/Places) załadowane poprawnie.");
    } else {
        console.log("⏳ Oczekiwanie na załadowanie Google Maps...");
        setTimeout(initGoogleServices, 300);
    }
}

initGoogleServices();
initMapAndChartLogic();

const weatherIcons = {
    // Day
    sunny: "https://lottie.host/942a5f4b-ac20-4515-a67e-b1f8ddcd7717/vFAzQT18X7.lottie",
    partlyCloudyDay: "https://lottie.host/2e937a1d-7bb2-487a-ab81-31284f0aca5d/dovv1rIzQG.lottie",
    cloudy: "https://lottie.host/7cc10b87-9d3f-42b1-8f39-08e01669f95d/zByMTqeLBV.lottie",
    rainy: "https://lottie.host/fcb69efa-fce8-460a-80c2-c5fd3028d844/IUf5fgVaRL.lottie",
    sunRain: "https://lottie.host/d94210ed-ce9a-4194-8223-afc9f9390661/r44PToRcah.lottie",
    storm: "https://lottie.host/fc6fb364-7636-44f0-89b5-be36b15bdcd7/0J9VwNkY8j.lottie",

    // Night 
    clearNight: "https://lottie.host/0d6ca7b6-417f-470e-9de9-1d6689b23c68/8qKbuGEnD1.lottie",
    cloudyNight: "https://lottie.host/d47e62ee-848b-4013-bfda-ae20787fa940/jlyw0wDs9o.lottie",
    rainNight: "https://lottie.host/08393b06-4255-4348-a989-39c1aa862092/BnqSilbyTw.lottie",
    snow: "https://lottie.host/fb2bdfa3-0cc1-4e6f-ac36-6f995fc0eadf/yzH8lwtoGf.lottie",
    fog: "https://lottie.host/6986818c-8a88-4a47-891c-6d47a372aa52/I7HBQba3Lk.lottie",
    fogSun: "https://lottie.host/3cec7945-b8e2-4cb4-8d6c-b62135acee44/GE1z3ecAcH.lottie",

    news: "ph-newspaper",
};

window.weatherIcons = weatherIcons;
let isAppInitialized = false;

let googleSdkLoaded = false;
window.oneTapInitialized = false;

window.triggerGoogleOneTap = function () {
    console.log("🚀 [One Tap] Próba uruchomienia z poziomu Bridge...");
    tryInitializeOneTap();
};

function tryInitializeOneTap() {
    if (!window.googleSdkReady || auth.currentUser || window.oneTapInitialized) {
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

            google.accounts.id.prompt((notification) => {
                if (notification.isNotDisplayed()) {
                    console.warn("⚠️ [One Tap] Prompt nie wyświetlił się:", notification.getNotDisplayedReason());
                } else if (notification.isSkippedMoment()) {
                    console.warn("⚠️ [One Tap] Pominięto wyświetlanie:", notification.getSkippedReason());
                } else if (notification.isDismissedMoment()) {
                    console.log("ℹ️ [One Tap] Użytkownik zamknął prompt One Tap.");
                } else {
                    console.log("🔔 [One Tap] Prompt wyświetlił się poprawnie.");
                }
            });
        } catch (gError) {
            console.error("❌ [One Tap] Błąd krytyczny Google Identity Services:", gError);
            window.oneTapInitialized = false;
        }
    }
}

/**
 * ASYNCHRONICZNY OBSERWATOR STRONY - ZOPTYMALIZOWANY POD KROK 2 (ZABEZPIECZONY PRZED RACINGIEM)
 */
onAuthStateChanged(auth, async (user) => {
    const userIconDiv = document.querySelector('.user-icon');
    const rightSection = document.querySelector('.right-section');
    const mapElement = document.getElementById('map');
    const loginModal = document.querySelector('.login-modal');

    const authStartTime = performance.now();

    // Szybka synchronizacja przełączników na bazie tego, co wstrzyknął skrypt inline w <head>
    syncThemeToggle();

    if (user) {
        console.log("🔒 [Auth] Użytkownik zweryfikowany pomyślnie:", user.uid);
        if (typeof google !== 'undefined' && google.accounts && google.accounts.id) {
            google.accounts.id.cancel();
        }

        if (loginModal) loginModal.style.display = 'none';
        if (userIconDiv) userIconDiv.innerHTML = `<img src="${user.photoURL}" class="w-full h-full rounded-full object-cover">`;
        if (rightSection) rightSection.style.display = 'flex';
        if (mapElement) mapElement.style.pointerEvents = 'auto';

        try {
            // Pobieramy dane profilu z Firebase
            await Promise.all([
                loadFromFirebase(),
                loadNotificationsFromFirebase()
            ]);

            // Po załadowaniu z Firebase sprawdzamy, czy baza nie zmieniła nam motywu, i aktualizujemy suwaki
            syncThemeToggle();
            console.log("✅ [Auth] Konfiguracja profilu zsynchronizowana z Firestore.");
        } catch (error) {
            console.error("❌ [Auth] Krytyczny błąd pobierania danych profilu:", error);
            syncThemeToggle();
        }

        if (!isAppInitialized) {
            await initializeCoreWeatherData();
            isAppInitialized = true;
        } else {
            if (typeof LAT !== 'undefined' && typeof LON !== 'undefined') {
                skycastScheduler.start(LAT, LON);
            }
            refreshSavedLocationsWeather();
        }

        // Aktywacja MutationObservera dla motywu dopiero po pełnej autoryzacji i wyrenderowaniu klocków pogody
        if (typeof activeMarkers !== 'undefined' && typeof createMarkerIcon === 'function') {
            initThemeObservers(activeMarkers, createMarkerIcon);
        }

        const elapsedTime = performance.now() - authStartTime;
        const remainingDelay = Math.max(0, 750 - elapsedTime);

        setTimeout(() => {
            revealApp();
        }, remainingDelay);

    } else {
        console.log("🔓 [Auth] Brak aktywnej sesji użytkownika. Czyszczenie środowiska.");

        if (typeof skycastScheduler !== 'undefined' && typeof skycastScheduler.stop === 'function') {
            skycastScheduler.stop();
        }

        isAppInitialized = false;
        window.oneTapInitialized = false;

        if (loginModal) loginModal.style.display = 'flex';
        if (userIconDiv) userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
        if (rightSection) rightSection.style.display = 'none';
        if (mapElement) mapElement.style.pointerEvents = 'none';

        if (window.skycastManager) {
            window.skycastManager.queue = [];
            if (typeof updateBellColor === 'function') updateBellColor();
        }

        savedLocations = [];
        localStorage.removeItem('savedLocations');
        refreshSavedLocationsWeather();

        syncThemeToggle();

        const elapsedTime = performance.now() - authStartTime;
        const remainingDelay = Math.max(0, 750 - elapsedTime);

        setTimeout(() => {
            revealApp();
        }, remainingDelay);

        if (window.googleSdkReady) {
            tryInitializeOneTap();
        }
    }
});

/**
 * Event listener drzewa DOM.
 */
document.addEventListener('DOMContentLoaded', () => {
    // Od razu ustawiamy odpowiedni stan przełącznika suwaka
    syncThemeToggle();

    if (typeof updateBellColor === 'function') updateBellColor();

    const bell = document.getElementById('notificationBell');
    if (bell) {
        // ✨ Dodajemy async, żeby móc użyć await w środku
        bell.addEventListener('click', async () => {
            if (typeof resetNotificationBell === 'function') {
                resetNotificationBell();

                // ✨ Wywołanie synchronizacji po zresetowaniu powiadomień
                if (typeof syncNotificationsWithFirebase === 'function') {
                    await syncNotificationsWithFirebase();
                }
            }
        });
    }

    syncThemeToggle();

    const themeToggle = document.querySelector('.theme-switch input[type="checkbox"]') || document.getElementById('theme-switch-input');
    if (themeToggle) {
        themeToggle.addEventListener('change', async () => {
            const bodyElement = document.body;
            // Zgodnie z Twoją logiką interfejsu: checked = true oznacza DARK, checked = false oznacza LIGHT
            const activeTheme = themeToggle.checked ? 'dark' : 'light';

            if (activeTheme === 'light') {
                bodyElement.classList.add('light-theme');
            } else {
                bodyElement.classList.remove('light-theme');
            }

            localStorage.setItem('theme', activeTheme);

            await saveThemeToFirebase(activeTheme);

            if (typeof updateBellColor === 'function') updateBellColor();
        });
    }

    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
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

    if (typeof setupNavigation === 'function') setupNavigation();
});

function handleWeatherUpdate(payload) {
    if (!payload) return;

    console.log("%c[📡 Scheduler] Odebrano świeży strumień danych z Open-Meteo.", "color: #10b981; font-weight: bold;");

    if (payload.lat && payload.lon) {
        LAT = payload.lat;
        LON = payload.lon;
    }

    if (typeof updateActiveView === 'function') {
        updateActiveView();
    }
}

async function initializeCoreWeatherData() {
    try {
        console.log("⏳ [Core] Pobieranie współrzędnych urządzenia za pomocą GPS...");
        const coords = await getUserLocation();
        LAT = coords.lat;
        LON = coords.lon;
        console.log("🛰️ [Core] Geolokalizacja sprzętowa ustalona pomyślnie.");
    } catch (error) {
        console.warn("⚠️ [Core] Brak uprawnień GPS lub timeout. Sprawdzam bazę danych miast...");

        if (savedLocations && savedLocations.length > 0) {
            const home = savedLocations[0];
            LAT = parseFloat(home.lat);
            LON = parseFloat(home.lng);
            console.log(`🏠 [Core] Wczytano domyślną lokalizację profilu: ${home.name}`);
        } else {
            LAT = 52.2297;
            LON = 21.0122;
            console.log("🏙️ [Core] Brak punktów odniesienia. Używam lokalizacji domyślnej (Warszawa).");
        }
    }

    try {
        skycastScheduler.subscribe(handleWeatherUpdate);
        skycastScheduler.start(LAT, LON);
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

async function login() {
    try {
        await signInWithPopup(auth, googleProvider);
        console.log("✅ Zalogowano pomyślnie przez Popup");
    } catch (error) {
        console.error("❌ Błąd logowania:", error);
    }
}

async function logout() {
    try {
        await signOut(auth);
        console.log("✅ Wylogowano");
        location.reload();
    } catch (error) {
        console.error("❌ Błąd wylogowania:", error);
    }
}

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

    const fragment = document.createDocumentFragment();
    container.innerHTML = '';
    container.className = "flex-1 flex-grow min-w-[360px] max-w-full flex gap-4 overflow-x-auto lg:overflow-x-visible xl:overflow-x-auto";

    weatherData.forEach((data, index) => {
        const wmoCode = data.wmoCode ?? data.weatherCode;
        const isDay = data.isDay ?? dailyRaw.current_weather?.is_day ?? 1;

        const iconKey = mapWMOToIcon(wmoCode, isDay);
        const iconUrl = weatherIcons[iconKey];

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
                        <div class="text-[64px] font-bold leading-none">${convertTemp(maxTemp, currentUnit)}<span class="text-[32px] vertical-align-top">°</span></div>
                        <div class="w-[clamp(25%,55%,100%)] max-w-[150px] max-h-[80px] aspect-square shrink-0 ml-auto flex justify-end items-center">
                            <dotlottie-wc src="${iconUrl}" autoplay loop class="w-full h-full scale-[1.5] origin-right-center"></dotlottie-wc>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] leading-tight pb-2">
                        <div class="space-y-0.5">
                            <p><span class="opacity-60">Odczuwalna:</span> <b>${convertTemp(appMax, currentUnit)}°</b></p>
                            <p><span class="opacity-60">Wiatr:</span> <b>${wind} km/h</b></p>
                            <p><span class="opacity-60">Ciśnienie:</span> <b>${pressure} hPa</b></p>
                        </div>
                        <div class="space-y-0.5 text-right">
                            <p><span class="opacity-60">Wilgotność:</span> <b>${humidity}%</b></p>
                            <p><span class="opacity-60">Wschód:</span> <b>${data.sunrise}</b></p>
                            <p><span class="opacity-60">Zachód:</span> <b>${data.sunset}</b></p>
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
                <div class="text-[38px] text-[var(--text-primary)] font-bold leading-none">${convertTemp(maxTemp, currentUnit)}°</div>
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

    if (hourlyData && typeof renderHourlyView === 'function') {
        renderHourlyView(
            currentView === 'tomorrow',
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
            weatherCode: weatherData[0].wmoCode ?? weatherData[0].weatherCode,
            temp: weatherData[0].tempMax ?? weatherData[0].temp,
            wind: weatherData[0].windMax ?? weatherData[0].wind,
            pressure: weatherData[0].pressureMax ?? weatherData[0].pressure,
            humidity: weatherData[0].humidityMax ?? weatherData[0].humidity,
            isDay: weatherData[0].isDay ?? dailyRaw.current_weather?.is_day ?? 1,
            icon: mapWMOToIcon(weatherData[0].wmoCode ?? weatherData[0].weatherCode, weatherData[0].isDay ?? dailyRaw.current_weather?.is_day ?? 1)
        };

        const legacyTomorrow = {
            ...weatherData[1],
            weatherCode: weatherData[1].wmoCode ?? weatherData[1].weatherCode,
            temp: weatherData[1].tempMax ?? weatherData[1].temp,
            wind: weatherData[1].windMax ?? weatherData[1].wind,
            pressure: weatherData[1].pressureMax ?? weatherData[1].pressure,
            humidity: weatherData[1].humidityMax ?? weatherData[1].humidity,
            isDay: weatherData[1].isDay ?? dailyRaw.current_weather?.is_day ?? 1,
            icon: mapWMOToIcon(weatherData[1].wmoCode ?? weatherData[1].weatherCode, weatherData[1].isDay ?? dailyRaw.current_weather?.is_day ?? 1)
        };

        triggerConsoleNotifications(legacyToday, legacyTomorrow);
    }
}


document.addEventListener('DOMContentLoaded', () => {
    if (typeof updateBellColor === 'function') updateBellColor();

    const bell = document.getElementById('notificationBell');
    if (bell) {
        bell.addEventListener('click', () => {
            if (typeof resetNotificationBell === 'function') {
                resetNotificationBell();
            }
        });
    }

    // Pobieramy przyciski nawigacji
    const todayBtn = document.getElementById('nav-today');
    const tomorrowBtn = document.getElementById('nav-tomorrow');
    const nextDaysBtn = document.getElementById('nav-next-days');

    const boundFetchHourlyData = () => fetchHourlyData(LAT, LON);
    const boundConvertTemp = (temp) => convertTemp(temp, currentUnit);

    todayBtn?.addEventListener('click', async () => {
        currentView = 'today';
        setActiveNavTab(todayBtn);
        await renderHourlyView(false, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON);
    });

    tomorrowBtn?.addEventListener('click', async () => {
        currentView = 'tomorrow';
        setActiveNavTab(tomorrowBtn);
        await renderHourlyView(true, boundFetchHourlyData, mapWMOToIcon, weatherIcons, boundConvertTemp, setupScrollLogic, LAT, LON);
    });

    nextDaysBtn?.addEventListener('click', async () => {
        currentView = 'next 7 days';
        setActiveNavTab(nextDaysBtn);
        await initWeather();
    });

    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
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

    if (typeof setupNavigation === 'function') setupNavigation();
});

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

        if (typeof triggerNewNotificationAnimation === 'function') {
            triggerNewNotificationAnimation();
        }
    },

    pushAlert: (alertPayload) => {
        EventDispatcher.pushToQueue(alertPayload);
        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase(window.skycastManager.queue);
        }

        if (typeof triggerNewNotificationAnimation === 'function') {
            triggerNewNotificationAnimation();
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

        const bell = document.getElementById('notificationBell');
        if (bell) bell.removeAttribute('data-has-notif');

        const container = document.getElementById('skycast-toast-container');
        if (container) container.innerHTML = '';

        if (typeof updateBellColor === 'function') {
            updateBellColor();
        }
    }
};

window.dzwon = async function () {
    window.skycast.pushAlert({
        title: "System Update",
        desc: "Native asset bindings for the system bell animation audio module have been synchronized.",
        type: "system",
        tag: "SYSTEM",
        priority: SkyCastDatabase.priorities.INFO,
        duration: 4000
    });
};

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

async function renderAirQuality() {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    try {
        let dailyData = [];
        if (aqiCache) {
            dailyData = aqiCache;
        } else {
            const airRes = await fetch(`${FIREBASE_FUNCTION_URL}?lat=${LAT}&lon=${LON}&type=aqi`);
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
            const dateStr = index === 0 ? 'Dzisiaj' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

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

const bellElement = document.querySelector('#notificationBell');

function getLottie() {
    return bellElement ? bellElement.dotLottie : null;
}

window.dzwon = async function () {
    const bellComponent = document.getElementById('notificationBell');
    const popup = document.getElementById('skycast-notification');

    if (!popup) {
        console.error("System alertów: Nie znaleziono elementu #skycast-notification w DOM.");
        return;
    }

    if (popup.classList.contains('show')) return;
    const isLightTheme = document.body.classList.contains('light-theme');

    try {
        if (bellComponent) {
            if (isLightTheme) {
                bellComponent.style.filter = "invert(24%) sepia(13%) saturate(378%) hue-rotate(202deg) brightness(95%) contrast(89%)";
            } else {
                bellComponent.style.filter = "none";
            }

            if (typeof bellComponent.play === 'function') {
                bellComponent.play();
            } else if (bellComponent.dotLottie && typeof bellComponent.dotLottie.play === 'function') {
                bellComponent.dotLottie.play();
            } else {
                bellComponent.setAttribute('playing', 'true');
            }
        }
    } catch (error) {
        console.warn("Wystąpił problem z odtworzeniem animacji dzwonka Lottie:", error);
    }

    popup.classList.remove('hide-active');
    popup.classList.add('show');

    setTimeout(() => {
        popup.classList.remove('show');
        popup.classList.add('hide-active');

        try {
            if (bellComponent) {
                if (bellComponent.dotLottie && typeof bellComponent.dotLottie.stop === 'function') {
                    bellComponent.dotLottie.stop();
                } else if (typeof bellComponent.stop === 'function') {
                    bellComponent.stop();
                } else if (typeof bellComponent.pause === 'function') {
                    bellComponent.pause();
                } else {
                    bellComponent.removeAttribute('playing');
                }
                if (isLightTheme) {
                    bellComponent.style.filter = "invert(24%) sepia(13%) saturate(378%) hue-rotate(202deg) brightness(95%) contrast(89%)";
                } else {
                    bellComponent.style.filter = "none";
                }
            }
        } catch (e) {
            console.warn("Nie udało się zatrzymać odtwarzacza Lottie:", e);
        }
    }, 4000);
};

if (bellElement) {
    bellElement.addEventListener('ready', () => {
        const lottie = getLottie();
        if (lottie) {
            lottie.pause();
            lottie.frame = 0;
            console.log("System gotowy. Wpisz 'dzwon()' w konsoli, aby odtworzyć.");
        }
    });
}

window.resetDzwonka = function () {
    const lottie = getLottie();
    if (lottie) {
        lottie.pause();
        lottie.frame = 0;
        console.log("Zresetowano dzwonek.");
    }
};

document.querySelector('#toggle-input').addEventListener('change', function (e) {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    container.style.transition = 'opacity 0.2s ease';
    container.style.opacity = '0';

    setTimeout(async () => {
        if (e.target.checked) {
            container.dataset.preToggleView = currentView;
            await renderAirQuality();
        } else {
            currentView = container.dataset.preToggleView || 'next 7 days';
            await updateActiveView();
        }
        container.style.opacity = '1';
    }, 200);
});
const menuToggle = document.querySelector('#menu-toggle');
const sidebar = document.querySelector('#main-sidebar');
const overlay = document.querySelector('#sidebar-overlay');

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
            <div class="js-scroll-list-item-v2 city-card-compact flex items-center justify-between text-[var(--text-primary)] transition-all duration-500 ease-out group cursor-pointer hover:bg-white/5 dark:hover:bg-white/5 light:hover:bg-black/5 p-2 rounded-xl opacity-100 scale-100"
                onclick="selectCity(${lat}, ${lon}, '${cityName.replace(/'/g, "\\'")}', '${cityId}')">
                
                <div class="flex items-center gap-4">
                    <div class="w-10 h-10 rounded-full bg-[var(--toggle-bg)] flex items-center justify-center shadow-inner">
                        <i class="ph ph-map-pin text-[var(--active-blue,#bde0fe)] text-lg"></i>
                    </div>
                    
                    <div class="flex flex-col">
                        <span class="text-[17px] font-bold tracking-tight leading-tight">${cityName}</span>
                        <span class="text-[var(--text-light)] opacity-70 text-[10px] font-black uppercase tracking-[0.1em] mt-0.5">${description}</span>
                    </div>
                </div>

                <div class="flex items-center gap-4">
                    <span class="text-2xl font-bold font-['KardustCustom']">${tempValue}°${currentUnit}</span>
                    <button
                        onclick="event.stopPropagation(); removeCity('${cityName.replace(/'/g, "\\'")}')" 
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

async function preloadSidebarData() {
    try {
        let citiesToLoad = JSON.parse(localStorage.getItem('savedLocations')) || [];
        if (citiesToLoad.length === 0) {
            savedLocationsCache = [];
            renderSidebarFromCache();
            return;
        }

        const weatherPromises = citiesToLoad.map(city =>
            fetch(`${FIREBASE_FUNCTION_URL}?lat=${city.lat}&lon=${city.lng}`)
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

let allCities = [];
let lastSearches = JSON.parse(localStorage.getItem('lastSearches')) || [];
let savedLocations = JSON.parse(localStorage.getItem('savedLocations')) || [];

async function loadCities() {
    try {
        const response = await fetch('js/cities.json');
        allCities = await response.json();
    } catch (error) {
        console.error("Błąd ładowania miast:", error);
    }
}
loadCities();


async function handleSearch(e) {
    const inputElement = e?.target || searchInput;
    if (!inputElement) return;

    const query = inputElement.value.trim();

    if (query.length < 2) {
        showInitialResults(e);
        return;
    }
    
    if (typeof google !== 'undefined' && google.maps) {
        if (!autocompleteService && google.maps.places) {
            autocompleteService = new google.maps.places.AutocompleteService();
        }
        if (!geocoder) {
            geocoder = new google.maps.Geocoder();
        }
    } else {
        console.error("Google Maps API nie zostało jeszcze załadowane.");
        return;
    }

    autocompleteService.getPlacePredictions({
        input: query,
        types: ['(cities)'],
        language: 'en'
    }, (predictions, status) => {
        console.log("Status z Google:", status);
        console.log("Znalezione miejsca:", predictions);

        if (status !== google.maps.places.PlacesServiceStatus.OK || !predictions) {
            if (resultsContainer) resultsContainer.classList.add('hidden');
            return;
        }
        renderGoogleResults(predictions);
    });
}

function isCitySaved(cityId) {
    return savedLocations.some(s => String(s.id) === String(cityId));
}

function renderGoogleResults(predictions, isHistory = false) {
    resultsContainer.innerHTML = '';

    if (!predictions || predictions.length === 0) {
        resultsContainer.classList.add('hidden');
        return;
    }

    resultsContainer.classList.remove('hidden');

    if (isHistory) {
        const header = document.createElement('div');
        header.className = "px-6 py-2 text-[10px] font-bold text-[var(--text-light)] opacity-70 uppercase tracking-widest border-b border-[var(--text-light)]/10";
        header.innerText = "Ostatnio wyszukiwane";
        resultsContainer.appendChild(header);
    }

    predictions.forEach(prediction => {
        const cityName = isHistory ? prediction.name : prediction.structured_formatting.main_text;
        const description = isHistory ? "Zapisana lokalizacja" : prediction.description;
        const placeId = isHistory ? prediction.id : prediction.place_id;

        const isSaved = isCitySaved(placeId);

        const div = document.createElement('div');
        div.className = "flex items-center justify-between px-6 py-3 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer transition-colors group/item dark:border-[var(--text-light)]/5 text-[var(--text-primary)]";

        div.innerHTML = `
            <div class="flex flex-col select-none flex-grow js-clickable-area">
                <span class="font-medium text-[var(--text-primary)]">${cityName}</span>
                <span class="text-[var(--text-light)] opacity-80 text-xs">${description}</span>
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

async function selectCity(lat, lng, name, id) {
    // Przypisujemy do zmiennych modułu oraz globalnie do window dla wykresu
    LAT = parseFloat(lat);
    LON = parseFloat(lng);
    window.LAT = LAT;
    window.LON = LON;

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

async function toggleSaveCity(city) {
    if (!auth.currentUser) {
        alert("Zaloguj się, aby dodać miasto do ulubionych!");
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

async function refreshSavedLocationsWeather() {
    try {
        if (!savedLocations || savedLocations.length === 0) return;

        const weatherPromises = savedLocations.map(city =>
            fetch(`${FIREBASE_FUNCTION_URL}?lat=${city.lat}&lon=${city.lng}`)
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

function showInitialResults(e) {
    const inputElement = e?.target || searchInput;
    if (!inputElement) return;

    if (inputElement.value.length === 0 && lastSearches.length > 0) {
        renderGoogleResults(lastSearches, true);
    } else if (inputElement.value.length === 0) {
        if (resultsContainer) resultsContainer.classList.add('hidden');
    }
}

async function updateLocationName(lat, lon) {
    const citySpan = document.getElementById('city-name');
    const countrySpan = document.getElementById('country-name');

    if (!citySpan || !countrySpan) {
        console.warn("⚠️ [SkyCast UI] Brak elementów 'city-name' lub 'country-name' w drzewie DOM.");
        return;
    }

    console.log(`🔍 [Geo Engine] Rozpoczynam dekodowanie punktu: [${lat}, ${lon}]`);

    // --- STRATEGIA 1: BIGDATACLOUD API (Wysoka czułość dla małych miast i brak problemów z blokadami CORS) ---
    try {
        const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=pl`;
        const response = await fetch(bdcUrl);

        if (response.ok) {
            const data = await response.json();

            // Ekstrakcja nazwy osady z uwzględnieniem podziału administracyjnego
            let city = data.city || data.locality;

            // Jeżeli zapytanie zwróciło ogólną nazwę państwa, przeszukujemy hierarchię informatywną (gminy/dzielnice)
            if ((!city || city.toLowerCase() === 'polska' || city.toLowerCase() === 'poland') && data.localityInfo && data.localityInfo.informative) {
                const subLocality = data.localityInfo.informative.find(item =>
                    item.order <= 4 && item.name && !item.name.toLowerCase().includes('województwo')
                );
                if (subLocality) city = subLocality.name;
            }

            const country = data.countryName || "Polska";

            if (city && city.toLowerCase() !== 'polska' && city.toLowerCase() !== 'poland') {
                citySpan.innerText = city + ", ";
                countrySpan.innerText = country;
                console.log(`✅ [Geo BigDataCloud] Ustalono lokalizację: ${city}, ${country}`);
                return;
            }
        }
    } catch (err) {
        console.warn("⚠️ [Geo Pipeline] Strategia 1 (BigDataCloud) zawiodła, przełączam na Nominatim:", err);
    }

    // --- STRATEGIA 2: NOMINATIM OPENSTREETMAP (Zwiększony zoom do 14 dla precyzyjnego wykrywania miejscowości) ---
    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1`);
        const data = await response.json();

        if (data && data.address) {
            const addr = data.address;

            // Mapowanie polskich jednostek osadniczych (miasto, miasteczko, wieś, gmina lub ostatecznie powiat)
            const city = addr.city || addr.town || addr.village || addr.municipality || addr.suburb || addr.county || "Orzesze";
            const country = addr.country || "Polska";

            citySpan.innerText = city + ", ";
            countrySpan.innerText = country;
            console.log(`✅ [Geo Nominatim] Ustalono lokalizację: ${city}, ${country}`);
        } else {
            throw new Error("Brak prawidłowego węzła adresowego w strukturze OSM");
        }
    } catch (error) {
        console.error("❌ [Geo Critical] Wszystkie zewnętrzne bazy geokodowania zawiodły:", error);
        // Ostateczny, bezpieczny bezpiecznik dla interfejsu UI
        citySpan.innerText = "Orzesze, ";
        countrySpan.innerText = "Polska";
    }
}

window.forceGPS = async function () {
    const icon = document.querySelector('.ph-crosshair');
    if (icon) icon.classList.add('animate-spin');
    try {
        console.log("Wymuszanie lokalizacji przez API przeglądarki...");
        const coords = await getUserLocation();
        LAT = coords.lat;
        LON = coords.lon;
        weatherCache = null;
        window.weatherCache = null;
        aqiCache = null;
        await updateLocationName(LAT, LON);
        await updateActiveView();

        if (window.dzwon) window.dzwon();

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

function mapGcpWeatherToLottie(condition, isDay = 1) {
    if (!condition) {
        console.log("mapGcpWeatherToLottie: Brak condition! Zwracam domyślną ikonę.");
        return isDay ? 'sunny' : 'clearNight';
    }

    console.log(`Otrzymany stan pogody z GCP (OpenWeather): ${condition} | Pora doby: ${isDay ? 'Dzień' : 'Noc'}`);

    const cond = String(condition).toLowerCase().trim();

    // Clear n Sunny
    if (cond.includes('clear') || cond.includes('sunny')) {
        return isDay ? 'sunny' : 'clearNight';
    }

    // 2. Clouds
    if (cond.includes('clouds') || cond.includes('cloudy') || cond.includes('overcast')) {
        return isDay ? 'partlyCloudyDay' : 'cloudyNight';
    }

    // 3. Rain
    if (cond.includes('rain') || cond.includes('drizzle')) {
        if (isDay && (cond.includes('light') || cond.includes('patchy'))) {
            return 'sunRain';
        }
        return isDay ? 'rainy' : 'rainNight';
    }

    // 4. Thunderstorm
    if (cond.includes('thunderstorm') || cond.includes('storm')) {
        return 'storm';
    }

    // 5. Snow
    if (cond.includes('snow')) {
        return 'snow';
    }

    // 6. Fog and visibility restrictions (Mist, Smoke, Haze, Fog)
    if (cond.includes('mist') || cond.includes('smoke') || cond.includes('haze') || cond.includes('dust') || cond.includes('fog')) {
        return isDay ? 'fogSun' : 'fog';
    }

    // if nothing over isn't working choose between sunny if it's day otherwise pick clearNight
    return isDay ? 'sunny' : 'clearNight';
}

async function initGlobalCitiesWeather() {
    const contentContainer = document.querySelector('.js-scroll-content');
    if (!contentContainer) return;

    try {
        const weatherPromises = GLOBAL_METROPOLISES.map(city => {
            const url = `${FIREBASE_FUNCTION_URL}/getGoogleWeather?lat=${city.lat}&lon=${city.lon}`;
            return fetch(url)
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
                    onclick="handleGlobalCityClick(${cityConfig.lat}, ${cityConfig.lon}, '${cityConfig.name}', '${cityConfig.desc}')">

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

window.handleGlobalCityClick = async function (lat, lon, cityName, countryName) {
    window.LAT = lat;
    window.LON = lon;
    LAT = lat;
    LON = lon;

    weatherCache = null;
    window.weatherCache = null;
    aqiCache = null;

    const citySpan = document.getElementById('city-name');
    const countrySpan = document.getElementById('country-name');
    if (citySpan) citySpan.innerHTML = `${cityName},&ensp;`;
    if (countrySpan) countrySpan.textContent = countryName;

    if (typeof updateActiveView === 'function') {
        await updateActiveView();
    }

    if (typeof window.updateWeatherChart === 'function') {
        await window.updateWeatherChart();
    }

    if (window.dzwon) window.dzwon();
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGlobalCitiesWeather);
} else {
    initGlobalCitiesWeather();
}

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

function updateBellColor() {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;

    const targetSrc = "https://lottie.host/b927217a-5a32-454b-aaef-55efbd64ac93/nEMRZ9yVRs.lottie";
    const player = bell.dotLottie || bell;
    const isPlaying = player && !player.paused;

    const hasNotifications = (
        (window.skycastManager && (
            (window.skycastManager.queue && window.skycastManager.queue.length > 0) ||
            (window.skycastManager.history && window.skycastManager.history.length > 0)
        )) ||
        bell.getAttribute('data-has-notif') === 'true'
    );

    if (bell.getAttribute('src') !== targetSrc) {
        bell.setAttribute('src', targetSrc);
    }

    const applyStateAfterLoad = () => {
        if (!player) return;

        if (hasNotifications) {
            bell.setAttribute('data-has-notif', 'true');
            if (typeof player.pause === 'function') player.pause();
            safeSetFrame(player, 50);
        }
        else {
            bell.removeAttribute('data-has-notif');
            if (typeof player.pause === 'function') player.pause();
            safeSetFrame(player, 0);
        }
    };

    if (bell.dotLottie || bell.currentState === 'ready' || bell.isLoaded) {
        applyStateAfterLoad();
    } else {
        bell.removeEventListener('ready', applyStateAfterLoad);
        bell.addEventListener('ready', applyStateAfterLoad, { once: true });
    }
}

function triggerNewNotificationAnimation() {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;

    bell.setAttribute('data-has-notif', 'true');
    const targetSrc = "https://lottie.host/b927217a-5a32-454b-aaef-55efbd64ac93/nEMRZ9yVRs.lottie";

    if (bell.getAttribute('src') !== targetSrc) {
        bell.setAttribute('src', targetSrc);
        return;
    }

    const player = bell.dotLottie || bell;

    if (typeof player.setLoop === 'function') player.setLoop(false);
    else player.loop = false;
    safeSetFrame(player, 0);

    if (typeof player.play === 'function') {
        player.play();

        const LIMIT_FRAME = 50;
        const monitor = setInterval(() => {
            const currentFrame = player.currentFrame !== undefined ? player.currentFrame : (player.frame || 0);

            if (currentFrame >= LIMIT_FRAME) {
                if (typeof player.pause === 'function') player.pause();
                safeSetFrame(player, LIMIT_FRAME);
                clearInterval(monitor);
            }
        }, 30);

        setTimeout(() => clearInterval(monitor), 5000);
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const bodyElement = document.body;
    const themeToggle = document.getElementById('theme-toggle') || document.getElementById('theme-switch-input');

    // KROK 1 FIX: Zmieniamy klucz na 'theme' (taki sam jak w index.html)
    const savedTheme = localStorage.getItem('theme') || 'dark';

    if (savedTheme === 'light') {
        bodyElement.classList.add('light-theme');
        if (themeToggle) themeToggle.checked = false; // Jeśli light to checkbox odznaczony
    } else {
        bodyElement.classList.remove('light-theme');
        if (themeToggle) themeToggle.checked = true;  // Jeśli dark to checkbox zaznaczony
    }

    if (window.customElements && customElements.whenDefined) {
        customElements.whenDefined('dotlottie-wc').then(() => {
            updateBellColor();
        });
    } else {
        updateBellColor();
    }

    if (themeToggle) {
        themeToggle.addEventListener('change', async () => {
            let activeTheme = 'dark';
            if (!themeToggle.checked) {
                bodyElement.classList.add('light-theme');
                activeTheme = 'light';
            } else {
                bodyElement.classList.remove('light-theme');
                activeTheme = 'dark';
            }
            // KROK 1 FIX: Zapisujemy pod jednolitym kluczem 'theme'
            localStorage.setItem('theme', activeTheme);
            await saveThemeToFirebase(activeTheme);
            updateBellColor();
        });
    }

    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
    }

    // Wywołanie ładowania z Firebase (pamiętaj o wdrożeniu bezpiecznego fallbacku z poprzedniej odpowiedzi)
    await loadFromFirebase();

    try {
        console.log("Próba pobrania lokalizacji GPS...");
        const coords = await getUserLocation();
        LAT = coords.lat;
        LON = coords.lon;
        console.log("Pobrano dokładną lokalizację z urządzenia.");
    } catch (error) {
        console.warn("Błąd GPS, sprawdzam zapisane lokalizacje...");
        if (savedLocations && savedLocations.length > 0) {
            const home = savedLocations[0];
            LAT = parseFloat(home.lat);
            LON = parseFloat(home.lng);
            console.log(`Załadowano miasto z Firebase: ${home.name}`);
        } else {
            console.log("Brak GPS i zapisanych miast, używam domyślnej Warszawy.");
        }
    }

    await updateLocationName(LAT, LON);
    if (typeof setupNavigation === 'function') setupNavigation();

    await initWeather();
    if (typeof preloadSidebarData === 'function') preloadSidebarData();
});

document.addEventListener('click', (e) => {
    const inputEl = document.getElementById('city-input');
    const resultsEl = document.getElementById('search-results');
    if (!inputEl || !resultsEl) return;
    const clickedOutside = !inputEl.contains(e.target) && !resultsEl.contains(e.target);
    const clickedOnTrash = e.target.closest('.ph-trash') || e.target.closest('button[onclick*="removeCity"]');

    if (clickedOutside && !clickedOnTrash) {
        resultsEl.classList.add('hidden');
        inputEl.blur();
    }
});

window.selectCity = selectCity;
window.removeCity = removeCity;
window.setUnit = setUnit;

window.startBell = function () {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;
    const player = bell.dotLottie || bell;
    if (typeof player.setLoop === 'function') {
        player.setLoop(false);
    } else {
        player.loop = false;
    }

    if (typeof player.seek === 'function') player.seek(0);

    if (typeof player.play === 'function') {
        player.play();
        console.log("🔔 Animacja uruchomiona (tylko raz).");
    }
};

window.stopBell = function () {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;
    const player = bell.dotLottie || bell;
    if (typeof player.pause === 'function') {
        player.pause();
    }

    if (typeof player.setFrame === 'function') {
        player.setFrame(0);
    } else if (typeof player.seek === 'function') {
        player.seek(0);
    }
    console.log("🔕 Animacja dzwonka zatrzymana, ikona pozostaje.");
};

function resetNotificationBell() {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;
    bell.removeAttribute('data-has-notif');
    const player = bell.dotLottie || bell;
    safeSetFrame(player, 0);
    if (typeof player.pause === 'function') player.pause();

    if (window.skycastManager) {
        window.skycastManager.queue = [];
    }

    if (typeof EventDispatcher.renderHistoryList === 'function') {
        EventDispatcher.renderHistoryList();
        EventDispatcher.updateBadgeCount(true);
    }
}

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

function getActiveUserSubscriptions() {
    return cachedSubscriptions;
}

let lastProcessedSubscriptions = [];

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
        const baseUrl = isLocalhost
            ? "http://127.0.0.1:5002/weather-app-6874d/us-central1/fetchExternalService"
            : NOTIFICATION_FUNCTION_URL;

        const targetUrl = `${baseUrl}?serviceId=${serviceId}`;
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
                        console.table(payload.map(item => ({ Typ: item.type, Tytuł: item.title, Źródło: item.sourceName })));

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
                        console.table(payload.map(item => ({ Tytuł: item.title, Autor: item.author, Data: item.pubDate })));
                    }
                    break;
                case "samsung_galaxy":
                    if (payload && Array.isArray(payload)) {
                        console.log(`%c📱 [SkyCast Samsung Engine] Zsynchronizowano strumień Galaxy Insights!`, 'color: #3b82f6; font-weight: bold;');
                        console.log(`📥 Pobrano ${payload.length} najnowszych wpisów (SamMobile & Samsung Newsroom).`);
                        console.table(payload.map(item => ({ Tytuł: item.title, Autor: item.author, Data: item.pubDate })));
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

function getServiceButtonMarkup(serviceId) {
    const activeSubs = getActiveUserSubscriptions();
    const isFollowing = activeSubs.includes(serviceId);

    if (isFollowing) {
        return `<button class="js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-rose-500 text-white shadow-sm" data-service-id="${serviceId}" data-status="following">Following</button>`;
    } else {
        return `<button class="js-follow-btn w-auto py-0.5 px-2 rounded-md text-[10px] font-extrabold transition-all duration-200 bg-[var(--bg-unit-slider)] text-[var(--text-primary)] border border-[var(--glass-border)]" data-service-id="${serviceId}" data-status="follow">Follow</button>`;
    }
}

// ============================================================================
// --- MAIN DOM INITIALIZATION LOOP ---
// ============================================================================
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
                setTimeout(() => syncActiveNotificationFeeds(), 1000);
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
        card.className = `list-item-js rounded-2xl p-3.5 flex items-center gap-4 transition-all duration-150 cursor-pointer relative group`;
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