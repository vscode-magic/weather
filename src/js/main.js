import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import {
    getAuth,
    GoogleAuthProvider,
    signInWithPopup,
    signInWithCredential,
    signOut,
    onAuthStateChanged,
    setPersistence,
    browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyA1umqEJHBJGsxdmvweTPoAg2BJAoV6RwI",
    authDomain: "weather-app-6874d.firebaseapp.com",
    projectId: "weather-app-6874d",
    storageBucket: "weather-app-6874d.firebasestorage.app",
    messagingSenderId: "929093156634",
    appId: "1:929093156634:web:4254f5bfc2619b451eb6a3",
    measurementId: "G-185MQ9PWNE"
};

let FIREBASE_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const GCP_WEATHER_API_URL = "https://weather.googleapis.com/v1/current";

// if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
//     console.warn("🚀 Wykryto środowisko lokalne w VS Code. Przełączanie na Firebase Emulators...");

//     FIREBASE_FUNCTION_URL = "http://127.0.0.1:5001/weather-app-6874d/us-central1/getGoogleWeather";

//     Promise.all([
//         import("https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js"),
//         import("https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js")
//     ]).then(([{ connectFirestoreEmulator }, { connectAuthEmulator }]) => {

//         connectFirestoreEmulator(db, '127.0.0.1', 8081);
//         connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });

//         console.log("✅ Emulatory Firestore i Auth zostały poprawnie podłączone do aplikacji!");
//     }).catch(err => {
//         console.error("❌ Błąd podczas ładowania emulatorów Firebase:", err);
//     });
// }

setPersistence(auth, browserSessionPersistence)
    .then(() => {
        console.log("Persistence ustawione na browserSessionPersistence.");
    })
    .catch((error) => {
        console.error("Błąd ustawiania persistence:", error);
    });

const provider = new GoogleAuthProvider();

const localTheme = localStorage.getItem('theme') || 'dark';
if (localTheme === 'light') {
    document.body.classList.add('light-theme');
} else {
    document.body.classList.remove('light-theme');
}

async function syncWithFirebase() {
    const user = auth.currentUser;
    if (!user) return;

    try {
        const citiesToSync = savedLocations || [];
        const searchesToSync = lastSearches || [];
        const userDoc = doc(db, "users", user.uid);
        await setDoc(userDoc, {
            savedLocations: citiesToSync,
            lastSearches: searchesToSync.slice(0, 10),
            lastUpdated: new Date()
        }, { merge: true });
    } catch (e) {
        console.error("Błąd synchronizacji z Firebase:", e);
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

            // ==================== TUTAJ DODAJEMY NOWY KOD ====================
            // 1. Pobieramy motyw z Firebase (jeśli nie ma w bazie, domyślnie dajemy 'dark')
            const firebaseTheme = data.theme || 'dark';

            // 2. Zapisujemy pobrany motyw do lokalnej pamięci podręcznej
            localStorage.setItem('theme', firebaseTheme);

            // 3. Sprawdzamy nasz element przełącznika (checkboxa) na stronie
            const themeCheckbox = document.getElementById('theme-checkbox');

            // 4. Aplikujemy pobrany motyw na całą stronę i aktualizujemy przełącznik
            if (firebaseTheme === 'light') {
                document.body.classList.add('light-theme');
                if (themeCheckbox) themeCheckbox.checked = true;
            } else {
                document.body.classList.remove('light-theme');
                if (themeCheckbox) themeCheckbox.checked = false;
            }

            // 5. Odświeżamy kolory powiadomień (jeśli funkcja istnieje)
            if (typeof updateBellColor === 'function') updateBellColor();
            // =================================================================

            console.log("Dane użytkownika oraz motyw wczytane z Firebase");
        }
    } catch (e) {
        console.error("Błąd podczas wczytywania z Firebase:", e);
    }
}

let currentUnit = 'C';
const convertTemp = (tempC) => {
    return currentUnit === 'F' ? Math.round((tempC * 9 / 5) + 32) : Math.round(tempC);
};
let autocompleteService;
let geocoder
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
            reject("Geolokalizacja nie jest wspierana.");
        } else {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    resolve({
                        lat: position.coords.latitude,
                        lon: position.coords.longitude
                    });
                },
                (error) => { reject(error); },
                {
                    enableHighAccuracy: true,
                    timeout: 5000,
                    maximumAge: 0
                }
            );
        }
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
        const credential = GoogleAuthProvider.credential(response.credential);
        await signInWithCredential(auth, credential);
        console.log("Zalogowano pomyślnie przez One Tap");
    } catch (error) {
        console.error("Błąd logowania One Tap:", error);
    }
}
window.handleCredentialResponse = handleCredentialResponse;

window.initGoogleServices = function () {
    console.log("Google API dotarło do przeglądarki!");
    autocompleteService = new google.maps.places.AutocompleteService();

    geocoder = new google.maps.Geocoder();
    console.log("Usługi Google załadowane poprawnie.");
};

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

onAuthStateChanged(auth, async (user) => {
    const userIconDiv = document.querySelector('.user-icon');
    const rightSection = document.querySelector('.right-section');
    const mapElement = document.getElementById('map');
    const loginModal = document.querySelector('.login-modal');

    if (user) {
        console.log("Użytkownik jest zalogowany:", user.uid);
        if (loginModal) loginModal.style.display = 'none';
        if (userIconDiv) userIconDiv.innerHTML = `<img src="${user.photoURL}" class="w-full h-full rounded-full object-cover">`;
        if (rightSection) rightSection.style.display = 'flex';
        if (mapElement) mapElement.style.pointerEvents = 'auto';

        // --- POBIERANIE MOTYWU Z FIREBASE ---
        try {
            const userDocRef = doc(db, "users", user.uid);
            const userDoc = await getDoc(userDocRef);

            if (userDoc.exists() && userDoc.data().theme) {
                const savedTheme = userDoc.data().theme;
                localStorage.setItem('theme', savedTheme);
                document.body.classList.toggle('light-theme', savedTheme === 'light');
            }
        } catch (error) {
            console.error("Błąd podczas pobierania motywu:", error);
        }

        // --- POBIERANIE POWIADOMIEŃ Z FIREBASE ---
        await loadNotificationsFromFirebase(user.uid);

        await loadFromFirebase();
        refreshSavedLocationsWeather();
    } else {
        console.log("Brak aktywnej sesji użytkownika.");
        if (loginModal) loginModal.style.display = 'flex';
        if (userIconDiv) userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
        if (rightSection) rightSection.style.display = 'none';
        if (mapElement) mapElement.style.pointerEvents = 'none';

        // --- CZYSZCZENIE DANYCH PO WYLOGOWANIU ---
        if (window.skycastManager) {
            window.skycastManager.queue = [];
            updateBellColor(); // Ikona wróci do stanu bez powiadomień
        }

        savedLocations = [];
        localStorage.removeItem('savedLocations');
        refreshSavedLocationsWeather();

        // Logika Google One Tap...
        if (typeof google !== 'undefined' && google.accounts && google.accounts.id) {
            google.accounts.id.initialize({
                client_id: "929093156634-0gesi2lqdep8a2mfnomndtkg9cmoq78d.apps.googleusercontent.com",
                callback: handleCredentialResponse
            });
            google.accounts.id.prompt();
        }
    }
});

async function login() {
    try {
        await signInWithPopup(auth, provider);
    } catch (error) {
        console.error("Błąd logowania:", error);
    }
}

async function logout() {
    try {
        await signOut(auth);
        location.reload();
    } catch (error) {
        console.error("Błąd wylogowania:", error);
    }
}

document.addEventListener('DOMContentLoaded', () => {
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
});

function mapWMOToIcon(code, isDay = 1) {
    if (code === 0) {
        return isDay ? "sunny" : "clearNight";
    }

    if (code >= 1 && code <= 3) {
        if (!isDay) {
            return "cloudyNight";
        }
        if (code === 1 || code === 2) {
            return "partlyCloudyDay";
        }
        return "cloudy";
    }

    if (code === 45 || code === 48) {
        return isDay ? "fogSun" : "fog";
    }

    if (code >= 51 && code <= 67) {
        if (isDay && code <= 61) return "sunRain";
        return isDay ? "rainy" : "rainNight";
    }

    if (code >= 71 && code <= 77) {
        return "snow";
    }

    if (code >= 80 && code <= 82) {
        return isDay ? "sunRain" : "rainNight";
    }

    if (code === 85 || code === 86) {
        return "snow";
    }

    if (code >= 95) {
        return "storm";
    }

    return isDay ? "sunny" : "clearNight";
}

