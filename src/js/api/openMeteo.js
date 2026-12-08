/**
 * SkyCast Advanced Reactive Weather Engine
 * Advanced Open-Meteo integration using microtask batching, closures to
 * prevent memory leaks, and an HTTP request deduplication mechanism.
 */

import { showNetworkNotice, hideNetworkNotice } from '../utils/networkNotice.js';

// --- STATE ENCAPSULATION VIA CLOSURE (CLOSURE & LEXICAL SCOPING) ---
const weatherEngineCore = (() => {
    const activeRequests = new Map(); // Request coalescing: URL -> Promise
    let batchTimeoutActive = false;
    let pendingBatchCoords = null;

    /** Proximity cache key (guarantees O(1) lookup accuracy) */
    const createCoordinateKey = (lat, lon) => `${Number(lat).toFixed(2)}_${Number(lon).toFixed(2)}`;

    return {
        /** Network request coalescing */
        deduplicatedFetch: async function (url) {
            if (activeRequests.has(url)) {
                console.log("%c[⚡ SkyCast Cache] In-flight request duplication detected. Merging HTTP pipelines...", "color: #38bdf8;");
                return activeRequests.get(url);
            }

            const fetchPromise = fetch(url).then(async (res) => {
                if (!res.ok) {
                    if (res.status === 429) showNetworkNotice('rate');
                    throw new Error(`HTTP Error ${res.status}`);
                }
                const json = await res.json();
                hideNetworkNotice();
                return json;
            }).catch((err) => {
                // fetch rzuca TypeError, gdy nie ma sieci
                if (err instanceof TypeError) showNetworkNotice('offline');
                throw err;
            }).finally(() => {
                activeRequests.delete(url);
            });git commit -m "feat(ui): show offline and rate-limit notice for Open-Meteo requests"

            activeRequests.set(url, fetchPromise);
            return fetchPromise;
        },

        createCoordinateKey
    };
})();

// Active Open-Meteo weather model. 'icon_seamless' (DWD) | 'ecmwf_seamless' | 'best_match' | 'gfs_seamless'
// IMPORTANT: only ever put ONE model here. If you pass several comma-separated
// models, Open-Meteo suffixes every field name with the model id
// (e.g. temperature_2m_max_icon_seamless) and all the parsing below breaks.
// NOTE: ecmwf_seamless does NOT support pressure_msl_mean / relative_humidity_2m_mean
// in the daily aggregation (confirmed via direct API test - returns HTTP 400).
// icon_seamless (DWD) supports both, which is why it's the active model here.
const ACTIVE_WEATHER_MODEL = 'icon_seamless';

/**
 * Fetches and normalizes the 7-day forecast with automatic network deduplication.
 * @param {number} lat - Latitude.
 * @param {number} lon - Longitude.
 */
