/**
 * Hourly Forecast UI Component
 * Generates an advanced 24-hour weather carousel with dynamic SVG micro-charts,
 * sunset/sunrise milestones, and precipitation/humidity trackers using clean Tailwind utility classes.
 */

/**
 * Dynamically renders the hourly weather track into the application view container.
 * @param {boolean} isTomorrow - Flag indicating if the view should calculate tomorrow's window.
 * @param {Function} fetchHourlyData - API helper function to fetch latest meteorological records.
 * @param {Function} mapWMOToIcon - Utility mapper linking weather codes to specific dotLottie animations.
 * @param {Object} weatherIcons - Key-value pair configuration for lottie resource files.
 * @param {Function} convertTemp - Utility function responsible for unit conversions and temperature rounding.
 * @param {Function} setupScrollLogic - Controller managing continuous dragging or tracking interaction on lists.
 * @param {number|string} LAT - Current selected latitude (used for debugging/tracking).
 * @param {number|string} LON - Current selected longitude (used for debugging/tracking).
 */
export async function renderHourlyView(
    isTomorrow = false,
    fetchHourlyData,
    mapWMOToIcon,
    weatherIcons,
    convertTemp,
    setupScrollLogic,
    LAT,
    LON
) {
    const container = document.getElementById('forecast-view');
    if (!container || typeof fetchHourlyData !== 'function') return;

    // Standardize container dimensions through Tailwind utility states
    container.className = "h-[220px] w-full block";

    const data = await fetchHourlyData();
    if (!data || !data.hourly) return;

    const hourlyData = data.hourly;
    const dailyData = data.daily;

    // --- TIMEZONE CALCULATION & TIMELINE OVERLAY ---
    let startIndex = 0;
    if (!isTomorrow) {
        const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
        const cityHour = new Date(cityTimeStr).getHours();
        startIndex = hourlyData.time.findIndex(t => new Date(t).getHours() === cityHour);
    } else {
        const todayInCity = new Date(new Date().toLocaleString("en-US", { timeZone: data.timezone }));
        const tomorrowDate = new Date(todayInCity);
        tomorrowDate.setDate(todayInCity.getDate() + 1);
        const targetDay = tomorrowDate.getDate();
        startIndex = hourlyData.time.findIndex(t => {
            const d = new Date(t);
            return d.getDate() === targetDay && d.getHours() === 0;
        });
    }
    if (startIndex === -1) startIndex = 0;

    // Extract a precise 24-hour subset from the API timeline
    const subset = {
        time: hourlyData.time.slice(startIndex, startIndex + 24),
        temp: hourlyData.temperature_2m.slice(startIndex, startIndex + 24),
        humidity: hourlyData.relative_humidity_2m.slice(startIndex, startIndex + 24),
        code: hourlyData.weather_code.slice(startIndex, startIndex + 24),
        isDay: hourlyData.is_day.slice(startIndex, startIndex + 24),
        rainChance: hourlyData.precipitation_probability ? hourlyData.precipitation_probability.slice(startIndex, startIndex + 24) : new Array(24).fill(0)
    };

    console.group(`[SkyCast] Precipitation validation for location: ${LAT}, ${LON}`);
    if (hourlyData.precipitation_probability) {
        console.log("✓ Success: 'precipitation_probability' dataset successfully fetched from Open-Meteo.");
    } else {
        console.warn("⚠️ Warning: Missing 'precipitation_probability' dataset! Verify API URL queries.");
    }
    console.groupEnd();

    // Map astronomic events relative to the local city schedule
    const dayIndex = isTomorrow ? 1 : 0;
    const sunEvents = [
        { hour: new Date(dailyData.sunrise[dayIndex]).getHours(), type: 'Sunrise' },
        { hour: new Date(dailyData.sunset[dayIndex]).getHours(), type: 'Sunset' }
    ];

    // --- MATH & DYNAMIC SVG CHART GENERATION ---
    const minTemp = Math.min(...subset.temp);
    const maxTemp = Math.max(...subset.temp);
    const range = (maxTemp - minTemp) || 1;

    // Konfiguracja geometrii - sztywna szerokość mapuje się 1:1 z layoutem kolumn
    const columnWidth = 80;
    const svgHeight = 40;
    const totalSvgWidth = subset.time.length * columnWidth;

    // Calculate (x, y) coordinates for the temperature plot line
    const points = subset.temp.map((t, i) => {
        const x = i * columnWidth + columnWidth / 2;
        // Marginesy pionowe 6px od góry i dołu dla bezpieczeństwa kropek
        const y = svgHeight - ((t - minTemp) / range * (svgHeight - 12) + 6);
        return { x, y };
    });

    // Interpolate linear coordinates into a smooth Bezier spline
    let pathD = `M ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
        const cpX = (points[i].x + points[i + 1].x) / 2;
        pathD += ` C ${cpX} ${points[i].y}, ${cpX} ${points[i + 1].y}, ${points[i + 1].x} ${points[i + 1].y}`;
    }

    // Sztywna klasa szerokości dla zachowania idealnego wyrównania z grafiką wektorową SVG
    const columnTailwindClass = "w-[80px] min-w-[80px] max-w-[80px]";

    // --- DOM TEMPLATE INJECTION ---
    container.innerHTML = `
        <div class="today-ui-container w-full h-[220px] rounded-[24px] p-4 flex flex-col justify-between transition-all duration-300 border bg-[var(--bg-card)] border-[var(--glass-border)] shadow-[var(--mac-shadow)]">
            <h3 class="text-[10px] font-bold tracking-[0.15em] uppercase mb-1 ml-2 transition-colors duration-300 text-[var(--text-light)]">
                ${isTomorrow ? 'Prognoza na jutro' : 'Prognoza godzinowa'}
            </h3>
            
            <div class="hourly-wrapper overflow-x-auto overflow-y-hidden w-full scrollbar-none select-none">
                <div class="hourly-track relative flex flex-col min-w-max">
                    
                    <div class="flex items-end mb-2 justify-between w-full">
                        ${subset.time.map((time, i) => {
        const date = new Date(time);
        const h = date.getHours();
        const iconKey = typeof mapWMOToIcon === 'function' ? mapWMOToIcon(subset.code[i], subset.isDay[i]) : '';
        const event = sunEvents.find(e => e.hour === h);

        let timeLabel = (i === 0 && !isTomorrow) ? 'Teraz' : `${h}:00`;
        let conditionalTextClass = "text-[var(--text-light)]";

        if (event) {
            timeLabel = event.type === 'Sunrise' ? 'Wschód' : 'Zachód';
            conditionalTextClass = event.type === 'Sunrise' ? "text-orange-400 font-bold animate-pulse" : "text-indigo-400 font-bold";
        }

        const lottieSrc = (weatherIcons && iconKey) ? weatherIcons[iconKey] : '';
        const tempDisplay = typeof convertTemp === 'function' ? convertTemp(subset.temp[i]) : Math.round(subset.temp[i]);
        const rainValue = subset.rainChance[i];

        return `
                                <div class="hour-column flex flex-col items-center flex-1 shrink-0 ${columnTailwindClass}">
                                    <span class="text-[9px] mb-1 uppercase font-bold tracking-tight transition-colors duration-300 ${conditionalTextClass}">
                                        ${timeLabel}
                                    </span>
                                    <div class="w-9 h-9 mb-1 flex items-center justify-center">
                                        <dotlottie-wc src="${lottieSrc}" autoplay loop class="w-full h-full transform scale-110"></dotlottie-wc>
                                    </div>
                                    <span class="text-[15px] font-bold tracking-tight transition-colors duration-300 text-[var(--text-primary)]">
                                        ${tempDisplay}°
                                    </span>
                                    <span class="text-[9px] font-semibold tracking-tighter mt-0.5 flex items-center gap-0.5 transition-colors duration-300 ${rainValue > 0 ? 'text-blue-400 opacity-100' : 'text-blue-400 opacity-0'}">
                                        <i class="ph ph-umbrella text-[10px]"></i>${rainValue}%
                                    </span>
                                </div>
                            `;
    }).join('')}
                    </div>

                    <div class="relative w-full h-[40px] my-1">
                        <svg class="absolute top-0 left-0 overflow-visible w-full" height="${svgHeight}" viewBox="0 0 ${totalSvgWidth} ${svgHeight}" preserveAspectRatio="none">
                            <path d="${pathD}" fill="none" stroke="var(--text-light)" stroke-width="2" stroke-linecap="round" class="opacity-25 transition-all duration-300" />
                            ${points.map(p => `
                                <circle cx="${p.x}" cy="${p.y}" r="3" fill="var(--text-primary)" class="transition-all duration-300 shadow-sm" />
                            `).join('')}
                        </svg>
                    </div>

                    <div class="flex items-start justify-between w-full mt-1">
                        ${subset.humidity.map((h) => `
                            <div class="flex flex-col items-center flex-1 shrink-0 ${columnTailwindClass}">
                                <div class="w-3.5 h-3.5 mb-0.5 flex items-center justify-center">
                                    <svg viewBox="0 0 24 24" fill="none" class="w-full h-full stroke-blue-400 opacity-40 transition-opacity duration-300 hover:opacity-80" stroke-width="3">
                                        <path d="M12 21.5c-3.5 0-6.5-2.5-6.5-6.1 0-2.3 1.8-4.9 3.8-7.3 1.2-1.4 2.7-3.1 2.7-3.1s1.5 1.7 2.7 3.1c2 2.4 3.8 5 3.8 7.3 0 3.6-3 6.1-6.5 6.1z" />
                                    </svg>
                                </div>
                                <span class="text-[9px] font-bold tracking-tighter text-[var(--text-light)]">${h}%</span>
                            </div>
                        `).join('')}
                    </div>

                </div>
            </div>
        </div>
    `;

    // Inicjalizacja logiki scrollowania (np. Drag-to-scroll / Momentum)
    if (typeof setupScrollLogic === 'function') {
        setupScrollLogic(container.querySelector('.hourly-wrapper'));
    }
}