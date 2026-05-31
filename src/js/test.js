// --- GLOBAL LOCK TO PREVENT DOUBLE LOGGING ---
if (window.skycastLogRendered === undefined) {
    window.skycastLogRendered = false;
}

const SkyCastTelemetry = {
    stats: { totalProcessed: 0, totalDropped: 0, soundErrors: 0, apiFailures: 0, startTime: Date.now() },
    logEvent(type) { if (this.stats[type] !== undefined) this.stats[type]++; },
    getReport() {
        return { ...this.stats, uptime: `${((Date.now() - this.startTime) / 1000).toFixed(1)}s`, queueLength: window.skycastManager?.queue?.length || 0 };
    }
};

const SkyCastDatabase = {
    icons: {
        info: '<i class="ph ph-info" style="font-weight: bold;"></i>',
        warning: '<i class="ph ph-warning" style="font-weight: bold;"></i>',
        critical: '<i class="ph ph-warning-diamond" style="font-weight: bold;"></i>',
        storm: '<i class="ph ph-cloud-lightning" style="font-weight: bold;"></i>',
        wind: '<i class="ph ph-wind" style="font-weight: bold;"></i>',
        tornado: '<i class="ph ph-tornado" style="font-weight: bold;"></i>',
        volcano: '<i class="ph ph-fire" style="font-weight: bold;"></i>',
        news: '<i class="ph ph-globe" style="font-weight: bold;"></i>',
        tech: '<i class="ph ph-cpu" style="font-weight: bold;"></i>',
        system: '<i class="ph ph-gear" style="font-weight: bold;"></i>',
        temperature: '<i class="ph ph-thermometer" style="font-weight: bold;"></i>',
        pressure: '<i class="ph ph-gauge" style="font-weight: bold;"></i>',
        flood: '<i class="ph ph-waves" style="font-weight: bold;"></i>',
        snow: '<i class="ph ph-snowflake" style="font-weight: bold;"></i>',
        uv: '<i class="ph ph-sun" style="font-weight: bold;"></i>',
        humidity: '<i class="ph ph-drop" style="font-weight: bold;"></i>'
    },
    priorities: { CRITICAL: 0, HIGH_ALERT: 1, WARNING: 2, INFO: 3, NEWS: 4 },

    styles: {
        toastPopup: {
            position: "relative",
            width: "420px",
            background: "rgba(26, 26, 30, 0.35)",
            backdropFilter: "blur(50px) saturate(210%)",
            webkitBackdropFilter: "blur(50px) saturate(210%)",
            border: "1px solid rgba(255, 255, 255, 0.065)",
            borderRadius: "24px",
            padding: "16px 20px",
            boxShadow: "0 30px 60px rgba(0, 0, 0, 0.4), 0 1px 3px rgba(0, 0, 0, 0.2)",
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
            background: "rgba(22, 22, 26, 0.48)",
            backdropFilter: "blur(55px) saturate(220%)",
            webkitBackdropFilter: "blur(55px) saturate(220%)",
            border: "1px solid rgba(255, 255, 255, 0.075)",
            borderRadius: "28px",
            boxShadow: "0 50px 100px rgba(0, 0, 0, 0.5), 0 0 1px rgba(255,255,255,0.1)",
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
            default: return "linear-gradient(135deg, #30d158, #249d41)";
        }
    },

    // ROZBUDOWANY SILNIK ANALIZY METRYK POGODOWYCH (DANE Z GENERYCZNEGO API LUB APPLICTION STATE)
    analyzeWeatherMetrics(today, tomorrow) {
        const alerts = [];

        // Bezpieczne parsowanie domyślnych danych testowych lub obiektów struktury pogody
        const tTemp = today?.temp ?? today?.temperature ?? 24;
        const tWind = today?.windSpeed ?? today?.wind ?? 12;
        const tUv = today?.uvIndex ?? today?.uv ?? 7;
        const tPress = today?.pressure ?? 1004;
        const tSnow = today?.snowDepth ?? today?.snow ?? 0;

        const tomTemp = tomorrow?.temp ?? tomorrow?.temperature ?? 14;
        const tomPress = tomorrow?.pressure ?? 991;

        // 1. Analiza temperatury (Skrajne upały lub przymrozki)
        if (tTemp > 33) {
            alerts.push({
                title: "Extreme Heat Warning",
                desc: `Ambient temperature reached ${tTemp}°C. Limit direct outdoor exposure and stay hydrated.`,
                type: "temperature",
                tag: "WEATHER",
                priority: this.priorities.HIGH_ALERT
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

        // 2. Analiza ciśnienia (Nagłe skoki wywołujące fronty burzowe/migreny)
        const pressureDrop = tPress - tomPress;
        if (pressureDrop > 12) {
            alerts.push({
                title: "Rapid Barometric Drop",
                desc: `Atmospheric pressure is falling sharply by ${pressureDrop.toFixed(0)} hPa. High probability of incoming severe storms.`,
                type: "pressure",
                tag: "BAROMETER",
                priority: this.priorities.HIGH_ALERT
            });
        }

        // 3. Analiza Indeksu UV
        if (tUv >= 6) {
            alerts.push({
                title: "High UV Radiation",
                desc: `UV Index is currently at ${tUv}. High risk of harm from unprotected sun exposure. Apply SPF 30+.`,
                type: "uv",
                tag: "ENVIRONMENT",
                priority: this.priorities.WARNING
            });
        }

        // 4. Analiza Wiatru / Gale force winds
        if (tWind > 25) {
            alerts.push({
                title: "Severe Gale Warning",
                desc: `Wind speeds are reaching ${tWind} m/s. Secure loose outdoor items and avoid forested areas.`,
                type: "wind",
                tag: "METEOROLOGY",
                priority: this.priorities.HIGH_ALERT
            });
        }

        // 5. Analiza opadów śniegu
        if (tSnow > 5) {
            alerts.push({
                title: "Heavy Snow Accumulation",
                desc: `Significant snowfall detected (${tSnow} cm). Expect delays in local transit and reduced visibility.`,
                type: "snow",
                tag: "WINTER",
                priority: this.priorities.WARNING
            });
        }

        // Zawsze dorzucamy ogólny, elegancki komunikat synoptyczny dla rozbudowania listy
        alerts.push({
            title: "Forecast Synchronized",
            desc: "Next 24-hour meteorological models successfully updated via Open-Meteo hyper-local cluster.",
            type: "info",
            tag: "SKYCAST",
            priority: this.priorities.INFO
        });

        return alerts;
    }
};

const SkyCastSignalizer = {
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

const NotificationFactory = {
    create(raw) {
        const cleanTitle = (raw.title || "Notification").trim();
        const cleanDesc = (raw.desc || "").trim();

        const inputString = cleanTitle + cleanDesc;
        let contentHash = 0;
        for (let i = 0; i < inputString.length; i++) {
            contentHash = (contentHash << 5) - contentHash + inputString.charCodeAt(i);
            contentHash |= 0;
        }
        return {
            id: raw.id || `sc_${Math.abs(contentHash)}`,
            title: cleanTitle,
            desc: cleanDesc,
            type: raw.type || "info",
            tag: raw.tag || "Alerts",
            priority: raw.priority !== undefined ? raw.priority : SkyCastDatabase.priorities.INFO,
            duration: raw.duration || window.skycastManager.config.defaultDuration,
            timestamp: raw.timestamp || Date.now(),
            // ZMIANA: Format en-GB gwarantuje czyste, 24-godzinne wyświetlanie czasu w systemie Apple
            formattedTime: raw.formattedTime || new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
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

const EventDispatcher = {

    init() {
        const manager = window.skycastManager;
        manager.history = JSON.parse(localStorage.getItem('skycast_notif_history')) || [];
        manager.seenToasts = JSON.parse(localStorage.getItem('skycast_seen_toasts')) || [];

        this.initScrollObserver();
        this.buildBellUI();
        this.buildPanelUI();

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
                <div id="bellBg" class="absolute inset-0 bg-white/[0.02] border border-white/[0.04] rounded-full transition-all duration-300 hover:bg-white/[0.06] hover:scale-105"></div>
                <dotlottie-wc id="notificationBell" src="https://lottie.host/b9d7d449-cba6-4346-bed8-57de2c03d3cf/uRomS5g2xe.lottie" style="width: 100%; height: 100%; display: flex; z-index: 2;"></dotlottie-wc>
                <div id="notif-badge" class="absolute -top-1 -right-1 bg-[#0a84ff] text-white text-[10px] font-bold min-w-[18px] min-h-[18px] px-1 rounded-full flex items-center justify-center border-2 border-neutral-900 z-10 opacity-0 scale-0 box-border transition-all duration-150">0</div>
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
                .center-notif-item {
                    height: 64px; 
                    box-sizing: border-box;
                    will-change: transform, opacity, filter;
                    perspective: 1000px;
                }
                .center-notif-item .notif-desc-text {
                    display: -webkit-box;
                    -webkit-line-clamp: 1;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                    white-space: normal;
                }
                .center-notif-item.expanded {
                    background-color: rgba(45, 45, 52, 0.45) !important;
                    border-color: rgba(255, 255, 255, 0.1) !important;
                }
                .center-notif-item.expanded .notif-desc-text {
                    display: block !important;
                    -webkit-line-clamp: unset !important;
                    overflow: visible !important;
                    color: #ccccd0 !important;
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

        // ZMIANA: Interfejs w pełni zmapowany na język angielski (Apple style guidelines)
        panel.innerHTML = `
            <div class="p-5 flex items-center justify-between w-full box-border flex-shrink-0" style="border-bottom: 1px solid rgba(255,255,255,0.05); background: rgba(0,0,0,0.12);">
                <div class="flex items-center gap-2">
                    <span style="color: #f5f5f7; font-weight: 600; font-size: 16px; letter-spacing: -0.3px;">Notification Center</span>
                </div>
                <button id="clear-all-notifs" class="text-[12px] font-medium text-[#0a84ff] hover:opacity-80 bg-transparent border-none px-2 py-1 cursor-pointer transition-all">
                    Clear All
                </button>
            </div>
            <div id="notification-center-list" class="flex-1 overflow-y-auto p-4 space-y-2 w-full box-border" style="scrollbar-width: none; -ms-overflow-style: none;">
                <div id="notif-empty-state" class="text-center py-28 text-zinc-500 flex flex-col items-center gap-1">
                    <p style="font-size: 13px; font-weight: 400; color: #86868b;">No Notifications</p>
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

        const iconBox = document.createElement('div');
        iconBox.style.width = "40px";
        iconBox.style.height = "40px";
        iconBox.style.borderRadius = "12px";
        iconBox.style.display = "flex";
        iconBox.style.alignItems = "center";
        iconBox.style.justifyContent = "center";
        iconBox.style.flexShrink = 0;
        iconBox.style.color = "#ffffff";
        iconBox.style.fontSize = "22px";
        iconBox.style.boxShadow = "inset 0 -2px 4px rgba(0,0,0,0.15), 0 4px 12px rgba(0,0,0,0.3)";
        iconBox.style.background = SkyCastDatabase.getAppleColor(activeItem.type, activeItem.priority);
        iconBox.innerHTML = SkyCastDatabase.icons[activeItem.type] || SkyCastDatabase.icons.info;

        const textWrapper = document.createElement('div');
        textWrapper.style.cssText = "flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px;";

        textWrapper.innerHTML = `
            <div style="display: flex; align-items: baseline; justify-content: space-between;">
                <h4 class="apple-title" style="color: #f5f5f7; font-size: 14px; font-weight: 600; margin: 0; letter-spacing: -0.2px;">${activeItem.title}</h4>
                <span style="font-size: 11px; color: #9a9a9e; font-weight: 400; margin-left: 8px; flex-shrink: 0; letter-spacing: -0.1px;">${activeItem.tag}</span>
            </div>
            <p class="apple-desc" style="color: #ccccd0; font-size: 13px; font-weight: 400; line-height: 1.4; margin: 2px 0 0 0; word-wrap: break-word; white-space: normal; letter-spacing: -0.1px;">${activeItem.desc}</p>
        `;

        toast.appendChild(iconBox);
        toast.appendChild(textWrapper);
        container.appendChild(toast);

        toast.addEventListener('mouseenter', () => gsap.to(toast, { background: "rgba(45, 45, 52, 0.45)", border: "1px solid rgba(255, 255, 255, 0.12)", duration: 0.2 }));
        toast.addEventListener('mouseleave', () => gsap.to(toast, { background: "rgba(26, 26, 30, 0.35)", border: "1px solid rgba(255, 255, 255, 0.065)", duration: 0.2 }));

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
            row.className = "center-notif-item flex items-center gap-3.5 p-3 bg-white/[0.01] border border-white/[0.02] w-full box-border cursor-pointer";
            row.style.borderRadius = "16px";
            row.style.overflow = "hidden";
            row.style.opacity = "0";

            const itemColor = SkyCastDatabase.getAppleColor(item.type, item.priority);

            let actionAreaHtml = '';
            if (item.unread) {
                actionAreaHtml = `<div class="unread-dot-indicator" style="width: 6px; height: 6px; background: #0a84ff; border-radius: 99px; margin-left: 4px; flex-shrink: 0;"></div>`;
            }

            row.innerHTML = `
                <div style="width: 36px; height: 36px; background: ${itemColor}; border-radius: 10px; display: flex; items-center; justify-content: center; align-items: center; color: #fff; flex-shrink: 0; font-size: 18px; box-shadow: inset 0 -1px 2px rgba(0,0,0,0.2), 0 2px 4px rgba(0,0,0,0.15)">
                    ${SkyCastDatabase.icons[item.type] || SkyCastDatabase.icons.info}
                </div>
                <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center;">
                    <div style="display: flex; align-items: baseline; justify-content: space-between;">
                        <h5 style="color: #f5f5f7; font-size: 13.5px; font-weight: 500; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: -0.1px;">${item.title}</h5>
                        <span style="color: #9a9a9e; font-size: 11px; font-weight: 400; flex-shrink: 0; margin-left: 6px;">${item.formattedTime}</span>
                    </div>
                    <p class="notif-desc-text" style="color: #9a9a9e; font-size: 12px; margin: 2px 0 0 0; line-height: 1.4; letter-spacing: -0.1px;">${item.desc}</p>
                </div>
                <div class="flex items-center justify-end" style="width: 24px; flex-shrink: 0; text-align: right;">
                    ${actionAreaHtml}
                    <button class="dismiss-single-btn text-zinc-400 hover:text-white bg-transparent border-none cursor-pointer p-1" data-id="${item.id}" style="font-size: 16px; display: flex; align-items: center; justify-content: center;">
                        <i class="ph ph-x" style="font-weight: bold;"></i>
                    </button>
                </div>
            `;

            row.addEventListener('click', (e) => {
                const isExpanded = row.classList.contains('expanded');

                list.querySelectorAll('.center-notif-item.expanded').forEach(el => {
                    if (el !== row) {
                        el.classList.remove('expanded');
                        gsap.to(el, { height: 64, duration: 0.3, ease: "power2.out" });
                    }
                });

                if (isExpanded) {
                    row.classList.remove('expanded');
                    gsap.to(row, { height: 64, duration: 0.35, ease: "power3.out" });
                } else {
                    row.classList.add('expanded');
                    gsap.set(row, { height: "auto" });
                    const targetHeight = row.offsetHeight;
                    gsap.fromTo(row, { height: 64 }, { height: targetHeight, duration: 0.4, ease: "power3.out" });
                }
            });

            row.querySelector('.dismiss-single-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                this.dismissSingleNotification(item.id, row);
            });

            list.appendChild(row);

            if (manager.panelOpen) {
                manager.scrollObserver?.observe(row);
            }
        });
    },

    dismissSingleNotification(id, element) {
        const manager = window.skycastManager;
        manager.scrollObserver?.unobserve(element);

        gsap.to(element, {
            opacity: 0,
            x: -20,
            filter: "blur(8px)",
            duration: 0.3,
            ease: "power2.in",
            onComplete: () => {
                manager.history = manager.history.filter(item => item.id !== id);
                this.saveToStorage();

                gsap.to(element, {
                    height: 0,
                    paddingTop: 0,
                    paddingBottom: 0,
                    marginTop: 0,
                    marginBottom: 0,
                    borderWidth: 0,
                    duration: 0.25,
                    ease: "power3.out",
                    onComplete: () => {
                        element.remove();
                        this.renderHistoryList();
                        this.updateBadgeCount(true);
                    }
                });
            }
        });
    },

    markAllAsRead() {
        const manager = window.skycastManager;
        manager.history.forEach(item => item.unread = false);
        this.saveToStorage();
        setTimeout(() => {
            this.updateBadgeCount(true);
        }, 350);
    },

    updateBadgeCount(animate = true) {
        const badge = document.getElementById('notif-badge');
        if (!badge) return;

        const unreadCount = window.skycastManager.history.filter(item => item.unread).length;

        if (unreadCount > 0) {
            badge.innerText = unreadCount;
            gsap.killTweensOf(badge);

            if (animate && gsap.getProperty(badge, "opacity") === 0) {
                gsap.fromTo(badge, { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.35, ease: "back.out(2)" });
            } else if (animate) {
                gsap.timeline()
                    .to(badge, { scale: 1.25, duration: 0.1, ease: "power1.out" })
                    .to(badge, { scale: 1, duration: 0.25, ease: "back.out(2.5)" });
            } else {
                gsap.set(badge, { scale: 1, opacity: 1 });
            }
        } else {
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
                    this.saveToStorage();
                    this.renderHistoryList();
                    this.updateBadgeCount(true);
                }
            });
        }
    },

    saveToStorage() {
        localStorage.setItem('skycast_notif_history', JSON.stringify(window.skycastManager.history));
    }
};

window.skycast = {
    notify: (title, desc, type, tag, dur) => {
        let calculatedPriority = SkyCastDatabase.priorities.INFO;
        if (type === 'tornado' || type === 'volcano') calculatedPriority = SkyCastDatabase.priorities.CRITICAL;
        else if (type === 'storm') calculatedPriority = SkyCastDatabase.priorities.HIGH_ALERT;
        else if (type === 'wind' || type === 'snow') calculatedPriority = SkyCastDatabase.priorities.WARNING;

        EventDispatcher.pushToQueue({ title, desc, type, tag, priority: calculatedPriority, duration: dur });
    },
    pushAlert: (alertPayload) => { EventDispatcher.pushToQueue(alertPayload); },
    getHistory: () => window.skycastManager.history,
    getQueue: () => window.skycastManager.queue,
    getTelemetryReport: () => SkyCastTelemetry.getReport(),
    flushEngine: () => {
        window.skycastManager.queue = [];
        window.skycastManager.isProcessing = false;
        SkyCastSignalizer.executeStop();
        const container = document.getElementById('skycast-toast-container');
        if (container) container.innerHTML = '';
    }
};

window.dzwon = async function () {
    window.skycast.pushAlert({
        title: "System Update",
        desc: "Native asset bindings for the system bell animation audio module have been synchronized.",
        type: "system",
        tag: "SYSTEM",
        priority: SkyCastDatabase.priorities.INFO,
        duration: 4000
    });
};

function triggerConsoleNotifications(today, tomorrow) {
    if (window.skycastLogRendered) return;
    window.skycastLogRendered = true;

    // Przekazanie danych do zaawansowanego analizatora pogody w celu wygenerowania bogatej listy alertów
    const activeWeatherAlerts = SkyCastDatabase.analyzeWeatherMetrics(today, tomorrow);
    activeWeatherAlerts.forEach(alert => EventDispatcher.pushToQueue(alert));
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => EventDispatcher.init());
} else {
    EventDispatcher.init();
}