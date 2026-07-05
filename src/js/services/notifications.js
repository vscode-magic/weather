// services/notifications.js


import { auth, db } from "../config/firebase.js";
import { doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// --- GLOBAL LOCK TO PREVENT DOUBLE LOGGING ---
if (window.skycastLogRendered === undefined) {
    window.skycastLogRendered = false;
}

export const SkyCastTelemetry = {
    stats: { totalProcessed: 0, totalDropped: 0, soundErrors: 0, apiFailures: 0, startTime: Date.now() },
    logEvent(type) { if (this.stats[type] !== undefined) this.stats[type]++; },
    getReport() {
        return { ...this.stats, uptime: `${((Date.now() - this.startTime) / 1000).toFixed(1)}s`, queueLength: window.skycastManager?.queue?.length || 0 };
    }
};

export const SkyCastDatabase = {
    icons: {
        info: '<i class="ph ph-info font-bold"></i>',
        warning: '<i class="ph ph-warning font-bold"></i>',
        critical: '<i class="ph ph-warning-diamond font-bold"></i>',
        storm: '<i class="ph ph-cloud-lightning font-bold"></i>',
        wind: '<i class="ph ph-wind font-bold"></i>',
        tornado: '<i class="ph ph-tornado font-bold"></i>',
        volcano: '<i class="ph ph-fire font-bold"></i>',
        news: '<i class="ph ph-globe font-bold"></i>',
        tech: '<i class="ph ph-cpu font-bold"></i>',
        system: '<i class="ph ph-gear font-bold"></i>',
        temperature: '<i class="ph ph-thermometer font-bold"></i>',
        pressure: '<i class="ph ph-gauge font-bold"></i>',
        flood: '<i class="ph ph-waves font-bold"></i>',
        snow: '<i class="ph ph-snowflake font-bold"></i>',
        uv: '<i class="ph ph-sun font-bold"></i>',
        humidity: '<i class="ph ph-drop font-bold"></i>',
        aerospace: '<i class="ph ph-rocket-launch font-bold"></i>',
        seismology: '<i class="ph ph-waveform font-bold"></i>',
        physics: '<i class="ph ph-atom font-bold"></i>',
        botanical: '<i class="ph ph-plant font-bold"></i>',
        fauna: '<i class="ph ph-paw-print font-bold"></i>'
    },
    priorities: { CRITICAL: 0, HIGH_ALERT: 1, WARNING: 2, INFO: 3, NEWS: 4 },

    styles: {
        toastPopup: {
            position: "relative",
            width: "420px",
            background: "var(--toast-bg, rgba(26, 26, 30, 0.4))",
            backdropFilter: "blur(40px) saturate(210%)",
            webkitBackdropFilter: "blur(40px) saturate(210%)",
            border: "1px solid var(--toast-border, rgba(255, 255, 255, 0.08))",
            borderRadius: "24px",
            padding: "16px 20px",
            boxShadow: "0 30px 60px rgba(0, 0, 0, 0.25), 0 1px 3px rgba(0, 0, 0, 0.1)",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
            display: "flex",
            gap: "16px",
            alignItems: "center",
            pointerEvents: "auto",
            overflow: "hidden",
            willChange: "transform, opacity, filter"
        },
        panel: {
            position: "fixed",
            bottom: "24px",
            right: "24px",
            width: "440px",
            height: "560px",
            background: "var(--panel-bg, rgba(22, 22, 26, 0.55))",
            backdropFilter: "blur(50px) saturate(220%)",
            webkitBackdropFilter: "blur(50px) saturate(220%)",
            border: "1px solid var(--panel-border, rgba(255, 255, 255, 0.09))",
            borderRadius: "28px",
            boxShadow: "0 50px 100px rgba(0, 0, 0, 0.3), 0 0 1px rgba(255, 255, 255, 0.1)",
            zIndex: "99999",
            display: "flex",
            flexDirection: "column",
            fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
            overflow: "hidden",
            visibility: "hidden",
            opacity: 0,
            willChange: "transform, opacity, filter"
        }
    },

    getAppleColor(type, priority) {
        if (priority === 0) return "linear-gradient(135deg, #ff453a, #d12c24)";
        if (priority === 1) return "linear-gradient(135deg, #ff9f0a, #e07b00)";
        if (priority === 2) return "linear-gradient(135deg, #ffd60a, #cca300)";

        switch (type) {
            case 'system': case 'tech': return "linear-gradient(135deg, #bf5af2, #4740b8)";
            case 'news': return "linear-gradient(135deg, #0a84ff, #0056b3)";
            case 'storm': case 'tornado': case 'volcano': return "linear-gradient(135deg, #ff453a, #ff9f0a)";
            case 'wind': case 'snow': case 'pressure': return "linear-gradient(135deg, #64d2ff, #007aff)";
            case 'uv': case 'temperature': return "linear-gradient(135deg, #ff9f0a, #ff3b30)";
            case 'aerospace': return "linear-gradient(135deg, #5e5ce6, #3634a3)";
            case 'seismology': return "linear-gradient(135deg, #ff6482, #b8324a)";
            case 'physics': return "linear-gradient(135deg, #bf5af2, #7c3aed)";
            case 'botanical': return "linear-gradient(135deg, #34c759, #1f9e46)";
            case 'fauna': return "linear-gradient(135deg, #ffb340, #d98a1f)";
            default: return "linear-gradient(135deg, #30d158, #249d41)";
        }
    },

    analyzeWeatherMetrics(today, tomorrow, cityName = "Unknown Location") {
        const alerts = [];
        const P = this.priorities;

        const tTemp = today?.temp ?? today?.temperature ?? 24;
        const tWind = today?.windSpeed ?? today?.wind ?? 12;
        const tUv = today?.uvIndex ?? today?.uv ?? 7;
        const tPress = today?.pressure ?? 1004;
        const tSnow = today?.snowDepth ?? today?.snow ?? 0;
        const tomPress = tomorrow?.pressure ?? 991;

        if (tTemp >= 30) {
            alerts.push({
                title: `Extreme Heatwave Alert: ${cityName}`,
                desc: `Dangerous temperatures detected at ${tTemp}°C. Stay hydrated, avoid direct sunlight, and remain indoors if possible.`,
                type: "temperature",
                tag: "CRITICAL",
                priority: P.CRITICAL
            });
        }

        const pressureDrop = tPress - tomPress;
        if (pressureDrop > 12 && tWind > 18) {
            alerts.push({
                title: `Severe Storm Warning: ${cityName}`,
                desc: `Dangerous convective storm cell active over ${cityName}. Expect lightning discharges, heavy downpours, and destructive wind gusts.`,
                type: "storm",
                tag: "WEATHER",
                priority: P.CRITICAL
            });
        }

        if (tTemp > 15 && tTemp < 30) {
            alerts.push({
                title: "Mild Weather Active",
                desc: `Ambient temperature is ${tTemp}°C. It's a good day to go outside.`,
                type: "temperature",
                tag: "WEATHER",
                priority: this.priorities.INFO
            });
        } else if (tTemp < 0) {
            alerts.push({
                title: "Freezing Conditions",
                desc: `Sub-zero temperatures detected (${tTemp}°C). Watch out for black ice and hazardous roads.`,
                type: "snow",
                tag: "SAFETY",
                priority: this.priorities.WARNING
            });
        }


        if (pressureDrop > 12 && tWind <= 18) {
            alerts.push({
                title: "Rapid Barometric Drop",
                desc: `Atmospheric pressure is falling sharply by ${pressureDrop.toFixed(0)} hPa. High probability of incoming severe storms.`,
                type: "pressure",
                tag: "BAROMETER",
                priority: this.priorities.HIGH_ALERT
            });
        }

        if (tUv >= 1) {
            alerts.push({
                title: "UV Radiation Detected",
                desc: `UV Index is currently at ${tUv}.`,
                type: "uv",
                tag: "ENVIRONMENT",
                priority: this.priorities.WARNING
            });
        }

        if (tWind > 25) {
            alerts.push({
                title: "Severe Gale Warning",
                desc: `Wind speeds are reaching ${tWind} m/s. Secure loose outdoor items and avoid forested areas.`,
                type: "wind",
                tag: "METEOROLOGY",
                priority: this.priorities.HIGH_ALERT
            });
        }

        if (tSnow > 5) {
            alerts.push({
                title: "Heavy Snow Accumulation",
                desc: `Significant snowfall detected (${tSnow} cm). Expect delays in local transit and reduced visibility.`,
                type: "snow",
                tag: "WINTER",
                priority: this.priorities.WARNING
            });
        }

        alerts.push({
            title: "Forecast Synchronized",
            desc: `Next 24-hour meteorological models successfully updated for ${cityName} via Open-Meteo.`,
            type: "info",
            tag: "SKYCAST",
            priority: this.priorities.INFO
        });

        return alerts;
    },

    async fetchExternalAlerts(lat, lon) {
        const targetLat = lat || window.LAT || 52.2297;
        const targetLon = lon || window.LON || 21.0122;
        try {
            const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}&models=gem_regional&current=temperature_2m&timezone=auto`);
            if (response.ok) {
                const data = await response.json();
                if (data && data.current && typeof skycast !== 'undefined' && skycast.notify) {
                    skycast.notify(
                        "Global Forecast Sync",
                        `Regional satellite models synchronized for coordinates [${targetLat.toFixed(2)}, ${targetLon.toFixed(2)}].`,
                        "news",
                        "WEATHER NETWORK"
                    );
                }
            }
        } catch (e) { console.error("Błąd Open-Meteo Forecast:", e); }

        try {
            const aqResponse = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${targetLat}&longitude=${targetLon}&current=pm10,pm2_5`);
            if (aqResponse.ok) {
                const aqData = await aqResponse.json();
                if (aqData && aqData.current) {
                    const pm25 = aqData.current.pm2_5;
                    if (pm25 > 25 && typeof skycast !== 'undefined' && skycast.notify) {
                        skycast.notify(
                            "Poor Air Quality Warning",
                            `Elevated particulate matter (PM2.5: ${pm25} µg/m³) detected in the local atmosphere. Consider limiting outdoor activities.`,
                            "storm",
                            "ENVIRONMENT"
                        );
                    }
                }
            }
        } catch (e) { console.error("Błąd Air Quality API:", e); }
        try {
            const newsResponse = await fetch('https://api.spaceflightnewsapi.net/v4/articles/?limit=2');
            if (newsResponse.ok) {
                const newsData = await newsResponse.json();
                if (newsData && newsData.results) {
                    newsData.results.forEach(article => {
                        if (typeof skycast !== 'undefined' && skycast.notify) {
                            skycast.notify(
                                article.title,
                                article.summary.substring(0, 140) + "...",
                                "news",
                                "WORLD NEWS"
                            );
                        }
                    });
                }
            }
        } catch (e) { console.error("Błąd Portalu Informacyjnego:", e); }
    },
};


