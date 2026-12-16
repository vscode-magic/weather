/**
 * SkyCast Mobile Weather Background -v2 (Production)
 * A dynamic, layered background for #mobile-shell reacting to weather, time of
 * day, and wind. Architecture: each weather preset is a composition of
 * INDEPENDENT particle layers (rain + splashes, parallax clouds, banded fog,
 * stars, moon, shooting stars, sun glare, dust, frost at the bottom of the
 * screen). Layers render on a single canvas but each has its own
 * state/update/draw -easy to add another without touching the rest.
 *
 * Production safeguards:
 * -prefers-reduced-motion: particle animation is disabled, only the
 *   background gradient remains
 * -document.visibilitychange: the rAF loop pauses when the tab is backgrounded (battery)
 * -ResizeObserver instead of window.resize: also catches viewport changes (e.g. keyboard)
 * -particle density scaled to screen area (small phone /large tablet)
 * -smooth crossfade on weather change instead of a hard frame cut
 *
 * Public API (unchanged from v1 -reusable without changing call sites):
 *   setMobileWeatherBackground(iconKey)
 *   destroyMobileWeatherBackground()
 */

const PRESETS = {
    sunny: {
        colors: ['#6cc3f5', '#a3ddfb', '#e8f7ff'],
        accentFrom: '#f59e0b',
        accentTo: '#d97706',
        layers: [{ type: 'sunGlow', intensity: 1 }, { type: 'dust', density: 0.5 }]
    },
    partlyCloudyDay: {
        colors: ['#6a9fd4', '#9cc3e6', '#d6e6f2'],
        accentFrom: '#eab308',
        accentTo: '#ca8a04',
        layers: [{ type: 'sunGlow', intensity: 0.6 }, { type: 'clouds', density: 0.8 }]
    },
    cloudy: {
        colors: ['#6b7685', '#8b95a3', '#b7bec7'],
        accentFrom: '#8a99ad',
        accentTo: '#475569',
        layers: [{ type: 'clouds', density: 1.4, depth: true }]
    },
    rainy: {
        colors: ['#39434f', '#4d5a68', '#6a7688'],
        accentFrom: '#60a5fa',
        accentTo: '#2563eb',
        layers: [{ type: 'clouds', density: 0.7 }, { type: 'rain', density: 1, splash: true }]
    },
    sunRain: {
        colors: ['#5a8bc4', '#82afd6', '#bcd8e8'],
        accentFrom: '#f59e0b',
        accentTo: '#3b82f6',
        layers: [{ type: 'sunGlow', intensity: 0.5 }, { type: 'rain', density: 0.5, splash: true }]
    },
    storm: {
        colors: ['#1c2028', '#2c313d', '#454d5c'],
        accentFrom: '#818cf8',
        accentTo: '#4f46e5',
        layers: [
            { type: 'clouds', density: 1.6, depth: true, dark: true },
            { type: 'rain', density: 1.6, splash: true }
        ],
        lightning: true
    },
    clearNight: {
        colors: ['#050a17', '#0d1b34', '#152744'],
        accentFrom: '#6366f1',
        accentTo: '#4338ca',
        layers: [{ type: 'stars', density: 1 }, { type: 'moon' }, { type: 'shootingStar' }]
    },
    cloudyNight: {
        colors: ['#12151d', '#1e222c', '#2c313c'],
        accentFrom: '#64748b',
        accentTo: '#334155',
        layers: [{ type: 'stars', density: 0.3 }, { type: 'clouds', density: 1.2, depth: true, dark: true }]
    },
    rainNight: {
        colors: ['#0b0f16', '#161c26', '#232b38'],
        accentFrom: '#38bdf8',
        accentTo: '#0284c7',
        layers: [{ type: 'clouds', density: 0.6, dark: true }, { type: 'rain', density: 1, splash: true }]
    },
    snow: {
        colors: ['#7e93a8', '#a8bdd0', '#d9e6f2'],
        accentFrom: '#38bdf8',
        accentTo: '#0284c7',
        layers: [{ type: 'snow', density: 1 }, { type: 'frostGround' }]
    },
    fog: {
        colors: ['#2a2e35', '#3d4249', '#585e66'],
        accentFrom: '#94a3b8',
        accentTo: '#475569',
        layers: [{ type: 'fogBands', density: 1 }]
    },
    fogSun: {
        colors: ['#95a8b8', '#b9c9d4', '#e0e9ee'],
        accentFrom: '#f59e0b',
        accentTo: '#64748b',
        layers: [{ type: 'sunGlow', intensity: 0.35 }, { type: 'fogBands', density: 0.8 }]
    }
};

// =============================================================================================================
// ---SEASONAL COLOR OVERRIDES ---
// Changes ONLY the color palette (colors/accentFrom/accentTo) of a given preset in
// depending on the season -the type of phenomenon (layers/particle systems) remains
// no changes. A preset without an entry for a given season uses its default colors
// (e.g. "storm" and "clearNight" look the same all year round -a storm is a storm).
// =============================================================================================================
const SEASONAL_COLOR_OVERRIDES = {
    sunny: {
        spring: { colors: ['#7cc9e8', '#a9dff0', '#e9f8f2'], accentFrom: '#facc15', accentTo: '#84cc16' },
        summer: { colors: ['#4fb8f0', '#8fd6f7', '#ecfaff'], accentFrom: '#f59e0b', accentTo: '#ea580c' },
        autumn: { colors: ['#6ba3c9', '#a3c9dd', '#eee3d3'], accentFrom: '#f97316', accentTo: '#b45309' },
        winter: { colors: ['#7fa9d4', '#b8d4ea', '#f0f6fb'], accentFrom: '#93c5fd', accentTo: '#60a5fa' }
    },
    partlyCloudyDay: {
        spring: { colors: ['#74a8d9', '#a5cbe9', '#dcecf5'], accentFrom: '#eab308', accentTo: '#65a30d' },
        summer: { colors: ['#5b9fd9', '#93c6ea', '#dcf3fb'], accentFrom: '#eab308', accentTo: '#ca8a04' },
        autumn: { colors: ['#6e91b3', '#9fbdd2', '#e2ded0'], accentFrom: '#ea9b0f', accentTo: '#a1560a' },
        winter: { colors: ['#7691b8', '#a8c0da', '#e8eff5'], accentFrom: '#7dd3fc', accentTo: '#38bdf8' }
    },
    cloudy: {
        autumn: { colors: ['#71716b', '#94918a', '#c0bab0'], accentFrom: '#a1836a', accentTo: '#5c4a3a' },
        winter: { colors: ['#69758a', '#8b9cae', '#c4d0da'], accentFrom: '#94a3b8', accentTo: '#475569' }
    },
    rainy: {
        summer: { colors: ['#3d5f6e', '#4f7788', '#6f95a3'], accentFrom: '#34d399', accentTo: '#0d9488' },
        autumn: { colors: ['#454138', '#5a5548', '#786e5d'], accentFrom: '#a16207', accentTo: '#78350f' },
        winter: { colors: ['#39434f', '#4d5a68', '#6a7688'], accentFrom: '#60a5fa', accentTo: '#2563eb' }
    },
    snow: {
        autumn: { colors: ['#8a9199', '#adb5bc', '#dde4ea'], accentFrom: '#7dd3fc', accentTo: '#0284c7' },
        winter: { colors: ['#8fa5bd', '#c0d5e8', '#f0f7fc'], accentFrom: '#7dd3fc', accentTo: '#0369a1' }
    }
};

