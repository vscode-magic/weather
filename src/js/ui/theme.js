/**
 * UI Theme Management Module - Performance & Animation Optimized
 * Słucha zmian motywu (dark/light) i zarządza wyłącznie warstwą prezentacji (CSS/Map Tiles),
 * bez dotykania struktury DOM i bez przerywania animacji DotLottie.
 */

let lastClassList = document.body.className;
let isMicrotaskQueued = false;

/**
 * Initializes DOM observers to handle visual style transitions across the app.
 * @param {Map} activeMarkers - Reference to the application's Leaflet map markers.
 * @param {Function} createMarkerIcon - Factory function to re-generate map marker icons.
 */
export function initThemeObservers(activeMarkers, createMarkerIcon) {
    if (!activeMarkers || typeof createMarkerIcon !== 'function') return;

    const unifiedThemeObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class') {
                const currentClassList = document.body.className;

                // Zabezpieczenie przed zapętleniem - reagujemy tylko na realną zmianę flagi light-theme
                const wasLight = lastClassList.includes('light-theme');
                const isLight = currentClassList.includes('light-theme');

                if (wasLight === isLight) continue;
                lastClassList = currentClassList;

                if (isMicrotaskQueued) continue;
                isMicrotaskQueued = true;

                // Przekierowanie do mikro-zadania (Microtask Queue) chroni przed Layout Thrashing
                queueMicrotask(() => {
                    const isCurrentlyLight = document.body.classList.contains('light-theme');

                    // 1. Płynna zamiana kafelków mapy bez reinstancjonowania i dotykania Lottie w DOM
                    if (window.map && window.darkTile && window.lightTile) {
                        try {
                            if (isCurrentlyLight) {
                                if (window.map.hasLayer(window.darkTile)) window.map.removeLayer(window.darkTile);
                                if (!window.map.hasLayer(window.lightTile)) window.lightTile.addTo(window.map);
                            } else {
                                if (window.map.hasLayer(window.lightTile)) window.map.removeLayer(window.lightTile);
                                if (!window.map.hasLayer(window.darkTile)) window.darkTile.addTo(window.map);
                            }
                        } catch (mapError) {
                            console.error("⏳ [Theme Layer Sync] Mapa nie była jeszcze w pełni gotowa do podmiany warstw.");
                        }
                    }

                    // 2. Dynamiczne odświeżenie markerów (tylko emoji, bez dotykania struktury odtwarzaczy animacji)
                    activeMarkers.forEach((marker) => {
                        const currentIcon = marker.options.icon;
                        if (!currentIcon || !currentIcon.options.html) return;

                        const emojiMatch = currentIcon.options.html.match(/<span class="text-xl">(.+?)<\/span>/);
                        if (emojiMatch && emojiMatch[1]) {
                            const emoji = emojiMatch[1];
                            marker.setIcon(createMarkerIcon(emoji));
                        }
                    });

                    // 3. Aktualizacja kolorów serii wykresu (jeśli funkcja istnieje)
                    if (typeof window.updateWeatherChart === 'function') {
                        window.updateWeatherChart();
                    }

                    isMicrotaskQueued = false;
                });

                break;
            }
        }
    });

    const observerConfig = {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true
    };

    unifiedThemeObserver.observe(document.body, observerConfig);
}