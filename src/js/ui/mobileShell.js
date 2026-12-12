import { destroyMobileWeatherBackground, getActiveWeatherPreset } from "./weatherBackground.js";
import { escapeHtml } from "../utils/escapeHtml.js";
import { fetchWithNotice } from "../utils/networkNotice.js";
import { createMobileBaseLayer, createRadarBaseLayer } from "../utils/googleTiles.js";
import { auth, db, googleProvider, githubProvider, appleProvider, signInWithPopup, signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut, EMAIL_OTP_FUNCTION_URL } from "../config/firebase.js";

let isInitialized = false;
const cleanupFns = [];
let mobileMapInstance = null;
let savedPanelTween = null;
let searchPanelTween = null;
let popupTween = null;
let navHideTween = null;
let onLayoutSaveCallback = null;
let radarMapInstance = null;
let radarOverlayLayer = null;
let radarLocationMarker = null;
const countryBoundsCache = {};
const RADAR_RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);

function on(el, event, handler) {
    if (!el) return;
    el.addEventListener(event, handler);
    cleanupFns.push(() => el.removeEventListener(event, handler));
}

window.currentTimeFormat = localStorage.getItem('skycast_time_format') || '12h';

function formatMobileHour(date, opts = {}) {
    const hour12 = window.currentTimeFormat !== '24h';
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: opts.withMinutes ? '2-digit' : undefined, hour12 })
        .replace(' ', '');
}

function toggleBottomNav(show) {
    const bottomNav = document.getElementById('m-bottom-hub');
    if (!bottomNav) return;

    if (navHideTween) navHideTween.kill();

    if (show) {
        navHideTween = gsap.to(bottomNav, {
            y: 0,
            autoAlpha: 1,
            duration: 0.3,
            ease: "power2.out",
            onStart: () => {
                bottomNav.classList.remove('pointer-events-none');
            }
        });
    } else {
        navHideTween = gsap.to(bottomNav, {
            y: 100,
            autoAlpha: 0,
            duration: 0.3,
            ease: "power2.in",
            onComplete: () => {
                bottomNav.classList.add('pointer-events-none');
            }
        });
    }
}

export const mobileHeroCache = {};

export function cacheHeroSnapshot(id, snapshot) {
    if (!id) return;
    mobileHeroCache[id] = { ...mobileHeroCache[id], ...snapshot };
}

export function cachePanelSection(id, key, html) {
    if (!id || !html) return;
    mobileHeroCache[id] = { ...mobileHeroCache[id], [key]: html };
}

function stripIds(html) {
    return html ? html.replace(/\sid="[^"]*"/g, '') : html;
}

function buildGhostHeroSection(city) {
    const cached = city && mobileHeroCache[city.id];

    if (cached && cached.name) {
        return `
            <div class="m-hero-layout mb-8 text-center">
                <div class="m-hero-top-row flex items-center justify-center gap-1">
                    <div class="m-hero-location flex items-center gap-1.5 text-lg font-medium">
                        <i class="ph-fill ph-map-pin m-hero-nav-icon"></i>
                        <span>${escapeHtml(cached.name)}</span>
                    </div>
                </div>
                <div class="m-hero-temp-box my-2">
                    <span class="text-7xl font-light tracking-tighter">${cached.tempDisplay}°</span>
                </div>
                <p class="m-hero-desc-text text-sm opacity-80">${escapeHtml(cached.description)}</p>
                <div class="m-hero-minmax flex justify-center gap-4 mt-2 text-xs opacity-75">
                    <div class="m-hero-minmax-row flex items-center gap-0.5"><i class="ph-fill ph-arrow-up text-red-400"></i><span>${cached.maxDisplay}°</span></div>
                    <div class="m-hero-minmax-row flex items-center gap-0.5"><i class="ph-fill ph-arrow-down text-blue-400"></i><span>${cached.minDisplay}°</span></div>
                    <div class="m-hero-feelslike">Feels like ${cached.feelsDisplay}°</div>
                </div>
            </div>
        `;
    }

    return `
        <div class="m-hero-layout mb-8 text-center">
            <div class="m-hero-top-row flex items-center justify-center gap-1">
                <div class="m-hero-location flex items-center gap-1.5 text-lg font-medium">
                    <i class="ph-fill ph-map-pin m-hero-nav-icon"></i>
                    <span>${city ? escapeHtml(city.name) : ''}</span>
                </div>
            </div>
            <div class="m-hero-skeleton"></div>
        </div>
    `;
}

const GHOST_HOURLY_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:70px;"></div>
    </section>
`;

const GHOST_ALERT_SKELETON = `
    <section class="m-alert-card mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:90px;"></div>
    </section>
`;

const GHOST_ACTIVITY_SKELETON = `
    <section class="m-activity-card mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:150px;"></div>
    </section>
`;

const GHOST_RADAR_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:220px;"></div>
    </section>
`;

const GHOST_AQI_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:60px;"></div>
    </section>
`;

const GHOST_POLLEN_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:130px;"></div>
    </section>
`;

const GHOST_METRICS_SKELETON = `
    <div class="m-metrics-grid mb-6">
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
        <section class="frosted-glass-card rounded-2xl p-4"><div class="m-hero-skeleton" style="width:100%;height:190px;"></div></section>
    </div>
`;

const GHOST_DAILY_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:140px;"></div>
    </section>
`;

const GHOST_SUN_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:180px;"></div>
    </section>
`;

const GHOST_MOON_SKELETON = `
    <section class="frosted-glass-card rounded-2xl p-4 mb-6">
        <div class="m-hero-skeleton" style="width:100%;height:150px;"></div>
    </section>
`;

function buildGhostPanelMarkup(city) {
    const cached = city && mobileHeroCache[city.id];

    const heroMarkup = buildGhostHeroSection(city);
    const hourlyMarkup = cached && cached.hourlyHTML ? stripIds(cached.hourlyHTML) : GHOST_HOURLY_SKELETON;
    const alertMarkup = cached && cached.alertHTML ? stripIds(cached.alertHTML) : GHOST_ALERT_SKELETON;
    const dailyMarkup = cached && cached.dailyHTML ? stripIds(cached.dailyHTML) : GHOST_DAILY_SKELETON;
    const activityMarkup = cached && cached.activityHTML ? stripIds(cached.activityHTML) : GHOST_ACTIVITY_SKELETON;
    const radarMarkup = cached && cached.radarHTML ? stripIds(cached.radarHTML) : GHOST_RADAR_SKELETON;
    const aqiMarkup = cached && cached.aqiHTML ? stripIds(cached.aqiHTML) : GHOST_AQI_SKELETON;
    const pollenMarkup = cached && cached.pollenHTML ? stripIds(cached.pollenHTML) : GHOST_POLLEN_SKELETON;
    const metricsMarkup = cached && cached.metricsHTML ? stripIds(cached.metricsHTML) : GHOST_METRICS_SKELETON;
    const sunMarkup = cached && cached.sunHTML ? stripIds(cached.sunHTML) : GHOST_SUN_SKELETON;
    const moonMarkup = cached && cached.moonHTML ? stripIds(cached.moonHTML) : GHOST_MOON_SKELETON;

    return `${heroMarkup}${hourlyMarkup}${alertMarkup}${dailyMarkup}${activityMarkup}${radarMarkup}${aqiMarkup}${pollenMarkup}${metricsMarkup}${sunMarkup}${moonMarkup}`;
}

function setupSavedLocationsPanel() {
    const openBtn = document.getElementById('m-hub-locations-btn');
    const closeBtn = document.getElementById('m-saved-close');
    const panel = document.getElementById('m-panel-saved-locations');

    if (!panel) return;

    gsap.set(panel, { yPercent: 100, autoAlpha: 0 });

    on(openBtn, 'click', () => {
        panel.classList.remove('hidden');
        document.body.classList.add('modal-open');
        toggleBottomNav(false);
        document.dispatchEvent(new CustomEvent('skycast:mobile-sync-saved'));

        if (savedPanelTween) savedPanelTween.kill();
        savedPanelTween = gsap.to(panel, {
            yPercent: 0,
            autoAlpha: 1,
            duration: 0.4,
            ease: "power3.out"
        });
    });

    on(closeBtn, 'click', () => {
        if (savedPanelTween) savedPanelTween.kill();
        toggleBottomNav(true);

        savedPanelTween = gsap.to(panel, {
            yPercent: 100,
            autoAlpha: 0,
            duration: 0.35,
            ease: "power2.inOut",
            onComplete: () => {
                panel.classList.add('hidden');
                document.body.classList.remove('modal-open');
            }
        });
    });
}