/** 2=March (spring) .. as in getCurrentSeason() existing in mobileShell.js -kept separate to avoid cyclic imports between modules. */
function getCurrentSeasonLocal(date = new Date()) {
    if (window.__wxSeasonOverride) return window.__wxSeasonOverride; // debug only
    const month = date.getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
}

/**
 * Returns the effective palette (colors/accentFrom/accentTo) of the preset, overlaid
 * seasonal variant if any -otherwise default
 * preset colors unchanged. layers/particle systems of the preset are not touched here.
 */
function resolveSeasonalPalette(preset) {
    const season = getCurrentSeasonLocal();
    const override = SEASONAL_COLOR_OVERRIDES[currentPresetKey]?.[season];
    if (!override) return preset;
    return {
        ...preset,
        colors: override.colors,
        accentFrom: override.accentFrom,
        accentTo: override.accentTo
    };
}

// ---PHOTO LAYER (mobile) ---
const NIGHT_PRESET_KEYS = new Set(['clearNight', 'cloudyNight', 'rainNight']);

function applyPhotoLayer(bg) {
    if (!bg) return;
    if (navigator.connection && navigator.connection.saveData) return; // data saver: gradient only

    let photo = bg.querySelector(':scope > .wx-photo');
    if (!photo) {
        photo = document.createElement('div');
        photo.className = 'wx-photo';
        bg.insertBefore(photo, bg.firstChild);
    }

    bg.dataset.wx = currentPresetKey || '';
    bg.classList.toggle('wx-night', NIGHT_PRESET_KEYS.has(currentPresetKey));

    const season = getCurrentSeasonLocal();
    if (photo.dataset.season === season || photo.dataset.loading === season) return;
    photo.dataset.loading = season;

    const url = new URL(`../../assets/backgrounds/mobile-${season}.webp`, import.meta.url).href;
    const img = new Image();
    img.onload = () => {
        photo.style.backgroundImage = `url("${url}")`;
        photo.dataset.season = season;
        photo.classList.add('is-on');
    };
    img.onerror = () => { delete photo.dataset.loading; };
    img.src = url;
}

// Debug helper: window.__wxSeasonOverride = 'summer'; window.__wxRefreshPhoto();
window.__wxRefreshPhoto = () => applyPhotoLayer(document.querySelector('#mobile-shell .wx-bg'));

export function applyWeatherTheme(target) {
    if (!target) return;

    // Get the current preset (or default)
    const basePreset = PRESETS[currentPresetKey] || PRESETS.sunny;
    const preset = resolveSeasonalPalette(basePreset);

    target.style.setProperty('--wx-c1', preset.colors[0]);
    target.style.setProperty('--wx-c2', preset.colors[1]);
    target.style.setProperty('--wx-c3', preset.colors[2]);

    target.style.setProperty('--wx-accent-from', preset.accentFrom || preset.colors[0]);
    target.style.setProperty('--wx-accent-to', preset.accentTo || preset.colors[1]);
}

const REFERENCE_AREA = 390 * 844; // Reference point (iPhone 14-ish) for density scaling
let MAX_DPR = 2;

// ============================================================================
// ---GLOBAL STATE ---
// ============================================================================
let canvas = null;
let ctx = null;
let rafId = null;
let resizeObserver = null;
let visibilityHandler = null;
let dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

let currentPresetKey = null;
let debugLockedKey = null; // When set (via the console), overrides real calls from main.js
let activeLayers = [];   // Active layers (current weather)
let outgoingLayers = []; // Layers from the previous weather, faded out during the crossfade
let transitionProgress = 1; // 0 = transition start, 1 = complete
const TRANSITION_MS = 650;
let transitionStartedAt = 0;

let flashTimer = null;
let lightningBolt = null; // { points, life, maxLife }
let windGust = { value: 0, target: 0, nextChangeAt: 0, base: 0.6 };
let realWindKmh = 0;
let windPollTimer = null;

let prefersReducedMotion = false;
try {
    prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
} catch (err) { /* matchMedia unavailable -ignore, assume full motion */ }

// ============================================================================
// ---UTIL ---
// ============================================================================
function rand(min, max) { return Math.random() * (max - min) + min; }
function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }

// ============================================================================
// ---ADAPTIVE PERFORMANCE BUDGET (device tier + live FPS monitoring) ---
// ============================================================================
const QUALITY_TIERS = {
    low: { maxDpr: 1, densityMul: 0.55 },
    medium: { maxDpr: 1.5, densityMul: 0.8 },
    high: { maxDpr: 2, densityMul: 1.0 },
    ultra: { maxDpr: 3, densityMul: 1.35 }
};
const TIER_ORDER = ['low', 'medium', 'high', 'ultra'];

let currentTier = 'medium';
let qualityMul = QUALITY_TIERS.medium.densityMul;
let fpsHistory = [];
let lastTierCheckAt = 0;
let tierManuallyForced = false;
let tierCooldownUntil = 0;
const unstableTierUntil = {}; // tier -> timestamp until which we do NOT try to go back to it

/**
 * One-off initial estimate of device power at startup (CPU cores, RAM if
 * available, real screen DPR) -a starting point, refined further by the
 * live FPS measurement (adjustTierIfNeeded).
 */
function detectInitialTier() {
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4; // Chrome-only; other browsers -> safe fallback
    const rawDpr = window.devicePixelRatio || 1;

    let score = 0;
    score += cores >= 8 ? 2 : cores >= 4 ? 1 : 0;
    score += mem >= 8 ? 2 : mem >= 4 ? 1 : 0;
    score += rawDpr >= 3 ? 1 : 0;

    if (score >= 4) return 'ultra';
    if (score >= 2) return 'high';
    if (score >= 1) return 'medium';
    return 'low';
}

function applyTier(tier, { reseed = true } = {}) {
    currentTier = tier;
    qualityMul = QUALITY_TIERS[tier].densityMul;
    MAX_DPR = QUALITY_TIERS[tier].maxDpr;
    if (reseed) resizeCanvas(); // Recalculates DPR and reseeds particles for the new budget
}

function recordFrameTime(dt) {
    fpsHistory.push(1000 / dt);
    if (fpsHistory.length > 90) fpsHistory.shift(); // ~1.5s window at 60fps
}

