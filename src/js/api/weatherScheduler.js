/**
 * SkyCast Reactive Weather Scheduler & Network Batcher
 * Architektura klasy Enterprise wykorzystująca mikro-zadania (microtasks) do agregacji żądań,
 * automatyczne wywłaszczanie wątków (AbortController) oraz reaktywny wzorzec subskrypcji.
 */

class WeatherScheduler {
    #intervalId = null;
    #abortController = null;
    #subscribers = new Set();
    #isBatching = false;
    #pendingCoords = null;
    #refreshRate = 120000; // 2 minuty w ms

    constructor() {
        this.currentCoordinates = null;
    }

    /**
     * Subskrypcja na potok świeżych danych pogodowych (Pub/Sub pattern z O(1) złożonością)
     */
    subscribe(callback) {
        this.#subscribers.add(callback); // <-- TUTAJ ZOSTAŁO TO POPRAWIONE
        return () => this.#subscribers.delete(callback);
    }

    /**
     * Inicjalizuje proces automatycznego odświeżania cyklicznego
     */
    start(initialLat, initialLon) {
        this.updateCoordinates(initialLat, initialLon);

        if (this.#intervalId) clearInterval(this.#intervalId);

        this.#intervalId = setInterval(() => {
            if (this.currentCoordinates) {
                this.enqueueRequest(this.currentCoordinates.lat, this.currentCoordinates.lon);
            }
        }, this.#refreshRate);
    }

    /**
     * Zatrzymuje scheduler i czyści alokację pamięci
     */
    stop() {
        if (this.#intervalId) clearInterval(this.#intervalId);
        if (this.#abortController) this.#abortController.abort();
        this.#intervalId = null;
        this.#subscribers.clear();
    }

    /**
     * Aktualizuje globalny kontekst współrzędnych geograficznych
     */
    updateCoordinates(lat, lon) {
        this.currentCoordinates = { lat, lon };
        this.enqueueRequest(lat, lon);
    }

    /**
     * Najwyższej generacji mechanizm kumulowania zapytań (Request Batching)
     * Wykorzystuje pętlę zdarzeń V8 i queueMicrotask do unikania zjawiska nadmiarowego odpytywania API.
     */
    enqueueRequest(lat, lon) {
        this.#pendingCoords = { lat, lon };

        if (this.#isBatching) return;
        this.#isBatching = true;

        // Wpychamy wykonanie na sam koniec bieżącej fazy mikro-zadań (tuż przed renderowaniem makro-zadania)
        queueMicrotask(async () => {
            const coordsToExecute = this.#pendingCoords;
            this.#isBatching = false;
            this.#pendingCoords = null;

            if (coordsToExecute) {
                await this.#executeAggregatedFetch(coordsToExecute.lat, coordsToExecute.lon);
            }
        });
    }

    /**
     * Rdzeń wykonawczy: Agregacja zapytań do jednego potoku HTTP z automatycznym wywłaszczaniem (Cancellation Token)
     */
    async #executeAggregatedFetch(lat, lon) {
        // Jeśli poprzednie zapytanie jeszcze trwa, natychmiast je abortujemy na poziomie jądra przeglądarki
        if (this.#abortController) {
            this.#abortController.abort();
        }
        this.#abortController = new AbortController();
        const { signal } = this.#abortController;

        console.log(`%c[⚡ SkyCast Engine] Inicjalizacja skumulowanego zapytania dla LAT: ${lat}, LON: ${lon}`, "color: #06b6d4; font-weight: bold;");

        try {
            // Definiujemy endpoints z zachowaniem spójności strukturalnej Open-Meteo
            const urls = [
                `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,apparent_temperature_max,wind_speed_10m_max,sunrise,sunset,surface_pressure_max,relative_humidity_2m_max&current_weather=true&timezone=auto&forecast_days=7`,
                `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m,precipitation_probability&current_weather=true&timezone=auto&daily=sunrise,sunset`
            ];

            // Równoległe pobieranie (Parallel Pipeline) z wstrzyknięciem sygnału Abort
            const fetchPromises = urls.map(url => fetch(url, { signal }).then(res => {
                if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
                return res.json();
            }));

            // Destrukturyzacja odpowiedzi z Promise.all (najszybsze możliwe wykonanie asynchroniczne w JS)
            const [dailyData, hourlyData] = await Promise.all(fetchPromises);

            // Architektura SWR: Aktualizacja cache w pamięci podręcznej okna aplikacji
            window.weatherCache = hourlyData;

            // Propagacja danych do wszystkich subskrybentów (O(N) dystrybucja strumienia)
            this.#subscribers.forEach(callback => {
                try {
                    callback({ dailyData, hourlyData, lat, lon });
                } catch (err) {
                    console.error("[❌ Scheduler Subscriber Error]", err);
                }
            });

            console.log("%c[💾 SkyCast Engine] Potok danych zsynchronizowany pomyślnie. UI zaktualizowane.", "color: #10b981; font-weight: bold;");

        } catch (error) {
            if (error.name === 'AbortError') {
                console.log("%c[🛑 SkyCast Engine] Poprzednie zapytanie zostało wywłaszczone przez nowsze żądanie.", "color: #f59e0b;");
            } else {
                console.error("%c[💥 Critical Network Error] Błąd krytyczny potoku sieciowego:", "color: #ef4444; font-weight: bold;", error);
            }
        }
    }
}

export const skycastScheduler = new WeatherScheduler();