function registerMobileCitySwitchListener() {
    on(document, 'skycast:mobile-switch-city', async (e) => {
        const { city, save } = e.detail;
        if (!city) return;

        console.log(`📱 [SkyCast Mobile] Przełączanie lokalizacji na: ${city}`);

        try {
            if (typeof window.mobileSwitchCityBridge === 'function') {
                window.mobileSwitchCityBridge(city);
            } else {
                const response = await fetchWithNotice(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(city)}&limit=1`);
                const data = await response.json();

                if (data && data.length > 0) {
                    const { lat, lon } = data[0];

                    document.dispatchEvent(new CustomEvent('skycast:update-weather', {
                        detail: { city: city, lat: parseFloat(lat), lon: parseFloat(lon) }
                    }));
                }
            }

            if (save) {
                document.dispatchEvent(new CustomEvent('skycast:add-to-saved', { detail: { city } }));
            }

        } catch (error) {
            console.error("Błąd podczas mobilnej zmiany lokalizacji:", error);
        }
    });
}

function setupSearchMapPanel() {
    const openBtn = document.getElementById('m-hub-search-btn');
    const closeBtn = document.getElementById('m-search-close');
    const panel = document.getElementById('m-panel-search-map');
    const input = document.getElementById('m-search-input');
    const popup = document.getElementById('m-map-popup');

    if (!panel) return;

    gsap.set(panel, { yPercent: 100, autoAlpha: 0 });

    on(openBtn, 'click', () => {
        panel.classList.remove('hidden');
        document.body.classList.add('modal-open');
        if (input) input.focus();

        toggleBottomNav(false);

        if (searchPanelTween) searchPanelTween.kill();

        searchPanelTween = gsap.to(panel, {
            yPercent: 0,
            autoAlpha: 1,
            duration: 0.4,
            ease: "power3.out",
            onComplete: () => {
                initMobileSearchMap();
            }
        });
    });

    const resultsContainer = document.getElementById('m-search-results');
    const closeSearchPanel = () => {
        if (searchPanelTween) searchPanelTween.kill();
        if (popupTween) popupTween.kill();

        toggleBottomNav(true);

        if (popup && !popup.classList.contains('hidden')) {
            gsap.to(popup, { y: 40, autoAlpha: 0, duration: 0.2 });
        }

        searchPanelTween = gsap.to(panel, {
            yPercent: 100,
            autoAlpha: 0,
            duration: 0.35,
            ease: "power2.inOut",
            onComplete: () => {
                panel.classList.add('hidden');
                if (popup) popup.classList.add('hidden');
                document.body.classList.remove('modal-open');
                if (input) input.value = '';
                if (resultsContainer) resultsContainer.classList.remove('is-open');
            }
        });
    };

    const renderMobileSearchResults = (items, isHistory = false) => {
        if (!resultsContainer) return;

        if (!items || items.length === 0) {
            resultsContainer.classList.remove('is-open');
            return;
        }

        const frag = document.createDocumentFragment();

        if (isHistory) {
            const header = document.createElement('div');
            header.className = 'm-search-result-header';
            header.textContent = 'Ostatnio wyszukiwane';
            frag.appendChild(header);
        }

        items.forEach((item, i) => {
            const cityName = isHistory ? item.name : item.structured_formatting.main_text;
            const description = isHistory ? 'Zapisana lokalizacja' : item.description;
            const placeId = isHistory ? item.id : item.place_id;
            const isSaved = (window.savedLocations || []).some(s => String(s.id) === String(placeId));

            const row = document.createElement('div');
            row.className = 'm-search-result-item';
            row.style.transitionDelay = `${Math.min(i, 6) * 25}ms`;
            row.innerHTML = `
                <div class="m-search-result-text js-mobile-result-text">
                    <span class="m-search-result-name">${escapeHtml(cityName)}</span>
                    <span class="m-search-result-desc">${escapeHtml(description)}</span>
                </div>
                <button class="m-search-result-star ${isSaved ? 'is-saved' : ''}" aria-label="Zapisz lokalizację">
                    <i class="${isSaved ? 'ph-fill' : 'ph'} ph-star"></i>
                </button>
            `;

            row.querySelector('.js-mobile-result-text').addEventListener('click', () => {
                if (isHistory) {
                    if (typeof window.selectCity === 'function') window.selectCity(item.lat, item.lng, item.name, item.id);
                    closeSearchPanel();
                } else if (window.geocoder) {
                    window.geocoder.geocode({ placeId }, (results, status) => {
                        if (status === 'OK' && results[0]) {
                            const loc = results[0].geometry.location;
                            if (typeof window.selectCity === 'function') window.selectCity(loc.lat(), loc.lng(), cityName, placeId);
                            closeSearchPanel();
                        }
                    });
                }
            });

            row.querySelector('.m-search-result-star').addEventListener('click', (e) => {
                e.stopPropagation();
                const starBtn = e.currentTarget;
                const icon = starBtn.querySelector('i');
                const willBeSaved = !starBtn.classList.contains('is-saved');
                starBtn.classList.toggle('is-saved', willBeSaved);
                icon.className = willBeSaved ? 'ph-fill ph-star' : 'ph ph-star';

                if (isHistory) {
                    if (typeof window.toggleSaveCity === 'function') window.toggleSaveCity(item);
                } else if (window.geocoder) {
                    window.geocoder.geocode({ placeId }, (results, status) => {
                        if (status === 'OK' && results[0]) {
                            const cityObj = {
                                name: cityName,
                                id: placeId,
                                lat: results[0].geometry.location.lat(),
                                lng: results[0].geometry.location.lng()
                            };
                            if (typeof window.toggleSaveCity === 'function') window.toggleSaveCity(cityObj);
                        }
                    });
                }
            });

            frag.appendChild(row);
        });

        resultsContainer.replaceChildren(frag);

        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                resultsContainer.querySelectorAll('.m-search-result-item').forEach(row => {
                    row.classList.add('is-visible');
                });
            });
        });

        resultsContainer.classList.add('is-open');
    };

    const showMobileInitialResults = () => {
        let lastSearches = [];
        try { lastSearches = JSON.parse(localStorage.getItem('lastSearches')) || []; } catch (e) { }
        if (lastSearches.length > 0) {
            renderMobileSearchResults(lastSearches, true);
        } else if (resultsContainer) {
            resultsContainer.classList.remove('is-open');
        }
    };

    let mobileSearchDebounce = null;
    if (input) {
        on(input, 'input', () => {
            const query = input.value.trim();
            clearTimeout(mobileSearchDebounce);

            if (query.length < 2) {
                mobileSearchDebounce = setTimeout(showMobileInitialResults, 120);
                return;
            }

            mobileSearchDebounce = setTimeout(() => {
                if (!window.fetchCityPredictions || !window.googlePlaces) {
                    console.error('Google Maps API nie zostało jeszcze załadowane.');
                    return;
                }

                window.fetchCityPredictions(query).then((predictions) => {
                    if (!predictions || predictions.length === 0) {
                        if (resultsContainer) resultsContainer.classList.remove('is-open');
                        return;
                    }
                    renderMobileSearchResults(predictions, false);
                }).catch((err) => {
                    console.error('Google Places autocomplete error:', err);
                    if (resultsContainer) resultsContainer.classList.remove('is-open');
                });
            }, 250);
        });

        on(input, 'focus', showMobileInitialResults);
    }

    on(closeBtn, 'click', closeSearchPanel);
    const detailsBtn = document.getElementById('m-popup-btn-details');
    const addBtn = document.getElementById('m-popup-btn-add');

    on(detailsBtn, 'click', () => {
        const targetCity = detailsBtn?.dataset.city || detailsBtn?.getAttribute('data-city');
        if (targetCity) {
            document.dispatchEvent(new CustomEvent('skycast:mobile-switch-city', {
                detail: { city: targetCity, save: false }
            }));
            if (closeBtn) closeBtn.click();
        }
    });

    on(addBtn, 'click', () => {
        const targetCity = addBtn?.dataset.city || addBtn?.getAttribute('data-city');
        if (targetCity) {
            document.dispatchEvent(new CustomEvent('skycast:mobile-switch-city', {
                detail: { city: targetCity, save: true }
            }));
            if (closeBtn) closeBtn.click();
        }
    });
};

function setupLoginPanel() {
    const openBtn = document.getElementById('m-top-left-icon');
    const closeBtn = document.getElementById('m-login-close');
    const panel = document.getElementById('m-panel-login');
    const form = document.getElementById('m-login-form');
    const emailInput = document.getElementById('m-login-email');
    const passwordInput = document.getElementById('m-login-password');
    const errorEl = document.getElementById('m-login-error');
    const registerToggleBtn = document.getElementById('m-login-register-toggle');
    const submitBtn = document.getElementById('m-login-submit-btn');
    const submitLabel = document.getElementById('m-login-submit-label');
    const titleEl = document.getElementById('m-login-title');
    const subtitleEl = document.getElementById('m-login-subtitle');
    const appleBtn = document.getElementById('m-login-apple-btn');
    const googleBtn = document.getElementById('m-login-google-btn');
    const githubBtn = document.getElementById('m-login-github-btn');
    const otpView = document.getElementById('m-login-otp-view');
    const otpEmailLabel = document.getElementById('m-login-otp-email');
    const otpInputs = Array.from(document.querySelectorAll('.m-login-otp-box'));
    const otpErrorEl = document.getElementById('m-login-otp-error');
    const otpConfirmBtn = document.getElementById('m-login-otp-confirm-btn');
    const otpResendBtn = document.getElementById('m-login-otp-resend-btn');
    const otpBackBtn = document.getElementById('m-login-otp-back-btn');

    if (!panel || !openBtn) return;

    let loginPanelTween = null;
    let isRegisterMode = false;
    let pendingRegisterEmail = '';
    let pendingRegisterPassword = '';
    let resendCooldownInterval = null;

    gsap.set(panel, { yPercent: 100, autoAlpha: 0 });

    const showOtpError = (message) => {
        if (!otpErrorEl) return;
        otpErrorEl.textContent = message;
        otpErrorEl.classList.remove('hidden');
    };
    const clearOtpError = () => {
        if (!otpErrorEl) return;
        otpErrorEl.textContent = '';
        otpErrorEl.classList.add('hidden');
    };

    const getOtpCode = () => otpInputs.map(inp => inp.value).join('');

    const resetOtpInputs = () => {
        otpInputs.forEach(inp => { inp.value = ''; });
        if (otpInputs[0]) otpInputs[0].focus();
    };

    const startResendCooldown = (seconds = 60) => {
        let remaining = seconds;
        if (otpResendBtn) otpResendBtn.disabled = true;
        const updateLabel = () => {
            if (otpResendBtn) otpResendBtn.textContent = remaining > 0 ? `Wyślij kod ponownie (${remaining}s)` : 'Wyślij kod ponownie';
        };
        updateLabel();
        clearInterval(resendCooldownInterval);
        resendCooldownInterval = setInterval(() => {
            remaining -= 1;
            updateLabel();
            if (remaining <= 0) {
                clearInterval(resendCooldownInterval);
                if (otpResendBtn) otpResendBtn.disabled = false;
            }
        }, 1000);
    };

    const showFormView = () => {
        clearInterval(resendCooldownInterval);
        if (otpView && !otpView.classList.contains('hidden')) {
            gsap.to(otpView, {
                autoAlpha: 0, x: 24, duration: 0.28, ease: 'power2.in',
                onComplete: () => {
                    otpView.classList.add('hidden');
                    if (form) {
                        form.classList.remove('hidden');
                        gsap.fromTo(form, { autoAlpha: 0, x: -24 }, { autoAlpha: 1, x: 0, duration: 0.35, ease: 'power3.out' });
                    }
                }
            });
        } else if (form) {
            form.classList.remove('hidden');
            gsap.set(form, { autoAlpha: 1, x: 0 });
        }
    };

    const showOtpView = (email) => {
        if (otpEmailLabel) otpEmailLabel.textContent = email;
        clearOtpError();
        resetOtpInputs();
        startResendCooldown(60);

        if (form) {
            gsap.to(form, {
                autoAlpha: 0, x: -24, duration: 0.28, ease: 'power2.in',
                onComplete: () => {
                    form.classList.add('hidden');
                    if (otpView) {
                        otpView.classList.remove('hidden');
                        gsap.fromTo(otpView, { autoAlpha: 0, x: 24 }, {
                            autoAlpha: 1, x: 0, duration: 0.35, ease: 'power3.out',
                            onComplete: () => {
                                gsap.from(otpInputs, { scale: 0.5, autoAlpha: 0, stagger: 0.045, duration: 0.3, ease: 'back.out(2.5)' });
                            }
                        });
                    }
                }
            });
        }
    };

    otpInputs.forEach((input, idx) => {
        on(input, 'input', () => {
            input.value = input.value.replace(/\D/g, '').slice(0, 1);
            if (input.value && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
        });
        on(input, 'keydown', (e) => {
            if (e.key === 'Backspace' && !input.value && idx > 0) otpInputs[idx - 1].focus();
        });
        on(input, 'paste', (e) => {
            const pasted = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '').slice(0, 6);
            if (!pasted) return;
            e.preventDefault();
            pasted.split('').forEach((digit, i) => { if (otpInputs[i]) otpInputs[i].value = digit; });
            otpInputs[Math.min(pasted.length, otpInputs.length) - 1]?.focus();
        });
    });

    const requestSendCode = async (email) => {
        const res = await fetch(`${EMAIL_OTP_FUNCTION_URL}?action=send-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Nie udało się wysłać kodu.');
        return data;
    };

    const requestVerifyCode = async (email, code) => {
        const res = await fetch(`${EMAIL_OTP_FUNCTION_URL}?action=verify-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, code }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Nieprawidłowy kod.');
        return data;
    };

    const requestMarkVerified = async (user) => {
        try {
            const idToken = await user.getIdToken();
            await fetch(`${EMAIL_OTP_FUNCTION_URL}?action=mark-verified`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${idToken}`,
                },
            });
        } catch (err) {
            console.error('[Login] Nie udało się oznaczyć emaila jako zweryfikowany:', err);
        }
    };

    const showError = (message) => {
        if (!errorEl) return;
        errorEl.textContent = message;
        errorEl.classList.remove('hidden');
    };

    const clearError = () => {
        if (!errorEl) return;
        errorEl.textContent = '';
        errorEl.classList.add('hidden');
    };

    const AUTH_ERROR_MESSAGES = {
        'auth/invalid-email': 'Nieprawidłowy adres email.',
        'auth/user-disabled': 'To konto zostało zablokowane.',
        'auth/user-not-found': 'Nie znaleziono konta o tym adresie email.',
        'auth/wrong-password': 'Nieprawidłowe hasło.',
        'auth/invalid-credential': 'Nieprawidłowy email lub hasło.',
        'auth/email-already-in-use': 'Konto z tym adresem email już istnieje.',
        'auth/weak-password': 'Hasło musi mieć co najmniej 6 znaków.',
        'auth/too-many-requests': 'Zbyt wiele prób logowania. Spróbuj ponownie później.',
        'auth/popup-closed-by-user': 'Logowanie zostało przerwane.',
        'auth/network-request-failed': 'Problem z połączeniem sieciowym.'
    };

    const friendlyAuthError = (err) => AUTH_ERROR_MESSAGES[err?.code] || 'Coś poszło nie tak. Spróbuj ponownie.';
    const resolveAuthErrorMessage = (err) => {
        if (err?.code) return friendlyAuthError(err);
        return err?.message || 'Coś poszło nie tak. Spróbuj ponownie.';
    };

    const setRegisterMode = (next) => {
        isRegisterMode = next;
        if (titleEl) titleEl.textContent = isRegisterMode ? 'Utwórz konto' : 'Witaj ponownie';
        if (subtitleEl) subtitleEl.textContent = isRegisterMode
            ? 'Zarejestruj się, aby zsynchronizować swój profil'
            : 'Zaloguj się, aby zsynchronizować swój profil';
        if (submitLabel) submitLabel.textContent = isRegisterMode ? 'Zarejestruj się' : 'Log in';
        if (registerToggleBtn) registerToggleBtn.textContent = isRegisterMode
            ? 'Masz już konto? Zaloguj się'
            : 'Nie masz konta? Zarejestruj się';
        clearError();
    };

    const setSubmitting = (isSubmitting) => {
        if (submitBtn) submitBtn.disabled = isSubmitting;
        [appleBtn, googleBtn, githubBtn].forEach(btn => { if (btn) btn.disabled = isSubmitting; });
    };

    const openPanel = () => {
        panel.classList.remove('hidden');
        document.body.classList.add('modal-open');
        toggleBottomNav(false);
        setRegisterMode(false);
        if (form) form.reset();
        clearError();
        showFormView();

        if (loginPanelTween) loginPanelTween.kill();
        loginPanelTween = gsap.to(panel, {
            yPercent: 0, autoAlpha: 1, duration: 0.45, ease: 'power3.out',
            onComplete: () => {
                const staggerTargets = [titleEl, subtitleEl, ...(form ? Array.from(form.children) : [])].filter(Boolean);
                gsap.from(staggerTargets, { y: 16, autoAlpha: 0, duration: 0.4, stagger: 0.05, ease: 'power2.out' });
            }
        });
    };

    const closePanel = () => {
        if (loginPanelTween) loginPanelTween.kill();
        toggleBottomNav(true);

        loginPanelTween = gsap.to(panel, {
            yPercent: 100,
            autoAlpha: 0,
            duration: 0.35,
            ease: 'power2.inOut',
            onComplete: () => {
                panel.classList.add('hidden');
                document.body.classList.remove('modal-open');
            }
        });
    };

    on(openBtn, 'click', () => {
        if (auth.currentUser) return;
        openPanel();
    });
    on(closeBtn, 'click', closePanel);
    window.addEventListener('skycast:open-login-panel', openPanel);
    on(registerToggleBtn, 'click', () => setRegisterMode(!isRegisterMode));

    on(form, 'submit', async (e) => {
        e.preventDefault();
        clearError();

        const email = emailInput?.value.trim();
        const password = passwordInput?.value || '';
        if (!email || !password) {
            showError('Uzupełnij email i hasło.');
            return;
        }

        setSubmitting(true);
        try {
            if (isRegisterMode) {
                await requestSendCode(email);
                pendingRegisterEmail = email;
                pendingRegisterPassword = password;
                showOtpView(email);
            } else {
                await signInWithEmailAndPassword(auth, email, password);
            }
        } catch (err) {
            console.error('[Login] Błąd logowania/rejestracji:', err);
            showError(resolveAuthErrorMessage(err));
        } finally {
            setSubmitting(false);
        }
    });

    const handleSocialLogin = async (provider) => {
        clearError();
        setSubmitting(true);
        try {
            await signInWithPopup(auth, provider);
        } catch (err) {
            console.error('[Login] Błąd logowania społecznościowego:', err);
            showError(resolveAuthErrorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    on(appleBtn, 'click', () => handleSocialLogin(appleProvider));
    on(googleBtn, 'click', () => handleSocialLogin(googleProvider));
    on(githubBtn, 'click', () => handleSocialLogin(githubProvider));
    on(otpBackBtn, 'click', showFormView);
    on(otpResendBtn, 'click', async () => {
        if (otpResendBtn.disabled) return;
        clearOtpError();
        try {
            await requestSendCode(pendingRegisterEmail);
            startResendCooldown(60);
        } catch (err) {
            showOtpError(resolveAuthErrorMessage(err));
        }
    });

    on(otpConfirmBtn, 'click', async () => {
        clearOtpError();
        const code = getOtpCode();
        if (code.length !== 6) {
            showOtpError('Wpisz wszystkie 6 cyfr kodu.');
            return;
        }

        otpConfirmBtn.disabled = true;
        try {
            await requestVerifyCode(pendingRegisterEmail, code);
            const credential = await createUserWithEmailAndPassword(auth, pendingRegisterEmail, pendingRegisterPassword);
            await requestMarkVerified(credential.user);
        } catch (err) {
            console.error('[Login] Błąd weryfikacji kodu / zakładania konta:', err);
            showOtpError(resolveAuthErrorMessage(err));
        } finally {
            otpConfirmBtn.disabled = false;
        }
    });

    onAuthStateChanged(auth, (user) => {
        if (user && panel && !panel.classList.contains('hidden')) {
            closePanel();
        }
    });
}

function setupAccountMenu() {
    const iconBtn = document.getElementById('m-top-left-icon');
    const menu = document.getElementById('m-account-menu');
    const settingsBtn = document.getElementById('m-account-menu-settings');
    const switchBtn = document.getElementById('m-account-menu-switch');
    const logoutBtn = document.getElementById('m-account-menu-logout');
    if (!iconBtn || !menu) return;

    let menuTween = null;
    let isMenuOpen = false;

    const onOutsideClick = (e) => {
        if (!menu.contains(e.target) && e.target !== iconBtn && !iconBtn.contains(e.target)) {
            closeMenu();
        }
    };

    const openMenu = () => {
        isMenuOpen = true;
        menu.classList.remove('hidden');

        const items = menu.querySelectorAll('.m-account-menu-item');

        if (menuTween) menuTween.kill();
        gsap.killTweensOf([menu, items]);
        gsap.set(menu, { autoAlpha: 0, scale: 0.9, y: -10 });
        gsap.set(items, { autoAlpha: 0, x: -10 });
        const tl = gsap.timeline();
        menuTween = tl;

        tl.to(menu, {
            autoAlpha: 1,
            scale: 1,
            y: 0,
            duration: 0.28,
            ease: 'back.out(1.4)'
        })
            .to(items, {
                autoAlpha: 1,
                x: 0,
                duration: 0.22,
                stagger: 0.04,
                ease: 'power2.out'
            }, 0.04);

        document.addEventListener('pointerdown', onOutsideClick, true);
    };

    const closeMenu = () => {
        isMenuOpen = false;
        if (menuTween) menuTween.kill();
        const items = menu.querySelectorAll('.m-account-menu-item');
        gsap.killTweensOf([menu, items]);

        menuTween = gsap.to(menu, {
            autoAlpha: 0,
            scale: 0.9,
            y: -6,
            duration: 0.18,
            ease: 'power2.in',
            onComplete: () => menu.classList.add('hidden')
        });
        document.removeEventListener('pointerdown', onOutsideClick, true);
    };

    on(iconBtn, 'click', (e) => {
        if (!auth.currentUser) return;
        e.stopPropagation();
        if (isMenuOpen) closeMenu(); else openMenu();
    });

    on(settingsBtn, 'click', () => {
        closeMenu();
        window.dispatchEvent(new CustomEvent('skycast:open-settings-panel'));
    });

    on(switchBtn, 'click', () => {
        closeMenu();
        window.dispatchEvent(new CustomEvent('skycast:open-login-panel'));
    });

    on(logoutBtn, 'click', async () => {
        closeMenu();
        try {
            await signOut(auth);
        } catch (err) {
            console.error('[AccountMenu] Błąd wylogowania:', err);
        }
    });

    onAuthStateChanged(auth, (user) => {
        if (!user && isMenuOpen) closeMenu();
    });
}

function setupSettingsPanel() {
    const panel = document.getElementById('m-panel-settings');
    const closeBtn = document.getElementById('m-settings-close');
    const perfOptionsWrap = document.getElementById('m-settings-perf-options');
    const unitOptionsWrap = document.getElementById('m-settings-unit-options');
    const windUnitOptionsWrap = document.getElementById('m-settings-wind-unit-options');
    const pressureUnitOptionsWrap = document.getElementById('m-settings-pressure-unit-options');
    const timeFormatOptionsWrap = document.getElementById('m-settings-time-format-options');
    const startupLocationOptionsWrap = document.getElementById('m-settings-startup-location-options');
    if (!panel) return;

    let panelTween = null;

    gsap.set(panel, { yPercent: 100, autoAlpha: 0 });

    const setActivePill = (wrap, matchAttr, matchValue) => {
        if (!wrap) return;
        wrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset[matchAttr] === matchValue);
        });
    };

    const refreshPerfActiveState = () => {
        let saved = 'auto';
        try { saved = localStorage.getItem('skycast_wx_perf_mode') || 'auto'; } catch (e) { }
        setActivePill(perfOptionsWrap, 'perfTier', saved);
    };

    const refreshUnitActiveState = () => {
        const unit = window.currentUnit || 'C';
        setActivePill(unitOptionsWrap, 'unit', unit);
    };

    const refreshWindUnitActiveState = () => {
        setActivePill(windUnitOptionsWrap, 'windUnit', window.currentWindUnit || 'kmh');
    };

    const refreshPressureUnitActiveState = () => {
        setActivePill(pressureUnitOptionsWrap, 'pressureUnit', window.currentPressureUnit || 'hpa');
    };

    const refreshTimeFormatActiveState = () => {
        setActivePill(timeFormatOptionsWrap, 'timeFormat', window.currentTimeFormat || '12h');
    };

    const refreshStartupLocationActiveState = () => {
        let saved = 'gps';
        try { saved = localStorage.getItem('skycast_startup_location_mode') || 'gps'; } catch (e) { }
        setActivePill(startupLocationOptionsWrap, 'startupLocation', saved);
    };

    const openPanel = () => {
        const { key: activePaletteKey, preset: activePreset } = getActiveWeatherPreset();
        console.log(
            `%c[Settings] Aktywna paleta pogodowa: %c${activePaletteKey || '(brak - użyty fallback "sunny")'}`,
            'color:#a78bfa; font-weight:bold',
            'color:#60a5fa; font-weight:bold',
            activePreset
        );
        console.log('%c[Settings] Zmiana palety z konsoli: window.wxPreview("nazwaPresetu"), pełna lista: window.wxList(), powrót do auto: window.wxAuto()', 'color:#a78bfa');

        refreshPerfActiveState();
        refreshUnitActiveState();
        refreshWindUnitActiveState();
        refreshPressureUnitActiveState();
        refreshTimeFormatActiveState();
        refreshStartupLocationActiveState();

        panel.classList.remove('hidden');
        document.body.classList.add('modal-open');
        toggleBottomNav(false);

        if (panelTween) panelTween.kill();
        panelTween = gsap.to(panel, {
            yPercent: 0, autoAlpha: 1, duration: 0.4, ease: 'power3.out',
            onComplete: () => {
                const sections = panel.querySelectorAll('.m-login-header, .m-settings-section');
                gsap.from(sections, { y: 18, autoAlpha: 0, duration: 0.4, stagger: 0.07, ease: 'power2.out' });
            }
        });
    };

    const closePanel = () => {
        if (panelTween) panelTween.kill();
        toggleBottomNav(true);
        panelTween = gsap.to(panel, {
            yPercent: 100,
            autoAlpha: 0,
            duration: 0.32,
            ease: 'power2.inOut',
            onComplete: () => {
                panel.classList.add('hidden');
                document.body.classList.remove('modal-open');
            }
        });
    };

    on(closeBtn, 'click', closePanel);
    window.addEventListener('skycast:open-settings-panel', openPanel);

    if (perfOptionsWrap) {
        perfOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const tier = btn.dataset.perfTier;
                if (tier === 'auto') {
                    if (typeof window.wxAutoTier === 'function') window.wxAutoTier();
                } else {
                    if (typeof window.wxForceTier === 'function') window.wxForceTier(tier);
                }
                refreshPerfActiveState();
            });
        });
    }

    if (unitOptionsWrap) {
        unitOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const unit = btn.dataset.unit;
                if (typeof window.setUnit === 'function') window.setUnit(unit);
                refreshUnitActiveState();
            });
        });
    }

    if (windUnitOptionsWrap) {
        windUnitOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const unit = btn.dataset.windUnit;
                if (typeof window.setWindUnit === 'function') window.setWindUnit(unit);
                refreshWindUnitActiveState();
            });
        });
    }

    if (pressureUnitOptionsWrap) {
        pressureUnitOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const unit = btn.dataset.pressureUnit;
                if (typeof window.setPressureUnit === 'function') window.setPressureUnit(unit);
                refreshPressureUnitActiveState();
            });
        });
    }

    if (timeFormatOptionsWrap) {
        timeFormatOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const format = btn.dataset.timeFormat;
                if (window.currentTimeFormat === format) return;
                window.currentTimeFormat = format;
                try { localStorage.setItem('skycast_time_format', format); } catch (e) { }
                refreshTimeFormatActiveState();
                if (typeof window.refreshMobileTimeFormatDependentCards === 'function') {
                    window.refreshMobileTimeFormatDependentCards();
                }
            });
        });
    }

    if (startupLocationOptionsWrap) {
        startupLocationOptionsWrap.querySelectorAll('.m-settings-pill').forEach(btn => {
            on(btn, 'click', () => {
                const mode = btn.dataset.startupLocation;
                try { localStorage.setItem('skycast_startup_location_mode', mode); } catch (e) { }
                refreshStartupLocationActiveState();
            });
        });
    }
}