/**
 * Called every frame from loop() -actually checks whether the device is
 * REALLY keeping up with the current budget, and corrects in both
 * directions: down (protects against stutter) and up (strong hardware gets more effects).
 */
function adjustTierIfNeeded(now) {
    if (tierManuallyForced) return; // window.wxForceTier() disables auto-adjust until further notice
    if (now - lastTierCheckAt < 2500 || fpsHistory.length < 60) return;
    lastTierCheckAt = now;
    if (now < tierCooldownUntil) return; // just changed -give it time to stabilize

    const avgFps = fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length;
    const idx = TIER_ORDER.indexOf(currentTier);

    if (avgFps < 44 && idx > 0) {
        const failedTier = currentTier;
        const nextTier = TIER_ORDER[idx - 1];
        // This tier just proved too heavy -don't try it again for the next
        // minute, to avoid an up-down-up-down loop.
        unstableTierUntil[failedTier] = now + 60000;
        applyTier(nextTier);
        tierCooldownUntil = now + 7000;
        fpsHistory = [];
        console.log(`%c[WX Perf] Too slow (${avgFps.toFixed(1)} FPS) - settling on: ${nextTier} (${failedTier} locked for 60s)`, 'color:#f87171');
    } else if (avgFps > 58 && idx < TIER_ORDER.length - 1) {
        const nextTier = TIER_ORDER[idx + 1];
        if (unstableTierUntil[nextTier] && now < unstableTierUntil[nextTier]) return; // recently failed
        applyTier(nextTier);
        tierCooldownUntil = now + 7000;
        fpsHistory = [];
        console.log(`%c[WX Perf] Comfortable headroom (${avgFps.toFixed(1)} FPS) - trying higher: ${nextTier}`, 'color:#4ade80');
    }
}

function densityScaleFor(w, h) {
    return clamp((w * h) / REFERENCE_AREA, 0.55, 1.5) * qualityMul;
}

let scrollBlurPx = 0;
let lightningFlashActive = false;
let scrollBlurHandler = null;

/** Merges scroll blur and the lightning flash into ONE CSS filter (so they don't override each other). */
function applyBgFilter(bg) {
    // With the photo on: a filter/transform on .wx-bg would make it the containing block of the
    // fixed photo (it would stretch over the whole page and move). So no scroll blur here, and the
    // lightning flash is applied to the photo itself.
    const photo = bg.querySelector(':scope > .wx-photo.is-on');
    if (photo) {
        bg.style.filter = 'none';
        photo.style.filter = lightningFlashActive ? 'brightness(1.55)' : '';
        return;
    }

    const parts = [];
    if (scrollBlurPx > 0.15) parts.push(`blur(${scrollBlurPx.toFixed(1)}px)`);
    if (lightningFlashActive) parts.push('brightness(1.55)');
    bg.style.filter = parts.length ? parts.join(' ') : 'none';
}

/**
 * The deeper the user scrolls #m-content, the more the background blurs -
 * the landscape "smears" beneath the content instead of being hard-hidden by the cards.
 */
function setupScrollBlur(bg) {
    const content = document.getElementById('m-content');
    if (!content) return;

    const MAX_BLUR_SCROLL_PX = 260;
    const MAX_BLUR = 16;

    scrollBlurHandler = () => {
        const t = clamp(content.scrollTop / MAX_BLUR_SCROLL_PX, 0, 1);
        scrollBlurPx = t * MAX_BLUR;
        applyBgFilter(bg);
    };
    content.addEventListener('scroll', scrollBlurHandler, { passive: true });
    scrollBlurHandler();
}

let vignetteSampleTimer = null;

function pixelLuminance(pixel) {
    return (0.299 * pixel[0] + 0.587 * pixel[1] + 0.114 * pixel[2]) / 255;
}

