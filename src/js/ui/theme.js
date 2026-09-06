/**
 * UI Theme Management Module - Performance & Animation Optimized.
 * Listens for theme changes (dark/light) and manages only the presentation
 * layer (CSS/map tiles), without touching the DOM structure or interrupting
 * DotLottie animations.
 */

let lastClassList = document.body.className;
let isMicrotaskQueued = false;

function syncThemeComponents(activeMarkersParam, createMarkerIconParam) {
    // Czytamy zawsze świeżo z window (z fallbackiem na przekazane parametry dla wstecznej
    // kompatybilności) - layout.js i Firebase Auth inicjalizują się niezależnie od siebie,
    // więc w momencie initThemeObservers() te wartości mogły jeszcze nie istnieć.
    const activeMarkers = window.activeMarkers || activeMarkersParam;
    const createMarkerIcon = window.createMarkerIcon || createMarkerIconParam;

    const isCurrentlyLight = document.body.classList.contains('light-theme');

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
            console.error("⏳ [Theme Layer Sync] Map wasn't fully ready to swap layers yet.");
        }
    }

    if (activeMarkers && typeof createMarkerIcon === 'function') {
        activeMarkers.forEach((marker) => {
            const currentIcon = marker.options.icon;
            if (!currentIcon || !currentIcon.options.html) return;

            const emojiMatch = currentIcon.options.html.match(/<span class="text-xl">(.+?)<\/span>/);
            if (emojiMatch && emojiMatch[1]) {
                const emoji = emojiMatch[1];
                marker.setIcon(createMarkerIcon(emoji));
            }
        });
    }

    if (typeof window.updateWeatherChart === 'function') {
        window.updateWeatherChart();
    }
}

export function initThemeObservers(activeMarkers = null, createMarkerIcon = null) {
    lastClassList = document.body.className;
    syncThemeComponents(activeMarkers, createMarkerIcon);

    const unifiedThemeObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.attributeName === 'class') {
                const currentClassList = document.body.className;

                const wasLight = lastClassList.includes('light-theme');
                const isLight = currentClassList.includes('light-theme');

                if (wasLight === isLight) continue;
                lastClassList = currentClassList;

                if (isMicrotaskQueued) continue;
                isMicrotaskQueued = true;

                queueMicrotask(() => {
                    syncThemeComponents(activeMarkers, createMarkerIcon);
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