export async function fetchHybridWeatherData(lat, lon) {
    // INPUT VALIDATION: prevents sending 'undefined' or 'null' to the API
    if (lat === undefined || lon === undefined || lat === null || lon === null || isNaN(lat) || isNaN(lon)) {
        console.warn("%c[SkyCast API] Attempted to fetch data for invalid coordinates:", "color: #eab308;", { lat, lon });
        return [];
    }

    try {
        // pressure_msl_max nie istnieje w Open-Meteo - jedyne dostępne dzienne pole ciśnienia to pressure_msl_mean
        const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=relative_humidity_2m,pressure_msl&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,pressure_msl_mean,relative_humidity_2m_mean&current_weather=true&timezone=auto&forecast_days=7&models=${ACTIVE_WEATHER_MODEL}`;

        const data = await weatherEngineCore.deduplicatedFetch(meteoUrl);
        if (!data || !data.daily) return [];

        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

        return data.daily.time.map((time, index) => {
            const date = new Date(time);

            const displayTemp = (index === 0 && data.current_weather)
                ? data.current_weather.temperature
                : data.daily.temperature_2m_max[index];

            const isDaySlot = index === 0
                ? (data.current_weather && data.current_weather.is_day !== undefined
                    ? data.current_weather.is_day
                    : (new Date() < new Date(data.daily.sunset[0]) ? 1 : 0))
                : 1;

            // Dziś: bieżące ciśnienie z 'current'. Dni 1-6: średnie dzienne ciśnienie (pressure_msl_mean)
            const currentPressure = (index === 0 && data.current?.pressure_msl)
                ? Math.round(data.current.pressure_msl)
                : Math.round(data.daily.pressure_msl_mean[index]);

            const currentHumidity = (index === 0 && data.current?.relative_humidity_2m !== undefined)
                ? Math.round(data.current.relative_humidity_2m)
                : Math.round(data.daily.relative_humidity_2m_mean[index]);

            return {
                day: days[date.getDay()],
                shortDay: shortDays[date.getDay()],
                time: date.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' }),
                temp: displayTemp,
                feel: data.daily.apparent_temperature_max[index],
                maxC: Math.round(data.daily.temperature_2m_max[index]),
                minC: Math.round(data.daily.temperature_2m_min[index]),
                wind: `${data.daily.wind_speed_10m_max[index]}`,
                pressure: `${currentPressure}`,
                humidity: `${currentHumidity}`,
                sunrise: data.daily.sunrise[index].split('T')[1],
                sunset: data.daily.sunset[index].split('T')[1],
                weatherCode: data.daily.weather_code[index],
                currentWeatherCode: (index === 0 && data.current_weather) ? data.current_weather.weathercode : undefined,
                isDay: isDaySlot
            };
        });
    } catch (error) {
        console.warn("%c[SkyCast API] Failed to fetch the 7-day forecast:", "color: #ef4444; font-weight: bold;", error.message);
        return [];
    }
}

/**
 * Fetches detailed 24-hour data using a microtask loop.
 * @param {number} lat - Latitude.
 * @param {number} lon - Longitude.
 */
export async function fetchHourlyData(lat, lon) {
    // INPUT VALIDATION
    if (lat === undefined || lon === undefined || lat === null || lon === null || isNaN(lat) || isNaN(lon)) {
        return null;
    }

    // Closure-based proximity cache
    if (window.weatherCache &&
        Math.abs(window.weatherCache.latitude - lat) < 0.01 &&
        Math.abs(window.weatherCache.longitude - lon) < 0.01) {
        return window.weatherCache;
    }

    return new Promise((resolve, reject) => {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&current_weather=true&timezone=auto&daily=sunrise,sunset&models=${ACTIVE_WEATHER_MODEL}`;

        queueMicrotask(async () => {
            try {
                console.log(`%c[🚀 SkyCast Microtask Pipeline] Processing request for LAT: ${lat}, LON: ${lon}`, "color: #a855f7; font-weight: bold;");
                const data = await weatherEngineCore.deduplicatedFetch(url);
                window.weatherCache = data;
                resolve(data);
            } catch (e) {
                console.error("Open-Meteo microtask pipeline error:", e);
                resolve(null);
            }
        });
    });
}

/**
 * Fetches the daily summary including yesterday (past_days=1) - a separate,
 * lightweight request independent from the main data pipeline (which counts
 * "today" as index 0 - here, index 0 is yesterday, to avoid messing with the
 * rest of the app).
 */
export async function fetchDailySummary(lat, lon) {
    if (lat === undefined || lon === undefined || lat === null || lon === null || isNaN(lat) || isNaN(lon)) {
        return [];
    }

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,relative_humidity_2m_max&past_days=1&forecast_days=7&timezone=auto&models=${ACTIVE_WEATHER_MODEL}`;
        const data = await weatherEngineCore.deduplicatedFetch(url);
        if (!data || !data.daily) return [];

        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

        return data.daily.time.map((time, index) => {
            const dateObj = new Date(time);
            return {
                day: days[dateObj.getDay()],
                date: time,
                maxC: Math.round(data.daily.temperature_2m_max[index]),
                minC: Math.round(data.daily.temperature_2m_min[index]),
                humidity: Math.round(data.daily.relative_humidity_2m_max[index]),
                wmoCode: data.daily.weather_code[index]
            };
        });
    } catch (error) {
        console.warn("%c[SkyCast API] Failed to fetch the daily summary:", "color: #ef4444;", error.message);
        return [];
    }
}

/** Normalizes raw Open-Meteo response data. */
export function normalizeHybridData(data) {
    if (!data || !data.daily) return [];

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    return data.daily.time.map((time, index) => {
        const dateObj = new Date(time);

        const finalMaxTemp = (index === 0 && data.current_weather)
            ? Math.round(data.current_weather.temperature)
            : Math.round(data.daily.temperature_2m_max[index]);

        return {
            day: days[dateObj.getDay()],
            shortDay: shortDays[dateObj.getDay()],
            date: time,
            tempMax: finalMaxTemp,
            apparentMax: Math.round(data.daily.apparent_temperature_max[index]),
            windMax: Math.round(data.daily.wind_speed_10m_max[index]),
            humidityMax: Math.round(data.daily.relative_humidity_2m_max[index]),
            // surface_pressure_max nie istnieje w Open-Meteo - pressure_msl_mean to jedyne dostępne dzienne pole ciśnienia
            pressureMax: Math.round(data.daily.pressure_msl_mean[index]),
            wmoCode: data.daily.weather_code[index],
            currentWeatherCode: (index === 0 && data.current_weather) ? data.current_weather.weathercode : undefined,
            sunrise: data.daily.sunrise[index].split('T')[1],
            sunset: data.daily.sunset[index].split('T')[1]
        };
    });
}