function hexToLuminance(hex) {
    const num = parseInt(hex.replace('#', ''), 16);
    const r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * Samples the ACTUAL pixel color drawn on the canvas at the spots where the
 * top and bottom vignette sit -this way the vignette adapts to whatever is
 * currently UNDER it (e.g. a dark landscape silhouette), not just to the
 * static color of the weather preset.
 */
function sampleVignetteColor() {
    if (!ctx || !canvas) return;
    // Vignette tinting is only used by the mobile shell; skip the pixel readback on desktop
    if (!(document.documentElement.classList.contains('is-mobile') || window.SKYCAST_DEVICE === 'mobile')) return;
    try {
        const { w, h } = canvasSize();
        const sampleX = Math.round(w * 0.5 * dpr);
        const topY = Math.round(Math.min(h * 0.06, 40) * dpr);
        const bottomY = Math.round((h - Math.min(h * 0.06, 40)) * dpr);

        const topPixel = ctx.getImageData(sampleX, topY, 1, 1).data;
        const bottomPixel = ctx.getImageData(sampleX, bottomY, 1, 1).data;

        const shell = document.getElementById('mobile-shell');
        if (!shell) return;

        if (topPixel[3] > 40) {
            shell.style.setProperty('--wx-vignette-top-color', `rgb(${topPixel[0]}, ${topPixel[1]}, ${topPixel[2]})`);
        } else {
            shell.style.removeProperty('--wx-vignette-top-color');
        }

        // The brightness of the actual bottom-edge color decides whether the
        // navigation bar icons should be white or dark -so they always stay
        // readable, regardless of how bright the sky currently is.
        let effectiveBottomLuminance;
        if (bottomPixel[3] > 40) {
            shell.style.setProperty('--wx-vignette-bottom-color', `rgb(${bottomPixel[0]}, ${bottomPixel[1]}, ${bottomPixel[2]})`);
            effectiveBottomLuminance = pixelLuminance(bottomPixel);
        } else {
            shell.style.removeProperty('--wx-vignette-bottom-color');
            const fallbackPreset = PRESETS[currentPresetKey] ? resolveSeasonalPalette(PRESETS[currentPresetKey]) : null;
            const fallbackHex = (fallbackPreset && fallbackPreset.colors[2]) || '#bfe4fb';
            const photoOn = document.querySelector('#mobile-shell .wx-photo.is-on');
            effectiveBottomLuminance = photoOn ? 0.2 : hexToLuminance(fallbackHex);
        }
        shell.classList.toggle('wx-light-bottom', effectiveBottomLuminance > 0.72);
    } catch (err) {
        // getImageData can throw in certain situations (e.g. the canvas hasn't
        // been painted yet) -silently skip, we'll retry on the next sample
    }
}

function startVignetteColorSampling() {
    clearInterval(vignetteSampleTimer);
    sampleVignetteColor();
    vignetteSampleTimer = setInterval(sampleVignetteColor, 600);
}

// ============================================================================
// ---DOM /CANVAS SETUP ---
// ============================================================================
function ensureDom() {
    const shell = document.getElementById('mobile-shell');
    if (!shell) return null;

    let bg = shell.querySelector('.wx-bg');
    if (!bg) {
        bg = document.createElement('div');
        bg.className = 'wx-bg';
        shell.insertBefore(bg, shell.firstChild);

        canvas = document.createElement('canvas');
        canvas.id = 'wx-canvas';
        bg.appendChild(canvas);
        ctx = canvas.getContext('2d');

        // A setting saved in Settings takes priority over automatic detection.
        const savedPerfMode = (() => { try { return localStorage.getItem('skycast_wx_perf_mode'); } catch (e) { return null; } })();
        if (savedPerfMode && savedPerfMode !== 'auto' && QUALITY_TIERS[savedPerfMode]) {
            tierManuallyForced = true;
            applyTier(savedPerfMode, { reseed: false });
        } else {
            applyTier(detectInitialTier(), { reseed: false });
        }
        setupResizeObserver(shell);
        setupVisibilityHandling();
        startWindPolling();
        setupScrollBlur(bg);
        startVignetteColorSampling();
        resizeCanvas();
    } else {
        canvas = bg.querySelector('canvas');
        ctx = canvas.getContext('2d');
    }
    return bg;
}

function setupResizeObserver(shell) {
    if (resizeObserver) return;
    let resizeRaf = null;
    resizeObserver = new ResizeObserver(() => {
        if (resizeRaf) cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(resizeCanvas);
    });
    resizeObserver.observe(shell);
}

function setupVisibilityHandling() {
    if (visibilityHandler) return;
    visibilityHandler = () => {
        if (document.hidden) {
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        } else if (currentPresetKey && !prefersReducedMotion) {
            if (!rafId) loop();
        }
    };
    document.addEventListener('visibilitychange', visibilityHandler);
}

function resizeCanvas() {
    const shell = document.getElementById('mobile-shell');
    if (!canvas || !shell) return;
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const w = shell.clientWidth;
    const h = shell.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    activeLayers.forEach(l => seedLayer(l, w, h));
    outgoingLayers.forEach(l => seedLayer(l, w, h));
}

function canvasSize() {
    return { w: canvas.width / dpr, h: canvas.height / dpr };
}

// ============================================================================
// ---WIND GUSTS (global modifier for rain/snow/clouds) ---
// ============================================================================
/**
 * Reads the current wind speed (km/h) from the #m-wind-speed-value tile in
 * the UI -no extra fetching, reuses data that's already on screen anyway.
 */
function readRealWindSpeedKmh() {
    const el = document.getElementById('m-wind-speed-value');
    if (!el) return null;
    const val = parseFloat(el.textContent);
    return Number.isFinite(val) ? val : null;
}

/**
 * Maps km/h to a gust-strength multiplier: 0 km/h -> a light breeze (~0.35),
 * ~10 km/h -> neutral (~1), 30+ km/h -> strong, clearly noticeable wind (~2.8).
 */
function windSpeedToBaseMultiplier(kmh) {
    return clamp(0.35 + (kmh / 30) * 2.25, 0.3, 2.8);
}

function pollRealWind() {
    const kmh = readRealWindSpeedKmh();
    if (kmh !== null) {
        realWindKmh = kmh;
        windGust.base = windSpeedToBaseMultiplier(kmh);
    }
}

function startWindPolling() {
    clearInterval(windPollTimer);
    pollRealWind();
    windPollTimer = setInterval(pollRealWind, 8000);
}

function updateWindGust(now) {
    if (now >= windGust.nextChangeAt) {
        // Gusts oscillate AROUND the real wind speed for the location
        // (windGust.base), not independently of it -the stronger the wind
        // actually is, the stronger and more frequent the gusts in the animation.
        const variance = windGust.base * rand(0.75, 1.35);
        windGust.target = Math.random() < 0.35 ? variance * rand(1.15, 1.5) : variance;
        windGust.nextChangeAt = now + rand(2800, 8000);
    }
    windGust.value = lerp(windGust.value, windGust.target, 0.02);
}

function drawSnowflakeCrystal(ctx2, x, y, r, rotation, alpha) {
    ctx2.save();
    ctx2.translate(x, y);
    ctx2.rotate(rotation);
    ctx2.strokeStyle = `rgba(255,255,255,${0.85 * alpha})`;
    ctx2.lineWidth = Math.max(0.6, r * 0.14);
    ctx2.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
        ctx2.save();
        ctx2.rotate((Math.PI * 2 / 6) * i);
        ctx2.beginPath();
        ctx2.moveTo(0, 0);
        ctx2.lineTo(0, -r);
        ctx2.stroke();
        [0.45, 0.75].forEach(t => {
            const by = -r * t;
            const branchLen = r * 0.32 * (1 - t * 0.4);
            ctx2.beginPath();
            ctx2.moveTo(0, by);
            ctx2.lineTo(branchLen * 0.7, by - branchLen * 0.7);
            ctx2.moveTo(0, by);
            ctx2.lineTo(-branchLen * 0.7, by - branchLen * 0.7);
            ctx2.stroke();
        });
        ctx2.restore();
    }
    ctx2.restore();
}

function computeLandscapePeakRatio(h) {
    const hourlyEl = document.getElementById('m-hourly-scroll');
    if (!hourlyEl || !h) return 0.28;
    const rect = hourlyEl.getBoundingClientRect();
    // The 0.5 multiplier deliberately pushes the landscape band HIGHER than
    // the hourly-scroll's literal position -it should be visible near the
    // top of the screen, not at the card boundary.
    return clamp((rect.top / h) * 0.5, 0.14, 0.38);
}

