/**
 * SkyCast Map, Chart, and Scroll Components Module
 * Fully modularized from inline index.html script.
 */

export function initMapAndChartLogic() {
    document.addEventListener('DOMContentLoaded', () => {
        // --- INICJALIZACJA MAPY LEAFLET ---
        const map = L.map('map', {
            center: [52, 19],
            zoom: 4,
            zoomControl: false,
            minZoom: 2,
            worldCopyJump: true,
            zoomSnap: 0.1,
            zoomDelta: 0.5,
            wheelPxPerZoomLevel: 100,
            markerZoomAnimation: true,
            attributionControl: false,
            fadeAnimation: true
        });

        // Udostępniamy referencję globalnie, jeśli inne moduły (np. wyszukiwarka) jej potrzebują
        window.map = map;

        // KROK 2 FIX: Przypisujemy instancje kafelek do okna aplikacji, aby theme.js mógł nimi płynnie manipulować
        window.darkTile = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png', {
            maxZoom: 12,
            noWrap: false,
            keepBuffer: 12
        });

        window.lightTile = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            noWrap: false,
            keepBuffer: 12
        });

        // Wczytujemy na start domyślną warstwę na podstawie zapisanego motywu (zapobiega to mignięciu mapy)
        const activeTheme = localStorage.getItem('theme') || 'dark';
        if (activeTheme === 'light') {
            window.lightTile.addTo(map);
        } else {
            window.darkTile.addTo(map);
        }

        let regions = [];
        const activeMarkers = new Map();
        const weatherCache = new Map();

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
                `%c API STATS %c Sesja: ${sessionRequests} %c Łącznie: ${totalRequests} `,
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
                    console.warn("API wstrzymane.");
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

                    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=temperature_2m,relative_humidity_2m,weather_code,is_day,wind_speed_10m&current_weather=true`);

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
                                    isDay: currentData.is_day !== undefined ? currentData.is_day : currentData.is_day,
                                    humidity: currentData.relative_humidity_2m || Math.floor(Math.random() * 30) + 40,
                                    windSpeed: currentData.wind_speed_10m !== undefined ? currentData.wind_speed_10m : currentData.windspeed,
                                    timestamp: Date.now()
                                });
                            }
                        }
                    });
                } catch (e) {
                    console.error("Błąd sieci:", e);
                }
            }
        }

        async function refreshMarkers() {
            if (regions.length === 0) return;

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

                    const safeCityName = region.name.replace(/'/g, "\\'");
                    const safeCountryName = (region.country || "Polska").replace(/'/g, "\\'");

                    const popupContent = `
                        <div class="p-4 rounded-[24px] border flex flex-col gap-3 min-w-[210px] font-['Outfit'] select-none transition-all duration-300"
                             style="background-color: var(--bg-card); border-color: var(--glass-border); box-shadow: var(--mac-shadow); color: var(--text-primary);">
                            <div class="flex items-center justify-between gap-4">
                                <div class="flex flex-col text-left min-w-0">
                                    <span class="text-xs font-bold tracking-wide truncate" style="color: var(--text-primary);">${region.name}</span>
                                    <span class="text-[10px] font-medium truncate" style="color: var(--text-muted);">${region.country || 'Region'}</span>
                                </div>
                                <button 
                                    onclick="window.handleGlobalCityClick(${region.lat}, ${region.lng}, '${safeCityName}', '${safeCountryName}')"
                                    class="w-7 h-7 bg-blue-500/10 hover:bg-blue-500 text-blue-400 hover:text-white rounded-xl flex items-center justify-center transition-all duration-200 cursor-pointer border border-blue-500/20 active:scale-95 shrink-0"
                                    title="Przełącz lokalizację główną"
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
                                    <span class="text-[9px] font-bold uppercase tracking-wider mt-1" style="color: var(--text-light);">Obecnie</span>
                                </div>
                            </div>
                            <div class="grid grid-cols-2 gap-2 text-left">
                                <div class="flex items-center gap-1.5 p-1.5 px-2 rounded-xl border transition-all duration-300" style="background-color: var(--bg-main); border-color: var(--glass-border);">
                                    <i class="ph ph-drop text-blue-400 text-sm"></i>
                                    <div class="flex flex-col">
                                        <span class="text-[8px] font-bold uppercase leading-none" style="color: var(--text-light);">Wilgoć</span>
                                        <span class="text-[11px] font-bold mt-0.5" style="color: var(--text-primary);">${humidity}%</span>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1.5 p-1.5 px-2 rounded-xl border transition-all duration-300" style="background-color: var(--bg-main); border-color: var(--glass-border);">
                                    <i class="ph ph-wind text-teal-400 text-sm"></i>
                                    <div class="flex flex-col">
                                        <span class="text-[8px] font-bold uppercase leading-none" style="color: var(--text-light);">Wiatr</span>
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
                if (!response.ok) throw new Error("Błąd sieci");
                regions = await response.json();
                refreshMarkers();
            } catch (error) {
                console.error("Błąd ładowania miast:", error);
            }
        }

        map.on('moveend', debounce(refreshMarkers, 500));
        loadCities();

        window.updateWeatherChart = async function () {
            const barsContainer = document.getElementById('chart-bars');
            const hoursContainer = document.getElementById('chart-hours');
            if (!barsContainer || !hoursContainer) return;

            const currentLat = window.LAT || (typeof LAT !== 'undefined' ? LAT : 52.2297);
            const currentLon = window.LON || (typeof LON !== 'undefined' ? LON : 21.0122);

            try {
                sessionRequests++;
                totalRequests++;
                localStorage.setItem('weather_api_total', totalRequests);
                logApiStats();

                console.log(`%c[SkyCast Wykres] Próba pobrania danych opadów dla: [${currentLat}, ${currentLon}]`, "color: #3b82f6;");
                const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${currentLat}&longitude=${currentLon}&hourly=precipitation_probability&forecast_days=2`);

                if (!res.ok) {
                    throw new Error(`Serwer Open-Meteo zwrócił status: ${res.status} (Prawdopodobna awaria API)`);
                }

                const data = await res.json();
                if (!data || !data.hourly || !data.hourly.precipitation_probability) {
                    throw new Error("Otrzymano niekompletne dane z API");
                }

                const currentHour = new Date().getHours();
                const next6HoursData = data.hourly.precipitation_probability.slice(currentHour, currentHour + 6);
                const next6HoursTime = data.hourly.time.slice(currentHour, currentHour + 6);
                console.log("✓ Dane wykresu zaktualizowane pomyślnie:", next6HoursData);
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

                    const time = new Date(next6HoursTime[i]);
                    const hour = time.getHours();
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
                console.warn("%c[SkyCast Wykres] Nie udało się wyświetlić wykresu opadów:", "color: #ef4444; font-weight: bold;", err.message);
                barsContainer.innerHTML = '<span class="text-[9px] absolute w-full text-center left-0 layout-error transition-colors duration-300" style="color: var(--text-muted);">Brak danych</span>';
            }
        };

        setTimeout(() => {
            window.updateWeatherChart();
        }, 200);

        // --- OBSŁUGA SMOOTH SCROLLBAR (JQUERY) ---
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

        // --- LOTTIE ANIMACJE (GWIAZDKI TRÓJWYMIAROWE) ---
        const starsElement = document.querySelector('#stars-lottie');
        const wideButton = document.querySelector('#wide-mode-button');

        function getStarsLottie() {
            return starsElement ? starsElement.dotLottie : null;
        }

        function ensureLastFrame() {
            const lottie = getStarsLottie();
            if (lottie && lottie.totalFrames > 0) {
                // POPRAWKA: Usuwamy zapętlenie z poziomu atrybutu elementu DOM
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
                    // POPRAWKA: Tutaj również usuwamy atrybut zamiast lottie.loop = false
                    if (starsElement.hasAttribute('loop')) {
                        starsElement.removeAttribute('loop');
                    }
                }
            });
        }

        // --- MUTATION OBSERVER MOTYWU DLA WYKRESU ---
        let lastClassList = document.body.className;
        const chartThemeObserver = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.attributeName === 'class') {
                    const currentClassList = document.body.className;
                    if (currentClassList === lastClassList) return;
                    lastClassList = currentClassList;

                    console.log("🌓 [Observer] Wykryto zmianę motywu. Odświeżam komponenty wykresu.");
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
                    console.error("Geolokacja zablokowana lub błąd:", err);
                });
            } else {
                alert("Geolokacja nie jest wspierana przez Twoją przeglądarkę.");
            }
        }

        // Podpięcie event listenerów dla kontrolek mapy standardowych oraz wide-overlay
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

        // --- WIDE VIEW TOGGLE (PEŁNY EKRAN) ---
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