// Środek mapy wyszukiwania = aktualnie wybrana lokalizacja (jeśli znana), inaczej środek Polski.
function getMobileMapStart() {
    const lat = Number(window.LAT);
    const lon = Number(window.LON);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
        return { center: [lat, lon], zoom: 9 };
    }
    return { center: [52.11, 19.42], zoom: 6 };
}

function initMobileSearchMap() {
    if (mobileMapInstance) {
        mobileMapInstance.invalidateSize();
        const start = getMobileMapStart();
        mobileMapInstance.setView(start.center, start.zoom);
        return;
    }

    const mapContainer = document.getElementById('m-mobile-map');
    if (!mapContainer) return;

    const mapStart = getMobileMapStart();
    mobileMapInstance = L.map('m-mobile-map', {
        center: mapStart.center,
        zoom: mapStart.zoom,
        zoomControl: false,
        attributionControl: false
    });

    const isLight = document.body.classList.contains('light-theme');
    createMobileBaseLayer(isLight).addTo(mobileMapInstance);

    mobileMapInstance.on('click', async (e) => {
        const popup = document.getElementById('m-map-popup');
        if (popup && !popup.classList.contains('hidden')) {
            if (popupTween) popupTween.kill();
            gsap.to(popup, { y: 20, autoAlpha: 0, duration: 0.15 });
        }

        const { lat, lng } = e.latlng;

        try {
            const response = await fetchWithNotice(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=10`);
            const data = await response.json();
            const cityName = data.address.city || data.address.town || data.address.village || "Wybrany punkt";
            const weatherRes = await fetchWithNotice(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true`);
            const weatherData = await weatherRes.json();

            if (weatherData && weatherData.current_weather) {
                showMobileMapPopup(cityName, weatherData.current_weather.temperature, weatherData.current_weather.weathercode);
            }
        } catch (err) {
            console.error("Błąd pobierania danych punktu na mapie mobilnej:", err);
        }
    });
    setTimeout(() => {
        if (mobileMapInstance) {
            mobileMapInstance.invalidateSize();
        }
    }, 100);
}

function showMobileMapPopup(cityName, temp, weatherCode) {
    const popup = document.getElementById('m-map-popup');
    const nameEl = document.getElementById('m-popup-city-name');
    const tempEl = document.getElementById('m-popup-temp');
    const descEl = document.getElementById('m-popup-weather-desc');
    const detailsBtn = document.getElementById('m-popup-btn-details');
    const addBtn = document.getElementById('m-popup-btn-add');

    if (!popup || !nameEl || !tempEl) return;

    nameEl.innerText = cityName;
    tempEl.innerText = `${Math.round(temp)}°C`;

    if (typeof window.getWeatherDescription === 'function') {
        descEl.innerText = window.getWeatherDescription(weatherCode);
    } else {
        descEl.innerText = `Weather code: ${weatherCode}`;
    }

    if (detailsBtn) detailsBtn.setAttribute('data-city', cityName);
    if (addBtn) addBtn.setAttribute('data-city', cityName);

    const iconContainer = document.getElementById('m-popup-lottie-icon');
    if (iconContainer) {
        iconContainer.innerHTML = `<i class="ph ph-sun text-3xl text-amber-400"></i>`;
    }

    if (popupTween) popupTween.kill();
    popup.classList.remove('hidden');

    gsap.set(popup, { y: 50, autoAlpha: 0 });

    popupTween = gsap.to(popup, {
        y: 0,
        autoAlpha: 1,
        duration: 0.4,
        ease: "back.out(1.2)"
    });
}