// ============================================================================
// ---PARTICLE SYSTEM REGISTRY ---
// Each system: seed(w,h,cfg) -> state, update(state,w,h,dt,now), draw(ctx,state,alpha)
// ============================================================================
const PARTICLE_SYSTEMS = {
    rain: {
        seed(w, h, cfg, densityScale) {
            const count = Math.round(75 * (cfg.density || 1) * densityScale);
            const drops = [];
            for (let i = 0; i < count; i++) {
                drops.push({
                    x: rand(-w * 0.2, w * 1.2),
                    y: rand(-h, h),
                    speed: rand(15, 23), // Tuned speed
                    drift: rand(-1.2, -2.2)
                });
            }
            return { drops, splashes: [], splashEnabled: !!cfg.splash, groundY: h * 0.94 };
        },
        update(state, w, h, dt = 16) {
            const dtScale = dt / 16.666;
            const gust = windGust.value || 1;

            state.drops.forEach(p => {
                p.vy = p.speed * (1 + gust * 0.12);
                p.vx = (p.drift - gust * 2.2);

                p.y += p.vy * dtScale;
                p.x += p.vx * dtScale;

                if (p.y > state.groundY) {
                    if (state.splashEnabled && state.splashes.length < 20) {
                        state.splashes.push({ x: p.x, y: state.groundY, r: 1, alpha: 0.6 });
                    }
                    p.y = rand(-60, -10);
                    p.x = rand(-w * 0.2, w * 1.2);
                }
            });

            for (let i = state.splashes.length - 1; i >= 0; i--) {
                const s = state.splashes[i];
                s.r += 0.8 * dtScale;
                s.alpha -= 0.06 * dtScale;
                if (s.alpha <= 0.02) {
                    state.splashes.splice(i, 1);
                }
            }
        },
        draw(ctx2, state, alpha) {
            ctx2.strokeStyle = `rgba(210, 225, 240, ${0.45 * alpha})`;
            ctx2.lineWidth = 1.2;
            ctx2.beginPath();

            state.drops.forEach(p => {
                // The 1.8 multiplier lengthens the streak and eliminates the choppy/jumpy rain effect
                const streakLength = 1.8;
                ctx2.moveTo(p.x, p.y);
                ctx2.lineTo(p.x - p.vx * streakLength, p.y - p.vy * streakLength);
            });
            ctx2.stroke();

            // Batched splash drawing in a single stroke() call for performance
            if (state.splashes.length > 0) {
                ctx2.strokeStyle = `rgba(220, 235, 250, ${0.5 * alpha})`;
                ctx2.lineWidth = 1;
                ctx2.beginPath();
                state.splashes.forEach(s => {
                    ctx2.ellipse(s.x, s.y, s.r, s.r * 0.3, 0, 0, Math.PI * 2);
                });
                ctx2.stroke();
            }
        }
    },

    snow: {
        seed(w, h, cfg, densityScale) {
            const bgCount = Math.round(45 * (cfg.density || 1) * densityScale);
            const heroCount = Math.round(10 * densityScale);

            const bgFlakes = [];
            for (let i = 0; i < bgCount; i++) {
                bgFlakes.push({ x: rand(0, w), y: rand(0, h), r: rand(1.2, 2.6), speed: rand(0.5, 1.3), sway: rand(0, Math.PI * 2), swaySpeed: rand(0.012, 0.025) });
            }

            const heroFlakes = [];
            for (let i = 0; i < heroCount; i++) {
                heroFlakes.push({
                    x: rand(0, w), y: rand(0, h),
                    r: rand(4, 7.5),
                    speed: rand(0.8, 1.7),
                    sway: rand(0, Math.PI * 2),
                    swaySpeed: rand(0.01, 0.022),
                    rotation: rand(0, Math.PI * 2),
                    rotSpeed: rand(-0.02, 0.02)
                });
            }
            return { bgFlakes, heroFlakes };
        },
        update(state, w, h) {
            const gust = windGust.value;
            state.bgFlakes.forEach(p => {
                p.sway += p.swaySpeed * gust;
                p.y += p.speed;
                if (p.y > h) { p.y = -4; p.x = rand(0, w); }
            });
            state.heroFlakes.forEach(p => {
                p.sway += p.swaySpeed * gust;
                p.rotation += p.rotSpeed;
                p.y += p.speed;
                if (p.y > h + 10) { p.y = -10; p.x = rand(0, w); }
            });
        },
        draw(ctx2, state, alpha) {
            ctx2.fillStyle = `rgba(255,255,255,${0.65 * alpha})`;
            ctx2.beginPath();
            state.bgFlakes.forEach(p => {
                const x = p.x + Math.sin(p.sway) * 8 * windGust.value;
                ctx2.moveTo(x + p.r, p.y);
                ctx2.arc(x, p.y, p.r, 0, Math.PI * 2);
            });
            ctx2.fill();

            state.heroFlakes.forEach(p => {
                const x = p.x + Math.sin(p.sway) * 10 * windGust.value;
                drawSnowflakeCrystal(ctx2, x, p.y, p.r, p.rotation, alpha);
            });
        }
    },

    stars: {
        seed(w, h, cfg, densityScale) {
            const count = Math.round(45 * (cfg.density || 1) * densityScale);
            const stars = [];
            for (let i = 0; i < count; i++) {
                stars.push({ x: rand(0, w), y: rand(0, h * 0.65), r: rand(0.6, 1.8), phase: rand(0, Math.PI * 2), speed: rand(0.02, 0.05) });
            }
            return { stars };
        },
        update(state) {
            state.stars.forEach(p => { p.phase += p.speed; });
        },
        draw(ctx2, state, alpha) {
            state.stars.forEach(p => {
                const twinkle = 0.4 + Math.abs(Math.sin(p.phase)) * 0.6;
                ctx2.fillStyle = `rgba(255,255,255,${twinkle * alpha})`;
                ctx2.beginPath();
                ctx2.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx2.fill();
            });
        }
    },

    shootingStar: {
        seed() {
            return { active: null, nextAt: performance.now() + rand(4000, 12000) };
        },
        update(state, w, h, dt, now) {
            if (!state.active && now >= state.nextAt) {
                state.active = {
                    x: rand(w * 0.1, w * 0.7), y: rand(h * 0.05, h * 0.3),
                    vx: rand(4, 7), vy: rand(2, 3.5), life: 1
                };
            }
            if (state.active) {
                state.active.x += state.active.vx;
                state.active.y += state.active.vy;
                state.active.life -= 0.02;
                if (state.active.life <= 0 || state.active.x > w || state.active.y > h) {
                    state.active = null;
                    state.nextAt = now + rand(6000, 16000);
                }
            }
        },
        draw(ctx2, state, alpha) {
            const s = state.active;
            if (!s) return;
            const grad = ctx2.createLinearGradient(s.x, s.y, s.x - s.vx * 8, s.y - s.vy * 8);
            grad.addColorStop(0, `rgba(255,255,255,${s.life * alpha})`);
            grad.addColorStop(1, 'rgba(255,255,255,0)');
            ctx2.strokeStyle = grad;
            ctx2.lineWidth = 2;
            ctx2.beginPath();
            ctx2.moveTo(s.x, s.y);
            ctx2.lineTo(s.x - s.vx * 8, s.y - s.vy * 8);
            ctx2.stroke();
        }
    },

    moon: {
        seed(w) {
            return { x: w * 0.78, y: 70, r: 26, pulsePhase: 0 };
        },
        update(state) { state.pulsePhase += 0.01; },
        draw(ctx2, state, alpha) {
            const pulse = 1 + Math.sin(state.pulsePhase) * 0.03;
            const glow = ctx2.createRadialGradient(state.x, state.y, 0, state.x, state.y, state.r * 3.2 * pulse);
            glow.addColorStop(0, `rgba(230, 238, 250, ${0.35 * alpha})`);
            glow.addColorStop(1, 'rgba(230, 238, 250, 0)');
            ctx2.fillStyle = glow;
            ctx2.beginPath();
            ctx2.arc(state.x, state.y, state.r * 3.2 * pulse, 0, Math.PI * 2);
            ctx2.fill();

            ctx2.fillStyle = `rgba(245, 248, 255, ${0.95 * alpha})`;
            ctx2.beginPath();
            ctx2.arc(state.x, state.y, state.r * pulse, 0, Math.PI * 2);
            ctx2.fill();

            ctx2.fillStyle = `rgba(200, 210, 225, ${0.4 * alpha})`;
            [[-7, -4, 4.5], [6, 6, 3], [-2, 9, 2.5]].forEach(([dx, dy, r]) => {
                ctx2.beginPath();
                ctx2.arc(state.x + dx, state.y + dy, r, 0, Math.PI * 2);
                ctx2.fill();
            });
        }
    },

    sunGlow: {
        seed(w, h, cfg) {
            const rayCount = 14;
            return {
                x: w * 0.76, y: 90, r: 46,
                intensity: cfg.intensity ?? 1,
                phase: 0,
                rotation: 0,
                rayCount,
                rayPhases: Array.from({ length: rayCount }, () => rand(0, Math.PI * 2)),
                rayLenMul: Array.from({ length: rayCount }, () => rand(0.7, 1.15)),
                flares: [0.35, 0.6, 0.85].map(t => ({ t, size: rand(3, 7) }))
            };
        },
        update(state) {
            state.phase += 0.012;
            state.rotation += 0.0025;
            state.rayPhases = state.rayPhases.map(p => p + rand(0.01, 0.03));
        },
        draw(ctx2, state, alpha, w, h) {
            const pulse = 1 + Math.sin(state.phase) * 0.04;
            const outerR = state.r * 4 * pulse;

            ctx2.save();
            ctx2.translate(state.x, state.y);
            ctx2.rotate(state.rotation);
            const rayLen = state.r * 3.4 * pulse;
            for (let i = 0; i < state.rayCount; i++) {
                const angle = (Math.PI * 2 / state.rayCount) * i;
                const shimmer = 0.25 + Math.abs(Math.sin(state.rayPhases[i])) * 0.55;
                const len = rayLen * state.rayLenMul[i];
                const rayGrad = ctx2.createLinearGradient(0, 0, Math.cos(angle) * len, Math.sin(angle) * len);
                rayGrad.addColorStop(0, `rgba(255, 244, 214, ${shimmer * state.intensity * alpha})`);
                rayGrad.addColorStop(1, 'rgba(255, 244, 214, 0)');
                ctx2.strokeStyle = rayGrad;
                ctx2.lineWidth = 2.2;
                ctx2.beginPath();
                ctx2.moveTo(Math.cos(angle) * state.r * 1.1, Math.sin(angle) * state.r * 1.1);
                ctx2.lineTo(Math.cos(angle) * len, Math.sin(angle) * len);
                ctx2.stroke();
            }
            ctx2.restore();

            const glow = ctx2.createRadialGradient(state.x, state.y, 0, state.x, state.y, outerR);
            glow.addColorStop(0, `rgba(255, 231, 168, ${0.55 * state.intensity * alpha})`);
            glow.addColorStop(0.5, `rgba(255, 214, 130, ${0.18 * state.intensity * alpha})`);
            glow.addColorStop(1, 'rgba(255, 214, 130, 0)');
            ctx2.fillStyle = glow;
            ctx2.beginPath();
            ctx2.arc(state.x, state.y, outerR, 0, Math.PI * 2);
            ctx2.fill();

            ctx2.fillStyle = `rgba(255, 245, 220, ${0.9 * state.intensity * alpha})`;
            ctx2.beginPath();
            ctx2.arc(state.x, state.y, state.r * pulse, 0, Math.PI * 2);
            ctx2.fill();

            // Lens flare -glints along the diagonal from the sun toward the opposite screen corner
            if (w && h) {
                const targetX = w * 0.5;
                const targetY = h * 0.85;
                state.flares.forEach(f => {
                    const fx = lerp(state.x, targetX, f.t);
                    const fy = lerp(state.y, targetY, f.t);
                    const flareGrad = ctx2.createRadialGradient(fx, fy, 0, fx, fy, f.size * 4);
                    flareGrad.addColorStop(0, `rgba(255, 240, 210, ${0.22 * state.intensity * alpha})`);
                    flareGrad.addColorStop(1, 'rgba(255, 240, 210, 0)');
                    ctx2.fillStyle = flareGrad;
                    ctx2.beginPath();
                    ctx2.arc(fx, fy, f.size * 4, 0, Math.PI * 2);
                    ctx2.fill();
                });
            }
        }
    },

    dust: {
        seed(w, h, cfg, densityScale) {
            const count = Math.round(22 * (cfg.density || 1) * densityScale);
            const motes = [];
            for (let i = 0; i < count; i++) {
                motes.push({ x: rand(0, w), y: rand(0, h), r: rand(0.6, 1.4), vy: rand(-0.15, -0.35), vx: rand(-0.1, 0.1), phase: rand(0, Math.PI * 2) });
            }
            return { motes };
        },
        update(state, w, h) {
            state.motes.forEach(p => {
                p.phase += 0.02;
                p.y += p.vy;
                p.x += p.vx + Math.sin(p.phase) * 0.15;
                if (p.y < -10) { p.y = h + 10; p.x = rand(0, w); }
            });
        },
        draw(ctx2, state, alpha) {
            ctx2.fillStyle = `rgba(255, 244, 214, ${0.35 * alpha})`;
            ctx2.beginPath();
            state.motes.forEach(p => ctx2.moveTo(p.x + p.r, p.y) || ctx2.arc(p.x, p.y, p.r, 0, Math.PI * 2));
            ctx2.fill();
        }
    },

    clouds: {
        seed(w, h, cfg, densityScale) {
            const count = Math.round((cfg.depth ? 6 : 4) * (cfg.density || 1) * densityScale);
            const puffs = [];
            for (let i = 0; i < count; i++) {
                const isBack = cfg.depth && Math.random() < 0.5;
                const blockCount = Math.round(rand(4, 7));
                const blocks = [];
                let cursorX = -rand(40, 70);
                for (let b = 0; b < blockCount; b++) {
                    const bw = rand(46, 88);
                    const bh = rand(24, 40);
                    blocks.push({
                        dx: cursorX + bw / 2,
                        dy: rand(-1, 1) * 14,
                        w: bw,
                        h: bh,
                        radius: rand(5, 9) // Deliberately limited rounding -angular, not "pill-shaped"
                    });
                    cursorX += bw * rand(0.55, 0.78);
                }
                puffs.push({
                    x: rand(-w * 0.3, w),
                    y: rand(h * 0.05, h * 0.42),
                    scale: isBack ? rand(1.0, 1.9) : rand(0.65, 1.3),
                    speed: isBack ? rand(0.04, 0.10) : rand(0.12, 0.32),
                    // FULL opacity for the foreground layer -zero "haze" effect
                    opacity: (isBack ? rand(0.55, 0.72) : rand(0.85, 1.0)) * (cfg.dark ? 0.8 : 1),
                    blocks,
                    bobPhase: rand(0, Math.PI * 2)
                });
            }
            return { puffs, dark: !!cfg.dark };
        },
        update(state, w) {
            const gust = windGust.value;
            state.puffs.forEach(p => {
                p.x += p.speed * gust;
                p.bobPhase += 0.004;
                if (p.x - 220 * p.scale > w) p.x = -240 * p.scale;
            });
        },
        draw(ctx2, state, alpha) {
            const shadowBase = state.dark ? '40,46,58' : '132,150,178';
            const bodyBase = state.dark ? '70,76,90' : '222,228,238';
            const sideBase = state.dark ? '58,64,78' : '188,198,214';
            const highlightBase = state.dark ? '120,126,140' : '255,255,255';

            state.puffs.forEach(p => {
                const bob = Math.sin(p.bobPhase) * 2;

                ctx2.save();
                ctx2.translate(p.x, p.y + bob);
                ctx2.scale(p.scale, p.scale);
                ctx2.globalAlpha = p.opacity * alpha;

                ctx2.fillStyle = `rgb(${shadowBase})`;
                ctx2.beginPath();
                p.blocks.forEach(l => ctx2.roundRect(l.dx - l.w / 2, l.dy - l.h / 2 + l.h * 0.2, l.w, l.h, l.radius));
                ctx2.fill();

                ctx2.fillStyle = `rgb(${bodyBase})`;
                ctx2.beginPath();
                p.blocks.forEach(l => ctx2.roundRect(l.dx - l.w / 2, l.dy - l.h / 2, l.w, l.h, l.radius));
                ctx2.fill();

                ctx2.fillStyle = `rgb(${sideBase})`;
                ctx2.beginPath();
                p.blocks.forEach(l => ctx2.roundRect(l.dx + l.w / 2 - l.w * 0.22, l.dy - l.h / 2, l.w * 0.22, l.h, l.radius));
                ctx2.fill();

                ctx2.fillStyle = `rgb(${highlightBase})`;
                ctx2.beginPath();
                p.blocks.forEach(l => ctx2.roundRect(l.dx - l.w / 2 + l.w * 0.06, l.dy - l.h / 2, l.w * 0.68, l.h * 0.32, l.radius * 0.6));
                ctx2.fill();

                ctx2.restore();
            });
        }
    },

    fogBands: {
        seed(w, h, cfg, densityScale) {
            const count = Math.round(4 * (cfg.density || 1) * densityScale);
            const bands = [];
            for (let i = 0; i < count; i++) {
                bands.push({
                    y: rand(h * 0.2, h * 0.85),
                    x: rand(-w * 0.2, w * 0.2),
                    width: rand(w * 0.9, w * 1.4),
                    height: rand(28, 60),
                    speed: rand(0.05, 0.15),
                    phase: rand(0, Math.PI * 2)
                });
            }
            return { bands };
        },
        update(state, w) {
            state.bands.forEach(b => {
                b.x += b.speed;
                b.phase += 0.01;
                if (b.x > w * 0.3) b.x = -w * 0.5;
            });
        },
        draw(ctx2, state, alpha) {
            state.bands.forEach(b => {
                const breathe = 0.5 + Math.sin(b.phase) * 0.15;
                const grad = ctx2.createLinearGradient(b.x, b.y, b.x + b.width, b.y);
                grad.addColorStop(0, 'rgba(210,215,222,0)');
                grad.addColorStop(0.5, `rgba(210,215,222,${breathe * 0.28 * alpha})`);
                grad.addColorStop(1, 'rgba(210,215,222,0)');
                ctx2.fillStyle = grad;
                ctx2.fillRect(b.x, b.y, b.width, b.height);
            });
        }
    },

    frostGround: {
        seed(w, h) { return { w, h }; },
        update() { },
        draw(ctx2, state, alpha) {
            const grad = ctx2.createLinearGradient(0, state.h * 0.82, 0, state.h);
            grad.addColorStop(0, 'rgba(255,255,255,0)');
            grad.addColorStop(1, `rgba(235, 244, 255, ${0.22 * alpha})`);
            ctx2.fillStyle = grad;
            ctx2.fillRect(0, state.h * 0.82, state.w, state.h * 0.18);
        }
    }
};