async function fetchHybridWeatherData() {
    try {
        const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&daily=weather_code,temperature_2m_max,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,surface_pressure_max,relative_humidity_2m_max&current_weather=true&timezone=auto&forecast_days=7`;

        const response = await fetch(meteoUrl);

        if (!response.ok) {
            throw new Error(`Serwer Open-Meteo zwrócił status: ${response.status}`);
        }

        const data = await response.json();

        if (!data || !data.daily) return [];

        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

        return data.daily.time.map((time, index) => {
            const date = new Date(time);
            const displayTemp = index === 0
                ? data.current_weather.temperature
                : data.daily.temperature_2m_max[index];

            return {
                day: days[date.getDay()],
                shortDay: shortDays[date.getDay()],
                time: date.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' }),
                temp: displayTemp,
                feel: data.daily.apparent_temperature_max[index],
                wind: `${data.daily.wind_speed_10m_max[index]} km/h`,
                pressure: `${data.daily.surface_pressure_max[index]} hPa`,
                humidity: `${data.daily.relative_humidity_2m_max[index]}%`,
                sunrise: data.daily.sunrise[index].split('T')[1],
                sunset: data.daily.sunset[index].split('T')[1],
                icon: mapWMOToIcon(data.daily.weather_code[index], index === 0 ? (new Date() < new Date(data.daily.sunset[0]) ? 1 : 0) : 1)
            };
        });
    } catch (error) {
        console.warn("%c[SkyCast API] Nie udało się pobrać prognozy 7-dniowej:", "color: #ef4444; font-weight: bold;", error.message);
        return [];
    }
}

async function fetchHourlyData() {
    if (window.weatherCache &&
        Math.abs(window.weatherCache.latitude - LAT) < 0.01 &&
        Math.abs(window.weatherCache.longitude - LON) < 0.01) {
        return window.weatherCache;
    }

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&current_weather=true&timezone=auto&daily=sunrise,sunset`;

        console.log(`%c[SkyCast API] Pobieranie nowych danych godzinowych dla LAT: ${LAT}, LON: ${LON}`, "color: #eab308; font-weight: bold;");
        const res = await fetch(url);
        if (!res.ok) throw new Error('Błąd serwera Open-Meteo');

        const data = await res.json();
        window.weatherCache = data;
        return data;
    } catch (e) {
        console.error("Błąd pobierania danych godzinowych z Open-Meteo:", e);
        return null;
    }
}

function initSearch() {
    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        console.log("Znaleziono pole wyszukiwania!");
        searchInput.addEventListener('focus', showInitialResults);
        searchInput.addEventListener('input', handleSearch);

        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const firstResult = resultsContainer.querySelector('.js-clickable-area');
                if (firstResult) firstResult.click();
            }
        });

    } else {
        console.error("BŁĄD: Nie znaleziono elementu #city-input w HTML!");
    }
}