export async function renderMobileHourlyCard(fetchHourlyData, mapWMOToIcon, weatherIcons, convertTemp) {
    const card = document.getElementById('m-hourly-strip');
    if (!card || typeof fetchHourlyData !== 'function') return;

    const data = await fetchHourlyData();
    if (!data || !data.hourly) return;

    const hourlyData = data.hourly;
    const dailyData = data.daily;

    const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
    const cityHour = new Date(cityTimeStr).getHours();
    let startIndex = hourlyData.time.findIndex(t => new Date(t).getHours() === cityHour);
    if (startIndex === -1) startIndex = 0;

    const HOURS_VISIBLE = 24;
    const COLUMN_WIDTH = 62;

    const subset = {
        time: hourlyData.time.slice(startIndex, startIndex + HOURS_VISIBLE),
        temp: hourlyData.temperature_2m.slice(startIndex, startIndex + HOURS_VISIBLE),
        code: hourlyData.weather_code.slice(startIndex, startIndex + HOURS_VISIBLE),
        isDay: hourlyData.is_day.slice(startIndex, startIndex + HOURS_VISIBLE),
        rainChance: hourlyData.precipitation_probability
            ? hourlyData.precipitation_probability.slice(startIndex, startIndex + HOURS_VISIBLE)
            : new Array(HOURS_VISIBLE).fill(0)
    };
    if (subset.temp.length === 0) return;

    const sunEvents = [
        { hour: new Date(dailyData.sunrise[0]).getHours(), type: 'Sunrise' },
        { hour: new Date(dailyData.sunset[0]).getHours(), type: 'Sunset' }
    ];

    const headlineEl = card.querySelector('#m-hourly-headline');
    if (headlineEl) {
        const window24 = hourlyData.temperature_2m.slice(startIndex, startIndex + 24);
        const dayMax = Math.round(Math.max(...window24));
        const dayMin = Math.round(Math.min(...window24));
        const desc = typeof window.getWeatherDescription === 'function'
            ? window.getWeatherDescription(subset.code[0])
            : '';
        headlineEl.innerText = `${desc}. High ${dayMax}°C, Low ${dayMin}°C`;
    }

    const totalWidth = subset.time.length * COLUMN_WIDTH;

    const inner = document.getElementById('m-hourly-inner');
    if (inner) inner.style.width = `${totalWidth}px`;

    const track = document.getElementById('m-hourly-track');
    if (track) {
        track.classList.remove('hidden');

        track.innerHTML = subset.time.map((time, i) => {
            const date = new Date(time);
            const h = date.getHours();
            const iconKey = typeof mapWMOToIcon === 'function' ? mapWMOToIcon(subset.code[i], subset.isDay[i]) : '';
            const lottieSrc = (weatherIcons && iconKey) ? weatherIcons[iconKey] : '';
            const event = sunEvents.find(e => e.hour === h);

            let timeLabel = i === 0 ? 'Teraz' : `${h}:00`;
            if (event) timeLabel = event.type === 'Sunrise' ? 'Wschód' : 'Zachód';

            const tempDisplay = typeof convertTemp === 'function' ? convertTemp(subset.temp[i]) : Math.round(subset.temp[i]);

            return `
                <div class="m-hourly-item" style="width:${COLUMN_WIDTH}px;">
                    <span class="m-hourly-time">${timeLabel}</span>
                    <div class="m-hourly-icon">
                        <dotlottie-wc src="${lottieSrc}" autoplay loop style="width:100%;height:100%;"></dotlottie-wc>
                    </div>
                    <span class="m-hourly-temp">${tempDisplay}°</span>
                </div>
            `;
        }).join('');
    }

    const svg = document.getElementById('m-hourly-graph');
    if (svg) {
        svg.classList.remove('hidden');

        const height = 46, padY = 8;
        const temps = subset.temp;
        const min = Math.min(...temps);
        const max = Math.max(...temps);
        const range = (max - min) || 1;

        const points = temps.map((t, i) => ({
            x: i * COLUMN_WIDTH + COLUMN_WIDTH / 2,
            y: height - padY - ((t - min) / range) * (height - padY * 2)
        }));

        let pathD = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
        for (let i = 0; i < points.length - 1; i++) {
            const cpX = (points[i].x + points[i + 1].x) / 2;
            pathD += ` C ${cpX.toFixed(1)} ${points[i].y.toFixed(1)}, ${cpX.toFixed(1)} ${points[i + 1].y.toFixed(1)}, ${points[i + 1].x.toFixed(1)} ${points[i + 1].y.toFixed(1)}`;
        }
        const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`;
        const dots = points.map(p => `<circle class="m-graph-dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.5"></circle>`).join('');

        svg.setAttribute('viewBox', `0 0 ${totalWidth} ${height}`);
        svg.setAttribute('width', totalWidth);
        svg.innerHTML = `
            <defs>
                <linearGradient id="m-graph-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#ff8a3d" stop-opacity="0.35"></stop>
                    <stop offset="100%" stop-color="#ff8a3d" stop-opacity="0"></stop>
                </linearGradient>
            </defs>
            <path d="${areaD}" fill="url(#m-graph-fill)" stroke="none"></path>
            <polyline class="m-graph-line" points="${points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"></polyline>
            ${dots}
        `;
    }

    const precipRow = document.getElementById('m-hourly-precip');
    if (precipRow) {
        precipRow.classList.remove('hidden');
        precipRow.innerHTML = subset.rainChance.map(p => `
            <div class="m-hourly-precip-item" style="width:${COLUMN_WIDTH}px;">
                <i class="ph-fill ph-drop"></i>
                <span>${Math.round(p ?? 0)}%</span>
            </div>
        `).join('');
    }

    const scrollWrap = document.getElementById('m-hourly-scroll');
    if (scrollWrap) scrollWrap.scrollLeft = 0;
}

export async function renderMobileDailyList(fetchDailySummaryFn, mapWMOToIcon, weatherIcons, convertTemp) {
    const container = document.getElementById('m-daily-items');
    if (!container || typeof fetchDailySummaryFn !== 'function') return;

    const days = await fetchDailySummaryFn();
    if (!Array.isArray(days) || days.length === 0) return;

    container.innerHTML = days.map((d, i) => {
        const isYesterday = i === 0;
        const isToday = i === 1;
        const label = isYesterday ? 'Yesterday' : (isToday ? 'Today' : d.day);

        const maxDisplay = typeof convertTemp === 'function' ? convertTemp(d.maxC) : Math.round(d.maxC);
        const minDisplay = typeof convertTemp === 'function' ? convertTemp(d.minC) : Math.round(d.minC);

        if (isYesterday) {
            return `
                <div class="m-daily-row m-daily-row--muted">
                    <span class="m-daily-day">${label}</span>
                    <div class="m-daily-range">
                        <span class="m-daily-max">${maxDisplay}°</span>
                        <span class="m-daily-min">${minDisplay}°</span>
                    </div>
                </div>
            `;
        }

        const dayIconKey = typeof mapWMOToIcon === 'function' ? mapWMOToIcon(d.wmoCode, 1) : '';
        const nightIconKey = typeof mapWMOToIcon === 'function' ? mapWMOToIcon(d.wmoCode, 0) : '';
        const dayIconSrc = (weatherIcons && dayIconKey) ? weatherIcons[dayIconKey] : '';
        const nightIconSrc = (weatherIcons && nightIconKey) ? weatherIcons[nightIconKey] : '';

        return `
            <div class="m-daily-row">
                <span class="m-daily-day">${label}</span>
                <span class="m-daily-humidity"><i class="ph-fill ph-drop"></i>${d.humidity}%</span>
                <div class="m-daily-icons">
                    <dotlottie-wc src="${dayIconSrc}" autoplay loop class="m-daily-icon-single"></dotlottie-wc>
                    <dotlottie-wc src="${nightIconSrc}" autoplay loop class="m-daily-icon-single"></dotlottie-wc>
                </div>
                <div class="m-daily-range">
                    <span class="m-daily-max">${maxDisplay}°</span>
                    <span class="m-daily-min">${minDisplay}°</span>
                </div>
            </div>
        `;
    }).join('');
}

let dotsHasEntranceAnimated = false;
let dotsObserverActive = false;
const pendingDots = { els: null };
let navDotsHasEntranceAnimated = false;

function setupDotsEntranceObserver() {
    if (dotsHasEntranceAnimated || dotsObserverActive) return;

    const card = document.getElementById('m-alert-card');
    if (!card) {
        dotsHasEntranceAnimated = true;
        playDotsEntrance();
        return;
    }
    dotsObserverActive = true;

    const candidates = [
        { name: 'window', el: window, getPos: () => window.scrollY },
        { name: 'documentElement', el: document.documentElement, getPos: () => document.documentElement.scrollTop },
        { name: 'body', el: document.body, getPos: () => document.body.scrollTop },
        { name: 'm-content', el: document.getElementById('m-content'), getPos: () => document.getElementById('m-content')?.scrollTop || 0 }
    ].filter(c => c.el);

    const baselines = candidates.map(c => c.getPos());
    const MIN_SCROLL_DELTA = 15;
    let ticking = false;

    const cleanup = () => {
        candidates.forEach(c => c.el.removeEventListener('scroll', onScroll));
        dotsObserverActive = false;
    };

    const checkVisibility = () => {
        ticking = false;
        if (dotsHasEntranceAnimated) return;

        const currentPositions = candidates.map(c => c.getPos());
        const deltas = currentPositions.map((pos, i) => Math.abs(pos - baselines[i]));
        const scrolledEnough = Math.max(...deltas, 0) >= MIN_SCROLL_DELTA;

        const rect = card.getBoundingClientRect();
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        const isVisible = rect.top < viewportHeight && rect.bottom > 0;

        if (scrolledEnough && isVisible) {
            dotsHasEntranceAnimated = true;
            playDotsEntrance();
            cleanup();
        }
    };

    const onScroll = () => {
        if (!ticking) {
            ticking = true;
            requestAnimationFrame(checkVisibility);
        }
    };

    candidates.forEach(c => c.el.addEventListener('scroll', onScroll, { passive: true }));
    checkVisibility();
}

function playDotsEntrance() {
    if (pendingDots.els && pendingDots.els.length > 0 && typeof gsap !== 'undefined') {
        gsap.fromTo(pendingDots.els,
            { y: -14, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.5, ease: "back.out(1.7)", stagger: 0.18 }
        );
    }
}

export function playNavDotsEntrance() {
    console.log('[Nav Dots Entrance] Wywołano playNavDotsEntrance. animated=', navDotsHasEntranceAnimated);
    if (navDotsHasEntranceAnimated) return;
    navDotsHasEntranceAnimated = true;

    const dotEls = Array.from(document.querySelectorAll('#m-hub-dots span'));
    console.log('[Nav Dots Entrance] Znaleziono kropek:', dotEls.length, '- gsap dostępny:', typeof gsap !== 'undefined');
    if (!dotEls.length || typeof gsap === 'undefined') return;

    const targetOpacities = dotEls.map(el => getComputedStyle(el).opacity);
    console.log('[Nav Dots Entrance] Docelowe opacity kropek:', targetOpacities);

    gsap.fromTo(dotEls,
        { y: -14, opacity: 0 },
        {
            y: 0,
            opacity: (i) => targetOpacities[i],
            duration: 0.5,
            ease: "back.out(1.7)",
            stagger: 0.18,
            onStart: () => console.log('[Nav Dots Entrance] Tween wystartował.'),
            onComplete: () => console.log('[Nav Dots Entrance] Tween zakończony - finalne opacity:', dotEls.map(el => getComputedStyle(el).opacity))
        }
    );
}

function updateAlertDots(total, activeIndex, onDotClick) {
    const dotsContainer = document.getElementById('m-alert-dots');
    if (!dotsContainer) return;

    dotsContainer.innerHTML = '';
    const dotEls = [];
    for (let i = 0; i < total; i++) {
        const dot = document.createElement('span');
        if (i === activeIndex) dot.classList.add('active');
        if (typeof onDotClick === 'function') {
            dot.addEventListener('click', () => onDotClick(i));
        }
        dotsContainer.appendChild(dot);
        dotEls.push(dot);
    }

    if (dotEls.length === 0) return;

    if (!dotsHasEntranceAnimated) {
        if (typeof gsap !== 'undefined') {
            gsap.set(dotEls, { y: -14, opacity: 0 });
        }
        pendingDots.els = dotEls;
        setupDotsEntranceObserver();
    } else {
        if (typeof gsap !== 'undefined') {
            gsap.set(dotEls, { y: 0, opacity: 1 });
        } else {
            dotEls.forEach(el => { el.style.opacity = '1'; el.style.transform = 'none'; });
        }
    }
}

function renderAlertSlideMarkup(slide) {
    return `
        <div class="m-alert-slide">
            <div class="m-alert-top">
                <i class="ph ${slide.icon || 'ph-thermometer-simple'}"></i>
                <span>${slide.label}</span>
            </div>
            <div class="m-alert-body">
                <p class="m-alert-text">${slide.text}</p>
                <div class="m-alert-value">
                    <span class="m-alert-temp">${slide.value}</span>
                    <span class="m-alert-caption">${slide.caption}</span>
                </div>
            </div>
        </div>
    `;
}

let activityDotsHasEntranceAnimated = false;
let activityDotsObserverActive = false;
const pendingActivityDots = { els: null };

function setupActivityDotsEntranceObserver() {
    if (activityDotsHasEntranceAnimated || activityDotsObserverActive) return;

    const card = document.getElementById('m-activity-card');
    if (!card) {
        activityDotsHasEntranceAnimated = true;
        playActivityDotsEntrance();
        return;
    }
    activityDotsObserverActive = true;

    const candidates = [
        { name: 'window', el: window, getPos: () => window.scrollY },
        { name: 'documentElement', el: document.documentElement, getPos: () => document.documentElement.scrollTop },
        { name: 'body', el: document.body, getPos: () => document.body.scrollTop },
        { name: 'm-content', el: document.getElementById('m-content'), getPos: () => document.getElementById('m-content')?.scrollTop || 0 }
    ].filter(c => c.el);

    const baselines = candidates.map(c => c.getPos());
    const MIN_SCROLL_DELTA = 15;
    let ticking = false;

    const cleanup = () => {
        candidates.forEach(c => c.el.removeEventListener('scroll', onScroll));
        activityDotsObserverActive = false;
    };

    const checkVisibility = () => {
        ticking = false;
        if (activityDotsHasEntranceAnimated) return;

        const currentPositions = candidates.map(c => c.getPos());
        const deltas = currentPositions.map((pos, i) => Math.abs(pos - baselines[i]));
        const scrolledEnough = Math.max(...deltas, 0) >= MIN_SCROLL_DELTA;

        const rect = card.getBoundingClientRect();
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        const isVisible = rect.top < viewportHeight * 0.82 && rect.bottom > 0;

        if (scrolledEnough && isVisible) {
            activityDotsHasEntranceAnimated = true;
            cleanup();
            setTimeout(playActivityDotsEntrance, 220);
        }
    };

    const onScroll = () => {
        if (!ticking) {
            ticking = true;
            requestAnimationFrame(checkVisibility);
        }
    };

    candidates.forEach(c => c.el.addEventListener('scroll', onScroll, { passive: true }));
    checkVisibility();
}

function playActivityDotsEntrance() {
    if (pendingActivityDots.els && pendingActivityDots.els.length > 0 && typeof gsap !== 'undefined') {
        gsap.fromTo(pendingActivityDots.els,
            { y: -14, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.5, ease: "back.out(1.7)", stagger: 0.18 }
        );
    }
}

function updateActivityDots(total, activeIndex, onDotClick) {
    const dotsContainer = document.getElementById('m-activity-dots');
    if (!dotsContainer) return;

    dotsContainer.innerHTML = '';
    const dotEls = [];
    for (let i = 0; i < total; i++) {
        const dot = document.createElement('span');
        if (i === activeIndex) dot.classList.add('active');
        if (typeof onDotClick === 'function') {
            dot.addEventListener('click', () => onDotClick(i));
        }
        dotsContainer.appendChild(dot);
        dotEls.push(dot);
    }

    if (dotEls.length === 0) return;

    if (!activityDotsHasEntranceAnimated) {
        if (typeof gsap !== 'undefined') {
            gsap.set(dotEls, { y: -14, opacity: 0 });
        }
        pendingActivityDots.els = dotEls;
        setupActivityDotsEntranceObserver();
    } else {
        if (typeof gsap !== 'undefined') {
            gsap.set(dotEls, { y: 0, opacity: 1 });
        } else {
            dotEls.forEach(el => { el.style.opacity = '1'; el.style.transform = 'none'; });
        }
    }
}

const ACTIVITY_DEFS = [
    { id: 'running', title: 'Running', icon: 'ph-person-simple-run', idealMin: 5, idealMax: 25, rainWeight: 1 },
    { id: 'cycling', title: 'Cycling', icon: 'ph-bicycle', idealMin: 8, idealMax: 28, rainWeight: 1.2 },
    { id: 'gardening', title: 'Gardening', icon: 'ph-plant', idealMin: 10, idealMax: 30, rainWeight: 0.8 }
];

const ACTIVITY_RATING_META = {
    excellent: { label: 'Excellent', emoji: '🤩', iconFile: 'assets/images/grin.webp' },
    good: { label: 'Good', emoji: '🙂', iconFile: 'assets/images/slighty-happy.webp' },
    fair: { label: 'Fair', emoji: '😐', iconFile: 'assets/images/neutral-face.webp' },
    poor: { label: 'Poor', emoji: '🙁', iconFile: 'assets/images/scrunched-mouth.webp' },
    bad: { label: 'Bad', emoji: '😖', iconFile: 'assets/images/conceerned.webp' }
};
const ACTIVITY_DESCRIPTIONS = {
    poor: 'Adverse weather is occurring or expected. Stay safe.',
    fair: 'Conditions are so-so - check the forecast before heading out.',
    good: 'Conditions look great - a good time to be outside.'
};

const ACTIVITY_RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99]);
const ACTIVITY_STORM_CODES = new Set([95, 96, 99]);

function scoreActivityHour(def, temp, code, rainChance) {
    let score = 2;

    if (ACTIVITY_STORM_CODES.has(code)) score -= 2;
    else if (ACTIVITY_RAIN_CODES.has(code)) score -= 1;

    if (rainChance >= 60) score -= Math.round(1 * def.rainWeight);
    else if (rainChance >= 30 && def.rainWeight > 1) score -= 1;

    if (temp < def.idealMin - 5 || temp > def.idealMax + 5) score -= 2;
    else if (temp < def.idealMin || temp > def.idealMax) score -= 1;

    score = Math.max(0, Math.min(2, score));
    return score === 2 ? 'good' : score === 1 ? 'fair' : 'poor';
}

function overallActivityRating(hourRatings) {
    if (hourRatings.includes('poor')) return 'poor';
    if (hourRatings.includes('fair')) return 'fair';
    return 'good';
}

function buildMobileActivitySlides(hourlyData, startIndex) {
    const HOURS_AHEAD = 3;
    const times = hourlyData.time.slice(startIndex, startIndex + HOURS_AHEAD);
    const temps = hourlyData.temperature_2m.slice(startIndex, startIndex + HOURS_AHEAD);
    const codes = hourlyData.weather_code.slice(startIndex, startIndex + HOURS_AHEAD);
    const rain = hourlyData.precipitation_probability
        ? hourlyData.precipitation_probability.slice(startIndex, startIndex + HOURS_AHEAD)
        : new Array(HOURS_AHEAD).fill(0);

    if (times.length === 0) return [];

    return ACTIVITY_DEFS.map(def => {
        const hours = times.map((t, i) => ({
            time: formatMobileHour(new Date(t)),
            rating: scoreActivityHour(def, temps[i], codes[i], rain[i] || 0)
        }));

        const rating = overallActivityRating(hours.map(h => h.rating));

        return {
            id: def.id,
            icon: def.icon,
            title: def.title,
            rating,
            description: ACTIVITY_DESCRIPTIONS[rating],
            hours
        };
    });
}

function renderActivitySlideMarkup(slide) {
    return `
        <div class="m-activity-slide">
            <div class="m-activity-top">
                <i class="ph-fill ${slide.icon}"></i>
                <span>${slide.title}</span>
            </div>
            <div class="m-activity-body">
                <div class="m-activity-icon-wrap">
                    <i class="ph-fill ${slide.icon} m-activity-big-icon"></i>
                </div>
                <div class="m-activity-hours">
                    ${slide.hours.map(h => `
                        <div class="m-activity-hour">
                            <span class="m-activity-hour-time">${h.time}</span>
                            <span class="m-activity-hour-face m-activity-hour-face--${h.rating}">
                                <img class="m-activity-hour-face-icon" src="${ACTIVITY_RATING_META[h.rating].iconFile}" alt="${ACTIVITY_RATING_META[h.rating].label}" data-sc-fallback="${ACTIVITY_RATING_META[h.rating].emoji}">
                            </span>
                            <span class="m-activity-hour-label">${ACTIVITY_RATING_META[h.rating].label}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
            <span class="m-activity-rating m-activity-rating--${slide.rating}">${ACTIVITY_RATING_META[slide.rating].label}</span>
            <p class="m-activity-desc">${slide.description}</p>
        </div>
    `;
}

export async function renderMobileActivityCard(fetchHourlyData) {
    const card = document.getElementById('m-activity-card');
    if (!card || typeof fetchHourlyData !== 'function') return;

    const data = await fetchHourlyData();
    if (!data || !data.hourly) return;

    const hourlyData = data.hourly;
    const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
    const cityHour = new Date(cityTimeStr).getHours();
    let startIndex = hourlyData.time.findIndex(t => new Date(t).getHours() === cityHour);
    if (startIndex === -1) startIndex = 0;

    const slides = buildMobileActivitySlides(hourlyData, startIndex);
    renderMobileActivityCarousel(slides);
}

export function renderMobileActivityCarousel(slides) {
    const track = document.getElementById('m-activity-track');
    if (!track || !Array.isArray(slides) || slides.length === 0) return;

    if (track._skycastCleanup) {
        track._skycastCleanup();
        track._skycastCleanup = null;
    }

    const MAX_SLIDES = 5;
    const real = slides.slice(0, MAX_SLIDES);
    const N = real.length;

    if (N <= 1) {
        track.innerHTML = `<div class="m-activity-reel">${real.map(renderActivitySlideMarkup).join('')}</div>`;
        updateActivityDots(N, 0);
        return;
    }

    const extended = [real[N - 1], ...real, real[0]];
    track.innerHTML = `<div id="m-activity-reel" class="m-activity-reel">${extended.map(renderActivitySlideMarkup).join('')}</div>`;

    const reel = document.getElementById('m-activity-reel');
    const slideEls = Array.from(reel.children);
    const GAP = 0; // brak odstępu: slajd ma szerokość zwykłego kafelka (krok = szerokość slajdu)
    const TRACK_PADDING = 0; // track bez paddingu: slajd = pełna szerokość sekcji (jak pozostałe kafelki)

    let boxWidth = Math.max((track.clientWidth || 1) - TRACK_PADDING, 0);
    let slideWidth = boxWidth + GAP; // krok przesunięcia karuzeli = szerokość slajdu + odstęp do następnego
    const applySizing = () => {
        boxWidth = Math.max((track.clientWidth || 1) - TRACK_PADDING, 0);
        slideWidth = boxWidth + GAP;
        slideEls.forEach(el => {
            el.style.width = `${boxWidth}px`;
        });
        reel.style.width = `${slideWidth * extended.length - GAP}px`;
    };
    applySizing();

    const updateSlideVisuals = (currentX) => {
        const rawIndex = -currentX / slideWidth;
        slideEls.forEach((el, i) => {
            const delta = Math.min(Math.abs(i - rawIndex), 1);

            gsap.set(el, {
                scale: 1 - delta * 0.06,
                opacity: 1 - delta * 0.35
            });

        });
    };

    let currentIndex = 1;
    let dragStartX = 0;
    let dragBaseX = 0;
    let dragDeltaX = 0;
    let isDragging = false;
    let activePointerId = null;

    const xForIndex = (index) => -index * slideWidth;
    const setPositionInstant = (index) => {
        gsap.set(reel, { x: xForIndex(index) });
        updateSlideVisuals(xForIndex(index));
    };
    const realIndexFromExtended = (extIndex) => ((extIndex - 1) % N + N) % N;
    // Natychmiastowe przełączenie aktywnej kropki (sama zmiana klasy, bez przebudowy DOM i bez czekania na animację).
    const syncDots = () => {
        const dotsContainer = document.getElementById('m-activity-dots');
        if (!dotsContainer) return;
        const active = realIndexFromExtended(currentIndex);
        Array.from(dotsContainer.children).forEach((d, di) => d.classList.toggle('active', di === active));
    };

    const goTo = (extIndex) => {
        currentIndex = extIndex;
        // Kropki zmieniamy od razu (w momencie decyzji o przejściu), a nie dopiero po
        // zakończeniu animacji - inaczej reakcja jest opóźniona o cały czas tweena (500 ms).
        syncDots();
        gsap.to(reel, {
            x: xForIndex(currentIndex),
            duration: 0.5,
            ease: "expo.out",
            onUpdate: function () {
                updateSlideVisuals(gsap.getProperty(reel, "x"));
            },
            onComplete: () => {
                // Tylko "teleport" z klonu na prawdziwy slajd (zapętlenie); kropki są już aktualne.
                if (currentIndex >= N + 1) {
                    currentIndex = 1;
                    setPositionInstant(currentIndex);
                } else if (currentIndex <= 0) {
                    currentIndex = N;
                    setPositionInstant(currentIndex);
                }
            }
        });
    };

    updateActivityDots(N, 0, (i) => goTo(i + 1));
    setPositionInstant(currentIndex);

    // Delikatne "wjechanie" karuzeli przy pierwszym renderze, zamiast statycznego pojawienia się.
    gsap.fromTo(reel,
        { opacity: 0, y: 10, filter: "blur(6px)" },
        { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.45, ease: "power2.out", clearProps: "filter" }
    );

    const onPointerDown = (e) => {
        if (activePointerId !== null) return;
        activePointerId = e.pointerId;
        isDragging = true;
        gsap.killTweensOf(reel);
        dragStartX = e.clientX;
        dragBaseX = xForIndex(currentIndex);
        try { track.setPointerCapture(activePointerId); } catch (err) { /* no-op */ }
    };

    const onPointerMove = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        dragDeltaX = e.clientX - dragStartX;
        const x = dragBaseX + dragDeltaX;
        gsap.set(reel, { x });
        updateSlideVisuals(x);
    };

    const onPointerUp = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        isDragging = false;
        activePointerId = null;

        const threshold = slideWidth * 0.18;
        let target = currentIndex;
        if (dragDeltaX <= -threshold) target = currentIndex + 1;
        else if (dragDeltaX >= threshold) target = currentIndex - 1;

        dragDeltaX = 0;
        goTo(target);
    };

    const onResize = () => {
        applySizing();
        setPositionInstant(currentIndex);
    };

    track.addEventListener('pointerdown', onPointerDown);
    track.addEventListener('pointermove', onPointerMove);
    track.addEventListener('pointerup', onPointerUp);
    track.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', onResize, { passive: true });

    track._skycastCleanup = () => {
        gsap.killTweensOf(reel);
        gsap.killTweensOf(slideEls);
        track.removeEventListener('pointerdown', onPointerDown);
        track.removeEventListener('pointermove', onPointerMove);
        track.removeEventListener('pointerup', onPointerUp);
        track.removeEventListener('pointercancel', onPointerUp);
        window.removeEventListener('resize', onResize);
    };
}

function findCurrentCityIndex(list) {
    const lat = window.LAT, lon = window.LON;
    if (lat === undefined || lon === undefined) return -1;
    return list.findIndex(c => Math.abs(c.lat - lat) < 0.05 && Math.abs(c.lng - lon) < 0.05);
}

function switchToSavedCity(city) {
    if (!city) return;
    document.dispatchEvent(new CustomEvent('skycast:mobile-switch-city', {
        detail: { city: city.name, save: false, lat: city.lat, lon: city.lng }
    }));
}

function setupSwipeCitySwitch() {
    const panel = document.getElementById('m-panel-weather');
    const heroLayout = panel ? panel.querySelector('.m-hero-layout') : null;
    if (!panel || !heroLayout) return;

    const stripEntranceAnimation = () => {
        panel.classList.remove('animate-oneui-fade');
    };
    panel.addEventListener('animationend', stripEntranceAnimation, { once: true });
    setTimeout(stripEntranceAnimation, 800);

    let ghost = document.getElementById('m-swipe-ghost');
    if (!ghost) {
        ghost = document.createElement('div');
        ghost.id = 'm-swipe-ghost';
        ghost.className = 'm-panel m-swipe-ghost';
        heroLayout.parentElement.insertBefore(ghost, heroLayout);
    }

    let startX = 0, startY = 0;
    let currentX = 0;
    let isDragging = false;
    let direction = null;
    let activePointerId = null;
    let targetCityForGhost = null;
    const DIRECTION_LOCK_THRESHOLD = 6;
    const SWITCH_THRESHOLD = 40;

    const resetGhost = () => {
        ghost.style.display = 'none';
        ghost.innerHTML = '';
        targetCityForGhost = null;
    };

    const onPointerDown = (e) => {
        if (reorderModeActive) return;
        if (e.target.closest('#m-hourly-scroll') || e.target.closest('#m-alert-track') || e.target.closest('#m-activity-track')) return;
        if (activePointerId !== null) return;

        activePointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        currentX = 0;
        isDragging = true;
        direction = null;
    };

    const onPointerMove = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        if (reorderModeActive) {
            isDragging = false;
            activePointerId = null;
            direction = null;
            gsap.killTweensOf([panel, ghost]);
            gsap.to(panel, { x: 0, duration: 0.3, ease: 'power2.out' });
            resetGhost();
            return;
        }

        const deltaX = e.clientX - startX;
        const deltaY = e.clientY - startY;

        if (direction === null) {
            if (Math.abs(deltaX) < DIRECTION_LOCK_THRESHOLD && Math.abs(deltaY) < DIRECTION_LOCK_THRESHOLD) {
                return;
            }
            direction = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical';
            if (direction === 'horizontal') gsap.killTweensOf([panel, ghost]);
        }

        if (direction !== 'horizontal') return;

        e.preventDefault();
        currentX = deltaX;


        const list = window.savedLocations || [];
        const currentIndex = findCurrentCityIndex(list);
        const atFirstEdge = currentIndex <= 0 && deltaX > 0;
        const atLastEdge = (currentIndex === -1 || currentIndex >= list.length - 1) && deltaX < 0;
        const dampedX = (atFirstEdge || atLastEdge) ? deltaX * 0.35 : deltaX;

        gsap.set(panel, { x: dampedX });

        const wantsNext = deltaX < 0;
        const nextIndex = currentIndex === -1 ? 0 : (wantsNext ? currentIndex + 1 : currentIndex - 1);
        const nextCity = list[nextIndex] || null;

        if (nextCity && !(atFirstEdge || atLastEdge)) {
            if (targetCityForGhost !== nextCity) {
                targetCityForGhost = nextCity;
                ghost.innerHTML = buildGhostPanelMarkup(nextCity);
                ghost.style.display = 'block';
                gsap.set(ghost, { opacity: 1 });
            }
            const GHOST_TRAVEL = 320;
            const offset = wantsNext ? GHOST_TRAVEL : -GHOST_TRAVEL;
            gsap.set(ghost, { x: offset + dampedX });
        } else {
            resetGhost();
        }
    };

    const onPointerUp = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        isDragging = false;
        activePointerId = null;

        if (direction !== 'horizontal') {
            direction = null;
            resetGhost();
            return;
        }

        const list = window.savedLocations || [];
        const currentIndex = findCurrentCityIndex(list);

        let targetCity = null;
        if (currentX <= -SWITCH_THRESHOLD && list.length > 0) {
            const nextIndex = currentIndex === -1 ? 0 : Math.min(currentIndex + 1, list.length - 1);
            if (nextIndex !== currentIndex) targetCity = list[nextIndex];
        } else if (currentX >= SWITCH_THRESHOLD && list.length > 0) {
            const prevIndex = currentIndex === -1 ? 0 : Math.max(currentIndex - 1, 0);
            if (prevIndex !== currentIndex) targetCity = list[prevIndex];
        }

        const width = window.innerWidth;

        if (targetCity) {
            const exitX = currentX < 0 ? -width : width;
            gsap.to(panel, { x: exitX, opacity: 0, duration: 0.25, ease: "power2.in" });

            gsap.to(ghost, {
                x: 0, duration: 0.25, ease: "power2.out",
                onComplete: () => {
                    switchToSavedCity(targetCity);
                    gsap.set(panel, { x: 0, opacity: 1 });
                    let fallbackTimer;
                    const onSwitchComplete = () => {
                        document.removeEventListener('skycast:weather-updated', onSwitchComplete);
                        clearTimeout(fallbackTimer);
                        gsap.to(ghost, { opacity: 0, duration: 0.3, ease: "power2.out", onComplete: resetGhost });
                    };
                    document.addEventListener('skycast:update-weather', (e) => {
                        const weatherData = e.detail;
                        const wmoCode = weatherData?.current_weather?.weathercode;
                        if (wmoCode === undefined || wmoCode === null) {
                            console.warn('[SkyCast] Otrzymano puste dane pogody — pomijam automatyczny fallback motywu.');
                        }
                    });
                    fallbackTimer = setTimeout(onSwitchComplete, 3000);
                }
            });
        } else {
            gsap.to(panel, { x: 0, duration: 0.3, ease: "power3.out" });
            gsap.to(ghost, { x: currentX < 0 ? width : -width, duration: 0.3, ease: "power3.out", onComplete: resetGhost });
        }

        currentX = 0;
        direction = null;
    };

    panel.addEventListener('pointerdown', onPointerDown);
    panel.addEventListener('pointermove', onPointerMove);
    panel.addEventListener('pointerup', onPointerUp);
    panel.addEventListener('pointercancel', onPointerUp);
}