// --- WSPÓLNA LOGIKA FORMATOWANIA CZASU DLA WSZYSTKICH POWIADOMIEŃ ---
// Today -> godzina, Yesterday -> "Yesterday", 2-7 dni -> "X days ago",
// powyżej tygodnia -> pełna data. Używane przez KAŻDE powiadomienie w systemie
// (ServiceNotificationMapper, NotificationFactory oraz render listy w Notification Center),
// dzięki czemu zachowanie jest identyczne niezależnie od źródła powiadomienia
// i przeliczane na nowo przy każdym renderze (nie "zamraża się" w momencie utworzenia).
export function formatRelativeTimestamp(input) {
    if (!input) return '';
    try {
        const d = new Date(input);
        if (isNaN(d.getTime())) return '';

        const today = new Date();
        const dClean = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const todayClean = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        const diffTime = todayClean - dClean;
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays <= 0) {
            return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
        } else if (diffDays === 1) {
            return 'Yesterday';
        } else if (diffDays > 1 && diffDays <= 7) {
            return `${diffDays} days ago`;
        } else {
            return d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        }
    } catch (_) { return ''; }
}

export const ServiceNotificationMapper = {
    formatDate(dateStr) {
        if (!dateStr) return '';
        return formatRelativeTimestamp(dateStr);
    },

    truncate(str, max = 220) {
        if (!str) return '';
        const clean = String(str).trim();
        return clean.length > max ? clean.substring(0, max).trim() + '…' : clean;
    },

    metaLine(text) {
        return text ? `<span style="color: var(--notif-text-secondary); font-weight: 600;">${text}</span><br>` : '';
    },

    build(serviceId, payload) {
        if (!payload) return null;
        const P = SkyCastDatabase.priorities;

        switch (serviceId) {
            case "spacex_launch": {
                const launchDate = this.formatDate(payload.date_utc);
                const meta = [`Lot #${payload.flight_number ?? '—'}`, launchDate ? `Start: ${launchDate}` : null]
                    .filter(Boolean).join(' • ');
                return {
                    id: `spacex_${payload.id || payload.flight_number || payload.name}`,
                    title: payload.name || "SpaceX Launch",
                    desc: `${this.metaLine(meta)}${this.truncate(payload.details || "Brak dodatkowych informacji o misji.")}`,
                    type: "aerospace",
                    tag: "SPACEX",
                    priority: P.INFO
                };
            }

            case "nasa_deep_space": {
                const meta = payload.media_type ? `Typ mediów: ${payload.media_type}` : '';
                return {
                    id: `nasa_${payload.date || payload.title}`,
                    title: payload.title || "NASA Astronomy Picture of the Day",
                    desc: `${this.metaLine(meta)}${this.truncate(payload.explanation || "")}`,
                    type: "aerospace",
                    tag: "NASA APOD",
                    priority: P.INFO
                };
            }

            case "usgs_seismology": {
                const when = this.formatDate(payload.time);
                const magNum = typeof payload.mag === 'number' ? payload.mag : parseFloat(payload.mag);
                const magVal = isFinite(magNum) ? magNum.toFixed(1) : (payload.mag ?? '—');
                const hasTsunami = Number(payload.tsunami) === 1;
                const isSevere = (isFinite(magNum) && magNum >= 6) || hasTsunami;
                const tsunamiNote = hasTsunami ? ' ⚠️ Możliwe zagrożenie tsunami.' : '';
                const meta = [`Magnituda ${magVal}`, when || null].filter(Boolean).join(' • ');
                return {
                    id: `usgs_${payload.code || payload.place || ''}_${payload.time || ''}`,
                    title: `Trzęsienie ziemi: ${payload.place || "Nieznana lokalizacja"}`,
                    desc: `${this.metaLine(meta)}${tsunamiNote || "Brak zgłoszonego zagrożenia tsunami."}`,
                    type: "seismology",
                    tag: "USGS",
                    priority: isSevere ? P.HIGH_ALERT : P.INFO
                };
            }

            case "cosmic_physics": {
                const meta = payload.formula ? `Wzór: ${payload.formula}` : '';
                return {
                    id: `physics_${payload.id || payload.theorem}`,
                    title: payload.theorem || "Fizyka Kwantowa",
                    desc: `${this.metaLine(meta)}${this.truncate(payload.fact || "")}`,
                    type: "physics",
                    tag: "PHYSICS",
                    priority: P.INFO
                };
            }

            case "apple_ecosystem":
            case "samsung_galaxy": {
                const article = Array.isArray(payload) ? payload[0] : payload;
                if (!article) return null;
                const isApple = serviceId === "apple_ecosystem";
                const meta = article.author ? `Autor: ${article.author}` : '';
                return {
                    id: `${serviceId}_${encodeURIComponent(article.link || article.title || '').substring(0, 60)}`,
                    title: article.title || (isApple ? "Apple News" : "Samsung News"),
                    desc: `${this.metaLine(meta)}${this.truncate(article.description || "")}`,
                    type: "tech",
                    tag: isApple ? "APPLE NEWS" : "SAMSUNG NEWS",
                    priority: P.INFO
                };
            }

            case "botanical_intel":
            case "fauna_telemetry": {
                const isBot = serviceId === "botanical_intel";
                const meta = payload.sourceName ? `Źródło: ${payload.sourceName}` : '';
                return {
                    id: payload.id || `${serviceId}_${payload.title}`,
                    title: payload.title || (isBot ? "Botanical Intelligence" : "Fauna Telemetry"),
                    desc: `${this.metaLine(meta)}${this.truncate(payload.value || "")}`,
                    type: isBot ? "botanical" : "fauna",
                    tag: isBot ? "BOTANICAL" : "FAUNA",
                    priority: P.INFO
                };
            }

            default:
                return null;
        }
    }
};