function seedLayer(layer, w, h) {
    const system = PARTICLE_SYSTEMS[layer.cfg.type];
    if (!system) return;
    const densityScale = densityScaleFor(w, h);
    layer.state = system.seed(w, h, layer.cfg, densityScale);
}

function buildLayers(preset) {
    return preset.layers.map(cfg => ({ cfg, state: null }));
}

// ============================================================================
// --- THUNDERBOLTS (storm) ---
// ============================================================================
function spawnLightningBolt(w, h) {
    const points = [];
    let x = rand(w * 0.2, w * 0.8);
    let y = 0;
    points.push({ x, y });
    while (y < h * 0.75) {
        x += rand(-26, 26);
        y += rand(28, 52);
        points.push({ x, y });
    }
    lightningBolt = { points, life: 1 };
}

function drawLightningBolt(ctx2) {
    if (!lightningBolt) return;
    ctx2.strokeStyle = `rgba(235, 230, 255, ${lightningBolt.life})`;
    ctx2.lineWidth = 2.4;
    ctx2.shadowColor = 'rgba(190, 180, 255, 0.9)';
    ctx2.shadowBlur = 14;
    ctx2.beginPath();
    lightningBolt.points.forEach((p, i) => (i === 0 ? ctx2.moveTo(p.x, p.y) : ctx2.lineTo(p.x, p.y)));
    ctx2.stroke();
    ctx2.shadowBlur = 0;
    lightningBolt.life -= 0.12;
    if (lightningBolt.life <= 0) lightningBolt = null;
}

