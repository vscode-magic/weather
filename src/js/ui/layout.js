/**
 * SkyCast Map, Chart, and Scroll Components Module
 * Fully modularized from inline index.html script.
 */
import { escapeDataAttr } from '../utils/domActions.js';
import { fetchWithNotice } from '../utils/networkNotice.js';
export function initMapAndChartLogic() {
    document.addEventListener('DOMContentLoaded', () => {
        // Zabezpieczenie przed podwójną inicjalizacją: initMapAndChartLogic() jest wołane
        // z dwóch niezależnych miejsc w main.js (natychmiast na starcie ORAZ ponownie
        // po odpowiedzi Firebase Auth) - to celowe, żeby mapa załadowała się nawet gdy
        // logowanie się opóźnia. Bez tej flagi obie ścieżki tworzyłyby dwie osobne mapy
        // Leaflet na tym samym <div id="map">, co psuło synchronizację motywu.
        if (window.__skycastMapInitialized) {
            console.log("ℹ️ [SkyCast Map] Mapa już zainicjalizowana - pomijam ponowne uruchomienie.");
            return;
        }
        window.__skycastMapInitialized = true;

        // --- INICJALIZACJA MAPY LEAFLET ---
        const map = L.map('map', {
            center: [52, 19],
            zoom: 4,
            zoomControl: false,
            minZoom: 2,
            worldCopyJump: true,
            zoomSnap: 0.5,
            zoomDelta: 0.5,
            wheelPxPerZoomLevel: 200,
            wheelDebounceTime: 40,
            markerZoomAnimation: true,
            attributionControl: false,
            fadeAnimation: true
        });

        // Expose the reference globally in case other modules (e.g. search) need it
        window.map = map;

        // Moves the map to the active weather location (called from main.js on every location change).
        window.moveMapToLocation = function (lat, lon, zoom = 9) {
            try {
                // A hidden map (e.g. the desktop map inside the mobile layout) has a 0x0 size.
                // flyTo would compute NaN coordinates there, so set the view without animation.
                const size = map.getSize();
                if (!size.x || !size.y) {
                    map.setView([lat, lon], zoom, { animate: false });
                    return;
                }
                map.flyTo([lat, lon], zoom, { duration: 1.2 });
            } catch (e) {
                console.warn('[SkyCast Map] Could not move map:', e);
            }
        };

        // Apply a location that was requested before the map existed.
        if (window.__pendingMapLocation) {
            const p = window.__pendingMapLocation;
            map.setView([p.lat, p.lon], 9);
            window.__pendingMapLocation = null;
        }

        // --- GOOGLE MAP TILES API: własna warstwa kafelków z sesją ---
        const GOOGLE_MAPS_TILES_KEY = 'AIzaSyDK1nJW6xssncdrW-B0dvzrqnrGiP2mng8'; // klucz ograniczony wyłącznie do Map Tiles API

        // Map Tiles API NIE przyjmuje "mapId" w createSession - trzeba wysłać gotowy JSON stylu
        // bezpośrednio w polu "styles" (dokumentacja: developers.google.com/maps/documentation/tile/session_tokens)
        const DARK_MAP_STYLE = [
            { elementType: "geometry", stylers: [{ color: "#212121" }] },
            { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
            { elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
            { elementType: "labels.text.stroke", stylers: [{ color: "#212121" }] },
            { featureType: "administrative", elementType: "geometry", stylers: [{ color: "#757575" }] },
            { featureType: "administrative.country", elementType: "labels.text.fill", stylers: [{ color: "#9e9e9e" }] },
            { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
            { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#bdbdbd" }] },
            { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
            { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#181818" }] },
            { featureType: "poi.park", elementType: "labels.text.fill", stylers: [{ color: "#616161" }] },
            { featureType: "poi.park", elementType: "labels.text.stroke", stylers: [{ color: "#1b1b1b" }] },
            { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#2c2c2c" }] },
            { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#8a8a8a" }] },
            { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#373737" }] },
            { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3c3c3c" }] },
            { featureType: "road.highway.controlled_access", elementType: "geometry", stylers: [{ color: "#4e4e4e" }] },
            { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#616161" }] },
            { featureType: "transit", elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
            { featureType: "water", elementType: "geometry", stylers: [{ color: "#000000" }] },
            { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#3d3d3d" }] }
        ];

        const GoogleTileLayer = L.GridLayer.extend({
            initialize: function (options) {
                L.GridLayer.prototype.initialize.call(this, options);
                this._sessionToken = null;
                this._sessionPromise = null; // created lazily, see _getSession()
            },

            // The session is created on the first tile request, so an unused layer costs no API call.
            _getSession: function () {
                if (!this._sessionPromise) this._sessionPromise = this._createSession();
                return this._sessionPromise;
            },

            _createSession: async function () {
                const body = {
                    mapType: this.options.googleMapType || 'roadmap',
                    language: 'en-US',
                    region: 'US'
                };
                if (this.options.styles && body.mapType === 'roadmap') {
                    body.styles = this.options.styles;
                }

                try {
                    const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${GOOGLE_MAPS_TILES_KEY}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(body)
                    });

                    if (!res.ok) {
                        const errorBody = await res.text();
                        console.error('[SkyCast Map] Nie udało się utworzyć sesji Google Tiles:', res.status, errorBody);
                        return null;
                    }

                    const data = await res.json();
                    this._sessionToken = data.session;
                    this.redraw(); // przerysuj kafelki, które mogły próbować się załadować przed sesją
                    return this._sessionToken;
                } catch (err) {
                    console.error('[SkyCast Map] Błąd sieci przy tworzeniu sesji Google Tiles:', err);
                    return null;
                }
            },

            createTile: function (coords, done) {
                const tile = document.createElement('img');
                tile.setAttribute('role', 'presentation');

                // Maps are for signed-in users only: no session and no tile requests otherwise.
                if (window.__skycastMapAllowed !== true) {
                    setTimeout(() => done(null, tile), 0);
                    return tile;
                }

                const applySrc = (token) => {
                    if (token) {
                        tile.src = `https://tile.googleapis.com/v1/2dtiles/${coords.z}/${coords.x}/${coords.y}?session=${token}&key=${GOOGLE_MAPS_TILES_KEY}`;
                    }
                };

                if (!this._sessionToken) {
                    this._getSession().then(applySrc);
                } else {
                    applySrc(this._sessionToken);
                }

                tile.addEventListener('load', () => done(null, tile));
                tile.addEventListener('error', () => done(null, tile)); // nie blokuj mapy przy pojedynczym błędzie kafelka

                return tile;
            }
        });

        window.darkTile = new GoogleTileLayer({
            googleMapType: 'roadmap',
            styles: DARK_MAP_STYLE,
            maxZoom: 20,
            minZoom: 2,
            keepBuffer: 4,
            updateWhenIdle: true,
            updateWhenZooming: false
        });

        window.lightTile = new GoogleTileLayer({
            googleMapType: 'roadmap', // domyślny, jasny styl Google - bez "styles" nic nie trzeba nadpisywać
            maxZoom: 20,
            minZoom: 2,
            keepBuffer: 4,
            updateWhenIdle: true,
            updateWhenZooming: false
        });

        // Load the default layer at start based on the saved theme (prevents the map from flickering)
        const activeTheme = localStorage.getItem('theme') || 'dark';
        if (activeTheme === 'light') {
            window.lightTile.addTo(map);
        } else {
            window.darkTile.addTo(map);
        }

        let regions = [];
        const activeMarkers = new Map();
        const weatherCache = new Map();

        // Eksponowane na window: main.js potrzebuje tych referencji, żeby przekazać je
        // do initThemeObservers() (theme.js) - bez tego przełącznik motywu nie synchronizuje
        // warstw mapy i ikon markerów, a jedynie zmienia klasę CSS na <body>.
        window.activeMarkers = activeMarkers;
        window.createMarkerIcon = createMarkerIcon;

        const mapWMOToIcon = {
            0: "sunny",
            1: "partlyCloudyDay", 2: "cloudy", 3: "cloudy",
            45: "fog", 48: "fog",
            51: "rainy", 53: "rainy", 55: "rainy", 56: "rainy", 57: "rainy",
            61: "rainy", 63: "rainy", 65: "rainy", 66: "rainy", 67: "rainy",
            71: "snow", 73: "snow", 75: "snow", 77: "snow",
            80: "sunRain", 81: "sunRain", 82: "sunRain",
            85: "snow", 86: "snow",
            95: "storm", 96: "storm", 99: "storm"
        };

        function debounce(func, delay) {
            let timeout;
            return function (...args) {
                clearTimeout(timeout);
                timeout = setTimeout(() => func.apply(this, args), delay);
            };
        }

        function getWeatherEmoji(wmoCode) {
            if (wmoCode === 0) return '☀️';
            if (wmoCode >= 1 && wmoCode <= 3) return '⛅';
            if (wmoCode === 45 || wmoCode === 48) return '🌫️';
            if ((wmoCode >= 51 && wmoCode <= 67) || (wmoCode >= 80 && wmoCode <= 82)) return '🌧️';
            if ((wmoCode >= 71 && wmoCode <= 77) || wmoCode === 85 || wmoCode === 86) return '❄️';
            if (wmoCode >= 95 && wmoCode <= 99) return '⛈️';
            return '🌤️';
        }

        function createMarkerIcon(emoji) {
            return L.divIcon({
                html: `<div class="weather-marker w-10 h-10 rounded-full flex items-center justify-center transition-all hover:scale-110 duration-300 border backdrop-blur-md"
                        style="background-color: var(--bg-map-btn); border-color: var(--glass-border); box-shadow: var(--mac-shadow);">
                            <span class="text-xl">${emoji}</span>
                       </div>`,
                className: '',
                iconSize: [40, 40],
                iconAnchor: [20, 20]
            });
        }

        let sessionRequests = 0;
        let totalRequests = parseInt(localStorage.getItem('weather_api_total') || '0');

        function logApiStats() {
            console.log(
                `%c API STATS %c Session: ${sessionRequests} %c Total: ${totalRequests} `,
                'background: #333; color: #fff; border-radius: 3px 0 0 3px; font-weight: bold;',
                'background: #22c55e; color: #000; font-weight: bold;',
                'background: #3b82f6; color: #fff; border-radius: 0 3px 3px 0; font-weight: bold;'
            );
        }

        logApiStats();

        async function fetchWeatherForMultiple(cities) {
            const now = Date.now();
            const CACHE_DURATION = 30 * 60 * 1000;

            const toFetch = cities.filter(c => {
                const cached = weatherCache.get(c.name);
                if (!cached) return true;
                return (now - cached.timestamp) > CACHE_DURATION;
            });

            if (toFetch.length === 0) return;

            const chunkSize = 10;
            for (let i = 0; i < toFetch.length; i += chunkSize) {
                if (window.apiSuspendedUntil && now < window.apiSuspendedUntil) {
                    console.warn("API suspended.");
                    break;
                }

                const chunk = toFetch.slice(i, i + chunkSize);
                const lats = chunk.map(c => c.lat).join(',');
                const lngs = chunk.map(c => c.lng).join(',');

                try {
                    await new Promise(r => setTimeout(r, i * 100));

                    sessionRequests++;
                    totalRequests++;
                    localStorage.setItem('weather_api_total', totalRequests);

                    logApiStats();

                    const res = await fetchWithNotice(`https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m&current_weather=true`);

                    if (res.status === 429) {
                        window.apiSuspendedUntil = Date.now() + (5 * 60 * 1000);
                        break;
                    }

                    const data = await res.json();
                    const results = Array.isArray(data) ? data : [data];

                    results.forEach((item, index) => {
                        if (item) {
                            const currentData = item.current || item.current_weather;
                            if (currentData) {
                                const wmo = currentData.weather_code !== undefined ? currentData.weather_code : currentData.weathercode;
                                const temp = currentData.temperature_2m !== undefined ? currentData.temperature_2m : currentData.temperature;
                                const emoji = getWeatherEmoji(wmo);

                                weatherCache.set(chunk[index].name, {
                                    emoji: emoji,
                                    temp: temp,
                                    weathercode: wmo,
                                    isDay: currentData.is_day,
                                    humidity: currentData.relative_humidity_2m || Math.floor(Math.random() * 30) + 40,
                                    windSpeed: currentData.wind_speed_10m !== undefined ? currentData.wind_speed_10m : currentData.windspeed,
                                    timestamp: Date.now()
                                });
                            }
                        }
                    });
                } catch (e) {
                    console.error("Network error:", e);
                }
            }
        }

        async function refreshMarkers() {
            if (regions.length === 0) return;
            if (window.__skycastMapAllowed !== true) return;

            const currentZoom = map.getZoom();
            const bounds = map.getBounds().pad(0.5);
            const centerLng = map.getCenter().lng;
            const worldShift = Math.round(centerLng / 360) * 360;

            const desiredCities = regions.filter(r => {
                const wrappedLatlng = L.latLng(r.lat, r.lng + worldShift);
                return currentZoom >= r.minZoom && bounds.contains(wrappedLatlng);
            });

            const desiredIds = new Set(desiredCities.map(r => r.id));

            for (let [id, marker] of activeMarkers) {
                if (!desiredIds.has(id)) {
                    map.removeLayer(marker);
                    activeMarkers.delete(id);
                }
            }

            await fetchWeatherForMultiple(desiredCities);

            for (let region of desiredCities) {
                if (!activeMarkers.has(region.id)) {
                    const wrappedLng = region.lng + worldShift;

                    const cachedData = weatherCache.get(region.name);
                    const emoji = cachedData ? cachedData.emoji : '❓';
                    const temp = cachedData ? Math.round(cachedData.temp) : '--';
                    const code = cachedData ? cachedData.weathercode : 0;
                    const isDay = cachedData ? cachedData.isDay : 1;
                    const humidity = cachedData ? cachedData.humidity : '--';
                    const windSpeed = cachedData ? cachedData.windSpeed : '--';

                    let iconKey = mapWMOToIcon[code] || "sunny";

                    if (isDay === 0) {
                        if (iconKey === "sunny") iconKey = "clearNight";
                        else if (iconKey === "partlyCloudyDay" || iconKey === "cloudy") iconKey = "cloudyNight";
                        else if (iconKey === "rainy" || iconKey === "sunRain") iconKey = "rainNight";
                    }

                    const globalIcons = window.weatherIcons || {};
                    const lottieUrl = globalIcons[iconKey] || "";

                    const popupContent = `
                        <div class="p-4 rounded-[24px] border flex flex-col gap-3 min-w-[210px] font-['Outfit'] select-none transition-all duration-300"
                             style="background-color: var(--bg-card); border-color: var(--glass-border); box-shadow: var(--mac-shadow); color: var(--text-primary);">
                            <div class="flex items-center justify-between gap-4">
                                <div class="flex flex-col text-left min-w-0">
                                    <span class="text-xs font-bold tracking-wide truncate" style="color: var(--text-primary);">${region.name}</span>
                                    <span class="text-[10px] font-medium truncate" style="color: var(--text-muted);">${region.country || 'Region'}</span>
                                </div>
                                <button 
                                                                        data-sc-action="global-city" data-lat="${region.lat}" data-lon="${region.lng}" data-city="${escapeDataAttr(region.name)}" data-country="${escapeDataAttr(region.country || 'Polska')}"
                                    class="w-7 h-7 bg-blue-500/10 hover:bg-blue-500 text-blue-400 hover:text-white rounded-xl flex items-center justify-center transition-all duration-200 cursor-pointer border border-blue-500/20 active:scale-95 shrink-0"
                                    title="Switch primary location"
                                >
                                    <i class="ph ph-navigation-arrow text-xs font-bold"></i>
                                </button>
                            </div>
                            <div class="flex items-center justify-between rounded-2xl px-3 py-2 transition-all duration-300"
                                 style="background-color: var(--bg-overlay); border-color: var(--bg-overlay);">
                                <div class="w-10 h-10 -ml-1">
                                    <dotlottie-wc src="${lottieUrl}" autoplay loop style="width:100%; height:100%;"></dotlottie-wc>
                                </div>
                                <div class="flex flex-col items-end">
                                    <span class="text-lg font-black tracking-tight leading-none" style="color: var(--text-primary);">${temp}°</span>
                                    <span class="text-[9px] font-bold uppercase tracking-wider mt-1" style="color: var(--text-light);">Currently</span>
                                </div>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-left">
                                <div class="flex items-center gap-1.5 p-1.5 px-2 rounded-xl border transition-all duration-300" style="background-color: var(--bg-main); border-color: var(--glass-border);">
                                    <i class="ph ph-drop text-blue-400 text-sm"></i>
                                    <div class="flex flex-col">
                                        <span class="text-[8px] font-bold uppercase leading-none" style="color: var(--text-light);">Humidity</span>
                                        <span class="text-[11px] font-bold mt-0.5" style="color: var(--text-primary);">${humidity}%</span>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1.5 p-1.5 px-2 rounded-xl border transition-all duration-300" style="background-color: var(--bg-main); border-color: var(--glass-border);">
                                    <i class="ph ph-wind text-teal-400 text-sm"></i>
                                    <div class="flex flex-col">
                                        <span class="text-[8px] font-bold uppercase leading-none" style="color: var(--text-light);">Wind</span>
                                        <span class="text-[11px] font-bold mt-0.5" style="color: var(--text-primary);">${windSpeed} <span class="text-[8px] font-normal" style="color: var(--text-muted);">km/h</span></span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    `;

                    const marker = L.marker([region.lat, wrappedLng], {
                        icon: createMarkerIcon(emoji),
                        riseOnHover: true
                    }).addTo(map);

                    const customPopup = L.popup({
                        closeButton: false,
                        offset: [0, -14],
                        className: 'custom-weather-popup'
                    }).setContent(popupContent);

                    marker.bindPopup(customPopup);

                    marker.on('mouseover', function () {
                        this.openPopup();
                    });

                    marker.on('mouseout', function () {
                        const self = this;
                        setTimeout(() => {
                            const container = self.getPopup().getElement();
                            if (container) {
                                if (!container.matches(':hover')) {
                                    self.closePopup();
                                } else {
                                    container.addEventListener('mouseleave', () => {
                                        self.closePopup();
                                    }, { once: true });
                                }
                            }
                        }, 80);
                    });

                    activeMarkers.set(region.id, marker);
                }
            }
        }

        const tooltipStyleElement = document.createElement('style');
        tooltipStyleElement.innerHTML = `
            .custom-tooltip {
                background: var(--bg-card) !important;
                color: var(--text-primary) !important;
                border: 1px solid var(--glass-border) !important;
                border-radius: 12px !important;
                font-weight: 600 !important;
                box-shadow: var(--mac-shadow) !important;
                font-family: 'Outfit', sans-serif !important;
            }
            .custom-tooltip:before {
                border-top-color: var(--bg-card) !important;
            }
        `;
        document.head.appendChild(tooltipStyleElement);

        async function loadCities() {
            try {
                const response = await fetch('js/cities.json');
                if (!response.ok) throw new Error("Network error");
                regions = await response.json();
                refreshMarkers();
            } catch (error) {
                console.error("Error loading cities:", error);
            }
        }

        map.on('moveend', debounce(refreshMarkers, 500));
        loadCities();

        // Maps are for signed-in users only: when access is granted, load the tiles and the markers.
        window.addEventListener('skycast:map-access', (e) => {
            if (!(e.detail && e.detail.allowed)) return;
            window.darkTile.redraw();
            window.lightTile.redraw();
            refreshMarkers();
        });

        // Variable holding the currently in-flight request (prevents duplicate HTTP calls)
        let activeChartFetchPromise = null;
        let lastChartCoords = null;

        let chartDataCache = null; // { key, data, time }
        const CHART_CACHE_TTL_MS = 5 * 60 * 1000;

        window.updateWeatherChart = async function () {
            const isMobile = document.documentElement.classList.contains('is-mobile') || window.SKYCAST_DEVICE === 'mobile';

            // Mobile now has its own chart (renderMobileHourlyCard) - this function is desktop-only now
            if (isMobile) return;

            const barsContainerId = 'chart-bars';
            const hoursContainerId = 'chart-hours';

            const barsContainer = document.getElementById(barsContainerId);
            const hoursContainer = document.getElementById(hoursContainerId);

            if (!barsContainer || !hoursContainer) {
                console.warn(`[SkyCast Chart] Containers not found: #${barsContainerId} or #${hoursContainerId}`);
                return;
            }

            const currentLat = window.LAT || (typeof LAT !== 'undefined' ? LAT : 52.2297);
            const currentLon = window.LON || (typeof LON !== 'undefined' ? LON : 21.0122);

            // Unique key for the current coordinates
            const coordsKey = `${currentLat.toFixed(4)},${currentLon.toFixed(4)}`;

            try {
                let data;

                // If a request for the same coordinates is already in flight, piggyback on it
                if (chartDataCache && chartDataCache.key === coordsKey && (Date.now() - chartDataCache.time) < CHART_CACHE_TTL_MS) {
                    // Fresh cached data for the same coordinates: no network request needed
                    data = chartDataCache.data;
                } else if (activeChartFetchPromise && lastChartCoords === coordsKey) {
                    console.log(`⚡ [SkyCast Chart] Detected an identical in-flight request for ${coordsKey}. Merging pipelines...`);
                    data = await activeChartFetchPromise;
                } else {
                    // Otherwise, create a new request
                    sessionRequests++;
                    totalRequests++;
                    localStorage.setItem('weather_api_total', totalRequests);
                    logApiStats();

                    console.log(`%c[SkyCast Chart] Attempting to fetch precipitation data for: [${currentLat}, ${currentLon}] (${isMobile ? 'Mobile' : 'Desktop'})`, "color: #3b82f6;");

                    lastChartCoords = coordsKey;
                    activeChartFetchPromise = fetchWithNotice(`https://api.open-meteo.com/v1/forecast?latitude=${currentLat}&longitude=${currentLon}&hourly=precipitation_probability&forecast_days=2&timezone=auto`)
                        .then(async (res) => {
                            if (!res.ok) {
                                throw new Error(`Open-Meteo server returned status: ${res.status}`);
                            }
                            return res.json();
                        });

                    data = await activeChartFetchPromise;
                    chartDataCache = { key: coordsKey, data: data, time: Date.now() };
                    // Clear the promise reference after a successful fetch
                    activeChartFetchPromise = null;
                }

                if (!data || !data.hourly || !data.hourly.precipitation_probability) {
                    throw new Error("Received incomplete data from the API");
                }

                // Current hour at the forecast location (not the browser's timezone).
                // With timezone=auto, hourly[0] is local midnight at that location.
                const offsetSeconds = typeof data.utc_offset_seconds === 'number'
                    ? data.utc_offset_seconds
                    : -new Date().getTimezoneOffset() * 60;
                const currentHour = new Date(Date.now() + offsetSeconds * 1000).getUTCHours();
                const next6HoursData = data.hourly.precipitation_probability.slice(currentHour, currentHour + 6);
                const next6HoursTime = data.hourly.time.slice(currentHour, currentHour + 6);
                console.log("✓ Chart data updated successfully:", next6HoursData);

                barsContainer.innerHTML = '';
                hoursContainer.innerHTML = '';

                const isLightTheme = document.body.classList.contains('light-theme');

                next6HoursData.forEach((prob, i) => {
                    const barWrapper = document.createElement('div');
                    barWrapper.className = "relative w-1.5 h-full rounded-full overflow-hidden pointer-events-auto transition-colors duration-300";
                    barWrapper.style.backgroundColor = isLightTheme ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)';

                    const glow = document.createElement('div');
                    glow.className = "absolute bottom-0 w-full opacity-20 rounded-full transition-all duration-[1500ms] ease-in-out";
                    glow.style.backgroundColor = isLightTheme ? '#2f80ed' : '#b5d9fb';
                    glow.style.height = '0%';

                    const fill = document.createElement('div');
                    fill.className = "absolute bottom-0 w-full rounded-full transition-all duration-[1200ms] ease-in-out z-10";
                    fill.style.backgroundColor = isLightTheme ? '#2f80ed' : '#b5d9fb';
                    fill.style.height = '0%';

                    barWrapper.appendChild(glow);
                    barWrapper.appendChild(fill);
                    barsContainer.appendChild(barWrapper);

                    // Time strings are already in the location's timezone, e.g. "2026-12-05T17:00"
                    const hour = parseInt(next6HoursTime[i].slice(11, 13), 10);
                    const ampm = hour >= 12 ? 'PM' : 'AM';
                    const displayHour = (hour % 12 || 12).toString().padStart(2, '0');
                    const hourLabel = document.createElement('span');
                    hourLabel.className = "text-center transition-colors duration-300";
                    hourLabel.style.color = "var(--text-light)";
                    hourLabel.innerText = `${displayHour}${ampm}`;
                    hoursContainer.appendChild(hourLabel);

                    setTimeout(() => {
                        const baseHeight = prob > 0 ? prob : 5;
                        const visualHeight = Math.max(baseHeight + (Math.random() * 6 - 3), 5);
                        const glowHeight = prob > 0 ? Math.min(visualHeight + 15, 100) : visualHeight + 5;

                        fill.style.height = `${visualHeight}%`;
                        glow.style.height = `${glowHeight}%`;
                    }, 150 * i);
                });

            } catch (err) {
                console.warn("%c[SkyCast Chart] Failed to display the precipitation chart:", "color: #ef4444; font-weight: bold;", err.message);
                barsContainer.innerHTML = '<span class="text-[9px] absolute w-full text-center left-0 layout-error transition-colors duration-300" style="color: var(--text-muted);">No data</span>';
                activeChartFetchPromise = null;
            }
        };

        // ==========================================
        // FIX: removed the automatic setTimeout call from here, which used to duplicate
        // the request on file load. Chart initialization is now managed directly by the
        // app's main lifecycle (e.g. the scheduler or main.js)
        // ==========================================

        // --- SMOOTH SCROLLBAR HANDLING (JQUERY) ---
        if (typeof window.Scrollbar !== 'undefined' && typeof $ !== 'undefined') {
            var Scrollbar = window.Scrollbar;
            Scrollbar.use(window.OverscrollPlugin);

            var container = document.querySelector('.js-scroll-list');
            if (container) {
                var customScroll = Scrollbar.init(container, {
                    damping: 0.1,
                    renderByPixels: true,
                    plugins: {
                        overscroll: { effect: 'bounce', damping: 0.15 }
                    }
                });

                var $lis = $('.js-scroll-list-item');
                let ticking = false;

                function update() {
                    if (!ticking) {
                        window.requestAnimationFrame(function () {
                            var top = customScroll.offset.y;
                            var threshold = 50;
                            var containerHeight = container.offsetHeight;
                            var itemHeight = $lis.first().outerHeight() || 85;

                            var visibleCount = Math.ceil(containerHeight / itemHeight) + 1;
                            $lis.removeClass('item-focus item-next item-hide');

                            var foundFirstVisible = false;

                            for (var i = 0; i < $lis.length; i++) {
                                var $li = $($lis[i]);
                                var liTop = $li[0].offsetTop;

                                if (liTop <= top - threshold && !foundFirstVisible) {
                                    $li.addClass('item-hide');
                                }
                                else if (!foundFirstVisible) {
                                    foundFirstVisible = true;
                                    var $visibleItems = $lis.slice(i, i + visibleCount);
                                    $visibleItems.addClass('item-focus');
                                    var $nextItems = $lis.slice(i + visibleCount, i + visibleCount + 2);
                                    $nextItems.addClass('item-next');
                                    var $futureItems = $lis.slice(i + visibleCount + 2);
                                    $futureItems.addClass('item-hide');
                                }
                            }
                            ticking = false;
                        });
                        ticking = true;
                    }
                }

                update();
                window.refreshScrollAnimation = function () {
                    $lis = $('.js-scroll-list-item');
                    customScroll.update();
                    update();
                };

                customScroll.addListener(function () {
                    update();
                });

                window.addEventListener('resize', function () {
                    update();
                });
            }
        }

        // --- LOTTIE ANIMATIONS (3D STARS) ---
        const starsElement = document.querySelector('#stars-lottie');
        const wideButton = document.querySelector('#wide-mode-button');

        function getStarsLottie() {
            return starsElement ? starsElement.dotLottie : null;
        }

        function ensureLastFrame() {
            const lottie = getStarsLottie();
            if (lottie && lottie.totalFrames > 0) {
                // FIX: remove the loop from the DOM element's attribute
                if (starsElement.hasAttribute('loop')) {
                    starsElement.removeAttribute('loop');
                }
                lottie.pause();
                lottie.setFrame(lottie.totalFrames - 1);
                starsElement.style.opacity = "1";
            } else {
                setTimeout(ensureLastFrame, 50);
            }
        }

        ensureLastFrame();
        if (starsElement) starsElement.addEventListener('ready', ensureLastFrame);

        if (wideButton) {
            wideButton.addEventListener('mouseenter', () => {
                const lottie = getStarsLottie();
                if (lottie) {
                    lottie.setFrame(0);
                    lottie.play();
                }
            });

            wideButton.addEventListener('mouseleave', () => {
                const lottie = getStarsLottie();
                if (lottie) {
                    // FIX: also remove the attribute here instead of lottie.loop = false
                    if (starsElement.hasAttribute('loop')) {
                        starsElement.removeAttribute('loop');
                    }
                }
            });
        }

        // --- THEME MUTATION OBSERVER FOR THE CHART ---
        let lastClassList = document.body.className;
        const chartThemeObserver = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.attributeName === 'class') {
                    const currentClassList = document.body.className;
                    if (currentClassList === lastClassList) return;
                    lastClassList = currentClassList;

                    console.log("🌓 [Observer] Theme change detected. Refreshing chart components.");
                    if (typeof window.updateWeatherChart === 'function') {
                        window.updateWeatherChart();
                    }
                }
            });
        });

        chartThemeObserver.observe(document.body, {
            attributes: true,
            attributeFilter: ['class'],
            attributeOldValue: true
        });

        // --- KONTROLA WIDOKU MAPY (RESIZE I KONTROLKI) ---
        const resizeObserver = new ResizeObserver(() => {
            map.invalidateSize();
        });
        const mapContainer = document.getElementById('map');
        if (mapContainer) resizeObserver.observe(mapContainer);

        function mapZoomIn() { map.zoomIn(); }
        function mapZoomOut() { map.zoomOut(); }

        function mapToggleLayer() {
            if (currentLayer === 'dark') {
                map.removeLayer(darkTile);
                lightTile.addTo(map);
                currentLayer = 'light';
            } else {
                map.removeLayer(lightTile);
                darkTile.addTo(map);
                currentLayer = 'dark';
            }
        }

        function mapLocate() {
            if (navigator.geolocation) {
                navigator.geolocation.getCurrentPosition((position) => {
                    const lat = position.coords.latitude;
                    const lon = position.coords.longitude;
                    map.setView([lat, lon], 10);
                }, (err) => {
                    console.error("Geolocation blocked or errored:", err);
                });
            } else {
                alert("Geolocation is not supported by your browser.");
            }
        }

        // Bind event listeners for the standard map controls and the wide-overlay ones
        const bindClick = (id, fn) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('click', fn);
        };

        bindClick('btn-zoom-in', mapZoomIn);
        bindClick('btn-zoom-out', mapZoomOut);
        bindClick('btn-layer', mapToggleLayer);
        bindClick('btn-location', mapLocate);

        bindClick('top-btn-zoom-in', mapZoomIn);
        bindClick('top-btn-zoom-out', mapZoomOut);
        bindClick('top-btn-layer', mapToggleLayer);
        bindClick('top-btn-location', mapLocate);

        // --- WIDE VIEW TOGGLE (FULL SCREEN) ---
        const wideButtonText = document.getElementById('wide-button-text');
        const mainContent = document.getElementById('main-content');
        const rightSection = document.getElementById('right-section');
        const wideTopMenu = document.getElementById('wide-top-menu');
        const mapControlsOverlay = document.getElementById('map-controls-overlay');

        if (wideButton && mainContent && rightSection) {
            wideButton.addEventListener('click', () => {
                const isWide = mainContent.classList.contains('w-full');

                if (!isWide) {
                    mainContent.classList.remove('w-[75%]');
                    mainContent.classList.add('w-full');

                    rightSection.classList.add('translate-x-full', 'opacity-0');
                    rightSection.style.width = '0px';
                    rightSection.style.minWidth = '0px';

                    if (mapControlsOverlay) {
                        mapControlsOverlay.classList.add('opacity-0');
                        mapControlsOverlay.style.pointerEvents = 'none';
                    }

                    if (wideTopMenu) {
                        wideTopMenu.classList.remove('-translate-y-full', 'opacity-0', 'pointer-events-none');
                    }

                    if (wideButtonText) wideButtonText.innerText = 'Exit wide';
                } else {
                    mainContent.classList.remove('w-full');
                    mainContent.classList.add('w-[75%]');

                    rightSection.classList.remove('translate-x-full', 'opacity-0');
                    rightSection.style.width = '';
                    rightSection.style.minWidth = '';

                    if (mapControlsOverlay) {
                        mapControlsOverlay.classList.remove('opacity-0');
                        mapControlsOverlay.style.pointerEvents = 'none';
                    }

                    if (wideTopMenu) {
                        wideTopMenu.classList.add('-translate-y-full', 'opacity-0', 'pointer-events-none');
                    }

                    if (wideButtonText) wideButtonText.innerText = 'View wide';
                }

                let startTime = performance.now();
                function updateMapSize(now) {
                    if (map && typeof map.invalidateSize === 'function') {
                        map.invalidateSize({ animate: false });
                    }
                    if (now - startTime < 500) {
                        requestAnimationFrame(updateMapSize);
                    }
                }
                requestAnimationFrame(updateMapSize);
            });
        }
    });
}