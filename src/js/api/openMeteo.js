/**
 * Open-Meteo Integration API Module
 * Handles direct network querying, coordinate-based caching, 
 * and structural data normalization for weather forecasting.
 */

/**
 * Fetches and normalizes a 7-day weather forecast dataset based on coordinates.
 * @param {number} lat - Target latitude.
 * @param {number} lon - Target longitude.
 * @returns {Promise<Array<Object>>} Normalized weekly forecast items array.
 */
export async function fetchHybridWeatherData(lat, lon) {
    try {
        const meteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,surface_pressure_max,relative_humidity_2m_max&current_weather=true&timezone=auto&forecast_days=7`;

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

            // Calculate if it is currently daytime for the current weather slot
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
 * Fetches detailed 24-hour hourly weather projections utilizing a proximity cache.
 * @param {number} lat - Target latitude.
 * @param {number} lon - Target longitude.
 * @returns {Promise<Object|null>} Raw hourly weather data objects or null if error.
 */
export async function fetchHourlyData(lat, lon) {
    if (window.weatherCache &&
        Math.abs(window.weatherCache.latitude - lat) < 0.01 &&
        Math.abs(window.weatherCache.longitude - lon) < 0.01) {
        return window.weatherCache;
    }

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&current_weather=true&timezone=auto&daily=sunrise,sunset`;

        console.log(`%c[SkyCast API] Pobieranie nowych danych godzinowych dla LAT: ${lat}, LON: ${lon}`, "color: #eab308; font-weight: bold;");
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