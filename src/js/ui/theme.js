/**
 * UI Theme Management Module
 * Listens for system or user-triggered theme changes (dark/light mode) 
 * and dynamically updates charts, maps, and map markers.
 */

// Global state cache for tracking real mutations (preventing Lottie animation loops)
let lastClassList = document.body.className;

/**
 * Initializes DOM observers to handle visual style transitions across the app.
 * @param {Map} activeMarkers - Reference to the application's Leaflet map markers.
 * @param {Function} createMarkerIcon - Factory function to re-generate map marker icons.
 */
export function initThemeObservers(activeMarkers, createMarkerIcon) {

    // --- OBSERVER 1: Map Markers Theme Synchronization ---
    const mapThemeObserver = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.attributeName === 'class' && activeMarkers && typeof createMarkerIcon === 'function') {
                activeMarkers.forEach((marker) => {
                    const currentIcon = marker.options.icon;
                    if (!currentIcon || !currentIcon.options.html) return;

                    // Safely extract current marker emoji using regex
                    const emojiMatch = currentIcon.options.html.match(/<span class="text-xl">(.+?)<\/span>/);
                    if (emojiMatch && emojiMatch[1]) {
                        const emoji = emojiMatch[1];
                        marker.setIcon(createMarkerIcon(emoji));
                    }
                });
            }
        });
    });

    // --- OBSERVER 2: Weather Chart Theme Synchronization ---
    const chartThemeObserver = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.attributeName === 'class') {
                const currentClassList = document.body.className;

                // Guard clause: Avoid fake mutations triggered by background Lottie web components
                if (currentClassList === lastClassList) return;
                lastClassList = currentClassList;

                console.log("🌓 [Theme Observer] Real theme change detected on document body. Refreshing UI assets.");

                // Safely update globally exposed chart component
                if (typeof window.updateWeatherChart === 'function') {
                    window.updateWeatherChart();
                }
            }
        });
    });

    // Start observing the document body for class adjustments
    const observerConfig = {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true
    };

    mapThemeObserver.observe(document.body, observerConfig);
    chartThemeObserver.observe(document.body, observerConfig);
}