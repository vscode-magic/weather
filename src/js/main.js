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

const FIREBASE_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app";
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const GCP_WEATHER_API_URL = "https://weather.googleapis.com/v1/current";

setPersistence(auth, browserSessionPersistence)
    .then(() => {
        console.log("Persistence ustawione na browserSessionPersistence.");
    })
    .catch((error) => {
        console.error("Błąd ustawiania persistence:", error);
    });

const provider = new GoogleAuthProvider();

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

            console.log("Dane użytkownika wczytane z Firebase");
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

window.onload = function () {
    google.accounts.id.initialize({
        client_id: "929093156634-0gesi2lqdep8a2mfnomndtkg9cmoq78d.apps.googleusercontent.com",
        callback: handleCredentialResponse
    });
    google.accounts.id.prompt();
};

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
    fogSun: "https://lottie.host/3cec7945-b8e2-4cb4-8d6c-b62135acee44/GE1z3ecAcH.lottie"
};

window.weatherIcons = weatherIcons;

onAuthStateChanged(auth, async (user) => {
    const userIconDiv = document.querySelector('.user-icon');
    const rightSection = document.querySelector('.right-section');
    const mapElement = document.getElementById('map');
    const loginModal = document.querySelector('.login-modal');

    if (user) {
        console.log("Użytkownik jest zalogowany:", user.uid);
        if (loginModal) {
            loginModal.style.display = 'none';
        }
        if (userIconDiv) {
            userIconDiv.innerHTML = `<img src="${user.photoURL}" class="w-full h-full rounded-full object-cover">`;
        }
        if (rightSection) rightSection.style.display = 'flex';
        if (mapElement) mapElement.style.pointerEvents = 'auto';

        await loadFromFirebase();
        refreshSavedLocationsWeather();
    } else {
        console.log("Brak aktywnej sesji użytkownika.");
        if (loginModal) {
            loginModal.style.display = 'flex';
        }
        if (userIconDiv) userIconDiv.innerHTML = '<i class="ph ph-user"></i>';
        if (rightSection) rightSection.style.display = 'none';
        if (mapElement) mapElement.style.pointerEvents = 'none';
        savedLocations = [];
        localStorage.removeItem('savedLocations');
        refreshSavedLocationsWeather();
    }
});

// Funkcja logowania (możesz ją podpiąć pod kliknięcie w ikonę usera)
async function login() {
    try {
        await signInWithPopup(auth, provider);
    } catch (error) {
        console.error("Błąd logowania:", error);
    }
}