function scheduleLightning(bg) {
    clearInterval(flashTimer);
    flashTimer = setInterval(() => {
        const { w, h } = canvasSize();
        spawnLightningBolt(w, h);
        lightningFlashActive = true;
        applyBgFilter(bg);
        if (!bg.querySelector(':scope > .wx-photo.is-on')) {
            bg.style.transform = `translate(${rand(-2, 2)}px, ${rand(-1, 1)}px)`;
        }
        setTimeout(() => {
            lightningFlashActive = false;
            applyBgFilter(bg);
            bg.style.transform = 'none';
        }, 90);
    }, rand(3500, 7500));
}

// ============================================================================
// ---MAIN RENDER LOOP ---
// ============================================================================
function loop(timestamp) {
    if (!ctx || !canvas) return;
    const { w, h } = canvasSize();

    const now = timestamp || performance.now();
    const lastTime = window._wxLastFrameTime || now;
    const dt = Math.max(8, Math.min(now - lastTime, 33));
    window._wxLastFrameTime = now;

    recordFrameTime(dt);
    adjustTierIfNeeded(now);
    updateWindGust(now);
    ctx.clearRect(0, 0, w, h);

    if (outgoingLayers.length && transitionProgress < 1) {
        const fadeAlpha = 1 - transitionProgress;
        outgoingLayers.forEach(layer => {
            const system = PARTICLE_SYSTEMS[layer.cfg.type];
            if (!system || !layer.state) return;
            system.update(layer.state, w, h, dt, now);
            system.draw(ctx, layer.state, fadeAlpha, w, h);
        });
    }

    const inAlpha = outgoingLayers.length ? transitionProgress : 1;
    activeLayers.forEach(layer => {
        const system = PARTICLE_SYSTEMS[layer.cfg.type];
        if (!system || !layer.state) return;
        system.update(layer.state, w, h, dt, now);
        system.draw(ctx, layer.state, inAlpha, w, h);
    });

    if (lightningBolt) drawLightningBolt(ctx);

    if (outgoingLayers.length) {
        transitionProgress = clamp((now - transitionStartedAt) / TRANSITION_MS, 0, 1);
        if (transitionProgress >= 1) outgoingLayers = [];
    }

    rafId = requestAnimationFrame(loop);
}