export const SkyCastSignalizer = {
    getComponent() { return document.getElementById('notificationBell'); },
    executeStart() {
        const bell = this.getComponent();
        if (!bell) return;
        try {
            if (typeof bell.play === 'function') bell.play();
            else if (bell.dotLottie && typeof bell.dotLottie.play === 'function') bell.dotLottie.play();
        } catch (err) { SkyCastTelemetry.logEvent('soundErrors'); }
    },
    executeStop() {
        const bell = this.getComponent();
        if (!bell) return;
        try {
            if (bell.dotLottie && typeof bell.dotLottie.stop === 'function') bell.dotLottie.stop();
            else if (typeof bell.stop === 'function') bell.stop();
        } catch (err) { }
    }
};

export const NotificationFactory = {
    create(raw) {
        const cleanTitle = (raw.title || "Notification").trim();
        const cleanDesc = (raw.desc || "").trim();
        const inputString = cleanTitle + cleanDesc;
        let contentHash = 0;
        for (let i = 0; i < inputString.length; i++) {
            contentHash = (contentHash << 5) - contentHash + inputString.charCodeAt(i);
            contentHash |= 0;
        }

        const timestamp = raw.timestamp || Date.now();
        // Uwaga: formattedTime jest liczone tylko jako wartość startowa/fallback.
        // Faktyczne wyświetlanie w Notification Center przelicza się na nowo
        // z timestamp przy KAŻDYM renderHistoryList (patrz EventDispatcher.renderHistoryList),
        // więc "Today/Yesterday/X days ago/data" zawsze odpowiada aktualnemu dniu,
        // nawet dla powiadomień wczytanych z localStorage/Firebase sprzed kilku dni.
        const formattedTime = raw.formattedTime || formatRelativeTimestamp(timestamp);

        return {
            id: raw.id || `sc_${Math.abs(contentHash)}`,
            title: cleanTitle,
            desc: cleanDesc,
            type: raw.type || "info",
            tag: raw.tag || "Alerts",
            priority: raw.priority !== undefined ? raw.priority : SkyCastDatabase.priorities.INFO,
            duration: raw.duration || window.skycastManager.config.defaultDuration,
            timestamp: timestamp,
            formattedTime: formattedTime,
            unread: raw.unread !== undefined ? raw.unread : true
        };
    }
};