async function renderHourlyView(isTomorrow = false) {
    const container = document.getElementById('forecast-view');
    if (!container) return;

    container.classList.add('h-[220px]', 'w-full', 'block');

    const data = await fetchHourlyData();
    if (!data || !data.hourly) return;

    const hourlyData = data.hourly;
    const dailyData = data.daily;

    let startIndex = 0;
    if (!isTomorrow) {
        const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
        const cityHour = new Date(cityTimeStr).getHours();
        startIndex = hourlyData.time.findIndex(t => new Date(t).getHours() === cityHour);
    } else {
        const todayInCity = new Date(new Date().toLocaleString("en-US", { timeZone: data.timezone }));
        const tomorrowDate = new Date(todayInCity);
        tomorrowDate.setDate(todayInCity.getDate() + 1);
        const targetDay = tomorrowDate.getDate();
        startIndex = hourlyData.time.findIndex(t => {
            const d = new Date(t);
            return d.getDate() === targetDay && d.getHours() === 0;
        });
    }
    if (startIndex === -1) startIndex = 0;

    const subset = {
        time: hourlyData.time.slice(startIndex, startIndex + 24),
        temp: hourlyData.temperature_2m.slice(startIndex, startIndex + 24),
        humidity: hourlyData.relative_humidity_2m.slice(startIndex, startIndex + 24),
        code: hourlyData.weather_code.slice(startIndex, startIndex + 24),
        isDay: hourlyData.is_day.slice(startIndex, startIndex + 24),
        rainChance: hourlyData.precipitation_probability ? hourlyData.precipitation_probability.slice(startIndex, startIndex + 24) : new Array(24).fill(0)
    };

    console.group(`[SkyCast Test] Kontener Szansy Opadów dla współrzędnych: ${LAT}, ${LON}`);
    if (hourlyData.precipitation_probability) {
        console.log("✓ Sukces: Kontener 'precipitation_probability' został prawidłowo pobrany z Open-Meteo.");
        console.log("Dane opadów na najbliższe 24h (subset.rainChance):", subset.rainChance);
    } else {
        console.warn("⚠️ Brak kontenera 'precipitation_probability' w hourlyData! Sprawdź parametry w url w fetchHourlyData.");
    }
    console.groupEnd();

    const dayIndex = isTomorrow ? 1 : 0;
    const sunEvents = [
        { hour: new Date(dailyData.sunrise[dayIndex]).getHours(), type: 'Sunrise' },
        { hour: new Date(dailyData.sunset[dayIndex]).getHours(), type: 'Sunset' }
    ];

    const minTemp = Math.min(...subset.temp);
    const maxTemp = Math.max(...subset.temp);
    const range = (maxTemp - minTemp) || 1;
    const svgHeight = 35;

    const columnWidth = 84;

    const points = subset.temp.map((t, i) => {
        const x = i * columnWidth + columnWidth / 2;
        const y = svgHeight - ((t - minTemp) / range * (svgHeight - 10) + 5);
        return { x, y };
    });

    let pathD = `M ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
        const cx = (points[i].x + points[i + 1].x) / 2;
        pathD += ` Q ${points[i].x} ${points[i].y}, ${cx} ${(points[i].y + points[i + 1].y) / 2}`;
    }
    pathD += ` T ${points[points.length - 1].x} ${points[points.length - 1].y}`;

    const columnFlexStyle = `style="width: clamp(76px, 5vw, 110px); min-width: clamp(76px, 5vw, 110px);"`;

    container.innerHTML = `
        <div class="today-ui-container w-full rounded-[24px] p-4 flex flex-col justify-between transition-all duration-300 border" 
             style="height: 220px; background-color: var(--bg-card); border-color: var(--glass-border); box-shadow: var(--mac-shadow);">
            <h3 class="text-[10px] font-bold tracking-[0.15em] uppercase mb-1 ml-2 transition-colors duration-300" style="color: var(--text-muted);">
                ${isTomorrow ? 'Prognoza Jutro' : 'Prognoza Godzinowa'}
            </h3>
            
            <div class="hourly-wrapper overflow-x-auto overflow-y-hidden w-full" style="scrollbar-width: none; -ms-overflow-style: none;">
                <div class="hourly-track relative flex flex-col min-w-max">
                    
                    <div class="flex items-end mb-1 justify-between w-full">
                        ${subset.time.map((time, i) => {
        const date = new Date(time);
        const h = date.getHours();
        const iconKey = mapWMOToIcon(subset.code[i], subset.isDay[i]);
        const event = sunEvents.find(e => e.hour === h);

        let timeLabel = (i === 0 && !isTomorrow) ? 'Teraz' : `${h}:00`;
        let labelStyle = "transition-colors duration-300";
        let inlineColor = "color: var(--text-light);";

        if (event) {
            timeLabel = event.type === 'Sunrise' ? 'Wschód' : 'Zachód';
            inlineColor = event.type === 'Sunrise' ? "color: #fdba74; font-weight: 700;" : "color: #818cf8; font-weight: 700;";
        }

        return `
                                <div class="hour-column flex flex-col items-center flex-1 shrink-0" ${columnFlexStyle}>
                                    <span class="text-[9px] mb-1.5 uppercase font-bold tracking-tighter ${labelStyle}" style="${inlineColor}">
                                        ${timeLabel}
                                    </span>
                                    <div class="w-9 h-9 mb-1.5">
                                        <dotlottie-wc src="${weatherIcons[iconKey]}" autoplay loop style="width:100%; height:100%"></dotlottie-wc>
                                    </div>
                                    <span class="text-[15px] font-bold tracking-tight transition-colors duration-300" style="color: var(--text-primary);">${convertTemp(subset.temp[i])}°</span>
                                    
                                    <span class="text-[9px] font-medium tracking-tighter mt-0.5 flex items-center gap-0.5 transition-colors duration-300" style="color: #60a5fa;">
                                        <i class="ph ph-drop text-[10px]"></i>${subset.humidity[i]}%
                                    </span>
                                </div>
                            `;
    }).join('')}
                    </div>

                    <div class="relative w-full h-[45px] my-1">
                        <svg class="absolute top-0 left-0 overflow-visible w-full" height="${svgHeight + 5}" viewBox="0 0 ${subset.time.length * columnWidth} ${svgHeight + 5}" preserveAspectRatio="none">
                            <path d="${pathD}" fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-linecap="round" class="opacity-30 transition-all duration-300" />
                            ${points.map(p => `<circle cx="${p.x}" cy="${p.y}" r="3" fill="var(--text-primary)" class="transition-all duration-300" />`).join('')}
                        </svg>
                    </div>

                    <div class="flex items-start justify-between w-full">
                        ${subset.humidity.map((h) => `
                            <div class="flex flex-col items-center flex-1 shrink-0" ${columnFlexStyle}>
                                <div class="w-3.5 h-3.5 mb-1 flex items-center justify-center">
                                    <svg viewBox="0 0 24 24" fill="none" class="w-full h-full stroke-blue-400 opacity-60" stroke-width="3">
                                        <path d="M12 21.5c-3.5 0-6.5-2.5-6.5-6.1 0-2.3 1.8-4.9 3.8-7.3 1.2-1.4 2.7-3.1 2.7-3.1s1.5 1.7 2.7 3.1c2 2.4 3.8 5 3.8 7.3 0 3.6-3 6.1-6.5 6.1z" />
                                    </svg>
                                </div>
                                <span class="text-[10px] font-bold tracking-tighter" style="color: #60a5fa;">${h}%</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </div>
        </div>
    `;

    setupScrollLogic(container.querySelector('.hourly-wrapper'));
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

function setupNavigation() {
    const navItems = document.querySelectorAll('.days-nav span');
    const aqiCheckbox = document.querySelector('#toggle-input');

    navItems.forEach(item => {
        item.addEventListener('click', async function () {
            if (aqiCheckbox) aqiCheckbox.checked = false;

            navItems.forEach(i => {
                i.classList.remove('text-white', 'text-[var(--text-primary)]');
                i.classList.add('text-gray-500', 'text-[var(--text-light)]');
            });
            this.classList.remove('text-gray-500', 'text-[var(--text-light)]');
            this.classList.add('text-white', 'text-[var(--text-primary)]');

            const viewType = this.innerText.toLowerCase();
            const container = document.querySelector('.days-weather');
            container.style.opacity = '0';
            currentView = this.innerText.toLowerCase();
            updateActiveView();

            setTimeout(async () => {
                if (viewType === 'today') {
                    await renderHourlyView(false);
                } else if (viewType === 'tomorrow') {
                    await renderHourlyView(true);
                } else {
                    await initWeather();
                }
                container.style.opacity = '1';
            }, 300);
        });
    });
}

async function updateActiveView() {
    const container = document.querySelector('.days-weather');
    const navItems = document.querySelectorAll('.days-nav span');
    if (!container) return;

    navItems.forEach(i => {
        const tabText = i.innerText.trim().toLowerCase();
        if (tabText === currentView) {
            i.classList.remove('text-gray-500', 'text-[var(--text-light)]');
            i.classList.add('text-white', 'text-[var(--text-primary)]');
        } else {
            i.classList.remove('text-white', 'text-[var(--text-primary)]');
            i.classList.add('text-gray-500', 'text-[var(--text-light)]');
        }
    });

    container.style.opacity = '0';

    if (currentView === 'today' || currentView === 'tomorrow') {
        container.innerHTML = `
            <section id="forecast-view" class="flex-1 flex-grow min-w-[360px] max-w-full h-[220px] flex items-center justify-center bg-[#1e1e20]/30 rounded-[2.5rem] border border-white/5">
                <span class="text-xs text-gray-500 text-[var(--text-light)] animate-pulse font-medium tracking-wider uppercase">Ładowanie prognozy...</span>
            </section>
            <section id="air-quality-view" class="flex-1 flex-grow min-w-[360px] max-w-full h-[220px] hidden opacity-0 transition-all duration-500"></section>
        `;
    }

    setTimeout(async () => {
        if (currentView === 'today' || currentView === 'tomorrow') {
            if (currentView === 'today') {
                await renderHourlyView(false);
            } else {
                await renderHourlyView(true);
            }
        } else {
            await initWeather();
        }
        container.style.opacity = '1';
    }, 300);
}

document.addEventListener('DOMContentLoaded', async () => {

    const savedTheme = localStorage.getItem('theme') || 'dark'; // Domyślnie 'dark', jeśli brak zapisu
    const themeCheckbox = document.getElementById('theme-checkbox'); // Upewnij się, że masz takie ID w HTML

    if (savedTheme === 'light') {
        document.body.classList.add('light-theme');
        if (themeCheckbox) themeCheckbox.checked = true;
    } else {
        document.body.classList.remove('light-theme');
        if (themeCheckbox) themeCheckbox.checked = false;
    }

    // Inicjalizacja dzwonka
    if (typeof updateBellColor === 'function') updateBellColor();

    // --- NOWY KOD: Obsługa kliknięcia w dzwonek ---
    const bell = document.getElementById('notificationBell');
    if (bell) {
        bell.addEventListener('click', () => {
            // Tutaj wstaw wywołanie funkcji otwierającej Twój panel powiadomień
            // np. toggleNotificationPanel(); 

            // Resetuje dzwonek (zdejmuje 'data-has-notif' i zeruje animację)
            if (typeof resetNotificationBell === 'function') {
                resetNotificationBell();
            }
        });
    }
    // ---------------------------------------------

    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
    }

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
    preloadSidebarData();
});


async function initWeather() {
    const container = document.querySelector('.days-weather');
    if (!container) return;

    const weatherData = await fetchHybridWeatherData();
    if (!weatherData || weatherData.length === 0) {
        container.innerHTML = '<p style="color:var(--text-primary); text-align:center; width:100%;">Problem z połączeniem API.</p>';
        return;
    }

    const fragment = document.createDocumentFragment();
    container.innerHTML = '';

    weatherData.forEach((data, index) => {
        const iconUrl = weatherIcons[data.icon];
        const block = document.createElement('div');

        block.className = `day-weather seven-days-block ${index === 0 ? 'active-block' : 'flex items-center flex-col justify-around'}`;

        block.innerHTML = `
            <div class="active-content flex-col w-full h-full overflow-hidden">
                <div class="flex items-center justify-between w-full bg-[#9dd1e2]/60 py-2 px-5 text-[16px] font-semibold text-black">
                    <span class="capitalize">${data.day}</span>
                    <span>${data.time}</span>
                </div>
                <div class="flex-1 px-5 py-4 flex flex-col justify-between text-black">
                    <div class="flex justify-between items-center w-full">
                        <div class="text-[64px] font-bold leading-none">${convertTemp(data.temp)}<span class="text-[32px] vertical-align-top">°</span></div>
                        
                        <div style="width: clamp(25%, 55%, 100%); max-width: 150px; max-height: 80px; aspect-ratio: 1 / 1; flex-shrink: 0; margin-left: auto; display: flex; justify-content: flex-end; align-items: center;">
                            <dotlottie-wc src="${iconUrl}" autoplay loop style="width: 100%; height: 100%; transform: scale(1.5); transform-origin: right center;"></dotlottie-wc>
                        </div>
                    </div>
                    
                    <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] leading-tight pb-2">
                        <div class="space-y-0.5">
                            <p><span class="opacity-60">Odczuwalna:</span> <b>${convertTemp(data.feel)}°</b></p>
                            <p><span class="opacity-60">Wiatr:</span> <b>${data.wind}</b></p>
                            <p><span class="opacity-60">Ciśnienie:</span> <b>${data.pressure}</b></p>
                        </div>
                        <div class="space-y-0.5 text-right">
                            <p><span class="opacity-60">Wilgotność:</span> <b>${data.humidity}</b></p>
                            <p><span class="opacity-60">Wschód:</span> <b>${data.sunrise}</b></p>
                            <p><span class="opacity-60">Zachód:</span> <b>${data.sunset}</b></p>
                        </div>
                    </div>
                </div>
            </div>
            <div class="inactive-content flex-col items-center justify-between w-full h-full py-4">
                <div class="text-[20px] text-[var(--text-primary)] font-medium capitalize">${data.shortDay}</div>
                <span class="line block w-10 h-[2px] bg-[#444] rounded"></span>
                <div style="height: 50px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
                    <dotlottie-wc src="${iconUrl}" autoplay loop style="width: 100%; height: 100%; transform: scale(1.4);"></dotlottie-wc>
                </div>
                <div class="text-[38px] text-[var(--text-primary)] font-bold leading-none">${convertTemp(data.temp)}°</div>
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

    // --- TRIGGER ENGLISH NOTIFICATIONS ---
    if (weatherData.length >= 2) {
        triggerConsoleNotifications(weatherData[0], weatherData[1]);
    }
}

// --- GLOBAL LOCK TO PREVENT DOUBLE LOGGING ---
if (window.skycastLogRendered === undefined) {
    window.skycastLogRendered = false;
}

const SkyCastTelemetry = {
    stats: { totalProcessed: 0, totalDropped: 0, soundErrors: 0, apiFailures: 0, startTime: Date.now() },
    logEvent(type) { if (this.stats[type] !== undefined) this.stats[type]++; },
    getReport() {
        return { ...this.stats, uptime: `${((Date.now() - this.startTime) / 1000).toFixed(1)}s`, queueLength: window.skycastManager?.queue?.length || 0 };
    }
};

const SkyCastDatabase = {
    icons: {
        info: '<i class="ph ph-info" style="font-weight: bold;"></i>',
        warning: '<i class="ph ph-warning" style="font-weight: bold;"></i>',
        critical: '<i class="ph ph-warning-diamond" style="font-weight: bold;"></i>',
        storm: '<i class="ph ph-cloud-lightning" style="font-weight: bold;"></i>',
        wind: '<i class="ph ph-wind" style="font-weight: bold;"></i>',
        tornado: '<i class="ph ph-tornado" style="font-weight: bold;"></i>',
        volcano: '<i class="ph ph-fire" style="font-weight: bold;"></i>',
        news: '<i class="ph ph-globe" style="font-weight: bold;"></i>',
        tech: '<i class="ph ph-cpu" style="font-weight: bold;"></i>',
        system: '<i class="ph ph-gear" style="font-weight: bold;"></i>',
        temperature: '<i class="ph ph-thermometer" style="font-weight: bold;"></i>',
        pressure: '<i class="ph ph-gauge" style="font-weight: bold;"></i>',
        flood: '<i class="ph ph-waves" style="font-weight: bold;"></i>',
        snow: '<i class="ph ph-snowflake" style="font-weight: bold;"></i>',
        uv: '<i class="ph ph-sun" style="font-weight: bold;"></i>',
        humidity: '<i class="ph ph-drop" style="font-weight: bold;"></i>'
    },
    priorities: { CRITICAL: 0, HIGH_ALERT: 1, WARNING: 2, INFO: 3, NEWS: 4 },

    // DOSTOSOWANE POD MOTYWY: Wykorzystanie zmiennych CSS oraz dynamicznych półprzezroczystych teł z blurami
    styles: {
        toastPopup: {
            position: "relative",
            width: "420px",
            background: "var(--toast-bg, rgba(26, 26, 30, 0.4))",
            backdropFilter: "blur(40px) saturate(210%)",
            webkitBackdropFilter: "blur(40px) saturate(210%)",
            border: "1px solid var(--toast-border, rgba(255, 255, 255, 0.08))",
            borderRadius: "24px",
            padding: "16px 20px",
            boxShadow: "0 30px 60px rgba(0, 0, 0, 0.25), 0 1px 3px rgba(0, 0, 0, 0.1)",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
            display: "flex",
            gap: "16px",
            alignItems: "center",
            pointerEvents: "auto",
            overflow: "hidden",
            willChange: "transform, opacity, filter"
        },
        panel: {
            position: "fixed",
            bottom: "24px",
            right: "24px",
            width: "440px",
            height: "560px",
            background: "var(--panel-bg, rgba(22, 22, 26, 0.55))",
            backdropFilter: "blur(50px) saturate(220%)",
            webkitBackdropFilter: "blur(50px) saturate(220%)",
            border: "1px solid var(--panel-border, rgba(255, 255, 255, 0.09))",
            borderRadius: "28px",
            boxShadow: "0 50px 100px rgba(0, 0, 0, 0.3), 0 0 1px rgba(255, 255, 255, 0.1)",
            zIndex: "99999",
            display: "flex",
            flexDirection: "column",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
            overflow: "hidden",
            visibility: "hidden",
            opacity: 0,
            willChange: "transform, opacity, filter"
        }
    },

    getAppleColor(type, priority) {
        if (priority === 0) return "linear-gradient(135deg, #ff453a, #d12c24)";
        if (priority === 1) return "linear-gradient(135deg, #ff9f0a, #e07b00)";
        if (priority === 2) return "linear-gradient(135deg, #ffd60a, #cca300)";

        switch (type) {
            case 'system': case 'tech': return "linear-gradient(135deg, #bf5af2, #4740b8)";
            case 'news': return "linear-gradient(135deg, #0a84ff, #0056b3)";
            case 'storm': case 'tornado': case 'volcano': return "linear-gradient(135deg, #ff453a, #ff9f0a)";
            case 'wind': case 'snow': case 'pressure': return "linear-gradient(135deg, #64d2ff, #007aff)";
            case 'uv': case 'temperature': return "linear-gradient(135deg, #ff9f0a, #ff3b30)";
            default: return "linear-gradient(135deg, #30d158, #249d41)";
        }
    },

    analyzeWeatherMetrics(today, tomorrow) {
        const alerts = [];
        const tTemp = today?.temp ?? today?.temperature ?? 24;
        const tWind = today?.windSpeed ?? today?.wind ?? 12;
        const tUv = today?.uvIndex ?? today?.uv ?? 7;
        const tPress = today?.pressure ?? 1004;
        const tSnow = today?.snowDepth ?? today?.snow ?? 0;
        const tomPress = tomorrow?.pressure ?? 991;

        if (tTemp > 15) {
            alerts.push({
                title: "Mild Weather Active",
                desc: `Ambient temperature is ${tTemp}°C. It's a good day to go outside.`,
                type: "temperature",
                tag: "WEATHER",
                priority: this.priorities.INFO
            });
        } else if (tTemp < 0) {
            alerts.push({
                title: "Freezing Conditions",
                desc: `Sub-zero temperatures detected (${tTemp}°C). Watch out for black ice and hazardous roads.`,
                type: "snow",
                tag: "SAFETY",
                priority: this.priorities.WARNING
            });
        }

        const pressureDrop = tPress - tomPress;
        if (pressureDrop > 12) {
            alerts.push({
                title: "Rapid Barometric Drop",
                desc: `Atmospheric pressure is falling sharply by ${pressureDrop.toFixed(0)} hPa. High probability of incoming severe storms.`,
                type: "pressure",
                tag: "BAROMETER",
                priority: this.priorities.HIGH_ALERT
            });
        }

        if (tUv >= 1) {
            alerts.push({
                title: "UV Radiation Detected",
                desc: `UV Index is currently at ${tUv}.`,
                type: "uv",
                tag: "ENVIRONMENT",
                priority: this.priorities.WARNING
            });
        }

        if (tWind > 25) {
            alerts.push({
                title: "Severe Gale Warning",
                desc: `Wind speeds are reaching ${tWind} m/s. Secure loose outdoor items and avoid forested areas.`,
                type: "wind",
                tag: "METEOROLOGY",
                priority: this.priorities.HIGH_ALERT
            });
        }

        if (tSnow > 5) {
            alerts.push({
                title: "Heavy Snow Accumulation",
                desc: `Significant snowfall detected (${tSnow} cm). Expect delays in local transit and reduced visibility.`,
                type: "snow",
                tag: "WINTER",
                priority: this.priorities.WARNING
            });
        }

        alerts.push({
            title: "Forecast Synchronized",
            desc: "Next 24-hour meteorological models successfully updated via Open-Meteo hyper-local cluster.",
            type: "info",
            tag: "SKYCAST",
            priority: this.priorities.INFO
        });

        return alerts;
    },

    async fetchExternalAlerts(lat, lon) {
        const targetLat = lat || LAT;
        const targetLon = lon || LON;

        // --- ŹRÓDŁO 1: REGIONALNE MODELE POGODOWE (Twoje obecne API) ---
        try {
            const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}&models=gem_regional&current=temperature_2m&timezone=auto`);
            if (response.ok) {
                const data = await response.json();
                if (data && data.current && typeof skycast !== 'undefined' && skycast.notify) {
                    skycast.notify(
                        "Global Forecast Sync",
                        `Regional satellite models synchronized for coordinates [${targetLat.toFixed(2)}, ${targetLon.toFixed(2)}].`,
                        "news",
                        "WEATHER NETWORK"
                    );
                }
            }
        } catch (e) { console.error("Błąd Open-Meteo Forecast:", e); }

        // --- ŹRÓDŁO 2: JAKOŚĆ POWIETRZA I SMOG (Nowe API Środowiskowe) ---
        try {
            const aqResponse = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${targetLat}&longitude=${targetLon}&current=pm10,pm2_5`);
            if (aqResponse.ok) {
                const aqData = await aqResponse.json();
                if (aqData && aqData.current) {
                    const pm25 = aqData.current.pm2_5;
                    // Jeśli norma pyłów PM2.5 jest przekroczona (np. powyżej 25 µg/m³)
                    if (pm25 > 25 && typeof skycast !== 'undefined' && skycast.notify) {
                        skycast.notify(
                            "Poor Air Quality Warning",
                            `Elevated particulate matter (PM2.5: ${pm25} µg/m³) detected in the local atmosphere. Consider limiting outdoor activities.`,
                            "storm",
                            "ENVIRONMENT"
                        );
                    }
                }
            }
        } catch (e) { console.error("Błąd Air Quality API:", e); }

        // --- ŹRÓDŁO 3: ZEWNĘTRZNY PORTAL INFORMACYJNY (Wiadomości ze Świata) ---
        try {
            // Pobieramy 2 najnowsze artykuły z otwartego portalu informacyjnego
            const newsResponse = await fetch('https://api.spaceflightnewsapi.net/v4/articles/?limit=2');
            if (newsResponse.ok) {
                const newsData = await newsResponse.json();
                if (newsData && newsData.results) {
                    newsData.results.forEach(article => {
                        if (typeof skycast !== 'undefined' && skycast.notify) {
                            // Tytuł artykułu i krótki wycinek treści (max 140 znaków)
                            skycast.notify(
                                article.title,
                                article.summary.substring(0, 140) + "...",
                                "news",
                                "WORLD NEWS"
                            );
                        }
                    });
                }
            }
        } catch (e) { console.error("Błąd Portalu Informacyjnego:", e); }
    },
};

