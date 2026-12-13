// services/notifications.js


import { auth, db } from "../config/firebase.js";
import { doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { escapeHtml } from "../utils/escapeHtml.js";

const NOTIF_META_STYLE = "color: var(--notif-text-secondary); font-weight: 600;";

function sanitizeNotificationHtml(html) {
    const tpl = document.createElement("template"); // zawartość <template> jest nieaktywna: skrypty i obrazki się nie uruchamiają
    tpl.innerHTML = String(html ?? "");

    const walk = (node) => {
        Array.from(node.childNodes).forEach((child) => {
            if (child.nodeType === Node.TEXT_NODE) return;
            if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); return; }

            if (child.tagName === "BR") {
                Array.from(child.attributes).forEach((a) => child.removeAttribute(a.name));
                return;
            }
            if (child.tagName === "SPAN") {
                const style = child.getAttribute("style");
                Array.from(child.attributes).forEach((a) => child.removeAttribute(a.name));
                if (style === NOTIF_META_STYLE) child.setAttribute("style", style);
                walk(child);
                return;
            }
            child.replaceWith(document.createTextNode(child.textContent));
        });
    };

    walk(tpl.content);
    return tpl.innerHTML;
}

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
        if (pressureDrop > 12 && tWind > 55) {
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


        if (pressureDrop > 12 && tWind <= 55) {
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

        if (tWind > 90) {
            alerts.push({
                title: "Severe Gale Warning",
                desc: `Wind speeds are reaching ${tWind} km/h. Secure loose outdoor items and avoid forested areas.`,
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
            const response = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}&current=temperature_2m&timezone=auto`);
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
        } catch (e) { console.error("Open-Meteo Forecast error:", e); }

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
        } catch (e) { console.error("Air Quality API error:", e); }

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
        } catch (e) { console.error("News Portal error:", e); }
    },
};


// --- SHARED TIME-FORMATTING LOGIC FOR ALL NOTIFICATIONS ---
// Today -> time, Yesterday -> "Yesterday", 2-7 days -> "X days ago",
// beyond a week -> full date. Used by EVERY notification in the system
// (ServiceNotificationMapper, NotificationFactory, and the list render in the
// Notification Center), so behavior is identical regardless of the notification's
// source, and it's recalculated on every render (it never "freezes" at creation time).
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
                const meta = payload.media_type ? `Media type: ${payload.media_type}` : '';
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
                const tsunamiNote = hasTsunami ? ' ⚠️ Possible tsunami threat.' : '';
                const meta = [`Magnitude ${magVal}`, when || null].filter(Boolean).join(' • ');
                return {
                    id: `usgs_${payload.code || payload.place || ''}_${payload.time || ''}`,
                    title: `Earthquake: ${payload.place || "Unknown location"}`,
                    desc: `${this.metaLine(meta)}${tsunamiNote || "No tsunami threat reported."}`,
                    type: "seismology",
                    tag: "USGS",
                    priority: isSevere ? P.HIGH_ALERT : P.INFO
                };
            }

            case "cosmic_physics": {
                const meta = payload.formula ? `Formula: ${payload.formula}` : '';
                return {
                    id: `physics_${payload.id || payload.theorem}`,
                    title: payload.theorem || "Quantum Physics",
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
                const meta = article.author ? `Author: ${article.author}` : '';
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
                const meta = payload.sourceName ? `Source: ${payload.sourceName}` : '';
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
        // Note: formattedTime is only computed as a starting/fallback value.
        // The actual display in the Notification Center is recalculated
        // from the timestamp on EVERY renderHistoryList (see EventDispatcher.renderHistoryList),
        // so "Today/Yesterday/X days ago/date" always matches the current day,
        // even for notifications loaded from localStorage/Firebase from several days ago.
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
        maxHistorySize: 150,
        maxSeenToastsSize: 300,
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

        // 🛠️ Console test commands — the single definition lives in _registerBellConsoleTools(),
        // to avoid two copies of the same logic drifting apart when edited.
        this._registerBellConsoleTools();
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
                    transition: background-color 0.25s ease, box-shadow 0.35s cubic-bezier(0.16, 1, 0.3, 1);
                }
                .center-notif-item:hover {
                    background-color: var(--notif-item-hover);
                }
                .center-notif-item .notif-icon-badge {
                    transition: transform 0.35s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.35s cubic-bezier(0.16, 1, 0.3, 1);
                }
                .center-notif-item.expanded .notif-title-text {
                    white-space: normal !important;
                    overflow: visible !important;
                    text-overflow: unset !important;
                }
                .center-notif-item .notif-desc-text {
                    display: -webkit-box;
                    -webkit-line-clamp: 1;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                    white-space: normal;
                    transition: color 0.3s ease;
                }
                .center-notif-item.expanded {
                    align-items: flex-start !important;
                    padding-top: 12px !important;
                    padding-bottom: 12px !important;
                    background-color: var(--notif-item-expanded-bg) !important;
                    border-color: var(--panel-border) !important;
                    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04);
                }
                .center-notif-item.expanded .notif-icon-badge {
                    transform: scale(1.06);
                    box-shadow: inset 0 -1px 2px rgba(0,0,0,0.2), 0 4px 10px rgba(0,0,0,0.22);
                }
                .center-notif-item.expanded .notif-desc-text {
                    display: block !important;
                    -webkit-line-clamp: unset !important;
                    overflow: visible !important;
                    color: var(--notif-text-expanded) !important;
                }
                /* Kropka nieprzeczytania i przycisk X dzielą to samo miejsce:
                   w spoczynku widoczna kropka, na hover płynnie znika i pojawia się X. */
                .center-notif-item .notif-action-slot {
                    position: relative;
                    width: 22px;
                    height: 22px;
                    flex-shrink: 0;
                }
                .center-notif-item .unread-dot-indicator {
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    width: 6px;
                    height: 6px;
                    background: #0a84ff;
                    border-radius: 99px;
                    box-shadow: 0 0 6px rgba(10, 132, 255, 0.6);
                    transform: translate(-50%, -50%) scale(1);
                    opacity: 1;
                    transition: opacity 0.2s ease, transform 0.2s ease;
                }
                .center-notif-item:hover .unread-dot-indicator {
                    opacity: 0;
                    transform: translate(-50%, -50%) scale(0.4);
                }
                .center-notif-item .dismiss-single-btn {
                    position: absolute;
                    inset: 0;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    opacity: 0;
                    transform: scale(0.8);
                    transition: opacity 0.2s ease, transform 0.2s ease, color 0.2s ease;
                }
                .center-notif-item:hover .dismiss-single-btn {
                    opacity: 1;
                    transform: scale(1);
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
            this.discardQueuedToasts();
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

        // Nobody is signed in: no notifications at all.
        if (manager.signedOut) return;

        const wasSeenBefore = manager.seenToasts.includes(validatedItem.id);

        // The panel is open: the user sees the full list right now, so no popup is queued.
        if (manager.panelOpen && !wasSeenBefore) {
            this.rememberSeen([validatedItem.id]);
            if (!manager.history.some(item => item.id === validatedItem.id)) {
                manager.history.unshift(validatedItem);
                this.saveToStorage();
                this.renderHistoryList();
                this.updateBadgeCount(true);
            }
            return;
        }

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

        // 1. When the queue is empty, check the history state before stopping the signalizer
        if (manager.queue.length === 0 || !container) {
            manager.isProcessing = false;

            // Check whether there are still any unread notifications in the history
            const hasUnread = manager.history.some(item => item.unread || item.unread === undefined);

            // Only turn off the bell effects/animation if there are NO unread messages
            if (!hasUnread) {
                if (manager.history.length === 0) {
                    SkyCastSignalizer.executeStop();
                    this._syncBellStateAfterStop();
                } else {
                    // Read notifications remain: the bell keeps its dot, so let the bell engine decide.
                    this.syncBellAnimation();
                }
            }
            return;
        }

        // The notification panel is already open - the user is looking at the full list,
        // so we don't cover it with popups. We don't remove anything from the queue, we just
        // wait and check again, so queued notifications show as toasts once the panel closes.
        if (manager.panelOpen) {
            setTimeout(() => this.executeDispatcherLoop(), manager.config.timeBetweenAlerts);
            return;
        }

        const activeItem = manager.queue.shift();
        SkyCastTelemetry.logEvent('totalProcessed');

        if (!manager.seenToasts.includes(activeItem.id)) {
            manager.seenToasts.push(activeItem.id);
            if (manager.seenToasts.length > manager.config.maxSeenToastsSize) {
                manager.seenToasts = manager.seenToasts.slice(-manager.config.maxSeenToastsSize);
            }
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
            <h4 class="apple-title" style="color: var(--notif-text-primary); font-size: 14px; font-weight: 600; margin: 0; letter-spacing: -0.2px;">${escapeHtml(activeItem.title)}</h4>
            <span style="font-size: 11px; color: var(--notif-text-secondary); font-weight: 400; margin-left: 8px; flex-shrink: 0; letter-spacing: -0.1px;">${escapeHtml(activeItem.tag)}</span>
        </div>
        <p class="apple-desc" style="color: var(--notif-text-secondary); font-size: 13px; font-weight: 400; line-height: 1.4; margin: 2px 0 0 0; word-wrap: break-word; white-space: normal; letter-spacing: -0.1px;">${sanitizeNotificationHtml(activeItem.desc)}</p>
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
                        // Removed the unconditional SkyCastSignalizer.executeStop() from here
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
            row.style.opacity = "1"; // Immediately visible after render

            const itemColor = SkyCastDatabase.getAppleColor(item.type, item.priority);
            const unreadDotHtml = item.unread
                ? `<div class="unread-dot-indicator"></div>`
                : '';

            // Recalculate the time label live from the timestamp (rather than the static,
            // once-saved item.formattedTime), so e.g. a notification created "today"
            // correctly turns into "Yesterday" / "X days ago" / a date once the panel
            // is reopened the next day - this applies to ALL notifications, regardless
            // of their source (services, weather, news, etc.).
            const displayTime = formatRelativeTimestamp(item.timestamp) || item.formattedTime || '';

            row.innerHTML = `
                <div class="notif-icon-badge" style="width: 36px; height: 36px; background: ${itemColor}; border-radius: 10px; display: flex; items-center; justify-content: center; align-items: center; color: #fff; flex-shrink: 0; font-size: 18px; box-shadow: inset 0 -1px 2px rgba(0,0,0,0.2), 0 2px 4px rgba(0,0,0,0.12)">
                    ${SkyCastDatabase.icons[item.type] || SkyCastDatabase.icons.info}
                </div>
                <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center;">
                    <div style="display: flex; align-items: baseline; justify-content: space-between; gap: 6px;">
                        <h5 class="notif-title-text" style="color: var(--notif-text-primary); font-size: 13.5px; font-weight: 500; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: -0.1px; min-width: 0;">${escapeHtml(item.title)}</h5>
                        <span style="color: var(--notif-text-secondary); font-size: 11px; font-weight: 400; flex-shrink: 0; margin-left: 6px;">${displayTime}</span>
                    </div>
                    <p class="notif-desc-text" style="color: var(--notif-text-secondary); font-size: 12px; margin: 2px 0 0 0; line-height: 1.4; letter-spacing: -0.1px;">${sanitizeNotificationHtml(item.desc)}</p>
                </div>
                <div class="notif-action-slot">
                    ${unreadDotHtml}
                    <button class="dismiss-single-btn text-neutral-400 hover:text-[#ff453a] dark:hover:text-white bg-transparent border-none cursor-pointer p-1" data-id="${escapeHtml(item.id)}" style="font-size: 16px;">
                        <i class="ph ph-x" style="font-weight: bold;"></i>
                    </button>
                </div>
            `;

            // Click handling (expand/collapse)
            row.addEventListener('click', (e) => {
                if (e.target.closest('.dismiss-single-btn')) return;

                const descEl = row.querySelector('.notif-desc-text');
                const isExpanded = row.classList.contains('expanded');

                if (!isExpanded) {
                    // --- ROZWIJANIE ---
                    // GSAP nie potrafi płynnie animować do/z "auto", więc mierzymy rzeczywistą
                    // docelową wysokość i animujemy do niej. Ponieważ .center-notif-item jest
                    // flex z align-items:center i ma ograniczoną wysokość (64px / poprzedni
                    // inline height z GSAP), scrollHeight odczytany "na styk" bywa zafałszowany -
                    // dlatego chwilowo zwalniamy wysokość do auto, mierzymy naturalny rozmiar,
                    // i dopiero wtedy wracamy do animacji liczbowej.
                    gsap.killTweensOf(row);
                    gsap.killTweensOf(descEl);

                    const startHeight = row.getBoundingClientRect().height;
                    row.classList.add('expanded');
                    gsap.set(row, { height: "auto" });
                    const targetHeight = row.scrollHeight;
                    gsap.set(row, { height: startHeight });
                    row.getBoundingClientRect(); // wymuszenie reflow przed startem tweenu

                    gsap.to(row, { height: targetHeight, duration: 0.45, ease: "power3.out" });
                    if (descEl) {
                        gsap.fromTo(descEl,
                            { opacity: 0.6, filter: "blur(2px)", y: -2 },
                            { opacity: 1, filter: "blur(0px)", y: 0, duration: 0.4, delay: 0.05, ease: "power2.out" }
                        );
                    }
                } else {
                    // --- ZWIJANIE (lustrzane odbicie rozwijania, nie tylko "przeskok" do 64px) ---
                    const currentHeight = row.getBoundingClientRect().height;
                    gsap.killTweensOf(row);
                    gsap.killTweensOf(descEl);

                    if (descEl) {
                        gsap.to(descEl, { opacity: 0.5, filter: "blur(1.5px)", y: -1, duration: 0.18, ease: "power1.in" });
                    }
                    gsap.fromTo(row,
                        { height: currentHeight },
                        {
                            height: 64,
                            duration: 0.35,
                            ease: "power3.inOut",
                            onComplete: () => {
                                row.classList.remove('expanded');
                                gsap.set(row, { clearProps: "height" });
                                if (descEl) gsap.set(descEl, { clearProps: "opacity,filter,transform" });
                            }
                        }
                    );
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

    // Remembers ids of popups that must not be shown (anymore), so they never pop up again.
    rememberSeen(ids) {
        const manager = window.skycastManager;
        ids.forEach(id => {
            if (!manager.seenToasts.includes(id)) manager.seenToasts.push(id);
        });
        if (manager.seenToasts.length > manager.config.maxSeenToastsSize) {
            manager.seenToasts = manager.seenToasts.slice(-manager.config.maxSeenToastsSize);
        }
        localStorage.setItem('skycast_seen_toasts', JSON.stringify(manager.seenToasts));
    },

    // Everything waiting as a popup is already visible in the panel: drop it from the queue
    // and remember it as seen, so it does not pop up after the panel is closed.
    discardQueuedToasts() {
        const manager = window.skycastManager;
        if (manager.queue.length === 0) return;
        this.rememberSeen(manager.queue.map(item => item.id));
        manager.queue = [];
    },

    // Local-only reset for the signed-out state. It never writes to the cloud (the account's
    // notifications stay in Firestore), but removes every trace of them in this browser.
    resetLocalState() {
        const manager = window.skycastManager;
        manager.queue = [];
        manager.history = [];
        manager.seenToasts = [];
        manager.isProcessing = false;
        localStorage.removeItem('skycast_notif_history');
        localStorage.removeItem('skycast_seen_toasts');

        const toastContainer = document.getElementById('skycast-toast-container');
        if (toastContainer) toastContainer.innerHTML = '';

        this.renderHistoryList();
        this.updateBadgeCount(false);
        SkyCastSignalizer.executeStop();
        this._syncBellStateAfterStop();
    },

    // After a hard stop of the bell (SkyCastSignalizer.executeStop) the player sits on frame 0 and
    // nothing is playing, so the bell state machine has to be told the same thing.
    _syncBellStateAfterStop() {
        this._clearBellListeners(document.getElementById('notificationBell'));
        this._pendingResetAfterPlay = false;
        this._bellState = 'idle';
        this._lastUnreadCount = 0;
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
            gsap.to(dots, {
                scale: 0, opacity: 0, duration: 0.2, ease: "power1.in",
                xPercent: -50, yPercent: -50,
                onComplete: () => dots.forEach(d => d.remove())
            });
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
        this.syncBellAnimation();
    },

    // ═══════════════════════════════════════════════════════════════════
    // 🔔 BELL ANIMATION ENGINE — explicit state machine, single source of truth.
    //
    // States (_bellState):
    //   'idle'    — frame 0, no unread notifications, never played
    //   'playing' — animation currently running from 0 to END_FRAME
    //   'settled' — animation finished and frozen on END_FRAME (3 frames from
    //               the end of a 60-frame, 1-second animation @60fps)
    //
    // Detecting a "new notification": compare the current unread count against
    // the remembered previous one (_lastUnreadCount). An increase = new
    // notification = restart from frame 0, regardless of the current state
    // (even if 'playing' — we interrupt and start over, so the latest
    // notification always shows the full cycle). A drop to 0 (everything read)
    // does NOT reset to frame 0 — we stay in 'settled' on END_FRAME.
    // ═══════════════════════════════════════════════════════════════════

    _bellState: 'idle',
    _lastUnreadCount: 0,
    _bellFrameHandler: null,
    _bellCompleteHandler: null,
    BELL_END_FRAME: 57, // 60fps × 1s = 60 frames (0-59); 3 frames from the end = 57

    /** Single source of truth: whether there are any unread notifications at all. */
    hasUnreadNotifications() {
        const manager = window.skycastManager;
        return !!(manager && manager.history && manager.history.some(item => item.unread));
    },

    _getUnreadCount() {
        const manager = window.skycastManager;
        if (!manager || !manager.history) return 0;
        return manager.history.filter(item => item.unread).length;
    },

    /** The single player-instance getter — the duplicate _getBellPlayer() has been removed. */
    _getDotLottieInstance() {
        const bell = document.getElementById('notificationBell');
        if (!bell) return null;
        return bell.dotLottie || (typeof bell.getDotLottie === 'function' ? bell.getDotLottie() : null) || bell;
    },

    _applyBellThemeColor() {
        const bell = document.getElementById('notificationBell');
        if (!bell) return;
        const isLight = document.body.classList.contains('light-theme');
        bell.style.filter = isLight
            ? "invert(24%) sepia(13%) saturate(378%) hue-rotate(202deg) brightness(95%) contrast(89%)"
            : "none";
    },

    /** Clears the 'frame'/'complete' listeners from the previous playback, to avoid leaks and duplicate handlers. */
    _clearBellListeners(bell) {
        clearTimeout(this._bellWatchdog);
        if (!bell) return;
        if (this._bellFrameHandler) {
            bell.removeEventListener('frame', this._bellFrameHandler);
            this._bellFrameHandler = null;
        }
        if (this._bellCompleteHandler) {
            bell.removeEventListener('complete', this._bellCompleteHandler);
            this._bellCompleteHandler = null;
        }
    },

    /** Ends playback: freezes on END_FRAME, unless a reset was requested in the meantime (see _pendingResetAfterPlay) — in that case it resets to frame 0 instead of freezing. */
    _freezeAtEnd(player, bell) {
        this._clearBellListeners(bell);
        if (this._pendingResetAfterPlay) {
            this._pendingResetAfterPlay = false;
            this._resetToStart(player, bell);
            return;
        }
        if (!player) { this._bellState = 'settled'; return; }
        if (typeof player.pause === 'function') player.pause();
        if (typeof player.setFrame === 'function') player.setFrame(this.BELL_END_FRAME);
        else if (typeof player.seek === 'function') player.seek(this.BELL_END_FRAME);
        this._bellState = 'settled';
    },

    /** Rewinds the animation to frame 0 and switches to the 'idle' state. Only used by console tools / manual reset. */
    _resetToStart(player, bell) {
        this._clearBellListeners(bell);
        if (!player) { this._bellState = 'idle'; return; }
        if (typeof player.pause === 'function') player.pause();
        if (typeof player.setFrame === 'function') player.setFrame(0);
        else if (typeof player.seek === 'function') player.seek(0);
        this._bellState = 'idle';
    },

    /**
     * Plays the animation [0 → BELL_END_FRAME] and stops exactly there
     * (never disappears / never returns to 0 on its own). Safe to call in
     * any state — if something is already playing, it clears the old listeners first.
     */
    _playBellOnce() {
        const bell = document.getElementById('notificationBell');
        if (!bell) {
            console.warn('⚠️ [Bell Engine] Missing #notificationBell element in the DOM.');
            return;
        }

        const player = this._getDotLottieInstance();
        if (!player) {
            console.warn('⚠️ [Bell Engine] Missing dotLottie instance.');
            return;
        }

        // If the animation data is still loading (e.g. called from the console
        // right after page load, before syncBellAnimation had a chance to filter
        // readiness), don't fire silently into a void - wait for 'load' and retry.
        if (typeof player.isLoaded === 'boolean' && !player.isLoaded) {
            bell.addEventListener('load', () => this._playBellOnce(), { once: true });
            return;
        }

        // Remove any listeners left over from the previous cycle, to avoid stacked handlers.
        this._clearBellListeners(bell);

        if (typeof player.setLoop === 'function') player.setLoop(false);
        bell.removeAttribute('loop');

        this._bellState = 'playing';

        // A new playback cancels any earlier "reset when finished" request: that request was made
        // when nothing was unread, and now there is something unread again.
        this._pendingResetAfterPlay = false;

        // Safety net: if the 'complete' event is ever lost, finish the playback ourselves.
        clearTimeout(this._bellWatchdog);
        this._bellWatchdog = setTimeout(() => {
            if (this._bellState === 'playing') this._freezeAtEnd(player, bell);
        }, 2000);

        // 🛡️ SAFEGUARD: even if the animation reaches a natural 'complete' despite the segment,
        // it still lands exactly on END_FRAME and never disappears.
        this._bellCompleteHandler = () => this._freezeAtEnd(player, bell);
        bell.addEventListener('complete', this._bellCompleteHandler, { once: true });

        // METHOD 1: setSegment — the most precise, if the player supports it.
        if (typeof player.setSegment === 'function') {
            try {
                player.setSegment(0, this.BELL_END_FRAME);
                if (typeof player.setFrame === 'function') player.setFrame(0);
                if (typeof player.play === 'function') player.play();
                return;
            } catch (err) {
                console.warn('⚠️ [Bell Engine] setSegment error, falling back to frame listening:', err);
            }
        }

        // METHOD 2 (fallback): manual 'frame' listener, stopping once past END_FRAME.
        if (typeof player.setFrame === 'function') player.setFrame(0);
        else if (typeof player.seek === 'function') player.seek(0);

        this._bellFrameHandler = (e) => {
            const currentFrame = e.detail?.frame ?? player.currentFrame ?? player.frame ?? 0;
            if (currentFrame >= this.BELL_END_FRAME) {
                this._freezeAtEnd(player, bell);
            }
        };
        bell.addEventListener('frame', this._bellFrameHandler);

        if (typeof player.play === 'function') player.play();
        else if (typeof bell.play === 'function') bell.play();
    },

    /** Registers the console tools once — the single definition in the whole module. */
    _registerBellConsoleTools() {
        if (window.__skycastBellToolsRegistered) return;
        window.__skycastBellToolsRegistered = true;

        window.testBellAnimation = () => {
            console.log('🔔 [Console] Testing full animation [0 → ' + this.BELL_END_FRAME + ']...');
            this._playBellOnce();
        };

        window.resetBellAnimation = () => {
            console.log('🔔 [Console] Resetting to frame 0...');
            const bell = document.getElementById('notificationBell');
            this._resetToStart(this._getDotLottieInstance(), bell);
        };

        window.freezeBellAtEnd = () => {
            console.log(`🔔 [Console] Jumping to and freezing on frame ${this.BELL_END_FRAME}...`);
            const bell = document.getElementById('notificationBell');
            this._freezeAtEnd(this._getDotLottieInstance(), bell);
        };
        // Alias kept for backward compatibility with the earlier name.
        window.freezeBellAt57 = window.freezeBellAtEnd;

        console.log('💡 [Skycast] Bell ready. Commands: window.testBellAnimation(), window.resetBellAnimation(), window.freezeBellAtEnd()');
    },

    /**
     * Called after every change to the unread count (via updateBadgeCount).
     * The single place that decides whether the animation should restart,
     * stay put, or freeze at the end.
     */
    syncBellAnimation() {
        const bell = document.getElementById('notificationBell');
        if (!bell) return;

        // Readiness has two independent conditions in the real dotlottie-wc API:
        //   1) a dotLottie instance exists on the element at all (custom element initialized)
        //   2) dotLottie.isLoaded === true (.lottie data actually fetched and parsed)
        // The mere existence of `bell.dotLottie` does NOT mean the data is loaded -
        // that's a separate 'load' event (not 'ready', which only concerns WASM).
        const player = bell.dotLottie;
        const isDataLoaded = !!(player && player.isLoaded);

        if (!isDataLoaded) {
            // Listen for 'load' (animation data) - if the player doesn't exist yet,
            // first wait for 'ready' (WASM), which is what makes waiting for 'load' possible.
            if (!player) {
                bell.addEventListener('ready', () => this.syncBellAnimation(), { once: true });
            } else {
                bell.addEventListener('load', () => this.syncBellAnimation(), { once: true });
            }
            // 🛡️ Safety net: if 'ready'/'load' happened to fire before we managed to
            // attach the listener (a race condition on very fast WASM/cache), a short,
            // bounded poll guarantees we still get to the isLoaded check instead of
            // getting permanently stuck.
            if (!this._bellReadyPollAttempts) this._bellReadyPollAttempts = 0;
            if (this._bellReadyPollAttempts < 20) {
                this._bellReadyPollAttempts++;
                setTimeout(() => this.syncBellAnimation(), 100);
            } else {
                console.warn('⚠️ [Bell Engine] Animation did not load within the expected time.');
            }
            return;
        }
        this._bellReadyPollAttempts = 0;

        this._applyBellThemeColor();

        const unreadCount = this._getUnreadCount();
        const totalCount = window.skycastManager?.history?.length || 0;
        const isNewNotification = unreadCount > this._lastUnreadCount;
        this._lastUnreadCount = unreadCount;

        // Notifications exist, but all of them are read: the bell stays on its final frame
        // (red dot), without a counter and without replaying the animation.
        if (unreadCount === 0 && totalCount > 0) {
            this._pendingResetAfterPlay = false;
            if (this._bellState === 'playing' || this._bellState === 'settled') return;
            this._freezeAtEnd(player, bell);
            return;
        }

        if (unreadCount === 0) {
        // No notifications at all: return to the neutral frame (0).
            if (this._bellState === 'idle') {
                // Already at 0, nothing to do.
                return;
            }
            if (this._bellState === 'playing') {
                // Don't interrupt mid-play - let it finish, and _freezeAtEnd
                // will reset to 0 itself instead of freezing on END_FRAME.
                this._pendingResetAfterPlay = true;
                return;
            }
            // 'settled' state (already frozen at the end of the previous animation) - reset right away.
            this._resetToStart(player, bell);
            return;
        }

        if (isNewNotification) {
            // New notification: always restart from 0, whether it's currently
            // playing or frozen at the end.
            this._playBellOnce();
        } else if (this._bellState === 'idle') {
            // Edge case: unread > 0, but the animation never started
            // (e.g. a page refresh with existing unread notifications).
            this._playBellOnce();
        }
        // In all other cases (unread > 0, count unchanged, state 'playing' or
        // 'settled') - do nothing, the animation stays as it is.
    },

    clearAllHistory() {
        const manager = window.skycastManager;
        this.discardQueuedToasts();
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
                    // Clear localStorage right away and call Firebase with the true flag
                    localStorage.removeItem('skycast_notif_history');
                    saveNotificationsToFirebase([], true);

                    this.renderHistoryList();
                    this.updateBadgeCount(true);
                }
            });
        } else {
            // Safety net in case the UI has no elements but the in-memory array holds something
            manager.history = [];
            localStorage.removeItem('skycast_notif_history');
            saveNotificationsToFirebase([], true);
            this.renderHistoryList();
            this.updateBadgeCount(true);
        }
    },

    saveToStorage() {
        const manager = window.skycastManager;
        if (manager.history.length > manager.config.maxHistorySize) {
            manager.history = manager.history.slice(0, manager.config.maxHistorySize);
        }
        const history = manager.history;
        localStorage.setItem('skycast_notif_history', JSON.stringify(history));
        // Pass true so Firebase allows the write even if the array is empty (e.g. after removing the last item)
        saveNotificationsToFirebase(history, true);
    }
};

// Global helper interface (used across the app via skycast.notify)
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
            console.error(`❌ [SkyCast Notify Bridge] Error mapping notification for "${serviceId}":`, err.message);
        }
    }
};

// --- FIREBASE CLOUD SYNC INTEGRATION ---

async function writeNotificationsToFirebase(notifications, isAppInitialized) {
    if (!auth.currentUser) {
        console.warn("⚠️ Attempted to save notifications, but no user is logged in.");
        return;
    }
    if ((!notifications || notifications.length === 0) && !isAppInitialized) {
        console.log("⏳ [Notifications] Blocking an empty-array overwrite of the cloud during app startup.");
        return;
    }

    console.log("💾 Attempting to save notifications to Firebase. Count:", notifications.length);

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        await setDoc(userRef, {
            notifications: notifications,
            updatedAt: new Date()
        }, { merge: true });
        console.log("✅ Notifications saved successfully to the cloud.");
    } catch (error) {
        console.error("❌ ERROR SAVING notifications to Firebase:", error);
    }
}

// Debounced wrapper: bursts of calls collapse into one Firestore write
// that uses the latest arguments. Returns a promise that resolves after the write.
const SAVE_DEBOUNCE_MS = 1500;
let saveTimer = null;
let pendingSave = null;

export function saveNotificationsToFirebase(notifications, isAppInitialized) {
    return new Promise((resolve) => {
        const resolvers = pendingSave ? pendingSave.resolvers : [];
        resolvers.push(resolve);
        pendingSave = { notifications, isAppInitialized, resolvers };

        clearTimeout(saveTimer);
        saveTimer = setTimeout(async () => {
            const job = pendingSave;
            pendingSave = null;
            saveTimer = null;
            try {
                await writeNotificationsToFirebase(job.notifications, job.isAppInitialized);
            } finally {
                job.resolvers.forEach((done) => done());
            }
        }, SAVE_DEBOUNCE_MS);
    });
}

let notificationsLoadedResolve = null;
export const notificationsReady = new Promise(resolve => {
    notificationsLoadedResolve = resolve;
});

export async function loadNotificationsFromFirebase() {
    if (!auth.currentUser) {
        if (notificationsLoadedResolve) { notificationsLoadedResolve(); notificationsLoadedResolve = null; }
        return;
    }

    try {
        const userRef = doc(db, "users", auth.currentUser.uid);
        const docSnap = await getDoc(userRef);

        if (docSnap.exists() && docSnap.data().notifications && window.skycastManager) {
            const savedNotifs = docSnap.data().notifications;
            const merged = new Map();
            savedNotifs.forEach(item => merged.set(item.id, item));
            (window.skycastManager.history || []).forEach(item => merged.set(item.id, item));

            let mergedArray = Array.from(merged.values()).sort((a, b) => b.timestamp - a.timestamp);
            const maxSize = window.skycastManager.config.maxHistorySize;
            if (mergedArray.length > maxSize) {
                mergedArray = mergedArray.slice(0, maxSize);
            }

            window.skycastManager.history = mergedArray;
            localStorage.setItem('skycast_notif_history', JSON.stringify(mergedArray));

            if (typeof EventDispatcher.renderHistoryList === 'function') {
                EventDispatcher.renderHistoryList();
                EventDispatcher.updateBadgeCount(false);
            }
        }
    } catch (error) {
        console.error("❌ ERROR READING notifications from Firebase:", error);
    } finally {
        if (notificationsLoadedResolve) { notificationsLoadedResolve(); notificationsLoadedResolve = null; }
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

        console.log("💾 [Firebase] Notifications synced successfully to the cloud after a modification.");
    } catch (error) {
        console.error("❌ ERROR syncing notifications with Firebase:", error);
    }
}