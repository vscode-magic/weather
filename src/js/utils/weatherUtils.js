/**
 * SkyCast Weather Utilities Module
 * Provides pure helper functions for data conversion and meteorological code mappings.
 */

/**
 * Converts Celsius temperatures to formatted integers based on the active unit configuration.
 * @param {number} tempC - Temperature in Celsius degrees.
 * @param {string} [unit='C'] - Target temperature unit ('C' or 'F').
 * @returns {number} Formatted or converted temperature integer.
 */
export function convertTemp(tempC, unit = 'C') {
    return unit === 'F' ? Math.round((tempC * 9 / 5) + 32) : Math.round(tempC);
}

/**
 * Maps Open-Meteo World Meteorological Organization (WMO) codes to application icon keys.
 * Matches exact keys inside the local weatherIcons asset registry.
 * @param {number|string} code - WMO weather code (0-99).
 * @param {number|boolean} [isDay=1] - Binary indicator (1 for day, 0 for night) or boolean.
 * @returns {string} Corresponding key matching the weatherIcons asset registry.
 */
export function mapWMOToIcon(code, isDay = 1) {
    if (code === undefined || code === null || isNaN(Number(code))) {
        return "sunny";
    }

    const wmo = Number(code);
    const dayTime = isDay === true || Number(isDay) === 1 || isDay === undefined;

    // 0: Clear sky
    if (wmo === 0) {
        return dayTime ? "sunny" : "clearNight";
    }

    // 1, 2: Mainly Clear, Partly Cloudy
    if (wmo === 1 || wmo === 2) {
        return dayTime ? "partlyCloudyDay" : "cloudyNight";
    }

    // 3: Overcast
    if (wmo === 3) {
        return "cloudy";
    }

    // 45, 48: Fog
    if (wmo === 45 || wmo === 48) {
        return dayTime ? "fogSun" : "fog";
    }

    // 51, 53, 55 (Drizzle), 56, 57 (Freezing Drizzle), 61 (Slight Rain), 80 (Slight Showers)
    if (wmo === 51 || wmo === 53 || wmo === 55 || wmo === 56 || wmo === 57 || wmo === 61 || wmo === 80) {
        return dayTime ? "sunRain" : "rainNight";
    }

    // 63, 65 (Moderate/Heavy Rain), 66, 67 (Freezing Rain), 81, 82 (Moderate/Violent Showers)
    if ((wmo >= 63 && wmo <= 67) || wmo === 81 || wmo === 82) {
        return dayTime ? "rainy" : "rainNight";
    }

    // 71, 73, 75, 77, 85, 86: Snow & Snow Showers
    if ((wmo >= 71 && wmo <= 77) || wmo === 85 || wmo === 86) {
        return "snow";
    }

    // 95, 96, 99: Thunderstorm
    if (wmo >= 95) {
        return "storm";
    }

    return dayTime ? "sunny" : "clearNight";
}

/**
 * Resolves Open-Meteo WMO weather codes into human-readable English descriptions.
 * @param {number|string} wmoCode - WMO weather code (0-99).
 * @returns {string} Standardized weather description string.
 */
export function getWeatherDescription(wmoCode) {
    const code = Number(wmoCode);
    const codes = {
        0: "Clear Sky",
        1: "Mainly Clear",
        2: "Partly Cloudy",
        3: "Overcast",
        45: "Foggy",
        48: "Depositing Rime Fog",
        51: "Light Drizzle",
        53: "Moderate Drizzle",
        55: "Dense Drizzle",
        61: "Slight Rain",
        63: "Moderate Rain",
        65: "Heavy Rain",
        71: "Slight Snow",
        73: "Moderate Snow",
        75: "Heavy Snow",
        77: "Snow Grainy",
        80: "Slight Rain Showers",
        81: "Moderate Rain Showers",
        82: "Violent Rain Showers",
        95: "Thunderstorm"
    };
    return codes[code] || "Unknown Weather";
}