window.skycastManager = {
    queue: [],
    history: [],
    seenToasts: [],
    isProcessing: false,
    panelOpen: false,
    scrollObserver: null,
    config: {
        defaultDuration: 5000,
        maxQueueSize: 100,
        initialGateDelay: 600,
        timeBetweenAlerts: 250
    }
};

export const EventDispatcher = {
    init() {
        const manager = window.skycastManager;
        manager.history = JSON.parse(localStorage.getItem('skycast_notif_history')) || [];
        manager.seenToasts = JSON.parse(localStorage.getItem('skycast_seen_toasts')) || [];

        this.initScrollObserver();
        this.buildBellUI();
        this.buildPanelUI();
        document.getElementById('theme-checkbox')?.addEventListener('change', () => {
            setTimeout(() => this.syncThemeStyles(), 50);
        });

        const bellWrapper = document.getElementById('bellWrapper');
        const panel = document.getElementById('notification-center-panel');

        if (bellWrapper && panel) {
            bellWrapper.addEventListener('click', (e) => {
                e.stopPropagation();
                this.togglePanel();
            });

            document.addEventListener('click', (e) => {
                if (manager.panelOpen && !panel.contains(e.target) && !bellWrapper.contains(e.target)) {
                    this.togglePanel(false);
                }
            });
        }

        document.getElementById('clear-all-notifs')?.addEventListener('click', () => this.clearAllHistory());

        this.renderHistoryList();
        this.updateBadgeCount(false);
    },

    syncThemeStyles() {
        const panel = document.getElementById('notification-center-panel');
        if (panel) {
            gsap.set(panel, {
                background: document.body.classList.contains('light-theme') ? "rgba(245, 245, 247, 0.6)" : "rgba(22, 22, 26, 0.55)",
                borderColor: document.body.classList.contains('light-theme') ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.09)"
            });
        }
    },

    initScrollObserver() {
        window.skycastManager.scrollObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                const element = entry.target;
                if (entry.isIntersecting) {
                    const isComingFromTop = entry.boundingClientRect.top < 0;
                    const initialY = isComingFromTop ? -20 : 20;

                    gsap.killTweensOf(element);
                    gsap.fromTo(element,
                        {
                            opacity: 0,
                            y: initialY,
                            scale: 0.95,
                            filter: "blur(6px)",
                            rotationX: isComingFromTop ? 4 : -4,
                            transformOrigin: "center center"
                        },
                        {
                            opacity: 1,
                            y: 0,
                            scale: 1,
                            filter: "blur(0px)",
                            rotationX: 0,
                            duration: 0.5,
                            ease: "expo.out",
                            clearProps: "transform,filter"
                        }
                    );
                } else {
                    gsap.killTweensOf(element);
                    gsap.set(element, { opacity: 0, filter: "blur(4px)" });
                }
            });
        }, {
            root: document.getElementById('notification-center-list'),
            threshold: 0.05,
            rootMargin: "5px 0px 5px 0px"
        });
    },

    buildBellUI() {
        const container = document.getElementById('skycast-bell-container');
        if (!container) return;

        container.innerHTML = `
        <div id="bellWrapper" class="relative w-10 h-10 flex-shrink-0 flex items-center justify-center cursor-pointer">
            <div id="bellBg" class="absolute inset-0 bg-neutral-800/10 dark:bg-white/[0.02] border border-neutral-800/10 dark:border-white/[0.04] rounded-full transition-all duration-300 hover:bg-neutral-800/20 dark:hover:bg-white/[0.06] hover:scale-105"></div>

            <dotlottie-wc id="notificationBell"
                src="https://lottie.host/b927217a-5a32-454b-aaef-55efbd64ac93/nEMRZ9yVRs.lottie"
                class="text-zinc-700 transition-all duration-300"
                style="width: 100%; height: 100%; display: flex; z-index: 2;">
            </dotlottie-wc>

            <div id="notif-badge" class="absolute -top-1 -right-1 bg-[#0a84ff] text-white text-[10px] font-bold min-w-[18px] min-h-[18px] px-1 rounded-full flex items-center justify-center z-10 opacity-0 scale-0 box-border transition-all duration-150">0</div>
        </div>
        `;
    },

    buildPanelUI() {
        const container = document.getElementById('skycast-panel-container');
        if (!container) return;

        if (!document.getElementById('skycast-panel-styles')) {
            const styleTag = document.createElement('style');
            styleTag.id = 'skycast-panel-styles';
            styleTag.innerHTML = `
                :root {
                    --toast-bg: rgba(26, 26, 30, 0.4);
                    --toast-border: rgba(255, 255, 255, 0.08);
                    --panel-bg: rgba(22, 22, 26, 0.55);
                    --panel-border: rgba(255, 255, 255, 0.09);
                    --notif-text-primary: #f5f5f7;
                    --notif-text-secondary: #9a9a9e;
                    --notif-text-expanded: #ccccd0;
                    --notif-item-hover: rgba(255, 255, 255, 0.03);
                    --notif-item-expanded-bg: rgba(45, 45, 52, 0.45);
                    --panel-header-line: rgba(255, 255, 255, 0.06);
                    --panel-header-bg: rgba(0, 0, 0, 0.15);
                }

                body.light-theme {
                    --toast-bg: rgba(255, 255, 255, 0.55);
                    --toast-border: rgba(0, 0, 0, 0.06);
                    --panel-bg: rgba(245, 245, 247, 0.65);
                    --panel-border: rgba(0, 0, 0, 0.08);
                    --notif-text-primary: #1d1d1f;
                    --notif-text-secondary: #6e6e73;
                    --notif-text-expanded: #333336;
                    --notif-item-hover: rgba(0, 0, 0, 0.02);
                    --notif-item-expanded-bg: rgba(0, 0, 0, 0.04);
                    --panel-header-line: rgba(0, 0, 0, 0.05);
                    --panel-header-bg: rgba(0, 0, 0, 0.03);
                }

                .center-notif-item {
                    height: 64px; 
                    box-sizing: border-box;
                    will-change: transform, opacity, filter;
                    perspective: 1000px;
                    background-color: transparent;
                    border-bottom: 1px solid var(--panel-header-line);
                    transition: background-color 0.2s ease;
                }
                .center-notif-item:hover {
                    background-color: var(--notif-item-hover);
                }
                .center-notif-item .notif-desc-text {
                    display: -webkit-box;
                    -webkit-line-clamp: 1;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                    white-space: normal;
                }
                .center-notif-item.expanded {
                    background-color: var(--notif-item-expanded-bg) !important;
                    border-color: var(--panel-border) !important;
                }
                .center-notif-item.expanded .notif-desc-text {
                    display: block !important;
                    -webkit-line-clamp: unset !important;
                    overflow: visible !important;
                    color: var(--notif-text-expanded) !important;
                }
                .center-notif-item .dismiss-single-btn {
                    opacity: 0;
                    transform: scale(0.8);
                    transition: opacity 0.2s ease, transform 0.2s ease, color 0.2s ease;
                }
                .center-notif-item:hover .dismiss-single-btn {
                    opacity: 1;
                    transform: scale(1);
                }
                .center-notif-item:hover .unread-dot-indicator {
                    display: none !important;
                }
                #notification-center-list {
                    scroll-behavior: smooth;
                    overscroll-behavior: contain;
                    -webkit-overflow-scrolling: touch;
                }
            `;
            document.head.appendChild(styleTag);
        }

        const panel = document.createElement('div');
        panel.id = "notification-center-panel";

        gsap.set(panel, SkyCastDatabase.styles.panel);

        panel.innerHTML = `
            <div class="p-5 flex items-center justify-between w-full box-border flex-shrink-0" style="border-bottom: 1px solid var(--panel-header-line); background: var(--panel-header-bg);">
                <div class="flex items-center gap-2">
                    <span style="color: var(--notif-text-primary); font-weight: 600; font-size: 16px; letter-spacing: -0.3px;">Notification Center</span>
                </div>
                <button id="clear-all-notifs" class="text-[12px] font-medium text-[#0a84ff] hover:opacity-80 bg-transparent border-none px-2 py-1 cursor-pointer transition-all">
                    Clear All
                </button>
            </div>
            <div id="notification-center-list" class="flex-1 overflow-y-auto p-4 space-y-2 w-full box-border" style="scrollbar-width: none; -ms-overflow-style: none;">
                <div id="notif-empty-state" class="text-center py-28 flex flex-col items-center gap-1">
                    <p style="font-size: 13px; font-weight: 400; color: var(--notif-text-secondary);">No Notifications</p>
                </div>
            </div>
        `;
        container.appendChild(panel);
    },

    togglePanel(forceState = null) {
        const manager = window.skycastManager;
        const panel = document.getElementById('notification-center-panel');
        if (!panel) return;

        const shouldOpen = forceState !== null ? forceState : !manager.panelOpen;
        if (shouldOpen === manager.panelOpen) return;

        manager.panelOpen = shouldOpen;

        if (shouldOpen) {
            this.markAllAsRead();
            this.syncThemeStyles();
            gsap.killTweensOf(panel);
            gsap.set(panel, { visibility: "visible" });

            gsap.fromTo(panel,
                { opacity: 0, scale: 0.92, filter: "blur(15px)", y: 15 },
                { opacity: 1, scale: 1, filter: "blur(0px)", y: 0, duration: 0.45, ease: "back.out(1.15)" }
            );

            setTimeout(() => {
                const items = panel.querySelectorAll('.center-notif-item');
                items.forEach(item => manager.scrollObserver?.observe(item));
            }, 50);

        } else {
            gsap.killTweensOf(panel);
            gsap.to(panel, { opacity: 0, scale: 0.94, filter: "blur(12px)", y: 10, duration: 0.3, ease: "power2.inOut", onComplete: () => gsap.set(panel, { visibility: "hidden" }) });
        }
    },

    pushToQueue(rawNotification) {
        const manager = window.skycastManager;
        if (manager.queue.length >= manager.config.maxQueueSize) return;

        const validatedItem = NotificationFactory.create(rawNotification);
        if (manager.queue.some(item => item.id === validatedItem.id)) return;

        const wasSeenBefore = manager.seenToasts.includes(validatedItem.id);

        if (wasSeenBefore) {
            if (!manager.history.some(item => item.id === validatedItem.id)) {
                validatedItem.unread = false;
                manager.history.unshift(validatedItem);
                this.saveToStorage();
                this.renderHistoryList();
            }
            return;
        }

        manager.queue.push(validatedItem);
        manager.queue.sort((a, b) => a.priority - b.priority);

        if (!manager.history.some(item => item.id === validatedItem.id)) {
            manager.history.unshift(validatedItem);
            this.saveToStorage();
            this.renderHistoryList();
            this.updateBadgeCount(true);
        }

        if (!manager.isProcessing) {
            manager.isProcessing = true;
            setTimeout(() => this.executeDispatcherLoop(), manager.config.initialGateDelay);
        }
    },

    async executeDispatcherLoop() {
        const manager = window.skycastManager;
        const container = document.getElementById('skycast-toast-container');
        if (manager.queue.length === 0 || !container) {
            manager.isProcessing = false;
            return;
        }

        const activeItem = manager.queue.shift();
        SkyCastTelemetry.logEvent('totalProcessed');

        if (!manager.seenToasts.includes(activeItem.id)) {
            manager.seenToasts.push(activeItem.id);
            localStorage.setItem('skycast_seen_toasts', JSON.stringify(manager.seenToasts));
        }

        const toast = document.createElement('div');
        toast.style.marginBottom = "14px";
        gsap.set(toast, SkyCastDatabase.styles.toastPopup);
        toast.style.background = "var(--toast-bg)";
        toast.style.borderColor = "var(--toast-border)";

        const iconBox = document.createElement('div');
        iconBox.style.cssText = "width:40px; height:40px; border-radius:12px; display:flex; align-items:center; justify-content:center; flex-shrink:0; color:#fff; font-size:22px; box-shadow:inset 0 -2px 4px rgba(0,0,0,0.15), 0 4px 12px rgba(0,0,0,0.2);";
        iconBox.style.background = SkyCastDatabase.getAppleColor(activeItem.type, activeItem.priority);
        iconBox.innerHTML = SkyCastDatabase.icons[activeItem.type] || SkyCastDatabase.icons.info;

        const textWrapper = document.createElement('div');
        textWrapper.style.cssText = "flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px;";
        textWrapper.innerHTML = `
            <div style="display: flex; align-items: baseline; justify-content: space-between;">
                <h4 class="apple-title" style="color: var(--notif-text-primary); font-size: 14px; font-weight: 600; margin: 0; letter-spacing: -0.2px;">${activeItem.title}</h4>
                <span style="font-size: 11px; color: var(--notif-text-secondary); font-weight: 400; margin-left: 8px; flex-shrink: 0; letter-spacing: -0.1px;">${activeItem.tag}</span>
            </div>
            <p class="apple-desc" style="color: var(--notif-text-secondary); font-size: 13px; font-weight: 400; line-height: 1.4; margin: 2px 0 0 0; word-wrap: break-word; white-space: normal; letter-spacing: -0.1px;">${activeItem.desc}</p>
        `;

        toast.appendChild(iconBox);
        toast.appendChild(textWrapper);
        container.appendChild(toast);

        toast.addEventListener('mouseenter', () => gsap.to(toast, { background: "var(--notif-item-expanded-bg)", border: "1px solid var(--panel-border)", duration: 0.2 }));
        toast.addEventListener('mouseleave', () => gsap.to(toast, { background: "var(--toast-bg)", border: "1px solid var(--toast-border)", duration: 0.2 }));

        SkyCastSignalizer.executeStart();

        const tl = gsap.timeline();
        gsap.set(toast, { opacity: 0, scale: 0.85, y: -15, filter: "blur(20px)" });
        tl.to(toast, { opacity: 1, scale: 1, y: 0, filter: "blur(0px)", duration: 0.55, ease: "back.out(1.1)" });
        tl.to(toast, { opacity: 0, scale: 0.92, y: 12, filter: "blur(15px)", duration: 0.4, ease: "power2.in" }, `+=${activeItem.duration / 1000}`);

        await new Promise(res => {
            tl.eventCallback("onComplete", () => {
                gsap.to(toast, {
                    height: 0, paddingTop: 0, paddingBottom: 0, marginBottom: 0, duration: 0.35, ease: "power4.out", onComplete: () => {
                        toast.remove();
                        SkyCastSignalizer.executeStop();
                        res();
                    }
                });
            });
        });

        setTimeout(() => this.executeDispatcherLoop(), manager.config.timeBetweenAlerts);
    },

    renderHistoryList() {
        const manager = window.skycastManager;
        const list = document.getElementById('notification-center-list');
        const emptyState = document.getElementById('notif-empty-state');
        if (!list) return;

        manager.scrollObserver?.disconnect();
        list.querySelectorAll('.center-notif-item').forEach(el => el.remove());

        if (!manager.history || manager.history.length === 0) {
            emptyState?.style.setProperty('display', 'flex', 'important');
            return;
        }

        emptyState?.style.setProperty('display', 'none', 'important');

        manager.history.forEach(item => {
            const row = document.createElement('div');
            row.className = "center-notif-item flex items-center gap-3.5 p-3 w-full box-border cursor-pointer";
            row.style.borderRadius = "16px";
            row.style.overflow = "hidden";
            row.style.opacity = "1"; // Bezpośrednia widoczność po renderowaniu

            const itemColor = SkyCastDatabase.getAppleColor(item.type, item.priority);
            let actionAreaHtml = item.unread
                ? `<div class="unread-dot-indicator" style="width: 6px; height: 6px; background: #0a84ff; border-radius: 99px; margin-left: 4px; flex-shrink: 0;"></div>`
                : '';

            // Przeliczamy etykietę czasu na bieżąco z timestamp (a nie ze statycznego,
            // zapisanego kiedyś item.formattedTime), aby np. powiadomienie utworzone
            // "dzisiaj" poprawnie zamieniło się na "Yesterday" / "X days ago" / datę
            // po ponownym otwarciu panelu kolejnego dnia — dotyczy to WSZYSTKICH
            // powiadomień, niezależnie od źródła (serwisy, pogoda, newsy, itd.).
            const displayTime = formatRelativeTimestamp(item.timestamp) || item.formattedTime || '';

            row.innerHTML = `
                <div style="width: 36px; height: 36px; background: ${itemColor}; border-radius: 10px; display: flex; items-center; justify-content: center; align-items: center; color: #fff; flex-shrink: 0; font-size: 18px; box-shadow: inset 0 -1px 2px rgba(0,0,0,0.2), 0 2px 4px rgba(0,0,0,0.12)">
                    ${SkyCastDatabase.icons[item.type] || SkyCastDatabase.icons.info}
                </div>
                <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center;">
                    <div style="display: flex; align-items: baseline; justify-content: space-between;">
                        <h5 style="color: var(--notif-text-primary); font-size: 13.5px; font-weight: 500; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: -0.1px;">${item.title}</h5>
                        <span style="color: var(--notif-text-secondary); font-size: 11px; font-weight: 400; flex-shrink: 0; margin-left: 6px;">${displayTime}</span>
                    </div>
                    <p class="notif-desc-text" style="color: var(--notif-text-secondary); font-size: 12px; margin: 2px 0 0 0; line-height: 1.4; letter-spacing: -0.1px;">${item.desc}</p>
                </div>
                <div class="flex items-center justify-end" style="width: 24px; flex-shrink: 0; text-align: right;">
                    ${actionAreaHtml}
                    <button class="dismiss-single-btn text-neutral-400 hover:text-[#ff453a] dark:hover:text-white bg-transparent border-none cursor-pointer p-1" data-id="${item.id}" style="font-size: 16px; display: flex; align-items: center; justify-content: center;">
                        <i class="ph ph-x" style="font-weight: bold;"></i>
                    </button>
                </div>
            `;

            // Obsługa kliknięcia (expand/collapse)
            row.addEventListener('click', (e) => {
                if (e.target.closest('.dismiss-single-btn')) return;
                row.classList.toggle('expanded');
                if (row.classList.contains('expanded')) {
                    gsap.fromTo(row, { height: 64 }, { height: "auto", duration: 0.3, ease: "power2.out" });
                } else {
                    gsap.to(row, { height: 64, duration: 0.25, ease: "power2.inOut" });
                }
            });

            // Usuwanie pojedynczego powiadomienia
            row.querySelector('.dismiss-single-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                gsap.to(row, {
                    opacity: 0, x: -20, duration: 0.2, onComplete: () => {
                        manager.history = manager.history.filter(h => h.id !== item.id);
                        this.saveToStorage();
                        this.renderHistoryList();
                        this.updateBadgeCount(true);
                    }
                });
            });
            list.appendChild(row);
        });
    },

    markAllAsRead() {
        const manager = window.skycastManager;
        let changed = false;
        manager.history.forEach(item => {
            if (item.unread) {
                item.unread = false;
                changed = true;
            }
        });
        if (changed) {
            this.saveToStorage();
            this.updateBadgeCount(false);
            const dots = document.querySelectorAll('.unread-dot-indicator');
            gsap.to(dots, { scale: 0, opacity: 0, duration: 0.2, onComplete: () => dots.forEach(d => d.remove()) });
        }
    },

    updateBadgeCount(animate = true) {
        const manager = window.skycastManager;
        const badge = document.getElementById('notif-badge');
        if (!badge) return;

        const unreadCount = manager.history.filter(item => item.unread).length;

        if (unreadCount > 0) {
            badge.innerText = unreadCount > 99 ? "99+" : unreadCount;
            if (animate) {
                gsap.killTweensOf(badge);
                gsap.fromTo(badge, { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.25, ease: "back.out(2.5)" });
            } else {
                gsap.set(badge, { scale: 1, opacity: 1 });
            }
        } else {
            badge.innerText = "0";
            gsap.killTweensOf(badge);
            gsap.to(badge, { scale: 0, opacity: 0, duration: 0.2, ease: "power1.in" });
        }
    },

    clearAllHistory() {
        const manager = window.skycastManager;
        const list = document.getElementById('notification-center-list');
        const items = list?.querySelectorAll('.center-notif-item');

        if (items && items.length > 0) {
            items.forEach(el => manager.scrollObserver?.unobserve(el));
            gsap.to(items, {
                opacity: 0,
                x: -15,
                filter: "blur(6px)",
                stagger: 0.02,
                duration: 0.25,
                ease: "power2.in",
                onComplete: () => {
                    manager.history = [];
                    // Czyścimy od razu localStorage i wywołujemy Firebase z flagą true
                    localStorage.removeItem('skycast_notif_history');
                    saveNotificationsToFirebase([], true);

                    this.renderHistoryList();
                    this.updateBadgeCount(true);
                }
            });
        } else {
            // Zabezpieczenie, gdyby UI nie miało elementów, a tablica w pamięci coś zawierała
            manager.history = [];
            localStorage.removeItem('skycast_notif_history');
            saveNotificationsToFirebase([], true);
            this.renderHistoryList();
            this.updateBadgeCount(true);
        }
    },

    saveToStorage() {
        const history = window.skycastManager.history;
        localStorage.setItem('skycast_notif_history', JSON.stringify(history));
        // Przekazujemy true, aby Firebase pozwolił na zapis, nawet jeśli tablica jest pusta (np. po usunięciu ostatniego elementu)
        saveNotificationsToFirebase(history, true);
    }
};

