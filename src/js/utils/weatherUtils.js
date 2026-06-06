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
 * @param {number} code - WMO weather code (0-99).
 * @param {number|boolean} [isDay=1] - Binary indicator (1 for day, 0 for night) or boolean.
 * @returns {string} Corresponding key matching the weatherIcons asset registry.
 */
export function mapWMOToIcon(code, isDay = 1) {
    const dayTime = isDay === true || Number(isDay) === 1;

    if (code === 0) {
        return dayTime ? "sunny" : "clearNight";
    }

    if (code >= 1 && code <= 3) {
        if (!dayTime) {
            return "cloudyNight";
        }
        if (code === 1 || code === 2) {
            return "partlyCloudyDay";
        }
        return "cloudy";
    }

    if (code === 45 || code === 48) {
        return dayTime ? "fogSun" : "fog";
    }

    if (code >= 51 && code <= 67) {
        if (dayTime && code <= 61) return "sunRain";
        return dayTime ? "rainy" : "rainNight";
    }

    if (code >= 71 && code <= 77) {
        return "snow";
    }

    if (code >= 80 && code <= 82) {
        return dayTime ? "sunRain" : "rainNight";
    }

    if (code === 85 || code === 86) {
        return "snow";
    }

    if (code >= 95) {
        return "storm";
    }

    return dayTime ? "sunny" : "clearNight";
}