// Funkcja wylogowania dla przycisku w aside
async function logout() {
    try {
        await signOut(auth);
        location.reload(); // Odśwież, aby zresetować stan aplikacji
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

        // POPRAWKA 1: Zabezpieczenie przed awarią serwera (np. status 502, 429 itp.)
        if (!response.ok) {
            throw new Error(`Serwer Open-Meteo zwrócił status: ${response.status}`);
        }

        const data = await response.json();

        // Zabezpieczenie na wypadek, gdyby JSON był pusty lub niekompletny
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

        document.addEventListener('click', (e) => {
            if (!searchInput.contains(e.target) && !resultsContainer.contains(e.target)) {
                resultsContainer.classList.add('hidden');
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
    const columnWidth = 72;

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

    const columnFlexStyle = `style="width: clamp(68px, 4.8vw, 110px);"`;

    container.innerHTML = `
        <div class="today-ui-container w-full bg-[#1e1e20] rounded-[2.5rem] p-4 shadow-2xl border border-white/5 overflow-hidden flex flex-col justify-between" style="height: 220px;">
            <h3 class="text-gray-400 text-[10px] font-bold tracking-[0.15em] opacity-50 uppercase mb-1 ml-2">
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
        const currentRainChance = subset.rainChance[i];

        let timeLabel = (i === 0 && !isTomorrow) ? 'Teraz' : `${h}:00`;
        let labelStyle = "text-gray-500";

        if (event) {
            timeLabel = event.type === 'Sunrise' ? 'Wschód' : 'Zachód';
            labelStyle = event.type === 'Sunrise' ? "text-orange-300 font-bold" : "text-indigo-400 font-bold";
        }

        return `
                                <div class="hour-column flex flex-col items-center flex-1 shrink-0" ${columnFlexStyle}>
                                    <span class="text-[9px] mb-1.5 uppercase font-bold tracking-tighter ${labelStyle}">
                                        ${timeLabel}
                                    </span>
                                    <div class="w-9 h-9 mb-1.5">
                                        <dotlottie-wc src="${weatherIcons[iconKey]}" autoplay loop style="width:100%; height:100%"></dotlottie-wc>
                                    </div>
                                    <span class="text-[15px] font-bold text-white tracking-tight">${convertTemp(subset.temp[i])}°</span>
                                    
                                    <span class="text-[9px] font-medium text-blue-400 opacity-80 tracking-tighter mt-0.5 flex items-center gap-0.5">
                                        <i class="ph ph-drop text-[10px]"></i>${subset.humidity[i]}%
                                    </span>
                                </div>
                            `;
    }).join('')}
                    </div>

                    <div class="relative w-full h-[45px]">
                        <svg class="absolute top-0 left-0 overflow-visible w-full" height="${svgHeight + 5}" viewBox="0 0 ${subset.time.length * columnWidth} ${svgHeight + 5}" preserveAspectRatio="none">
                            <path d="${pathD}" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="2.5" stroke-linecap="round" />
                            ${points.map(p => `<circle cx="${p.x}" cy="${p.y}" r="3" fill="#ffffff" />`).join('')}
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
                                <span class="text-[10px] font-black text-blue-400/90 tracking-tighter">${h}%</span>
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
                i.classList.remove('text-white');
                i.classList.add('text-gray-500');
            });
            this.classList.remove('text-gray-500');
            this.classList.add('text-white');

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
            i.classList.remove('text-gray-500');
            i.classList.add('text-white');
        } else {
            i.classList.remove('text-white');
            i.classList.add('text-gray-500');
        }
    });

    container.style.opacity = '0';

    if (currentView === 'today' || currentView === 'tomorrow') {
        container.innerHTML = `
            <section id="forecast-view" class="flex-1 flex-grow min-w-[360px] max-w-full h-[220px] flex items-center justify-center bg-[#1e1e20]/30 rounded-[2.5rem] border border-white/5">
                <span class="text-xs text-gray-500 animate-pulse font-medium tracking-wider uppercase">Ładowanie prognozy...</span>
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

    initWeather();
    preloadSidebarData();
});

async function initWeather() {
    const container = document.querySelector('.days-weather');
    if (!container) return;

    const weatherData = await fetchHybridWeatherData();
    if (!weatherData || weatherData.length === 0) {
        container.innerHTML = '<p style="color:white; text-align:center; width:100%;">Problem z połączeniem API.</p>';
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
                <div class="text-[20px] text-white font-medium capitalize">${data.shortDay}</div>
                <span class="line block w-10 h-[2px] bg-[#444] rounded"></span>
                <div style="height: 50px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
                    <dotlottie-wc src="${iconUrl}" autoplay loop style="width: 100%; height: 100%; transform: scale(1.4);"></dotlottie-wc>
                </div>
                <div class="text-[38px] text-white font-bold leading-none">${convertTemp(data.temp)}°</div>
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
                if (val <= 50) return 0;  // Good
                if (val <= 100) return 1; // Moderate
                if (val <= 150) return 2; // Unhealthy for sensitive groups
                if (val <= 200) return 3; // Unhealthy
                return 4;                 // Very Unhealthy/Hazardous
            };

            const level = getAqiLevel(aqi);
            const comps = day.components;
            const dayName = date.toLocaleDateString('en-US', { weekday: 'long' });
            const dateStr = index === 0 ? 'Dzisiaj' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

            const block = document.createElement('div');
            block.className = `day-weather seven-days-block ${index === 0 ? 'active-block' : 'flex items-center flex-col justify-around'}`;

            block.innerHTML = `
                <div class="active-content flex-col w-full h-full">
                    <div class="flex items-center justify-between w-full bg-[#9dd1e2]/60 py-2 px-5 text-[16px] font-semibold text-black">
                        <span class="capitalize">${dayName}</span>
                        <span>${dateStr}</span>
                    </div>
                    <div class="flex-1 px-5 py-4 flex flex-col justify-between text-black">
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
                    <div class="text-[20px] text-white font-medium capitalize">${date.toLocaleDateString('en-US', { weekday: 'short' })}</div>
                    <span class="line block w-10 h-[2px] bg-[#444] rounded"></span>
                    <div style="height: 50px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;">
                         <p class="text-lg font-bold uppercase text-white">${aqiConfig.short[level]}</p>
                    </div>
                    <div class="text-[38px] text-white font-bold leading-none">${aqi}</div>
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
        container.innerHTML = `<p style="color:white; text-align:center; width:100%;">Nie udało się załadować danych AQI.</p>`;
    }
}

const bellElement = document.querySelector('#notificationBell');

function getLottie() {
    return bellElement.dotLottie;
}

window.dzwon = function () {
    const lottie = getLottie();
    if (lottie) {
        console.log("🔔 Aktywacja animacji...");
        lottie.loop = false;
        lottie.play();
    } else {
        console.error("Lottie nie jest jeszcze gotowe!");
    }
};

bellElement.addEventListener('ready', () => {
    const lottie = getLottie();
    if (lottie) {
        lottie.pause();
        lottie.frame = 0;
        console.log("System gotowy. Wpisz 'dzwon()' w konsoli, aby odtworzyć.");
    }
});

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
            const activeNavItem = document.querySelector('.days-nav span.text-white');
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

menuToggle.addEventListener('change', toggleSidebar);

overlay.addEventListener('click', () => {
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
            <div class="js-scroll-list-item-v2 city-card-compact flex items-center justify-between text-white transition-all duration-500 ease-out group cursor-pointer hover:bg-white/5 p-2 rounded-xl"
                 onclick="selectCity(${lat}, ${lon}, '${cityName.replace(/'/g, "\\'")}', '${cityId}')"
                 style="opacity: 1; transform: scale(1);">
                
                <div class="flex items-center gap-4">
                    <div class="w-10 h-10 rounded-full bg-[#242426] flex items-center justify-center shadow-inner">
                        <i class="ph ph-map-pin text-[#bde0fe] text-lg"></i>
                    </div>
                    
                    <div class="flex flex-col">
                        <span class="text-[17px] font-bold tracking-tight leading-tight">${cityName}</span>
                        <span class="text-gray-500 text-[10px] font-black uppercase tracking-[0.1em] mt-0.5">${description}</span>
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

    config.activeBtn.classList.replace('text-gray-500', 'text-white');
    config.inactiveBtn.classList.replace('text-white', 'text-gray-500');

    refreshWeatherDisplay();
}
async function refreshWeatherDisplay() {
    const container = document.querySelector('.days-weather');
    const activeNavItem = document.querySelector('.days-nav .text-white');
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
        header.className = "px-6 py-2 text-[10px] font-bold text-zinc-500 uppercase tracking-widest border-b border-white/5";
        header.innerText = "Ostatnio wyszukiwane";
        resultsContainer.appendChild(header);
    }

    predictions.forEach(prediction => {
        const cityName = isHistory ? prediction.name : prediction.structured_formatting.main_text;
        const description = isHistory ? "Zapisana lokalizacja" : prediction.description;
        const placeId = isHistory ? prediction.id : prediction.place_id;

        const isSaved = isCitySaved(placeId);

        const div = document.createElement('div');
        div.className = "flex items-center justify-between px-6 py-3 hover:bg-white/5 cursor-pointer transition-colors group/item";

        div.innerHTML = `
            <div class="flex flex-col select-none flex-grow js-clickable-area">
                <span class="text-white font-medium">${cityName}</span>
                <span class="text-zinc-500 text-xs">${description}</span>
            </div>
            <button class="star-btn p-2">
                <svg class="w-5 h-5 ${isSaved ? 'fill-yellow-400 text-yellow-400' : 'text-zinc-500 hover:text-white'} transition-colors" viewBox="0 0 24 24">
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
document.addEventListener('click', (e) => {

    if (!resultsContainer) return;
    if (!e.target.closest('.relative') && !e.target.closest('.ph-trash') && !e.target.closest('button[onclick*="removeCity"]')) {
        resultsContainer.classList.add('hidden');
    }
});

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

    // 3.Rain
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

            const cityCardHTML = `
                <div class="js-scroll-list-item city bg-[#1e1e20] w-full p-6 rounded-[2rem] flex justify-between items-center text-white cursor-pointer hover:bg-[#252528]"
                    onclick="handleGlobalCityClick(${cityConfig.lat}, ${cityConfig.lon}, '${cityConfig.name}', '${cityConfig.desc}')">

                    <div class="city-data flex flex-col gap-1">
                        <span class="text-gray-500 text-sm font-medium uppercase tracking-wider">${cityConfig.countryCode}</span>
                        <span class="text-2xl font-bold tracking-tight">${cityConfig.name}</span>
                        <span class="text-gray-400 text-sm mt-2 capitalize">${conditionText}</span>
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

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('city-input');
    const resultsContainer = document.getElementById('search-results');

    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
        searchInput.addEventListener('focus', showInitialResults);
    }
    preloadSidebarData();
    initWeather();
});

window.selectCity = selectCity;
window.removeCity = removeCity;
window.setUnit = setUnit;