const SkyCastSignalizer = {
    getComponent() { return document.getElementById('notificationBell'); },
    executeStart() {
        const bell = this.getComponent();
        if (!bell) return;
        try {
            if (typeof bell.play === 'function') bell.play();
            else if (bell.dotLottie && typeof bell.dotLottie.play === 'function') bell.dotLottie.play();
        } catch (err) { SkyCastTelemetry.logEvent('soundErrors'); }
    },
    executeStop() {
        const bell = this.getComponent();
        if (!bell) return;
        try {
            if (bell.dotLottie && typeof bell.dotLottie.stop === 'function') bell.dotLottie.stop();
            else if (typeof bell.stop === 'function') bell.stop();
        } catch (err) { }
    }
};



const NotificationFactory = {
    create(raw) {
        const cleanTitle = (raw.title || "Notification").trim();
        const cleanDesc = (raw.desc || "").trim();
        const inputString = cleanTitle + cleanDesc;
        let contentHash = 0;
        for (let i = 0; i < inputString.length; i++) {
            contentHash = (contentHash << 5) - contentHash + inputString.charCodeAt(i);
            contentHash |= 0;
        }
        return {
            id: raw.id || `sc_${Math.abs(contentHash)}`,
            title: cleanTitle,
            desc: cleanDesc,
            type: raw.type || "info",
            tag: raw.tag || "Alerts",
            priority: raw.priority !== undefined ? raw.priority : SkyCastDatabase.priorities.INFO,
            duration: raw.duration || window.skycastManager.config.defaultDuration,
            timestamp: raw.timestamp || Date.now(),
            formattedTime: raw.formattedTime || new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
            unread: raw.unread !== undefined ? raw.unread : true
        };
    }
};