function formatRadarHourLabel(dateObj) {
    return formatMobileHour(dateObj, { withMinutes: true });
}

function analyzeUpcomingPrecipitation(hourlyData, startIndex) {
    const LOOKAHEAD = 8;
    const codes = hourlyData.weather_code.slice(startIndex, startIndex + LOOKAHEAD);
    const times = hourlyData.time.slice(startIndex, startIndex + LOOKAHEAD);

    const rainFlags = codes.map(c => RADAR_RAIN_CODES.has(c));
    if (!rainFlags.some(Boolean)) return { hasRain: false };

    let lastRainIdx = -1;
    rainFlags.forEach((flag, i) => { if (flag) lastRainIdx = i; });
    const endIdx = Math.min(lastRainIdx + 1, times.length - 1);

    return { hasRain: true, endsAt: new Date(times[endIdx]) };
}

async function fetchCountryBounds(lat, lon) {
    try {
        const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=3`);
        const data = await res.json();
        const countryCode = data && data.address && data.address.country_code;

        if (countryCode && countryBoundsCache[countryCode]) {
            return countryBoundsCache[countryCode];
        }

        const bbox = data && data.boundingbox;
        if (!bbox || bbox.length !== 4) return null;

        const bounds = [
            [parseFloat(bbox[0]), parseFloat(bbox[2])],
            [parseFloat(bbox[1]), parseFloat(bbox[3])]
        ];

        if (countryCode) countryBoundsCache[countryCode] = bounds;
        return bounds;
    } catch (err) {
        console.error('Nie udało się pobrać granic kraju z Nominatim:', err);
        return null;
    }
}

function initMobileRadarMap() {
    if (radarMapInstance) return;

    const mapContainer = document.getElementById('m-radar-map');
    if (!mapContainer || typeof L === 'undefined') return;

    radarMapInstance = L.map('m-radar-map', {
        zoomControl: false,
        attributionControl: true,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        touchZoom: false,
        boxZoom: false,
        keyboard: false,
        tap: false
    });

    createRadarBaseLayer().addTo(radarMapInstance);
}

async function refreshRadarOverlayLayer(mode) {
    if (!radarMapInstance) return;

    try {
        const res = await fetchWithNotice('https://api.rainviewer.com/public/weather-maps.json');
        const json = await res.json();
        const host = json && json.host;

        const frames = mode === 'satellite'
            ? (json && json.satellite && json.satellite.infrared) || []
            : (json && json.radar && json.radar.past) || [];
        const latest = frames[frames.length - 1];
        if (!host || !latest) return;

        const colorScheme = mode === 'satellite' ? 0 : 2;
        const tileUrl = `${host}${latest.path}/256/{z}/{x}/{y}/${colorScheme}/1_1.png`;

        if (radarOverlayLayer) {
            radarMapInstance.removeLayer(radarOverlayLayer);
        }
        radarOverlayLayer = L.tileLayer(tileUrl, {
            opacity: mode === 'satellite' ? 0.85 : 0.75,
            maxZoom: 12,
            attribution: 'RainViewer'
        }).addTo(radarMapInstance);
    } catch (err) {
        console.error('Nie udało się pobrać nakładki mapy RainViewer:', err);
    }
}

function updateRadarLocationMarker(lat, lon) {
    if (!radarMapInstance || typeof L === 'undefined') return;

    if (!radarLocationMarker) {
        radarLocationMarker = L.circleMarker([lat, lon], {
            radius: 6,
            weight: 2,
            color: '#ffffff',
            fillColor: '#3b82f6',
            fillOpacity: 1
        }).addTo(radarMapInstance);
    } else {
        radarLocationMarker.setLatLng([lat, lon]);
    }
}

export async function renderMobileRadarCard(lat, lon, fetchHourlyData) {
    const section = document.getElementById('m-radar-card');
    if (!section || typeof fetchHourlyData !== 'function') return;

    initMobileRadarMap();
    if (!radarMapInstance) return;

    updateRadarLocationMarker(lat, lon);

    const data = await fetchHourlyData();
    if (!data || !data.hourly) return;

    const hourlyData = data.hourly;
    const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
    const cityHour = new Date(cityTimeStr).getHours();
    let startIndex = hourlyData.time.findIndex(t => new Date(t).getHours() === cityHour);
    if (startIndex === -1) startIndex = 0;

    const precip = analyzeUpcomingPrecipitation(hourlyData, startIndex);
    const captionEl = document.getElementById('m-radar-caption');

    if (precip.hasRain) {
        radarMapInstance.setView([lat, lon], 7);
        if (captionEl) captionEl.textContent = `Rain ending around ${formatRadarHourLabel(precip.endsAt)}`;
        await refreshRadarOverlayLayer('precip');
    } else {
        const countryBounds = await fetchCountryBounds(lat, lon);
        if (countryBounds) {
            radarMapInstance.fitBounds(countryBounds);
        } else {
            radarMapInstance.setView([lat, lon], 5);
        }
        if (captionEl) captionEl.textContent = 'Clear skies nearby - no rain expected soon';
        await refreshRadarOverlayLayer('satellite');
    }

    setTimeout(() => {
        if (radarMapInstance) radarMapInstance.invalidateSize();
    }, 100);
}

const AQI_CATEGORIES = [
    { max: 50, label: 'Good', color: '#22c55e' },
    { max: 100, label: 'Moderate', color: '#eab308' },
    { max: 150, label: 'Unhealthy for Sensitive Groups', color: '#f97316' },
    { max: 200, label: 'Unhealthy', color: '#ef4444' },
    { max: 300, label: 'Very Unhealthy', color: '#a855f7' },
    { max: Infinity, label: 'Hazardous', color: '#7f1d1d' }
];

function classifyAqi(value) {
    return AQI_CATEGORIES.find(c => value <= c.max) || AQI_CATEGORIES[AQI_CATEGORIES.length - 1];
}

const POLLEN_THRESHOLDS = {
    tree: [1, 15, 90],
    grass: [1, 5, 20],
    ragweed: [1, 10, 50]
};

const POLLEN_LEVEL_COLOR = {
    None: 'rgba(255, 255, 255, 0.35)',
    Low: '#86efac',
    Moderate: '#fbbf24',
    High: '#f43f5e'
};

function classifyPollen(value, type) {
    if (value === null || value === undefined || isNaN(value)) return null;
    const [lowMax, modMax, highMin] = POLLEN_THRESHOLDS[type];
    if (value < lowMax) return 'None';
    if (value < modMax) return 'Low';
    if (value < highMin) return 'Moderate';
    return 'High';
}

export async function renderMobileAirQualityCards(lat, lon) {
    const aqiSection = document.getElementById('m-aqi-card');
    const pollenSection = document.getElementById('m-pollen-card');
    if (!aqiSection && !pollenSection) return;

    try {
        const res = await fetchWithNotice(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen`);
        const data = await res.json();
        const current = data && data.current;
        if (!current) return;

        if (aqiSection && typeof current.us_aqi === 'number') {
            const cat = classifyAqi(current.us_aqi);
            const valueEl = document.getElementById('m-aqi-value');
            const fillEl = document.getElementById('m-aqi-bar-fill');
            if (valueEl) valueEl.textContent = `${cat.label}(${Math.round(current.us_aqi)})`;
            if (fillEl) {
                fillEl.style.width = `${Math.min(current.us_aqi / 300, 1) * 100}%`;
                fillEl.style.backgroundColor = cat.color;
            }
        }

        if (pollenSection) {
            const treeVal = Math.max(current.alder_pollen || 0, current.birch_pollen || 0, current.olive_pollen || 0);
            const grassVal = current.grass_pollen || 0;
            const ragweedVal = Math.max(current.ragweed_pollen || 0, current.mugwort_pollen || 0);

            const items = [
                { label: 'Tree', level: classifyPollen(treeVal, 'tree') },
                { label: 'Grass', level: classifyPollen(grassVal, 'grass') },
                { label: 'Ragweed', level: classifyPollen(ragweedVal, 'ragweed') }
            ];

            const itemsEl = document.getElementById('m-pollen-items');
            if (itemsEl) {
                itemsEl.innerHTML = items.map(item => `
                    <div class="m-pollen-item">
                        <i class="ph-fill ph-leaf m-pollen-icon" style="color:${POLLEN_LEVEL_COLOR[item.level] || POLLEN_LEVEL_COLOR.None}"></i>
                        <span class="m-pollen-label">${item.label}</span>
                        <span class="m-pollen-value">${item.level || 'N/A'}</span>
                    </div>
                `).join('');
            }
        }
    } catch (err) {
        console.error('Nie udało się pobrać danych AQI/pyłków z Open-Meteo:', err);
    }
}

