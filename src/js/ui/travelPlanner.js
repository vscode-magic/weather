/**
 * SkyCast Travel Planner: driving route (Google Routes API) + forecast at the hour you pass each point.
 */
import { GOOGLE_MAPS_TILES_KEY, DARK_MAP_STYLE, createGoogleTileLayer } from '../utils/googleTiles.js';
import { fetchWithNotice } from '../utils/networkNotice.js';

const POINTS = 6;
const MAX_DAYS = 14;
let dialog, map, routeLayer;

const $ = (sel) => dialog.querySelector(sel);
const toInput = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => window.matchMedia('(max-width: 767px)').matches;

function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'tp';
    dialog.setAttribute('aria-label', 'Travel Planner');
    dialog.innerHTML = `
        <div class="tp-map"></div>
        <button type="button" class="tp-close" aria-label="Close"><i class="ph ph-x"></i></button>
        <section class="tp-panel">
            <h2>Travel Planner</h2>
            <form>
                <div class="tp-group">
                    <label><span>From</span><input name="from" required autocomplete="off" placeholder="City or address"></label>
                    <label><span>To</span><input name="to" required autocomplete="off" placeholder="City or address"></label>
                    <label><span>Leave</span><input name="depart" type="datetime-local" required></label>
                </div>
                <button type="submit">Check route</button>
            </form>
            <p class="tp-status" role="status"></p>
            <ol class="tp-list"></ol>
        </section>`;
    document.body.appendChild(dialog);
    $('.tp-close').addEventListener('click', close);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    $('form').addEventListener('submit', onSubmit);
}

function close() {
    dialog.classList.add('tp-closing');
    setTimeout(() => { dialog.classList.remove('tp-closing'); dialog.close(); }, still() ? 0 : 260);
}

function initMap() {
    map = L.map($('.tp-map'), { zoomControl: false }).setView([52, 19], 6);
    createGoogleTileLayer({ apiKey: GOOGLE_MAPS_TILES_KEY, styles: DARK_MAP_STYLE, maxZoom: 20 }).addTo(map);
    // Google attribution must stay visible: the bottom sheet covers the bottom edge on phones
    map.attributionControl.setPosition(narrow() ? 'topleft' : 'bottomright').addAttribution('Map data © Google');
    routeLayer = L.layerGroup().addTo(map);
}

function open() {
    if (!dialog) build();
    const depart = $('[name=depart]');
    depart.min = toInput(new Date());
    depart.max = toInput(new Date(Date.now() + MAX_DAYS * 864e5));
    if (!depart.value || depart.value < depart.min) depart.value = depart.min;
    dialog.showModal();
    if (!map) initMap();
    map.invalidateSize();
}

async function fetchRoute(from, to) {
    const res = await fetchWithNotice('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': GOOGLE_MAPS_TILES_KEY,
            'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline'
        },
        body: JSON.stringify({
            origin: { address: from },
            destination: { address: to },
            travelMode: 'DRIVE',
            polylineEncoding: 'GEO_JSON_LINESTRING'
        })
    });
    if (!res.ok) {
        const reason = (await res.json().catch(() => null))?.error?.message || 'No details.';
        throw new Error(`Route service error ${res.status}: ${reason}`);
    }
    const route = (await res.json()).routes?.[0];
    if (!route) throw new Error('No driving route found. Try a more precise place name.');
    return {
        line: route.polyline.geoJsonLinestring.coordinates.map(([lon, lat]) => [lat, lon]),
        seconds: parseInt(route.duration, 10) || 0,
        meters: route.distanceMeters || 0
    };
}

// Points evenly spaced by distance; arrival time is assumed proportional to distance.
function samplePoints(line) {
    const total = [0];
    for (let i = 1; i < line.length; i++) total.push(total[i - 1] + L.latLng(line[i - 1]).distanceTo(line[i]));
    return Array.from({ length: POINTS }, (_, n) => {
        const fraction = n / (POINTS - 1);
        const i = total.findIndex((d) => d >= total[total.length - 1] * fraction);
        return { pos: line[i < 0 ? line.length - 1 : i], fraction };
    });
}

async function addWeather(points, depart, seconds) {
    const url = 'https://api.open-meteo.com/v1/forecast'
        + `?latitude=${points.map((p) => p.pos[0].toFixed(4)).join(',')}`
        + `&longitude=${points.map((p) => p.pos[1].toFixed(4)).join(',')}`
        + '&hourly=temperature_2m,precipitation_probability,weather_code,wind_gusts_10m'
        + '&timeformat=unixtime&forecast_days=16';
    const res = await fetchWithNotice(url);
    if (!res.ok) throw new Error('The weather service is unavailable right now.');
    const data = await res.json();

    return points.map((point, n) => {
        const eta = new Date(depart.getTime() + point.fraction * seconds * 1000);
        const h = data[n].hourly;
        const i = h.time.findIndex((t) => Math.abs(t * 1000 - eta) <= 1800000);
        if (i < 0 || h.temperature_2m[i] == null) throw new Error('No forecast that far ahead. Pick an earlier departure.');
        return {
            ...point, eta,
            temp: h.temperature_2m[i],
            rain: h.precipitation_probability[i] ?? 0,
            code: h.weather_code[i],
            gust: h.wind_gusts_10m[i] ?? 0
        };
    });
}