// Globalny interfejs pomocniczy (używany w aplikacji przez skycast.notify)
window.skycast = {
    notify(title, desc, type = "info", tag = "Alerts", priority = 3, duration = 5000, id = undefined) {
        EventDispatcher.pushToQueue({ title, desc, type, tag, priority, duration, id });
    },
    notifyFromService(serviceId, payload) {
        try {
            const built = ServiceNotificationMapper.build(serviceId, payload);
            if (!built) return;
            this.notify(built.title, built.desc, built.type, built.tag, built.priority, built.duration || 5000, built.id);
        } catch (err) {
            console.error(`❌ [SkyCast Notify Bridge] Błąd mapowania powiadomienia dla "${serviceId}":`, err.message);
        }
    }
};

// --- INTEGRACJA Z FIREBASE CLOUD SYNC ---

export async function saveNotificationsToFirebase(notifications, isAppInitialized) {
    if (!auth.currentUser) {
        console.warn("⚠️ Próba zapisu powiadomień, ale użytkownik nie jest zalogowany.");
        return;
    }
    if ((!notifications || notifications.length === 0) && !isAppInitialized) {
        console.log("⏳ [Powiadomienia] Blokada nadpisania chmury pustą tablicą podczas startu aplikacji.");
        return;
    }

    console.log("💾 Próba zapisu powiadomień do Firebase. Liczba:", notifications.length);

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        await setDoc(userRef, {
            notifications: notifications,
            updatedAt: new Date()
        }, { merge: true });
        console.log("✅ Powiadomienia pomyślnie zapisane w chmurze.");
    } catch (error) {
        console.error("❌ BŁĄD ZAPISU powiadomień w Firebase:", error);
    }
}