function classifyUvIndex(value) {
    if (value >= 11) return 'Extreme';
    if (value >= 8) return 'Very High';
    if (value >= 6) return 'High';
    if (value >= 3) return 'Moderate';
    return 'Low';
}

function classifyHumidityLevel(value) {
    if (value < 30) return 'Low humidity';
    if (value < 60) return 'Comfortable humidity';
    if (value < 80) return 'Noticeable humidity';
    return 'High humidity';
}

function classifyWindDesc(speedKmh) {
    if (speedKmh < 5) return 'Calm conditions';
    if (speedKmh < 15) return 'There is a light breeze';
    if (speedKmh < 30) return 'Breezy conditions';
    if (speedKmh < 50) return 'Windy conditions';
    return 'Strong winds';
}

function classifyDewPointDesc(dewC) {
    if (dewC < 10) return 'Dry air';
    if (dewC < 13) return 'Comfortable humidity';
    if (dewC < 16) return 'Noticeable humidity';
    if (dewC < 18) return 'Humid conditions';
    if (dewC < 21) return 'Very humid';
    return 'Oppressive humidity';
}

function classifyPressureDesc(deltaHpa) {
    if (deltaHpa <= -1.5) return 'Currently falling rapidly';
    if (deltaHpa <= -0.5) return 'Currently falling';
    if (deltaHpa >= 1.5) return 'Currently rising rapidly';
    if (deltaHpa >= 0.5) return 'Currently rising';
    return 'Currently steady';
}

function classifyVisibilityDesc(km) {
    if (km >= 10) return 'Unlimited visibility';
    if (km >= 5) return 'Good visibility';
    if (km >= 2) return 'Moderate visibility';
    if (km >= 1) return 'Poor visibility';
    return 'Very poor visibility';
}

function buildWindCompassSvg(arrowDeg) {
    return `
        <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="6"/>
            <text x="60" y="16" class="m-compass-label m-compass-label--n">N</text>
            <text x="104" y="64" class="m-compass-label">E</text>
            <text x="60" y="112" class="m-compass-label">S</text>
            <text x="16" y="64" class="m-compass-label">W</text>
            <text x="92" y="28" class="m-compass-label m-compass-label--sub">NE</text>
            <text x="92" y="98" class="m-compass-label m-compass-label--sub">SE</text>
            <text x="28" y="98" class="m-compass-label m-compass-label--sub">SW</text>
            <text x="28" y="28" class="m-compass-label m-compass-label--sub">NW</text>
            <polygon points="60,33 64,44 56,44" fill="#ffffff" stroke="#ffffff" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" transform="rotate(${arrowDeg} 60 60)"/>
        </svg>
    `;
}

function buildPressureGaugeSvg(fraction) {
    const R = 50;
    const CIRC = 2 * Math.PI * R;
    const ARC_FRACTION = 0.75;
    const visible = CIRC * ARC_FRACTION;
    const gap = CIRC - visible;
    const clamped = Math.max(0, Math.min(1, fraction));
    const fillLength = clamped * visible;

    return `
        <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="${R}" fill="none" stroke="rgba(255,255,255,0.2)"
                stroke-width="8" stroke-linecap="round"
                stroke-dasharray="${visible} ${gap}"
                transform="rotate(135 60 60)"/>
            <circle cx="60" cy="60" r="${R}" fill="none" stroke="#ffffff"
                stroke-width="8" stroke-linecap="round"
                stroke-dasharray="${fillLength} ${CIRC - fillLength}"
                transform="rotate(135 60 60)"/>
        </svg>
    `;
}

window.currentWindUnit = localStorage.getItem('skycast_wind_unit') || 'kmh';
window.currentPressureUnit = localStorage.getItem('skycast_pressure_unit') || 'hpa';

function convertWindSpeed(kmh, unit = window.currentWindUnit) {
    if (unit === 'mph') return Math.round(kmh * 0.621371);
    return Math.round(kmh);
}

function convertPressure(hpa, unit = window.currentPressureUnit) {
    if (unit === 'inhg') return (hpa * 0.02953).toFixed(2);
    return hpa.toFixed(1);
}

function windUnitLabel(unit = window.currentWindUnit) {
    return unit === 'mph' ? 'mph' : 'km/h';
}

function pressureUnitLabel(unit = window.currentPressureUnit) {
    return unit === 'inhg' ? 'inHg' : 'hPa';
}

window.setWindUnit = function (unit) {
    window.currentWindUnit = unit;
    localStorage.setItem('skycast_wind_unit', unit);
    const labelEl = document.getElementById('m-wind-speed-unit');
    if (labelEl) labelEl.textContent = windUnitLabel(unit);
    if (typeof window.LAT === 'number' && typeof window.LON === 'number') {
        renderMobileMetricsGrid(window.LAT, window.LON, window.mobileConvertTempRef);
    }
};

window.setPressureUnit = function (unit) {
    window.currentPressureUnit = unit;
    localStorage.setItem('skycast_pressure_unit', unit);
    const labelEl = document.getElementById('m-pressure-unit');
    if (labelEl) labelEl.textContent = pressureUnitLabel(unit);
    if (typeof window.LAT === 'number' && typeof window.LON === 'number') {
        renderMobileMetricsGrid(window.LAT, window.LON, window.mobileConvertTempRef);
    }
};