function describe(p) {
    const c = p.code;
    const [icon, label] =
        c >= 95 ? ['ph-cloud-lightning', 'Thunderstorm'] :
        (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['ph-cloud-snow', 'Snow'] :
        c >= 51 ? ['ph-cloud-rain', 'Rain'] :
        c >= 45 ? ['ph-cloud-fog', 'Fog'] :
        c >= 2 ? ['ph-cloud', 'Cloudy'] : ['ph-sun', 'Clear'];

    // Thresholds are in the API units: °C and km/h
    const warnings = [];
    if (c >= 95) warnings.push('Storm');
    if ([56, 57, 66, 67].includes(c)) warnings.push('Freezing rain');
    else if (label === 'Snow') warnings.push('Snow');
    else if (p.temp <= 0) warnings.push('Frost');
    if (label === 'Rain' && p.rain >= 50) warnings.push('Rain');
    if (label === 'Fog') warnings.push('Low visibility');
    if (p.gust >= 55) warnings.push('Strong wind');
    return { icon, label, warnings };
}

const formatTemp = (c) => window.currentUnit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
const formatWind = (k) => window.currentWindUnit === 'mph' ? `${Math.round(k / 1.609344)} mph` : `${Math.round(k)} km/h`;
const formatTime = (d) => d.toLocaleString('en-US', {
    weekday: 'short', hour: 'numeric', minute: '2-digit',
    hour12: (window.currentTimeFormat || localStorage.getItem('skycast_time_format')) !== '24h'
});

// Fits the route into the part of the map that the panel does not cover
function fitRoute(bounds) {
    const panel = $('.tp-panel').getBoundingClientRect();
    map.invalidateSize();
    map.fitBounds(bounds, {
        animate: false,
        paddingTopLeft: narrow() ? [32, 70] : [panel.right + 40, 60],
        paddingBottomRight: narrow() ? [32, panel.height + 24] : [60, 60]
    });
}

function render(route, points) {
    const minutes = Math.round(route.seconds / 60);
    const alerts = points.filter((p) => describe(p).warnings.length).length;
    $('.tp-status').innerHTML = `<strong>${Math.floor(minutes / 60)} h ${minutes % 60} min</strong>
        <span>${Math.round(route.meters / 1000)} km, without traffic</span>
        <em class="${alerts ? 'tp-alert' : ''}">${alerts ? `${alerts} of ${POINTS} points need care` : 'No warnings'}</em>`;

    routeLayer.clearLayers();
    $('.tp-list').innerHTML = points.map((p, n) => {
        const d = describe(p);
        const name = n === 0 ? 'Start' : n === POINTS - 1 ? 'Destination' : `${Math.round(route.meters * p.fraction / 1000)} km`;
        return `<li style="--i:${n}" class="${d.warnings.length ? 'tp-warn' : ''}">
            <div><strong>${name}</strong><small>${formatTime(p.eta)}</small></div>
            <i class="ph ${d.icon}" title="${d.label}"></i>
            <b>${formatTemp(p.temp)}</b>
            <p>${d.label} · Rain ${p.rain}% · Gusts ${formatWind(p.gust)}${d.warnings.length ? `<em>${d.warnings.join(' · ')}</em>` : ''}</p></li>`;
    }).join('');

    const line = L.polyline(route.line, { color: '#0a84ff', weight: 5, lineCap: 'round' }).addTo(routeLayer);
    fitRoute(line.getBounds());
    points.forEach((p) => L.circleMarker(p.pos, {
        radius: 6, color: '#fff', weight: 2, fillOpacity: 1,
        fillColor: describe(p).warnings.length ? '#ff9f0a' : '#30d158'
    }).bindTooltip(formatTemp(p.temp)).addTo(routeLayer));

    const path = line.getElement();
    if (path && !still()) {
        const length = path.getTotalLength();
        path.animate([
            { strokeDasharray: length, strokeDashoffset: length },
            { strokeDasharray: length, strokeDashoffset: 0 }
        ], { duration: 1400, easing: 'cubic-bezier(.65,0,.35,1)' });
    }
}

async function onSubmit(event) {
    event.preventDefault();
    const status = $('.tp-status');
    // Same rule as for the maps: signed-in users only (saves paid API requests)
    if (window.__skycastMapAllowed !== true) {
        dialog.close();
        window.dispatchEvent(new CustomEvent('skycast:request-login'));
        return;
    }
    if (!navigator.onLine) { status.textContent = 'You are offline. Connect to the internet to plan a trip.'; return; }
    const form = new FormData(event.target);
    const button = $('[type=submit]');
    button.disabled = true;
    $('.tp-list').innerHTML = '';
    routeLayer.clearLayers();
    status.textContent = 'Checking the route…';
    try {
        const route = await fetchRoute(form.get('from').trim(), form.get('to').trim());
        const points = await addWeather(samplePoints(route.line), new Date(form.get('depart')), route.seconds);
        render(route, points);
    } catch (err) {
        console.error('[Travel Planner]', err);
        status.textContent = err instanceof TypeError ? 'Something went wrong. Try again.' : err.message;
    } finally {
        button.disabled = false;
    }
}

document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-planner]')) open();
});
document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('div[data-open-planner]')) {
        e.preventDefault();
        open();
    }
});