export function getActiveWeatherPreset() {
    return { key: currentPresetKey, preset: currentPresetKey ? PRESETS[currentPresetKey] : null };
}

export function setMobileWeatherBackground(iconKey) {
    const bg = ensureDom();
    if (!bg) return;
    const effectiveKey = debugLockedKey || iconKey;
    const resolvedKey = PRESETS[effectiveKey] ? effectiveKey : 'sunny';
    if (resolvedKey === currentPresetKey && rafId) return;

    const preset = PRESETS[resolvedKey];
    currentPresetKey = resolvedKey;
    applyPhotoLayer(bg);
    const paletteForCss = resolveSeasonalPalette(preset);
    const cssVarTarget = document.getElementById('mobile-shell') || bg;
    cssVarTarget.style.setProperty('--wx-c1', paletteForCss.colors[0]);
    cssVarTarget.style.setProperty('--wx-c2', paletteForCss.colors[1]);
    cssVarTarget.style.setProperty('--wx-c3', paletteForCss.colors[2]);
    cssVarTarget.style.setProperty('--wx-accent-from', paletteForCss.accentFrom || paletteForCss.colors[0]);
    cssVarTarget.style.setProperty('--wx-accent-to', paletteForCss.accentTo || paletteForCss.colors[1]);

    const { w, h } = canvas ? canvasSize() : { w: 0, h: 0 };
    if (activeLayers.length) {
        outgoingLayers = activeLayers;
        transitionProgress = 0;
        transitionStartedAt = performance.now();
    }

    activeLayers = buildLayers(preset);
    if (w && h) activeLayers.forEach(l => seedLayer(l, w, h));

    if (preset.lightning) {
        scheduleLightning(bg);
    } else {
        clearInterval(flashTimer);
        flashTimer = null;
        lightningFlashActive = false;
        applyBgFilter(bg);
        bg.style.transform = 'none';
        lightningBolt = null;
    }

    if (prefersReducedMotion) {

        if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        if (ctx) ctx.clearRect(0, 0, canvasSize().w, canvasSize().h);
        return;
    }

    if (!rafId && !document.hidden) loop();
    setTimeout(sampleVignetteColor, 50);
}


export function destroyMobileWeatherBackground() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    clearInterval(flashTimer);
    flashTimer = null;
    clearInterval(windPollTimer);
    windPollTimer = null;

    const content = document.getElementById('m-content');
    if (content && scrollBlurHandler) content.removeEventListener('scroll', scrollBlurHandler);
    scrollBlurHandler = null;
    scrollBlurPx = 0;
    lightningFlashActive = false;
    clearInterval(vignetteSampleTimer);
    vignetteSampleTimer = null;

    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
    if (visibilityHandler) { document.removeEventListener('visibilitychange', visibilityHandler); visibilityHandler = null; }

    activeLayers = [];
    outgoingLayers = [];
    lightningBolt = null;
    currentPresetKey = null;
}

if (typeof window !== 'undefined') {
    window.wxPreview = (key) => {
        if (!PRESETS[key]) {
            console.warn(`%c[WX Debug] Unknown key "${key}". Available: ${Object.keys(PRESETS).join(', ')}`, 'color:#f87171');
            return;
        }
        debugLockedKey = key;
        setMobileWeatherBackground(key);
        console.log(`%c[WX Debug] Background locked to: "${key}". Call window.wxAuto() to return to real weather.`, 'color:#60a5fa; font-weight:bold');
    };

    window.wxAuto = () => {
        debugLockedKey = null;
        console.log('%c[WX Debug] Returning to real weather on the next update.', 'color:#4ade80; font-weight:bold');
    };

    window.wxList = () => {
        const keys = Object.keys(PRESETS);
        console.table(keys);
        return keys;
    };

    window.wxTier = () => {
        const avgFps = fpsHistory.length ? (fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length) : 0;
        console.log(`Tier: ${currentTier} | density x${qualityMul} | maxDpr ${MAX_DPR} | avgFPS ~${avgFps.toFixed(1)} | manually forced: ${tierManuallyForced}`);
        return { tier: currentTier, qualityMul, maxDpr: MAX_DPR, avgFps, forced: tierManuallyForced };
    };

    window.wxForceTier = (tier) => {
        if (!QUALITY_TIERS[tier]) {
            console.warn(`%c[WX Debug] Unknown tier "${tier}". Available: ${TIER_ORDER.join(', ')}`, 'color:#f87171');
            return;
        }
        tierManuallyForced = true;
        applyTier(tier);
        try { localStorage.setItem('skycast_wx_perf_mode', tier); } catch (e) { /* localStorage unavailable -ignore */ }
        console.log(`%c[WX Debug] Tier manually forced to: ${tier}. Use window.wxAutoTier() to return to automatic mode.`, 'color:#60a5fa; font-weight:bold');
    };

    window.wxAutoTier = () => {
        tierManuallyForced = false;
        try { localStorage.setItem('skycast_wx_perf_mode', 'auto'); } catch (e) { /* localStorage unavailable -ignore */ }
        console.log('%c[WX Debug] Returning to automatic quality adjustment based on FPS.', 'color:#4ade80; font-weight:bold');
    };

    console.log('%c💡 [SkyCast WX] Weather background debug: window.wxPreview("storm"), window.wxList(), window.wxAuto()', 'color:#a78bfa');
    console.log('%c💡 [SkyCast WX] Performance debug: window.wxTier(), window.wxForceTier("low"/"medium"/"high"/"ultra"), window.wxAutoTier()', 'color:#a78bfa');
}