export async function renderMobileMetricsGrid(lat, lon, convertTemp) {
    const gridEl = document.getElementById('m-metrics-grid');
    if (!gridEl) return;
    if (typeof convertTemp === 'function') window.mobileConvertTempRef = convertTemp;

    try {
        const res = await fetchWithNotice(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=relative_humidity_2m,dew_point_2m,pressure_msl,wind_speed_10m,wind_direction_10m&hourly=uv_index,visibility,pressure_msl&timezone=auto`);
        const data = await res.json();
        const current = data && data.current;
        const hourly = data && data.hourly;
        if (!current || !hourly) return;

        const cityTimeStr = new Date().toLocaleString("en-US", { timeZone: data.timezone });
        const cityHour = new Date(cityTimeStr).getHours();
        let idx = hourly.time.findIndex(t => new Date(t).getHours() === cityHour);
        if (idx === -1) idx = 0;

        // --- UV index ---
        const uv = hourly.uv_index ? hourly.uv_index[idx] : null;
        if (typeof uv === 'number') {
            const cat = classifyUvIndex(uv);
            const descEl = document.getElementById('m-uv-desc');
            const valueEl = document.getElementById('m-uv-value');
            const markerEl = document.getElementById('m-uv-marker');
            if (descEl) descEl.textContent = `${cat} right now`;
            if (valueEl) valueEl.textContent = cat;
            if (markerEl) {
                markerEl.style.left = `${Math.max(0, Math.min(uv / 11, 1)) * 100}%`;
                markerEl.textContent = Math.round(uv);
            }
        }

        // --- humidity ---
        if (typeof current.relative_humidity_2m === 'number') {
            const h = current.relative_humidity_2m;
            const descEl = document.getElementById('m-humidity-desc');
            const valueEl = document.getElementById('m-humidity-value');
            const fillEl = document.getElementById('m-humidity-bar-fill');
            if (descEl) descEl.textContent = classifyHumidityLevel(h);
            if (valueEl) valueEl.textContent = `${Math.round(h)}%`;
            if (fillEl) fillEl.style.width = `${Math.max(0, Math.min(h, 100))}%`;
        }

        // --- Wind ---
        if (typeof current.wind_speed_10m === 'number') {
            const speed = convertWindSpeed(current.wind_speed_10m);
            const dir = current.wind_direction_10m || 0;
            const descEl = document.getElementById('m-wind-desc');
            const speedEl = document.getElementById('m-wind-speed-value');
            const unitEl = document.getElementById('m-wind-speed-unit');
            const compassEl = document.getElementById('m-wind-compass');
            if (descEl) descEl.textContent = classifyWindDesc(current.wind_speed_10m);
            if (speedEl) speedEl.textContent = speed;
            if (unitEl) unitEl.textContent = windUnitLabel();
            if (compassEl) compassEl.innerHTML = buildWindCompassSvg((dir + 180) % 360);
        }

        // --- Dew Point ---
        if (typeof current.dew_point_2m === 'number') {
            const dewC = current.dew_point_2m;
            const descEl = document.getElementById('m-dewpoint-desc');
            const valueEl = document.getElementById('m-dewpoint-value');
            if (descEl) descEl.textContent = classifyDewPointDesc(dewC);
            if (valueEl) {
                const displayVal = typeof convertTemp === 'function' ? convertTemp(dewC) : Math.round(dewC);
                valueEl.textContent = `${displayVal}°`;
            }
        }

        // --- Pressure ---
        if (typeof current.pressure_msl === 'number' && hourly.pressure_msl) {
            const nowP = current.pressure_msl;
            const pastIdx = Math.max(0, idx - 3);
            const pastP = hourly.pressure_msl[pastIdx];
            const delta = typeof pastP === 'number' ? nowP - pastP : 0;

            const descEl = document.getElementById('m-pressure-desc');
            const valueEl = document.getElementById('m-pressure-value');
            const unitEl = document.getElementById('m-pressure-unit');
            const gaugeEl = document.getElementById('m-pressure-gauge');
            if (descEl) descEl.textContent = classifyPressureDesc(delta);
            if (valueEl) valueEl.textContent = convertPressure(nowP);
            if (unitEl) unitEl.textContent = pressureUnitLabel();
            if (gaugeEl) {
                const fraction = (nowP - 950) / (1050 - 950);
                gaugeEl.innerHTML = buildPressureGaugeSvg(fraction);
            }
        }

        // --- Visibility---
        const visMeters = hourly.visibility ? hourly.visibility[idx] : null;
        if (typeof visMeters === 'number') {
            const km = visMeters / 1000;
            const descEl = document.getElementById('m-visibility-desc');
            const valueEl = document.getElementById('m-visibility-value');
            if (descEl) descEl.textContent = classifyVisibilityDesc(km);
            if (valueEl) valueEl.textContent = `${km.toFixed(2)} km`;
        }
    } catch (err) {
        console.error('Nie udało się pobrać danych UV/wilgotność/wiatr/ciśnienie/widoczność:', err);
    }
}

function formatClockTime(dateObj) {
    return formatMobileHour(dateObj, { withMinutes: true });
}

function moonPhaseNameFromValue(p) {
    if (p < 0.02 || p > 0.98) return 'New Moon';
    if (p < 0.24) return 'Waxing Crescent';
    if (p < 0.26) return 'First Quarter';
    if (p < 0.49) return 'Waxing Gibbous';
    if (p < 0.51) return 'Full Moon';
    if (p < 0.74) return 'Waning Gibbous';
    if (p < 0.76) return 'Last Quarter';
    return 'Waning Crescent';
}

function hourOfDay(dateObj) {
    return dateObj.getHours() + dateObj.getMinutes() / 60 + dateObj.getSeconds() / 3600;
}

function isHourInWindow(hour, start, end) {
    if (start <= end) return hour >= start && hour <= end;
    return hour >= start || hour <= end;
}

const SUN_ARC_W = 320;
const SUN_ARC_H = 170;
const SUN_ARC_HORIZON_Y = 78;
const SUN_ARC_DAY_AMPLITUDE = 52;
const SUN_ARC_NIGHT_AMPLITUDE = 42;
const SUN_ARC_TWILIGHT_HOURS = 0.4;

function buildBodyCurveFn(riseHour, setHour, ampUp, ampDown) {
    if (riseHour === null || setHour === null) {
        return () => SUN_ARC_HORIZON_Y + ampDown;
    }

    const setExt = setHour < riseHour ? setHour + 24 : setHour;
    const transit = (riseHour + setExt) / 2;

    const peakY = SUN_ARC_HORIZON_Y - ampUp;
    const troughY = SUN_ARC_HORIZON_Y + ampDown;
    const offDuration = (riseHour + 24) - setExt;
    const prevTroughT = riseHour - offDuration / 2;
    const nextTroughT = setExt + offDuration / 2;

    const P = [
        { t: prevTroughT, y: troughY },
        { t: riseHour, y: SUN_ARC_HORIZON_Y },
        { t: transit, y: peakY },
        { t: setExt, y: SUN_ARC_HORIZON_Y },
        { t: nextTroughT, y: troughY }
    ];

    const tangent = (i) => {
        if (i === 0 || i === P.length - 1) return 0;
        return (P[i + 1].y - P[i - 1].y) / (P[i + 1].t - P[i - 1].t);
    };
    const m = P.map((_, i) => tangent(i));

    return (hourRaw) => {
        let hour = hourRaw;
        while (hour < P[0].t) hour += 24;
        while (hour > P[P.length - 1].t) hour -= 24;

        let segIdx = 0;
        for (let i = 0; i < P.length - 1; i++) {
            segIdx = i;
            if (hour <= P[i + 1].t) break;
        }

        const p0 = P[segIdx], p1 = P[segIdx + 1];
        const m0 = m[segIdx], m1 = m[segIdx + 1];
        const T = p1.t - p0.t;
        const s = T > 0 ? (hour - p0.t) / T : 0;

        const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
        const h10 = s ** 3 - 2 * s ** 2 + s;
        const h01 = -2 * s ** 3 + 3 * s ** 2;
        const h11 = s ** 3 - s ** 2;

        return h00 * p0.y + h10 * T * m0 + h01 * p1.y + h11 * T * m1;
    };
}

function buildSunMoonArcSvg({ sunriseHour, sunsetHour, nowHour }) {
    const SAMPLES = 144;
    const sunColor = '#facc15';

    let sunTwilightEnd = sunsetHour + SUN_ARC_TWILIGHT_HOURS;
    if (sunTwilightEnd > 24) sunTwilightEnd -= 24;
    const sunUp = isHourInWindow(nowHour, sunriseHour, sunTwilightEnd);

    const sunCurve = buildBodyCurveFn(sunriseHour, sunsetHour, SUN_ARC_DAY_AMPLITUDE, SUN_ARC_NIGHT_AMPLITUDE);

    const pts = [];
    for (let i = 0; i <= SAMPLES; i++) {
        const hour = (i / SAMPLES) * 24;
        pts.push({ hour, x: (hour / 24) * SUN_ARC_W, y: sunCurve(hour) });
    }
    const toPath = (arr) => arr.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

    const sunTraveled = sunUp
        ? pts.filter(p => isHourInWindow(p.hour, sunriseHour, nowHour))
            .sort((a, b) => ((a.hour - sunriseHour + 24) % 24) - ((b.hour - sunriseHour + 24) % 24))
        : [];

    const markerX = (nowHour / 24) * SUN_ARC_W;
    const markerY = sunCurve(nowHour);
    const markerColor = sunUp ? sunColor : 'rgba(255,255,255,0.6)';

    return `
        <svg viewBox="0 0 ${SUN_ARC_W} ${SUN_ARC_H}" preserveAspectRatio="none">
            <defs>
                <linearGradient id="m-sun-glow" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stop-color="${sunColor}" stop-opacity="0.25"/>
                    <stop offset="100%" stop-color="${sunColor}" stop-opacity="1"/>
                </linearGradient>
                <linearGradient id="m-sun-arc-day-bg" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="rgba(255,255,255,0.08)"/>
                    <stop offset="100%" stop-color="rgba(255,255,255,0.02)"/>
                </linearGradient>
                <linearGradient id="m-sun-arc-night-bg" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="rgba(0,0,0,0.06)"/>
                    <stop offset="100%" stop-color="rgba(0,0,0,0.22)"/>
                </linearGradient>
            </defs>
            <rect x="0" y="0" width="${SUN_ARC_W}" height="${SUN_ARC_HORIZON_Y}" fill="url(#m-sun-arc-day-bg)"/>
            <rect x="0" y="${SUN_ARC_HORIZON_Y}" width="${SUN_ARC_W}" height="${SUN_ARC_H - SUN_ARC_HORIZON_Y}" fill="url(#m-sun-arc-night-bg)"/>
            <line x1="0" y1="${SUN_ARC_HORIZON_Y}" x2="${SUN_ARC_W}" y2="${SUN_ARC_HORIZON_Y}" stroke="rgba(255,255,255,0.15)" stroke-width="1"/>
            <path d="${toPath(pts)}" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="3"/>
            ${sunTraveled.length > 1 ? `<path d="${toPath(sunTraveled)}" fill="none" stroke="url(#m-sun-glow)" stroke-width="3.5" stroke-linecap="round"/>` : ''}
            <circle cx="${markerX.toFixed(1)}" cy="${markerY.toFixed(1)}" r="11" fill="${markerColor}" opacity="0.22"/>
            <circle cx="${markerX.toFixed(1)}" cy="${markerY.toFixed(1)}" r="6.5" fill="${markerColor}" stroke="#ffffff" stroke-width="2"/>
        </svg>
    `;
}

function buildMoonPhaseSvg(phaseValue, size = 110) {
    const R = size / 2 - 4;
    const cx = size / 2, cy = size / 2;
    const uid = Math.round(phaseValue * 10000);

    const illuminatedFraction = (1 - Math.cos(2 * Math.PI * phaseValue)) / 2;
    const waxing = phaseValue < 0.5;
    const rx = R * Math.cos(Math.PI * illuminatedFraction);
    const termSweep = rx >= 0 ? (waxing ? 0 : 1) : (waxing ? 1 : 0);

    const darkPath = `
        M ${cx} ${cy - R}
        A ${R} ${R} 0 0 ${waxing ? 0 : 1} ${cx} ${cy + R}
        A ${Math.abs(rx)} ${R} 0 0 ${termSweep} ${cx} ${cy - R}
        Z
    `;

    const craters = [
        { x: 0.36, y: 0.32, r: 0.13, o: 0.18 },
        { x: 0.58, y: 0.24, r: 0.08, o: 0.14 },
        { x: 0.68, y: 0.5, r: 0.16, o: 0.16 },
        { x: 0.4, y: 0.62, r: 0.1, o: 0.13 },
        { x: 0.55, y: 0.72, r: 0.07, o: 0.15 },
        { x: 0.28, y: 0.55, r: 0.06, o: 0.12 }
    ].map(c => `<circle cx="${(cx - R + c.x * 2 * R).toFixed(1)}" cy="${(cy - R + c.y * 2 * R).toFixed(1)}" r="${(c.r * R).toFixed(1)}" fill="#94a3b8" opacity="${c.o}"/>`).join('');

    return `
        <svg viewBox="0 0 ${size} ${size}">
            <defs>
                <radialGradient id="m-moon-shade-${uid}" cx="38%" cy="35%" r="75%">
                    <stop offset="0%" stop-color="#f8fafc"/>
                    <stop offset="65%" stop-color="#dde3ea"/>
                    <stop offset="100%" stop-color="#b7c0cc"/>
                </radialGradient>
                <clipPath id="m-moon-clip-${uid}"><circle cx="${cx}" cy="${cy}" r="${R}"/></clipPath>
                <filter id="m-moon-blur-${uid}" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="1.6"/>
                </filter>
            </defs>
            <circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#m-moon-shade-${uid})"/>
            <g clip-path="url(#m-moon-clip-${uid})">${craters}</g>
            <path d="${darkPath}" fill="#0f172a" opacity="0.82" filter="url(#m-moon-blur-${uid})"/>
            <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="rgba(255,255,255,0.25)" stroke-width="1"/>
        </svg>
    `;
}

export async function renderMobileSunMoonCards(lat, lon) {
    const sunSection = document.getElementById('m-sun-card');
    const moonSection = document.getElementById('m-moon-card');
    if (!sunSection && !moonSection) return;

    try {
        const res = await fetchWithNotice(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=sunrise,sunset,moonrise,moonset,moon_phase&timezone=auto`);
        const data = await res.json();
        const daily = data && data.daily;
        if (!daily) return;

        const moonriseHour = (daily.moonrise && daily.moonrise[0]) ? hourOfDay(new Date(daily.moonrise[0])) : null;
        const moonsetHour = (daily.moonset && daily.moonset[0]) ? hourOfDay(new Date(daily.moonset[0])) : null;

        if (sunSection && daily.sunrise && daily.sunset && daily.sunrise[0] && daily.sunset[0]) {
            const sunrise = new Date(daily.sunrise[0]);
            const sunset = new Date(daily.sunset[0]);

            const arcEl = document.getElementById('m-sun-arc');
            const sunriseEl = document.getElementById('m-sunrise-value');
            const sunsetEl = document.getElementById('m-sunset-value');
            if (arcEl) {
                arcEl.innerHTML = buildSunMoonArcSvg({
                    sunriseHour: hourOfDay(sunrise),
                    sunsetHour: hourOfDay(sunset),
                    nowHour: hourOfDay(new Date())
                });
            }
            if (sunriseEl) sunriseEl.textContent = formatClockTime(sunrise);
            if (sunsetEl) sunsetEl.textContent = formatClockTime(sunset);
        }

        if (moonSection) {
            const phaseValue = (daily.moon_phase && typeof daily.moon_phase[0] === 'number') ? daily.moon_phase[0] : null;

            if (phaseValue !== null) {
                const visualEl = document.getElementById('m-moon-visual');
                const nameEl = document.getElementById('m-moon-phase-name');
                if (visualEl) visualEl.innerHTML = buildMoonPhaseSvg(phaseValue);
                if (nameEl) nameEl.textContent = moonPhaseNameFromValue(phaseValue);
            }

            const moonsetEl = document.getElementById('m-moonset-value');
            const moonriseEl = document.getElementById('m-moonrise-value');
            if (moonsetEl) {
                moonsetEl.textContent = (daily.moonset && daily.moonset[0])
                    ? formatClockTime(new Date(daily.moonset[0]))
                    : 'None';
            }
            if (moonriseEl) {
                moonriseEl.textContent = (daily.moonrise && daily.moonrise[0])
                    ? formatClockTime(new Date(daily.moonrise[0]))
                    : 'None';
            }
        }
    } catch (err) {
        console.error('Nie udało się pobrać danych o Słońcu/Księżycu z Open-Meteo:', err);
    }
}

export function renderMobileAlertCarousel(slides) {
    const track = document.getElementById('m-alert-track');
    if (!track || !Array.isArray(slides) || slides.length === 0) return;

    if (track._skycastCleanup) {
        track._skycastCleanup();
        track._skycastCleanup = null;
    }

    const MAX_SLIDES = 5;
    const real = slides.slice(0, MAX_SLIDES);
    const N = real.length;

    if (N <= 1) {
        track.innerHTML = `<div class="m-alert-reel">${real.map(renderAlertSlideMarkup).join('')}</div>`;
        updateAlertDots(N, 0);
        return;
    }

    const extended = [real[N - 1], ...real, real[0]];
    track.innerHTML = `<div id="m-alert-reel" class="m-alert-reel">${extended.map(renderAlertSlideMarkup).join('')}</div>`;

    const reel = document.getElementById('m-alert-reel');
    const slideEls = Array.from(reel.children);
    const GAP = 0; // brak odstępu: slajd ma szerokość zwykłego kafelka (krok = szerokość slajdu)
    const TRACK_PADDING = 0; // track bez paddingu: slajd = pełna szerokość sekcji (jak pozostałe kafelki)

    let boxWidth = Math.max((track.clientWidth || 1) - TRACK_PADDING, 0);
    let slideWidth = boxWidth + GAP; // krok przesunięcia karuzeli = szerokość slajdu + odstęp do następnego
    const applySizing = () => {
        boxWidth = Math.max((track.clientWidth || 1) - TRACK_PADDING, 0);
        slideWidth = boxWidth + GAP;
        slideEls.forEach(el => {
            el.style.width = `${boxWidth}px`;
        });
        reel.style.width = `${slideWidth * extended.length - GAP}px`;
    };
    applySizing();

    const updateSlideVisuals = (currentX) => {
        const rawIndex = -currentX / slideWidth;
        slideEls.forEach((el, i) => {
            const delta = Math.min(Math.abs(i - rawIndex), 1);

            gsap.set(el, {
                scale: 1 - delta * 0.06,
                opacity: 1 - delta * 0.35
            });
        });
    };

    let currentIndex = 1;
    let dragStartX = 0;
    let dragBaseX = 0;
    let dragDeltaX = 0;
    let isDragging = false;
    let activePointerId = null;

    const xForIndex = (index) => -index * slideWidth;
    const setPositionInstant = (index) => {
        gsap.set(reel, { x: xForIndex(index) });
        updateSlideVisuals(xForIndex(index));
    };
    const realIndexFromExtended = (extIndex) => ((extIndex - 1) % N + N) % N;
    // Natychmiastowe przełączenie aktywnej kropki (sama zmiana klasy, bez przebudowy DOM i bez czekania na animację).
    const syncDots = () => {
        const dotsContainer = document.getElementById('m-alert-dots');
        if (!dotsContainer) return;
        const active = realIndexFromExtended(currentIndex);
        Array.from(dotsContainer.children).forEach((d, di) => d.classList.toggle('active', di === active));
    };

    const goTo = (extIndex) => {
        currentIndex = extIndex;
        // Kropki zmieniamy od razu (w momencie decyzji o przejściu), a nie dopiero po
        // zakończeniu animacji - inaczej reakcja jest opóźniona o cały czas tweena (500 ms).
        syncDots();
        gsap.to(reel, {
            x: xForIndex(currentIndex),
            duration: 0.5,
            ease: "expo.out",
            onUpdate: function () {
                updateSlideVisuals(gsap.getProperty(reel, "x"));
            },
            onComplete: () => {
                // Tylko "teleport" z klonu na prawdziwy slajd (zapętlenie); kropki są już aktualne.
                if (currentIndex >= N + 1) {
                    currentIndex = 1;
                    setPositionInstant(currentIndex);
                } else if (currentIndex <= 0) {
                    currentIndex = N;
                    setPositionInstant(currentIndex);
                }
            }
        });
    };

    updateAlertDots(N, 0, (i) => goTo(i + 1));
    setPositionInstant(currentIndex);

    // Delikatne "wjechanie" karuzeli przy pierwszym renderze, zamiast statycznego pojawienia się.
    gsap.fromTo(reel,
        { opacity: 0, y: 10, filter: "blur(6px)" },
        { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.45, ease: "power2.out", clearProps: "filter" }
    );

    const onPointerDown = (e) => {
        if (activePointerId !== null) return;
        activePointerId = e.pointerId;
        isDragging = true;
        gsap.killTweensOf(reel);
        dragStartX = e.clientX;
        dragBaseX = xForIndex(currentIndex);
        try { track.setPointerCapture(activePointerId); } catch (err) { }
    };

    const onPointerMove = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        dragDeltaX = e.clientX - dragStartX;
        const x = dragBaseX + dragDeltaX;
        gsap.set(reel, { x });
        updateSlideVisuals(x);
    };

    const onPointerUp = (e) => {
        if (!isDragging || e.pointerId !== activePointerId) return;
        isDragging = false;
        activePointerId = null;

        const threshold = slideWidth * 0.18;
        let target = currentIndex;
        if (dragDeltaX <= -threshold) target = currentIndex + 1;
        else if (dragDeltaX >= threshold) target = currentIndex - 1;

        dragDeltaX = 0;
        goTo(target);
    };

    const onResize = () => {
        applySizing();
        setPositionInstant(currentIndex);
    };

    track.addEventListener('pointerdown', onPointerDown);
    track.addEventListener('pointermove', onPointerMove);
    track.addEventListener('pointerup', onPointerUp);
    track.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', onResize, { passive: true });

    track._skycastCleanup = () => {
        gsap.killTweensOf(reel);
        gsap.killTweensOf(slideEls);
        track.removeEventListener('pointerdown', onPointerDown);
        track.removeEventListener('pointermove', onPointerMove);
        track.removeEventListener('pointerup', onPointerUp);
        track.removeEventListener('pointercancel', onPointerUp);
        window.removeEventListener('resize', onResize);
    };
}