window.skycastManager = {
    queue: [],
    history: [],
    seenToasts: [],
    isProcessing: false,
    panelOpen: false,
    scrollObserver: null,
    config: {
        defaultDuration: 5000,
        maxQueueSize: 100,
        initialGateDelay: 600,
        timeBetweenAlerts: 250
    }
};

const EventDispatcher = {
    init() {
        const manager = window.skycastManager;
        manager.history = JSON.parse(localStorage.getItem('skycast_notif_history')) || [];
        manager.seenToasts = JSON.parse(localStorage.getItem('skycast_seen_toasts')) || [];

        this.initScrollObserver();
        this.buildBellUI();
        this.buildPanelUI();

        // Podpięcie pod globalne eventy zmiany motywu w aplikacji w celu synchronizacji stylów inline GSAP
        document.getElementById('theme-checkbox')?.addEventListener('change', () => {
            setTimeout(() => this.syncThemeStyles(), 50);
        });

        const bellWrapper = document.getElementById('bellWrapper');
        const panel = document.getElementById('notification-center-panel');

        if (bellWrapper && panel) {
            bellWrapper.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePanel();
            });

            document.addEventListener('click', (e) => {
                if (manager.panelOpen && !panel.contains(e.target) && !bellWrapper.contains(e.target)) {
                    this.togglePanel(false);
                }
            });
        }

        document.getElementById('clear-all-notifs')?.addEventListener('click', () => this.clearAllHistory());

        this.renderHistoryList();
        this.updateBadgeCount(false);
    },

    // Dynamiczna synchronizacja obiektów zarządzanych przez JS w przypadku otwartego panelu podczas zmiany motywu
    syncThemeStyles() {
        const panel = document.getElementById('notification-center-panel');
        if (panel) {
            gsap.set(panel, {
                background: document.body.classList.contains('light-theme') ? "rgba(245, 245, 247, 0.6)" : "rgba(22, 22, 26, 0.55)",
                borderColor: document.body.classList.contains('light-theme') ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.09)"
            });
        }
    },

    initScrollObserver() {
        window.skycastManager.scrollObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                const element = entry.target;
                if (entry.isIntersecting) {
                    const isComingFromTop = entry.boundingClientRect.top < 0;
                    const initialY = isComingFromTop ? -20 : 20;

                    gsap.killTweensOf(element);
                    gsap.fromTo(element,
                        {
                            opacity: 0,
                            y: initialY,
                            scale: 0.95,
                            filter: "blur(6px)",
                            rotationX: isComingFromTop ? 4 : -4,
                            transformOrigin: "center center"
                        },
                        {
                            opacity: 1,
                            y: 0,
                            scale: 1,
                            filter: "blur(0px)",
                            rotationX: 0,
                            duration: 0.5,
                            ease: "expo.out",
                            clearProps: "transform,filter"
                        }
                    );
                } else {
                    gsap.killTweensOf(element);
                    gsap.set(element, { opacity: 0, filter: "blur(4px)" });
                }
            });
        }, {
            root: document.getElementById('notification-center-list'),
            threshold: 0.05,
            rootMargin: "5px 0px 5px 0px"
        });
    },

    buildBellUI() {
        const container = document.getElementById('skycast-bell-container');
        if (!container) return;

        // Definiujemy kolor dzwonka: text-zinc-700 dla jasnego motywu, text-white dla ciemnego (dark:)
        container.innerHTML = `
        <div id="bellWrapper" class="relative w-10 h-10 flex-shrink-0 flex items-center justify-center cursor-pointer">
            <div id="bellBg" class="absolute inset-0 bg-neutral-800/10 dark:bg-white/[0.02] border border-neutral-800/10 dark:border-white/[0.04] rounded-full transition-all duration-300 hover:bg-neutral-800/20 dark:hover:bg-white/[0.06] hover:scale-105"></div>

            <dotlottie-wc id="notificationBell"
                src="https://lottie.host/b927217a-5a32-454b-aaef-55efbd64ac93/nEMRZ9yVRs.lottie"
                class="text-zinc-700 transition-all duration-300"
                style="width: 100%; height: 100%; display: flex; z-index: 2;">
            </dotlottie-wc>

            <div id="notif-badge" class="absolute -top-1 -right-1 bg-[#0a84ff] text-white text-[10px] font-bold min-w-[18px] min-h-[18px] px-1 rounded-full flex items-center justify-center border-2 border-white dark:border-neutral-900 z-10 opacity-0 scale-0 box-border transition-all duration-150">0</div>
        </div>
                `;
    },

    buildPanelUI() {
        const container = document.getElementById('skycast-panel-container');
        if (!container) return;

        if (!document.getElementById('skycast-panel-styles')) {
            const styleTag = document.createElement('style');
            styleTag.id = 'skycast-panel-styles';
            styleTag.innerHTML = `
                /* Definicja natywnych tokenów motywów dla powiadomień */
                :root {
                    --toast-bg: rgba(26, 26, 30, 0.4);
                    --toast-border: rgba(255, 255, 255, 0.08);
                    --panel-bg: rgba(22, 22, 26, 0.55);
                    --panel-border: rgba(255, 255, 255, 0.09);
                    --notif-text-primary: #f5f5f7;
                    --notif-text-secondary: #9a9a9e;
                    --notif-text-expanded: #ccccd0;
                    --notif-item-hover: rgba(255, 255, 255, 0.03);
                    --notif-item-expanded-bg: rgba(45, 45, 52, 0.45);
                    --panel-header-line: rgba(255, 255, 255, 0.06);
                    --panel-header-bg: rgba(0, 0, 0, 0.15);
                }

                body.light-theme {
                    --toast-bg: rgba(255, 255, 255, 0.55);
                    --toast-border: rgba(0, 0, 0, 0.06);
                    --panel-bg: rgba(245, 245, 247, 0.65);
                    --panel-border: rgba(0, 0, 0, 0.08);
                    --notif-text-primary: #1d1d1f;
                    --notif-text-secondary: #6e6e73;
                    --notif-text-expanded: #333336;
                    --notif-item-hover: rgba(0, 0, 0, 0.02);
                    --notif-item-expanded-bg: rgba(0, 0, 0, 0.04);
                    --panel-header-line: rgba(0, 0, 0, 0.05);
                    --panel-header-bg: rgba(0, 0, 0, 0.03);
                }

                .center-notif-item {
                    height: 64px; 
                    box-sizing: border-box;
                    will-change: transform, opacity, filter;
                    perspective: 1000px;
                    background-color: transparent;
                    border-bottom: 1px solid var(--panel-header-line);
                    transition: background-color 0.2s ease;
                }
                .center-notif-item:hover {
                    background-color: var(--notif-item-hover);
                }
                .center-notif-item .notif-desc-text {
                    display: -webkit-box;
                    -webkit-line-clamp: 1;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                    white-space: normal;
                }
                .center-notif-item.expanded {
                    background-color: var(--notif-item-expanded-bg) !important;
                    border-color: var(--panel-border) !important;
                }
                .center-notif-item.expanded .notif-desc-text {
                    display: block !important;
                    -webkit-line-clamp: unset !important;
                    overflow: visible !important;
                    color: var(--notif-text-expanded) !important;
                }
                .center-notif-item .dismiss-single-btn {
                    opacity: 0;
                    transform: scale(0.8);
                    transition: opacity 0.2s ease, transform 0.2s ease, color 0.2s ease;
                }
                .center-notif-item:hover .dismiss-single-btn {
                    opacity: 1;
                    transform: scale(1);
                }
                .center-notif-item:hover .unread-dot-indicator {
                    display: none !important;
                }
                #notification-center-list {
                    scroll-behavior: smooth;
                    overscroll-behavior: contain;
                    -webkit-overflow-scrolling: touch;
                }
            `;
            document.head.appendChild(styleTag);
        }

        const panel = document.createElement('div');
        panel.id = "notification-center-panel";

        // Dynamiczne przypisanie bazowego zestawu stylów strukturalnych z bazy danych
        gsap.set(panel, SkyCastDatabase.styles.panel);

        panel.innerHTML = `
            <div class="p-5 flex items-center justify-between w-full box-border flex-shrink-0" style="border-bottom: 1px solid var(--panel-header-line); background: var(--panel-header-bg);">
                <div class="flex items-center gap-2">
                    <span style="color: var(--notif-text-primary); Hong-kong: sans-serif;确定; font-weight: 600; font-size: 16px; letter-spacing: -0.3px;">Notification Center</span>
                </div>
                <button id="clear-all-notifs" class="text-[12px] font-medium text-[#0a84ff] hover:opacity-80 bg-transparent border-none px-2 py-1 cursor-pointer transition-all">
                    Clear All
                </button>
            </div>
            <div id="notification-center-list" class="flex-1 overflow-y-auto p-4 space-y-2 w-full box-border" style="scrollbar-width: none; -ms-overflow-style: none;">
                <div id="notif-empty-state" class="text-center py-28 flex flex-col items-center gap-1">
                    <p style="font-size: 13px; font-weight: 400; color: var(--notif-text-secondary);">No Notifications</p>
                </div>
            </div>
        `;
        container.appendChild(panel);
    },

    togglePanel(forceState = null) {
        const manager = window.skycastManager;
        const panel = document.getElementById('notification-center-panel');
        if (!panel) return;

        const shouldOpen = forceState !== null ? forceState : !manager.panelOpen;
        if (shouldOpen === manager.panelOpen) return;

        manager.panelOpen = shouldOpen;

        if (shouldOpen) {
            this.markAllAsRead();
            this.syncThemeStyles(); // upewnij się, że kolory są zaktualizowane przed animacją wejścia
            gsap.killTweensOf(panel);
            gsap.set(panel, { visibility: "visible" });

            gsap.fromTo(panel,
                { opacity: 0, scale: 0.92, filter: "blur(15px)", y: 15 },
                { opacity: 1, scale: 1, filter: "blur(0px)", y: 0, duration: 0.45, ease: "back.out(1.15)" }
            );

            setTimeout(() => {
                const items = panel.querySelectorAll('.center-notif-item');
                items.forEach(item => manager.scrollObserver?.observe(item));
            }, 50);

        } else {
            gsap.killTweensOf(panel);
            gsap.to(panel, { opacity: 0, scale: 0.94, filter: "blur(12px)", y: 10, duration: 0.3, ease: "power2.inOut", onComplete: () => gsap.set(panel, { visibility: "hidden" }) });
        }
    },

    pushToQueue(rawNotification) {
        const manager = window.skycastManager;
        if (manager.queue.length >= manager.config.maxQueueSize) return;

        const validatedItem = NotificationFactory.create(rawNotification);
        if (manager.queue.some(item => item.id === validatedItem.id)) return;

        const wasSeenBefore = manager.seenToasts.includes(validatedItem.id);

        if (wasSeenBefore) {
            if (!manager.history.some(item => item.id === validatedItem.id)) {
                validatedItem.unread = false;
                manager.history.unshift(validatedItem);
                this.saveToStorage();
                this.renderHistoryList();
            }
            return;
        }

        manager.queue.push(validatedItem);
        manager.queue.sort((a, b) => a.priority - b.priority);

        if (!manager.history.some(item => item.id === validatedItem.id)) {
            manager.history.unshift(validatedItem);
            this.saveToStorage();
            this.renderHistoryList();
            this.updateBadgeCount(true);
        }

        if (!manager.isProcessing) {
            manager.isProcessing = true;
            setTimeout(() => this.executeDispatcherLoop(), manager.config.initialGateDelay);
        }
    },

    async executeDispatcherLoop() {
        const manager = window.skycastManager;
        const container = document.getElementById('skycast-toast-container');
        if (manager.queue.length === 0 || !container) {
            manager.isProcessing = false;
            return;
        }

        const activeItem = manager.queue.shift();
        SkyCastTelemetry.logEvent('totalProcessed');

        if (!manager.seenToasts.includes(activeItem.id)) {
            manager.seenToasts.push(activeItem.id);
            localStorage.setItem('skycast_seen_toasts', JSON.stringify(manager.seenToasts));
        }

        const toast = document.createElement('div');
        toast.style.marginBottom = "14px";

        // Zapewnienie aktualnych zmiennych motywu dla wstrzykiwanego popupu toastu
        gsap.set(toast, SkyCastDatabase.styles.toastPopup);
        toast.style.background = "var(--toast-bg)";
        toast.style.borderColor = "var(--toast-border)";

        const iconBox = document.createElement('div');
        iconBox.style.width = "40px";
        iconBox.style.height = "40px";
        iconBox.style.borderRadius = "12px";
        iconBox.style.display = "flex";
        iconBox.style.alignItems = "center";
        iconBox.style.justifyContent = "center";
        iconBox.style.flexShrink = 0;
        iconBox.style.color = "#ffffff";
        iconBox.style.fontSize = "22px";
        iconBox.style.boxShadow = "inset 0 -2px 4px rgba(0,0,0,0.15), 0 4px 12px rgba(0,0,0,0.2)";
        iconBox.style.background = SkyCastDatabase.getAppleColor(activeItem.type, activeItem.priority);
        iconBox.innerHTML = SkyCastDatabase.icons[activeItem.type] || SkyCastDatabase.icons.info;

        const textWrapper = document.createElement('div');
        textWrapper.style.cssText = "flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px;";

        textWrapper.innerHTML = `
            <div style="display: flex; align-items: baseline; justify-content: space-between;">
                <h4 class="apple-title" style="color: var(--notif-text-primary); font-size: 14px; font-weight: 600; margin: 0; letter-spacing: -0.2px;">${activeItem.title}</h4>
                <span style="font-size: 11px; color: var(--notif-text-secondary); font-weight: 400; margin-left: 8px; flex-shrink: 0; letter-spacing: -0.1px;">${activeItem.tag}</span>
            </div>
            <p class="apple-desc" style="color: var(--notif-text-secondary); font-size: 13px; font-weight: 400; line-height: 1.4; margin: 2px 0 0 0; word-wrap: break-word; white-space: normal; letter-spacing: -0.1px;">${activeItem.desc}</p>
        `;

        toast.appendChild(iconBox);
        toast.appendChild(textWrapper);
        container.appendChild(toast);

        toast.addEventListener('mouseenter', () => gsap.to(toast, { background: "var(--notif-item-expanded-bg)", border: "1px solid var(--panel-border)", duration: 0.2 }));
        toast.addEventListener('mouseleave', () => gsap.to(toast, { background: "var(--toast-bg)", border: "1px solid var(--toast-border)", duration: 0.2 }));

        SkyCastSignalizer.executeStart();

        const tl = gsap.timeline();
        gsap.set(toast, { opacity: 0, scale: 0.85, y: -15, filter: "blur(20px)" });

        tl.to(toast, { opacity: 1, scale: 1, y: 0, filter: "blur(0px)", duration: 0.55, ease: "back.out(1.1)" });
        tl.to(toast, { opacity: 0, scale: 0.92, y: 12, filter: "blur(15px)", duration: 0.4, ease: "power2.in" }, `+=${activeItem.duration / 1000}`);

        await new Promise(res => {
            tl.eventCallback("onComplete", () => {
                gsap.to(toast, {
                    height: 0, paddingTop: 0, paddingBottom: 0, marginBottom: 0, duration: 0.35, ease: "power4.out", onComplete: () => {
                        toast.remove();
                        SkyCastSignalizer.executeStop();
                        res();
                    }
                });
            });
        });

        setTimeout(() => this.executeDispatcherLoop(), manager.config.timeBetweenAlerts);
    },

    renderHistoryList() {
        const manager = window.skycastManager;
        const list = document.getElementById('notification-center-list');
        const emptyState = document.getElementById('notif-empty-state');
        if (!list) return;

        manager.scrollObserver?.disconnect();
        list.querySelectorAll('.center-notif-item').forEach(el => el.remove());

        if (!manager.history || manager.history.length === 0) {
            emptyState?.style.setProperty('display', 'flex', 'important');
            return;
        }

        emptyState?.style.setProperty('display', 'none', 'important');

        manager.history.forEach(item => {
            const row = document.createElement('div');
            row.className = "center-notif-item flex items-center gap-3.5 p-3 w-full box-border cursor-pointer";
            row.style.borderRadius = "16px";
            row.style.overflow = "hidden";
            row.style.opacity = "0";

            const itemColor = SkyCastDatabase.getAppleColor(item.type, item.priority);

            let actionAreaHtml = '';
            if (item.unread) {
                actionAreaHtml = `<div class="unread-dot-indicator" style="width: 6px; height: 6px; background: #0a84ff; border-radius: 99px; margin-left: 4px; flex-shrink: 0;"></div>`;
            }

            row.innerHTML = `
                <div style="width: 36px; height: 36px; background: ${itemColor}; border-radius: 10px; display: flex; items-center; justify-content: center; align-items: center; color: #fff; flex-shrink: 0; font-size: 18px; box-shadow: inset 0 -1px 2px rgba(0,0,0,0.2), 0 2px 4px rgba(0,0,0,0.12)">
                    ${SkyCastDatabase.icons[item.type] || SkyCastDatabase.icons.info}
                </div>
                <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center;">
                    <div style="display: flex; align-items: baseline; justify-content: space-between;">
                        <h5 style="color: var(--notif-text-primary); font-size: 13.5px; font-weight: 500; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: -0.1px;">${item.title}</h5>
                        <span style="color: var(--notif-text-secondary); font-size: 11px; font-weight: 400; flex-shrink: 0; margin-left: 6px;">${item.formattedTime}</span>
                    </div>
                    <p class="notif-desc-text" style="color: var(--notif-text-secondary); font-size: 12px; margin: 2px 0 0 0; line-height: 1.4; letter-spacing: -0.1px;">${item.desc}</p>
                </div>
                <div class="flex items-center justify-end" style="width: 24px; flex-shrink: 0; text-align: right;">
                    ${actionAreaHtml}
                    <button class="dismiss-single-btn text-neutral-400 hover:text-[#ff453a] dark:hover:text-white bg-transparent border-none cursor-pointer p-1" data-id="${item.id}" style="font-size: 16px; display: flex; align-items: center; justify-content: center;">
                        <i class="ph ph-x" style="font-weight: bold;"></i>
                    </button>
                </div>
            `;

            row.addEventListener('click', (e) => {
                const isExpanded = row.classList.contains('expanded');

                list.querySelectorAll('.center-notif-item.expanded').forEach(el => {
                    if (el !== row) {
                        el.classList.remove('expanded');
                        gsap.to(el, { height: 64, duration: 0.3, ease: "power2.out" });
                    }
                });

                if (isExpanded) {
                    row.classList.remove('expanded');
                    gsap.to(row, { height: 64, duration: 0.35, ease: "power3.out" });
                } else {
                    row.classList.add('expanded');
                    gsap.set(row, { height: "auto" });
                    const targetHeight = row.offsetHeight;
                    gsap.fromTo(row, { height: 64 }, { height: targetHeight, duration: 0.4, ease: "power3.out" });
                }
            });

            row.querySelector('.dismiss-single-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                this.dismissSingleNotification(item.id, row);
            });

            list.appendChild(row);

            if (manager.panelOpen) {
                manager.scrollObserver?.observe(row);
            }
        });
    },

    dismissSingleNotification(id, element) {
        const manager = window.skycastManager;
        manager.scrollObserver?.unobserve(element);

        gsap.to(element, {
            opacity: 0,
            x: -20,
            filter: "blur(8px)",
            duration: 0.3,
            ease: "power2.in",
            onComplete: () => {
                manager.history = manager.history.filter(item => item.id !== id);
                this.saveToStorage();

                gsap.to(element, {
                    height: 0,
                    paddingTop: 0,
                    paddingBottom: 0,
                    marginTop: 0,
                    marginBottom: 0,
                    borderWidth: 0,
                    duration: 0.25,
                    ease: "power3.out",
                    onComplete: () => {
                        element.remove();
                        this.renderHistoryList();
                        this.updateBadgeCount(true);
                    }
                });
            }
        });
    },

    markAllAsRead() {
        const manager = window.skycastManager;
        manager.history.forEach(item => item.unread = false);
        this.saveToStorage();
        setTimeout(() => {
            this.updateBadgeCount(true);
        }, 350);
    },

    updateBadgeCount(animate = true) {
        const badge = document.getElementById('notif-badge');
        if (!badge) return;

        const unreadCount = window.skycastManager.history.filter(item => item.unread).length;

        if (unreadCount > 0) {
            badge.innerText = unreadCount;
            gsap.killTweensOf(badge);

            if (animate && gsap.getProperty(badge, "opacity") === 0) {
                gsap.fromTo(badge, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: "back.out(2)" });
            } else if (animate) {
                gsap.timeline()
                    .to(badge, { scale: 1.25, duration: 0.1, ease: "power1.out" })
                    .to(badge, { scale: 1, duration: 0.25, ease: "back.out(2.5)" });
            } else {
                gsap.set(badge, { scale: 1, opacity: 1 });
            }
        } else {
            badge.innerText = "0";
            gsap.killTweensOf(badge);
            gsap.to(badge, { scale: 0, opacity: 0, duration: 0.2, ease: "power1.in" });
        }
    },

    clearAllHistory() {
        const manager = window.skycastManager;
        const list = document.getElementById('notification-center-list');
        const items = list?.querySelectorAll('.center-notif-item');

        if (items && items.length > 0) {
            items.forEach(el => manager.scrollObserver?.unobserve(el));
            gsap.to(items, {
                opacity: 0,
                x: -15,
                filter: "blur(6px)",
                stagger: 0.02,
                duration: 0.25,
                ease: "power2.in",
                onComplete: () => {
                    manager.history = [];
                    this.saveToStorage();
                    this.renderHistoryList();
                    this.updateBadgeCount(true);
                }
            });
        }
    },

    saveToStorage() {
        const history = window.skycastManager.history;

        localStorage.setItem('skycast_notif_history', JSON.stringify(history));

        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase(history);
        }
    }
};

