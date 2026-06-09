/**
 * UI Theme Management Module - Performance Optimized
 * Listens for system or user-triggered theme changes (dark/light mode) 
 * and dynamically updates charts, maps, and map markers with minimal layout thrashing.
 */

// Global state cache for tracking real mutations (preventing Lottie animation loops)
let lastClassList = document.body.className;

// Flaga chroniąca przed wielokrotnym kolejkowaniem mikro-zadania w tym samym cyklu pętli zdarzeń
let isMicrotaskQueued = false;

/**
 * Initializes DOM observers to handle visual style transitions across the app.
 * @param {Map} activeMarkers - Reference to the application's Leaflet map markers.
 * @param {Function} createMarkerIcon - Factory function to re-generate map marker icons.
 */
export function initThemeObservers(activeMarkers, createMarkerIcon) {
    if (!activeMarkers || typeof createMarkerIcon !== 'function') return;

    // --- SCALONY, JEDNORODNY OBSERWATOR MUTACJI ---
    // Zamiast dwóch osobnych obiektów MutationObserver obciążających silnik V8,
    // używamy jednej instancji, która koordynuje cały potok renderowania UI.
    const unifiedThemeObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class') {
                const currentClassList = document.body.className;

                // Sprawdzamy bitową obecność flagi 'light-theme' w starym i nowym stanie.
                // Ignorujemy mutacje, jeśli Lottie zmieniło klasy poboczne, a sam motyw pozostał ten sam.
                const wasLight = mutation.oldValue ? mutation.oldValue.includes('light-theme') : false;
                const isLight = currentClassList.includes('light-theme');

                if (wasLight === isLight && currentClassList === lastClassList) continue;

                lastClassList = currentClassList;

                // Jeśli mikro-zadanie już wisi w kolejce Microtask Queue, nie dokładamy kolejnego
                if (isMicrotaskQueued) return;
                isMicrotaskQueued = true;

                // KONTROLA ASYNCHRONICZNOŚCI (Microtask Batching Guard)
                // Przenosimy ciężkie operacje (mapa, wykres) na koniec fazy mikro-zadań.
                // Dzięki temu przeglądarka najpierw płynnie aplikuje style CSS transition,
                // a dopiero potem skrypty JS przerysowują komponenty graficzne (brak spadków klatek).
                queueMicrotask(() => {
                    console.log("🌓 [SkyCast Theme Engine] Przetwarzanie mutacji motywu w bezpiecznym mikro-zadaniu (60 FPS Guard).");

                    // 1. Synchronizacja markerów na mapie Leaflet
                    activeMarkers.forEach((marker) => {
                        const currentIcon = marker.options.icon;
                        if (!currentIcon || !currentIcon.options.html) return;

                        // Wyciągamy emoji za pomocą wyrażenia regularnego
                        const emojiMatch = currentIcon.options.html.match(/<span class="text-xl">(.+?)<\/span>/);
                        if (emojiMatch && emojiMatch[1]) {
                            const emoji = emojiMatch[1];
                            marker.setIcon(createMarkerIcon(emoji));
                        }
                    });

                    // 2. Synchronizacja globalnego wykresu pogodowego
                    if (typeof window.updateWeatherChart === 'function') {
                        window.updateWeatherChart();
                    }

                    // Odblokowujemy flagę dla przyszłych zmian motywu
                    isMicrotaskQueued = false;
                });

                // Przerywamy pętlę mutacji – jedna pasująca zmiana w paczce wystarczy do wyzwolenia aktualizacji
                break;
            }
        }
    });

    // Konfiguracja obserwatora (jawnie nasłuchujemy tylko atrybutu 'class' i zachowujemy starą wartość)
    const observerConfig = {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true
    };

    // Uruchomienie zoptymalizowanego potoku obserwacji
    unifiedThemeObserver.observe(document.body, observerConfig);
}