export function renderMobileHubDots(cities, activeLat, activeLon) {
    const container = document.getElementById('m-hub-dots');
    if (!container) return;

    const list = Array.isArray(cities) ? cities : [];

    container.innerHTML = list.map((c) => {
        const isActive = activeLat !== undefined && activeLon !== undefined &&
            Math.abs(c.lat - activeLat) < 0.05 && Math.abs(c.lng - activeLon) < 0.05;

        return `<span class="w-1.5 h-1.5 rounded-full bg-white transition-all duration-300 cursor-pointer ${isActive ? 'opacity-100' : 'opacity-40'}"></span>`;
    }).join('');

    Array.from(container.children).forEach((dot, i) => {
        dot.addEventListener('click', () => {
            const city = list[i];
            if (!city) return;
            document.dispatchEvent(new CustomEvent('skycast:mobile-switch-city', {
                detail: { city: city.name, save: false, lat: city.lat, lon: city.lng }
            }));
        });
    });
}

function setupMenuButton() {
    const menuBtn = document.getElementById('m-menu-btn');
    on(menuBtn, 'click', () => {
        document.dispatchEvent(new CustomEvent('skycast:mobile-menu-open'));
    });
}


const TILE_ORDER_STORAGE_KEY = 'skycast_mobile_tile_order';
let reorderModeActive = false;

function applyOrderToContainer(container, saved) {
    if (!container || !Array.isArray(saved)) return;

    const heroEl = container.querySelector(':scope > .m-hero-layout');
    const tileMap = new Map();
    Array.from(container.children).forEach(el => {
        if (el !== heroEl && el.id) tileMap.set(el.id, el);
    });

    saved.forEach(id => {
        const el = tileMap.get(id);
        if (el) {
            container.appendChild(el);
            tileMap.delete(id);
        }
    });
    tileMap.forEach(el => container.appendChild(el));
}

function applySavedTileOrder() {
    const panel = document.getElementById('m-panel-weather');
    const metricsGrid = document.getElementById('m-metrics-grid');
    if (!panel) return;

    let saved;
    try {
        saved = JSON.parse(localStorage.getItem(TILE_ORDER_STORAGE_KEY) || 'null');
    } catch (err) {
        saved = null;
    }
    if (!saved || typeof saved !== 'object') return;
    const panelOrder = Array.isArray(saved) ? saved : saved.panel;
    const metricsOrder = Array.isArray(saved) ? null : saved.metrics;

    applyOrderToContainer(panel, panelOrder);
    applyOrderToContainer(metricsGrid, metricsOrder);
}

function saveTileOrder() {
    const panel = document.getElementById('m-panel-weather');
    const metricsGrid = document.getElementById('m-metrics-grid');
    if (!panel) return;

    const heroEl = panel.querySelector(':scope > .m-hero-layout');
    const panelOrder = Array.from(panel.children)
        .filter(el => el !== heroEl && el.id)
        .map(el => el.id);

    const metricsOrder = metricsGrid
        ? Array.from(metricsGrid.children).filter(el => el.id).map(el => el.id)
        : [];

    try {
        localStorage.setItem(TILE_ORDER_STORAGE_KEY, JSON.stringify({ panel: panelOrder, metrics: metricsOrder }));
    } catch (err) {
        console.error('Nie udało się zapisać kolejności kafelków mobile:', err);
    }
}

function setupTileReorder() {
    const panel = document.getElementById('m-panel-weather');
    const toggleBtn = document.getElementById('m-top-right-icon');
    if (!panel || !toggleBtn) return;

    applySavedTileOrder();

    on(toggleBtn, 'click', () => {
        reorderModeActive = !reorderModeActive;
        panel.classList.toggle('is-reorder-mode', reorderModeActive);
        toggleBtn.classList.toggle('is-active', reorderModeActive);
    });

    const TILE_SELECTOR = '#m-panel-weather > *:not(.m-hero-layout), #m-metrics-grid > .m-metric-card';
    const SWAP_HIT_MARGIN_RATIO = 0.18;

    let draggedTile = null;
    let dragContainer = null;
    let appliedX = 0;
    let appliedY = 0;
    let grabOffsetX = 0;
    let grabOffsetY = 0;
    let lastPointerX = 0;
    let activePointerId = null;

    const onPointerDown = (e) => {
        if (!reorderModeActive || draggedTile) return;
        const tile = e.target.closest(TILE_SELECTOR);
        if (!tile || !panel.contains(tile)) return;

        draggedTile = tile;
        dragContainer = tile.parentElement;
        appliedX = 0;
        appliedY = 0;
        lastPointerX = e.clientX;
        activePointerId = e.pointerId;

        const rect = tile.getBoundingClientRect();
        grabOffsetX = e.clientX - rect.left;
        grabOffsetY = e.clientY - rect.top;

        gsap.killTweensOf(tile);
        tile.classList.add('m-tile-dragging');
        tile.style.position = 'relative';
        tile.style.zIndex = '50';
        gsap.to(tile, { scale: 1.055, duration: 0.22, ease: 'back.out(2.2)' });

        try { tile.setPointerCapture(activePointerId); } catch (err) { /* no-op */ }
    };

    const flipReorder = (container, mutateDom) => {
        const flipTargets = Array.from(container.children)
            .filter(el => el !== draggedTile && !el.classList.contains('m-hero-layout'));

        const firstRects = new Map();
        flipTargets.forEach(el => firstRects.set(el, el.getBoundingClientRect()));

        mutateDom();

        flipTargets.forEach(el => {
            const first = firstRects.get(el);
            const last = el.getBoundingClientRect();
            const deltaY = first.top - last.top;
            const deltaX = first.left - last.left;
            if (Math.abs(deltaY) < 0.5 && Math.abs(deltaX) < 0.5) return;

            gsap.killTweensOf(el);
            gsap.fromTo(el,
                { x: deltaX, y: deltaY },
                { x: 0, y: 0, duration: 0.5, ease: 'back.out(1.5)' }
            );
        });
    };

    const onPointerMove = (e) => {
        if (!draggedTile || e.pointerId !== activePointerId) return;
        e.preventDefault();

        const rect = draggedTile.getBoundingClientRect();
        const naturalLeft = rect.left - appliedX;
        const naturalTop = rect.top - appliedY;
        const desiredVisualLeft = e.clientX - grabOffsetX;
        const desiredVisualTop = e.clientY - grabOffsetY;
        appliedX = desiredVisualLeft - naturalLeft;
        appliedY = desiredVisualTop - naturalTop;
        const deltaX = e.clientX - lastPointerX;
        lastPointerX = e.clientX;
        const tiltTarget = gsap.utils.clamp(-9, 9, deltaX * 1.6);
        gsap.to(draggedTile, { rotation: tiltTarget, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });

        gsap.set(draggedTile, { x: appliedX, y: appliedY });

        const draggedCenterX = desiredVisualLeft + draggedTile.offsetWidth / 2;
        const draggedCenterY = desiredVisualTop + draggedTile.offsetHeight / 2;
        const children = Array.from(dragContainer.children);
        const draggedIndex = children.indexOf(draggedTile);
        const siblings = children.filter(el => el !== draggedTile && !el.classList.contains('m-hero-layout'));
        for (const sibling of siblings) {
            const sRect = sibling.getBoundingClientRect();
            const marginX = sRect.width * SWAP_HIT_MARGIN_RATIO;
            const marginY = sRect.height * SWAP_HIT_MARGIN_RATIO;
            const withinX = draggedCenterX >= sRect.left + marginX && draggedCenterX <= sRect.right - marginX;
            const withinY = draggedCenterY >= sRect.top + marginY && draggedCenterY <= sRect.bottom - marginY;
            if (!withinX || !withinY) continue;

            const siblingIndex = children.indexOf(sibling);
            if (siblingIndex === draggedIndex) continue;

            if (siblingIndex > draggedIndex) {
                flipReorder(dragContainer, () => {
                    dragContainer.insertBefore(draggedTile, sibling.nextSibling);
                });
            } else {
                flipReorder(dragContainer, () => {
                    dragContainer.insertBefore(draggedTile, sibling);
                });
            }
            break;
        }
    };

    const onPointerUp = (e) => {
        if (!draggedTile || e.pointerId !== activePointerId) return;

        const tile = draggedTile;
        draggedTile = null;
        dragContainer = null;
        activePointerId = null;
        gsap.to(tile, {
            x: 0,
            y: 0,
            rotation: 0,
            duration: 0.55,
            ease: 'elastic.out(1, 0.7)',
        });
        gsap.to(tile, {
            scale: 1,
            duration: 0.3,
            delay: 0.03,
            ease: 'power2.out',
            onComplete: () => {
                tile.style.position = '';
                tile.style.zIndex = '';
                tile.classList.remove('m-tile-dragging');
            }
        });

        saveTileOrder();
    };

    on(panel, 'pointerdown', onPointerDown);
    on(panel, 'pointermove', onPointerMove);
    on(panel, 'pointerup', onPointerUp);
    on(panel, 'pointercancel', onPointerUp);
}

function setupHeroStickyHeader() {
    const cityNameEl = document.getElementById('m-city-name');
    const stickyPill = document.getElementById('m-sticky-location-pill');
    const stickyCityNameEl = document.getElementById('m-sticky-city-name');
    const mContent = document.getElementById('m-content');

    if (!cityNameEl || !stickyPill || !stickyCityNameEl) {
        console.warn('[StickyHeader] Brak wymaganych elementów w DOM.');
        return;
    }

    const THRESHOLD = 24;
    const getScrollY = () => {
        const contentScroll = mContent ? mContent.scrollTop : 0;
        const windowScroll = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
        return Math.max(contentScroll, windowScroll);
    };

    const updateCityText = (customName) => {
        const nameToSet = customName || cityNameEl.textContent;
        if (nameToSet && stickyCityNameEl.textContent !== nameToSet) {
            stickyCityNameEl.textContent = nameToSet;
        }
    };

    const onScroll = () => {
        const scrolled = getScrollY() > THRESHOLD;
        stickyPill.classList.toggle('is-visible', scrolled);
        if (scrolled) {
            updateCityText();
        }
    };

    if (mContent) on(mContent, 'scroll', onScroll);
    on(window, 'scroll', onScroll);

    on(stickyPill, 'click', () => {
        if (mContent && mContent.scrollTop > 0) {
            mContent.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    });

    on(document, 'skycast:weather-updated', (e) => {
        const newCity = e?.detail?.cityName || e?.detail?.name;
        updateCityText(newCity);
    });

    updateCityText();
    onScroll();
}



export function onMobileLayoutSave(callback) {
    onLayoutSaveCallback = callback;
}

export function getMobileLayoutOrder() {
    const container = document.getElementById('mobile-cards-container');
    if (!container) return [];

    const cards = container.querySelectorAll('[data-card-id]');
    return Array.from(cards).map(card => card.getAttribute('data-card-id'));
}

export function applyMobileLayoutOrder(orderArray) {
    if (!Array.isArray(orderArray) || orderArray.length === 0) return;

    const container = document.getElementById('mobile-cards-container');
    if (!container) return;

    const cardMap = new Map();
    const cards = container.querySelectorAll('[data-card-id]');
    cards.forEach(card => cardMap.set(card.getAttribute('data-card-id'), card));
    orderArray.forEach(cardId => {
        const cardElement = cardMap.get(cardId);
        if (cardElement) {
            container.appendChild(cardElement);
        }
    });
}

export function notifyLayoutChanged() {
    const currentOrder = getMobileLayoutOrder();
    localStorage.setItem('skycast_mobile_layout', JSON.stringify(currentOrder));

    if (typeof onLayoutSaveCallback === 'function') {
        onLayoutSaveCallback(currentOrder);
    }
}

export function initMobileShell() {
    if (isInitialized) return;

    setupSavedLocationsPanel();
    setupSearchMapPanel();
    setupLoginPanel();
    setupAccountMenu();
    setupSettingsPanel();
    setupMenuButton();
    setupSwipeCitySwitch();
    setupHeroStickyHeader();
    setupTileReorder();
    isInitialized = true;
    console.log("📱 [SkyCast Mobile Shell] Zainicjalizowano nowy Hub nawigacji z GSAP.");
    if (typeof window.triggerGoogleOneTap === 'function') {
        window.triggerGoogleOneTap();
    }
}

export function destroyMobileShell() {
    cleanupFns.splice(0).forEach((fn) => fn());
    if (savedPanelTween) { savedPanelTween.kill(); savedPanelTween = null; }
    if (searchPanelTween) { searchPanelTween.kill(); searchPanelTween = null; }
    if (popupTween) { popupTween.kill(); popupTween = null; }
    if (navHideTween) { navHideTween.kill(); navHideTween = null; }

    if (mobileMapInstance) {
        mobileMapInstance.remove();
        mobileMapInstance = null;
    }

    destroyMobileWeatherBackground();

    isInitialized = false;
    document.body.classList.remove('modal-open');
}

function computeWeatherTheme() {
    const now = new Date();
    const month = now.getMonth();
    const hour = now.getHours();

    let season = 'winter';
    if (month >= 2 && month <= 4) season = 'spring';
    else if (month >= 5 && month <= 7) season = 'summer';
    else if (month >= 8 && month <= 10) season = 'autumn';

    let isDay = hour >= 6 && hour < 20;

    const parseClockTime = (str) => {
        if (!str) return null;
        const m = str.trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
        if (!m) return null;
        let h = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        if (m[3]) {
            if (/PM/i.test(m[3]) && h !== 12) h += 12;
            if (/AM/i.test(m[3]) && h === 12) h = 0;
        }
        const d = new Date();
        d.setHours(h, min, 0, 0);
        return d;
    };

    const sunrise = parseClockTime(document.getElementById('m-sunrise-value')?.textContent);
    const sunset = parseClockTime(document.getElementById('m-sunset-value')?.textContent);
    if (sunrise && sunset) isDay = now >= sunrise && now < sunset;

    const descText = (document.getElementById('m-current-description')?.textContent || '').toLowerCase();
    let condition = 'clear';
    if (/deszcz|mżawk|opad/.test(descText)) condition = 'rain';
    else if (/śnieg/.test(descText)) condition = 'snow';
    else if (/burz|grzmot/.test(descText)) condition = 'storm';
    else if (/mgł/.test(descText)) condition = 'fog';
    else if (/chmur|zachmurz|pochmurn/.test(descText)) condition = 'clouds';

    return { season, isDay, condition };
}

export function getCurrentSeason(date = new Date()) {
    const month = date.getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
}

export function getSeasonalWeatherTheme(wmoCode = 3) {
    const season = getCurrentSeason();
    let condition = 'clear';

    if ([1, 2, 3].includes(wmoCode)) condition = 'clouds';
    else if ([45, 48].includes(wmoCode)) condition = 'fog';
    else if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(wmoCode)) condition = 'rain';
    else if ([71, 73, 75, 77, 85, 86].includes(wmoCode)) condition = 'snow';
    else if ([95, 96, 99].includes(wmoCode)) condition = 'storm';

    return `${season}-${condition}`;
}