window.skycast = {
    notify: (title, desc, type, tag, dur) => {
        let calculatedPriority = SkyCastDatabase.priorities.INFO;
        if (type === 'tornado' || type === 'volcano') calculatedPriority = SkyCastDatabase.priorities.CRITICAL;
        else if (type === 'storm') calculatedPriority = SkyCastDatabase.priorities.HIGH_ALERT;
        else if (type === 'wind' || type === 'snow') calculatedPriority = SkyCastDatabase.priorities.WARNING;

        EventDispatcher.pushToQueue({ title, desc, type, tag, priority: calculatedPriority, duration: dur });

        // --- ZAPISUJEMY DO FIREBASE ---
        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase(window.skycastManager.queue);
        }

        if (typeof triggerNewNotificationAnimation === 'function') {
            triggerNewNotificationAnimation();
        }
    },

    pushAlert: (alertPayload) => {
        EventDispatcher.pushToQueue(alertPayload);

        // --- ZAPISUJEMY DO FIREBASE ---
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

        // --- AKTUALIZUJEMY FIREBASE (czyścimy go) ---
        if (typeof saveNotificationsToFirebase === 'function') {
            saveNotificationsToFirebase([]); // Wysyłamy pustą tablicę do Firebase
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

    // Przekazanie danych do zaawansowanego analizatora pogody w celu wygenerowania bogatej listy alertów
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
    const container = document.querySelector('.days-weather');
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

            // Dostosowanie klas: zamiana bg-[#9dd1e2]/60 na zmienne CSS lub klasy zależne od motywu, 
            // a text-black / text-white na elastyczne klasy kontrolowane przez główny widok.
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
                            <div class="text-right" style="max-width: 150px;">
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
                    <div style="height: 50px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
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

// ==========================================================================
// AUTOMATYCZNY SYSTEM DIALOGU POWIADOMIEŃ SKYCAST
// ==========================================================================
window.dzwon = async function () {
    const bellComponent = document.getElementById('notificationBell');
    const popup = document.getElementById('skycast-notification');

    if (!popup) {
        console.error("System alertów: Nie znaleziono elementu #skycast-notification w DOM.");
        return;
    }

    if (popup.classList.contains('show')) return;

    // Sprawdzenie, czy aktywny jest jasny motyw
    const isLightTheme = document.body.classList.contains('light-theme');

    try {
        if (bellComponent) {
            // Jeśli tryb jasny: konwertujemy biały dzwonek na ciemnoszary (zinc-700) przy użyciu filtra CSS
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

                // Opcjonalnie: reset filtra po zakończeniu animacji (lub zachowanie spójności)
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
    const container = document.querySelector('.days-weather');
    container.style.opacity = '0';

    setTimeout(async () => {
        if (e.target.checked) {
            await renderAirQuality();
        } else {
            const activeNavItem = document.querySelector('.days-nav span.text-white, .days-nav span.font-bold');
            const activeView = activeNavItem ? activeNavItem.innerText.toLowerCase() : '7 days';

            if (activeView === 'today') {
                await renderHourlyView(false);
            } else if (activeView === 'tomorrow') {
                await renderHourlyView(true);
            } else {
                await initWeather();
            }
        }
        container.style.opacity = '1';
    }, 300);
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

        // Użycie klas uniwersalnych i zmiennych CSS dla kart miast w sidebarze (np. bg-white/5 zamienione na dynamiczną klasę border/tła)
        htmlContent += `
            <div class="js-scroll-list-item-v2 city-card-compact flex items-center justify-between text-[var(--text-primary)] transition-all duration-500 ease-out group cursor-pointer hover:bg-white/5 dark:hover:bg-white/5 light:hover:bg-black/5 p-2 rounded-xl"
                 onclick="selectCity(${lat}, ${lon}, '${cityName.replace(/'/g, "\\'")}', '${cityId}')"
                 style="opacity: 1; transform: scale(1);">
                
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

    // Zamiast podmieniać text-gray-500 na text-white na sztywno,
    // operujemy na klasach semantycznych przypisanych do motywów (odpowiedzialność w CSS)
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
    // Wsparcie selektora dla obu wariantów klas aktywnych w menu dni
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

    if (!autocompleteService) {
        if (typeof google !== 'undefined' && google.maps && google.maps.places) {
            autocompleteService = new google.maps.places.AutocompleteService();
        } else {
            console.error("Google Maps API nie zostało jeszcze załadowane.");
            return;
        }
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
        // Dostosowanie nagłówka: dynamiczne kolory obramowania i tekstu (var)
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
        // Elastyczny hover dopasowany do jasnego i ciemnego tła list wyszukiwania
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
    LAT = parseFloat(lat);
    LON = parseFloat(lng);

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

    await updateActiveView();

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

    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10&addressdetails=1`);
        const data = await response.json();

        const city = data.address.city || data.address.town || data.address.village || data.address.suburb || "Nieznane miasto";
        const country = data.address.country || "";
        citySpan.innerText = city + ", ";
        countrySpan.innerText = country;
    } catch (error) {
        console.error("Błąd pobierania nazwy lokalizacji:", error);
        citySpan.innerText = "Lokalizacja, ";
        countrySpan.innerText = "Błąd";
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

    // 6. Mgła i ograniczenie widoczności (Mist, Smoke, Haze, Fog)
    if (cond.includes('mist') || cond.includes('smoke') || cond.includes('haze') || cond.includes('dust') || cond.includes('fog')) {
        return isDay ? 'fogSun' : 'fog';
    }

    // Awaryjny powrót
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

            // Zmiana klas na elastyczne zmienne CSS – pełna spójność z light-theme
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

    // Dynamiczny dobór koloru tekstu w konsoli (żeby ciekawostka nie zniknęła na białym tle DevTools)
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

    // Najważniejsza metoda dla dotlottie-wc to setFrame
    if (typeof player.setFrame === 'function') {
        player.setFrame(frame);
    }
    // Jeśli nie ma setFrame, próbujemy goToAndStop (dla kompatybilności z lottie-web)
    else if (typeof player.goToAndStop === 'function') {
        player.goToAndStop(frame, true);
    }
    // Jeśli biblioteka nie pozwala na skakanie po klatkach, po prostu pauzujemy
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

            // ZAMIANA: Używamy pomocnika zamiast seek
            safeSetFrame(player, 50);
        }
        else {
            bell.removeAttribute('data-has-notif');
            if (typeof player.pause === 'function') player.pause();

            // ZAMIANA: Używamy pomocnika zamiast seek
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

    // ZAMIANA: Używamy pomocnika zamiast seek
    safeSetFrame(player, 0);

    if (typeof player.play === 'function') {
        player.play();

        const LIMIT_FRAME = 50;
        const monitor = setInterval(() => {
            const currentFrame = player.currentFrame !== undefined ? player.currentFrame : (player.frame || 0);

            if (currentFrame >= LIMIT_FRAME) {
                if (typeof player.pause === 'function') player.pause();

                // ZAMIANA: Używamy pomocnika zamiast seek
                safeSetFrame(player, LIMIT_FRAME);

                clearInterval(monitor);
            }
        }, 30);

        setTimeout(() => clearInterval(monitor), 5000);
    }
}

// Funkcja pomocnicza do zapisu wybranego motywu w Firebase Firestore
async function saveThemeToFirebase(themeName) {
    const auth = getAuth();
    if (auth.currentUser) {
        try {
            // Zakładam, że instancja bazy 'db' jest już zdefiniowana wyżej w pliku main.js
            const userDocRef = doc(db, "users", auth.currentUser.uid);
            await setDoc(userDocRef, { theme: themeName }, { merge: true });
            console.log(`💾 Zsynchronizowano motyw [${themeName}] z Firebase.`);
        } catch (error) {
            console.error("Błąd zapisu motywu w Firebase:", error);
        }
    }
}

// ==========================================
// INICJALIZACJA STRONY I MOTYWU
// ==========================================

document.addEventListener('DOMContentLoaded', async () => {
    const bodyElement = document.body;

    // Obsługuje oba ID z Twojego kodu HTML
    const themeToggle = document.getElementById('theme-toggle') || document.getElementById('theme-switch-input');

    // Klucz 'app-theme' z Twojego oryginalnego kodu
    const savedTheme = localStorage.getItem('app-theme') || 'dark';

    // 1. Natychmiastowe ładowanie motywu z localStorage (zapobiega resetom przy F5)
    if (savedTheme === 'light') {
        bodyElement.classList.add('light-theme');
        if (themeToggle) themeToggle.checked = false;
    } else {
        bodyElement.classList.remove('light-theme');
        if (themeToggle) themeToggle.checked = true;
    }

    // Czekamy na definicję komponentu i bezpiecznie aktualizujemy dzwonek (Naprawia F5)
    if (window.customElements && customElements.whenDefined) {
        customElements.whenDefined('dotlottie-wc').then(() => {
            updateBellColor();
        });
    } else {
        updateBellColor();
    }

    // 2. Obsługa zmiany motywu przy przełączniku z integracją Firebase i localStorage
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

            // Zapis lokalny
            localStorage.setItem('app-theme', activeTheme);

            // Zapis w Firebase Firestore
            await saveThemeToFirebase(activeTheme);

            // Bezpieczna zmiana SRC i klatki dzwonka
            updateBellColor();
        });
    }

    // 3. Pełny cykl startowy Twojej aplikacji (Wyszukiwarka, Firebase, GPS)
    searchInput = document.getElementById('city-input');
    resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
    }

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

// Obsługa kliknięć poza wyszukiwarką miast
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

// Wystawienie funkcji do zasięgu globalnego
window.selectCity = selectCity;
window.removeCity = removeCity;
window.setUnit = setUnit;

window.startBell = function () {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;

    // Pobieramy instancję playera
    const player = bell.dotLottie || bell;

    // 1. Wymuszamy wyłączenie pętli
    if (typeof player.setLoop === 'function') {
        player.setLoop(false);
    } else {
        player.loop = false; // Alternatywny sposób dla niektórych wersji
    }

    // 2. Restartujemy animację
    if (typeof player.seek === 'function') player.seek(0);

    // 3. Uruchamiamy
    if (typeof player.play === 'function') {
        player.play();
        console.log("🔔 Animacja uruchomiona (tylko raz).");
    }
};

window.stopBell = function () {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;
    const player = bell.dotLottie || bell;

    // Tylko pauza, nie usuwamy ikony/atrybutów, które powodowały znikanie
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

async function resetNotificationBell() {
    const bell = document.getElementById('notificationBell');
    if (!bell) return;

    // 1. Reset wizualny
    bell.removeAttribute('data-has-notif');
    const player = bell.dotLottie || bell;
    safeSetFrame(player, 0);
    if (typeof player.pause === 'function') player.pause();

    // 2. CZYŚCIMY KOLEJKĘ (Oznaczamy jako przeczytane)
    if (window.skycastManager) {
        window.skycastManager.queue = []; // Czyścimy lokalnie
    }

    // 3. Zapisujemy pustą kolejkę do Firebase (tak, to kluczowe!)
    await saveNotificationsToFirebase([]);

    console.log("🔔 Powiadomienia przejrzane i zsynchronizowane jako przeczytane.");
}

async function saveNotificationsToFirebase(notifications) {
    const auth = getAuth();
    if (!auth.currentUser) {
        console.warn("⚠️ Próba zapisu powiadomień, ale użytkownik nie jest zalogowany.");
        return;
    }

    console.log("💾 Próba zapisu powiadomień do Firebase. Liczba:", notifications.length);

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        await setDoc(userRef, {
            notifications: notifications,
            updatedAt: new Date()
        }, { merge: true });
        console.log("✅ Powiadomienia pomyślnie zapisane w chmurze.");
    } catch (error) {
        console.error("❌ BŁĄD ZAPISU powiadomień w Firebase:", error);
    }
}

// Pobieranie powiadomień z Firebase
async function loadNotificationsFromFirebase() {
    const auth = getAuth();
    if (!auth.currentUser) return; // Tylko jeśli zalogowany

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        const docSnap = await getDoc(userRef);

        if (docSnap.exists() && docSnap.data().notifications) {
            const savedNotifs = docSnap.data().notifications;

            // Aktualizujemy lokalny obiekt skycastManager
            if (window.skycastManager) {
                window.skycastManager.queue = savedNotifs;
                // Opcjonalnie odśwież UI
                updateBellColor();
            }
            console.log("📥 Powiadomienia załadowane z chmury.");
        }
    } catch (error) {
        console.error("Błąd ładowania powiadomień:", error);
    }
}