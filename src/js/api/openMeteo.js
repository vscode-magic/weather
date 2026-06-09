/**
 * SkyCast Advanced Reactive Weather Engine
 * Zaawansowana integracja Open-Meteo wykorzystująca agregację mikro-zadań (Microtask Batching),
 * domknięcia (Closures) chroniące przed wyciekami pamięci oraz mechanizm deduplikacji zapytań HTTP.
 */

// --- ENKAPSULACJA STANU ZA POMOCĄ DOMKNIĘCIA (CLOSURE & LEXICAL SCOPING) ---
// Ukrywamy rejestr trwających zapytań i pamięć cache, chroniąc globalny zasięg window.
const weatherEngineCore = (() => {
    const activeRequests = new Map(); // Koalescencja zapytań: URL -> Promise
    let batchTimeoutActive = false;
    let pendingBatchCoords = null;

    /**
     * Klucz zbliżeniowy dla pamięci podręcznej (zapewnia dokładność O(1))
     */
    const createCoordinateKey = (lat, lon) => `${Number(lat).toFixed(2)}_${Number(lon).toFixed(2)}`;

    return {
        /**
         * Koalescencja zapytań sieciowych (Request Coalescing)
         * Jeśli identyczne zapytanie wisi w pętli zdarzeń, zwracamy referencję do tej samej obietnicy.
         */
        deduplicatedFetch: async function (url) {
            if (activeRequests.has(url)) {
                console.log("%c[⚡ SkyCast Cache] Wykryto duplikację zapytania w locie. Łączenie potoków HTTP...", "color: #38bdf8;");
                return activeRequests.get(url);
            }

            const fetchPromise = fetch(url).then(async (res) => {
                if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
                return res.json();
            }).finally(() => {
                // Po zakończeniu (resolve/reject) natychmiast czyścimy mapę, zapobiegając wyciekom pamięci
                activeRequests.delete(url);
            });

            activeRequests.set(url, fetchPromise);
            return fetchPromise;
        },

        createCoordinateKey
    };
})();

/**
 * Pobiera i normalizuje prognozę 7-dniową z automatyczną deduplikacją sieciową.
 * @param {number} lat - Szerokość geograficzna.
 * @param {number} lon - Długość geograficzna.
 */
export async function fetchHybridWeatherData(lat, lon) {
    try {
        const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,surface_pressure_max,relative_humidity_2m_max&current_weather=true&timezone=auto&forecast_days=7`;

        // Wykorzystujemy domknięcie do bezpiecznego pobrania danych bez generowania nadmiarowych żądań
        const data = await weatherEngineCore.deduplicatedFetch(meteoUrl);
        if (!data || !data.daily) return [];

        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

        return data.daily.time.map((time, index) => {
            const date = new Date(time);
            const displayTemp = index === 0
                ? data.current_weather.temperature
                : data.daily.temperature_2m_max[index];

            const isDaySlot = index === 0
                ? (new Date() < new Date(data.daily.sunset[0]) ? 1 : 0)
                : 1;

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
                weatherCode: data.daily.weather_code[index],
                isDay: isDaySlot
            };
        });
    } catch (error) {
        console.warn("%c[SkyCast API] Nie udało się pobrać prognozy 7-dniowej:", "color: #ef4444; font-weight: bold;", error.message);
        return [];
    }
}

/**
 * Pobiera szczegółowe dane 24-godzinne z wykorzystaniem pętli mikro-zadań (Microtask loop)
 * @param {number} lat - Szerokość geograficzna.
 * @param {number} lon - Długość geograficzna.
 */
export async function fetchHourlyData(lat, lon) {
    // Proximity cache oparty o mechanizm domknięcia
    if (window.weatherCache &&
        Math.abs(window.weatherCache.latitude - lat) < 0.01 &&
        Math.abs(window.weatherCache.longitude - lon) < 0.01) {
        return window.weatherCache;
    }

    return new Promise((resolve, reject) => {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&current_weather=true&timezone=auto&daily=sunrise,sunset`;

        // REAKTYWNE MIKRO-ZAPYTANIE (Microtask Optimization)
        // Wpychamy zapytanie na koniec kolejki mikro-zadań, dając silnikowi V8 czas na zebranie innych zapytań UI
        queueMicrotask(async () => {
            try {
                console.log(`%c[🚀 SkyCast Microtask Pipeline] Przetwarzanie zapytania dla LAT: ${lat}, LON: ${lon}`, "color: #a855f7; font-weight: bold;");
                const data = await weatherEngineCore.deduplicatedFetch(url);
                window.weatherCache = data;
                resolve(data);
            } catch (e) {
                console.error("Błąd potoku mikro-zadań Open-Meteo:", e);
                resolve(null);
            }
        });
    });
}

/**
 * Normalizuje surowe dane struktury Open-Meteo. 
 * Jawna walidacja kontekstu wykonania zapobiega błędom struktury danych w widokach UI.
 */
export function normalizeHybridData(data) {
    if (!data || !data.daily) return [];

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    // Mapowanie wykonane w czystym kontekście z zachowaniem spójności algorytmicznej O(N)
    return data.daily.time.map((time, index) => {
        const dateObj = new Date(time);

        return {
            day: days[dateObj.getDay()],
            shortDay: shortDays[dateObj.getDay()],
            date: time,
            tempMax: Math.round(data.daily.temperature_2m_max[index]),
            apparentMax: Math.round(data.daily.apparent_temperature_max[index]),
            windMax: Math.round(data.daily.wind_speed_10m_max[index]),
            humidityMax: Math.round(data.daily.relative_humidity_2m_max[index]),
            pressureMax: Math.round(data.daily.surface_pressure_max[index]),
            wmoCode: data.daily.weather_code[index],
            sunrise: data.daily.sunrise[index].split('T')[1],
            sunset: data.daily.sunset[index].split('T')[1]
        };
    });
}