export async function loadNotificationsFromFirebase() {
    if (!auth.currentUser) return;

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        const docSnap = await getDoc(userRef);

        if (docSnap.exists() && docSnap.data().notifications) {
            const savedNotifs = docSnap.data().notifications;

            if (window.skycastManager) {

                savedNotifs.sort((a, b) => b.timestamp - a.timestamp);
                window.skycastManager.history = savedNotifs;
                localStorage.setItem('skycast_notif_history', JSON.stringify(savedNotifs));

                if (typeof EventDispatcher.renderHistoryList === 'function') {
                    EventDispatcher.renderHistoryList();
                    EventDispatcher.updateBadgeCount(false);
                }
            }
        }
    } catch (error) {
        console.error("❌ BŁĄD ODCZYTU powiadomień z Firebase:", error);
    }
}

export async function syncNotificationsWithFirebase() {
    if (!auth.currentUser || !window.skycastManager) return;

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);

        await setDoc(userRef, {
            notifications: window.skycastManager.history || [],
            updatedAt: new Date()
        }, { merge: true });

        console.log("💾 [Firebase] Powiadomienia pomyślnie zsynchronizowane z chmurą po modyfikacji.");
    } catch (error) {
        console.error("❌ BŁĄD synchronizacji powiadomień z Firebase:", error);
    }
}