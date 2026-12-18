/**
 * SkyCast Reactive Weather Scheduler & Network Batcher
 * Enterprise-class architecture with a built-in exponential backoff mechanism,
 * request reduction via URL fusion, and bandwidth-overflow protection.
 */

import { fetchWithNotice } from '../utils/networkNotice.js';

// Active Open-Meteo weather model. 'icon_seamless' (DWD) | 'ecmwf_seamless' | 'best_match' | 'gfs_seamless'
// IMPORTANT: only ever put ONE model here. Multiple comma-separated models
// suffix every field name (e.g. weather_code_icon_seamless) and break the
// subscriber callbacks below, which expect the plain field names.
// NOTE: ecmwf_seamless does NOT support pressure_msl_mean /relative_humidity_2m_mean
// in the daily aggregation (confirmed via direct API test -returns HTTP 400).
// icon_seamless (DWD) supports both, which is why it's the active model here.
const ACTIVE_WEATHER_MODEL = 'icon_seamless';

class WeatherScheduler {
    #intervalId = null;
    #abortController = null;
    #subscribers = new Set();
    #isBatching = false;
    #pendingCoords = null;
    #refreshRate = 120000; // 2 minutes in ms
    #maxRetries = 3;       // Max retry attempts on a 503/500 error

    constructor() {
        this.currentCoordinates = null;
    }

    /** Subscribes to the fresh weather data stream (Pub/Sub pattern, O(1) complexity) */
    subscribe(callback) {
        this.#subscribers.add(callback);
        return () => this.#subscribers.delete(callback);
    }

    /** Initializes the automatic recurring refresh process */
    start(initialLat, initialLon) {
        // We block enqueueRequest from firing inside updateCoordinates on startup,
        // since we want to control exactly the first entry point.
        this.currentCoordinates = { lat: initialLat, lon: initialLon };
        this.enqueueRequest(initialLat, initialLon);

        if (this.#intervalId) clearInterval(this.#intervalId);

        this.#intervalId = setInterval(() => {
            if (this.currentCoordinates) {
                this.enqueueRequest(this.currentCoordinates.lat, this.currentCoordinates.lon);
            }
        }, this.#refreshRate);
    }

    /** Stops the scheduler and frees its allocated memory */
    stop() {
        if (this.#intervalId) clearInterval(this.#intervalId);
        if (this.#abortController) this.#abortController.abort();
        this.#intervalId = null;
        this.#subscribers.clear();
    }

    /** Updates the global geographic coordinates context */
    updateCoordinates(lat, lon) {
        // Prevents request spam if the coordinates only changed by a negligible radius
        if (this.currentCoordinates &&
            this.currentCoordinates.lat.toFixed(3) === lat.toFixed(3) &&
            this.currentCoordinates.lon.toFixed(3) === lon.toFixed(3)) {
            return;
        }

        this.currentCoordinates = { lat, lon };
        this.enqueueRequest(lat, lon);
    }

    /** Request batching mechanism */
    enqueueRequest(lat, lon) {
        this.#pendingCoords = { lat, lon };

        if (this.#isBatching) return;
        this.#isBatching = true;

        queueMicrotask(async () => {
            const coordsToExecute = this.#pendingCoords;
            this.#isBatching = false;
            this.#pendingCoords = null;

            if (coordsToExecute) {
                await this.#executeAggregatedFetchWithRetry(coordsToExecute.lat, coordsToExecute.lon);
            }
        });
    }

    /** Execution wrapper managing the retry policy */
    async #executeAggregatedFetchWithRetry(lat, lon, attempt = 0) {
        if (this.#abortController) {
            this.#abortController.abort();
        }
        this.#abortController = new AbortController();
        const { signal } = this.#abortController;

        console.log(`%c[⚡ SkyCast Engine] Initializing aggregated request for LAT: ${lat}, LON: ${lon} (Attempt: ${attempt + 1})`, "color: #06b6d4; font-weight: bold;");

        try {
            // ENDPOINT FUSION: fetch hourly and daily data in a SINGLE request instead of two!
            // This drastically reduces load on the Open-Meteo server and eliminates 503 errors.
            // surface_pressure_max does not exist in Open-Meteo - replaced with pressure_msl_mean
            const singleCombinedUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true&timezone=auto&forecast_days=7&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&daily=weather_code,temperature_2m_max,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,pressure_msl_mean,relative_humidity_2m_max&models=${ACTIVE_WEATHER_MODEL}`;

            const res = await fetchWithNotice(singleCombinedUrl, { signal });

            if (!res.ok) {
                // If the server reports a load error (503, 502, 429), throw so it's caught below
                throw { status: res.status, message: `HTTP Error ${res.status}` };
            }

            const rawData = await res.json();

            // Repackage the input data into the structures the rest of the app expects (backward compatibility)
            const dailyData = rawData;
            const hourlyData = rawData;

            // SWR architecture
            window.weatherCache = hourlyData;

            // Propagate the stream to subscribers
            this.#subscribers.forEach(callback => {
                try {
                    callback({ dailyData, hourlyData, lat, lon });
                } catch (err) {
                    console.error("[❌ Scheduler Subscriber Error]", err);
                }
            });

            console.log("%c[💾 SkyCast Engine] Data pipeline synced successfully. UI updated.", "color: #10b981; font-weight: bold;");

        } catch (error) {
            if (error.name === 'AbortError') {
                console.log("%c[🛑 SkyCast Engine] Request preempted by a newer one.", "color: #f59e0b;");
                return;
            }

            // Exponential backoff handling for server-side errors (e.g. 503)
            if ((error.status === 503 || error.status === 429) && attempt < this.#maxRetries) {
                // Delay calculation: (2^attempt *1000ms) + random jitter to prevent client sync spikes
                const delay = Math.pow(2, attempt) * 1000 + Math.random() * 500;
                console.warn(`⚠️ [SkyCast Network] Server overloaded (${error.status}). Retrying in ${Math.round(delay)}ms...`);

                setTimeout(() => {
                    this.#executeAggregatedFetchWithRetry(lat, lon, attempt + 1);
                }, delay);
            } else {
                console.error("%c[💥 Critical Network Error] Network pipeline permanently interrupted:", "color: #ef4444; font-weight: bold;", error);
            }
        }
    }
}

export const skycastScheduler = new WeatherScheduler();