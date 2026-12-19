# SkyCast

SkyCast is a responsive weather web app with a built-in "intelligence feed" layer. It combines a 7-day and hourly forecast, air quality, an interactive world map, weather alerts and animated visuals with a small serverless backend that aggregates external data (NASA, USGS, SpaceX launches, biosphere data, tech news).

It ships two separate interfaces from one codebase: a **desktop dashboard** and a **mobile app-style shell** (switched automatically at 768 px), both synced to the user's account through Firebase.

**Live demo:** [weather-app-6874d.web.app](https://weather-app-6874d.web.app)

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/winter-home-panel.png" alt="SkyCast desktop dashboard, winter" /><br /><sub>Winter</sub></td>
    <td align="center"><img src="docs/screenshots/spring-home-panel.png" alt="SkyCast desktop dashboard, spring" /><br /><sub>Spring</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/summer-home-panel.png" alt="SkyCast desktop dashboard, summer" /><br /><sub>Summer</sub></td>
    <td align="center"><img src="docs/screenshots/autumn-home-panel.png" alt="SkyCast desktop dashboard, autumn" /><br /><sub>Autumn</sub></td>
  </tr>
</table>

The desktop dashboard changes its photo background and glass tint with the season. The whole interface is in English.

---

## Table of contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Architecture](#architecture)
4. [Frontend in detail](#frontend-in-detail)
5. [Backend in detail](#backend-in-detail)
6. [Data model](#data-model)
7. [Security](#security)
8. [Project structure](#project-structure)
9. [Getting started](#getting-started)
10. [Configuration and secrets](#configuration-and-secrets)
11. [Data sources](#data-sources)
12. [Project status](#project-status)

---

## Features

**Weather**
- 7-day forecast cards, plus hourly views for *Today* and *Tomorrow*
- Current conditions, feels-like, min/max, wind, humidity, pressure, sunrise and sunset
- Air quality (US AQI computed from PM2.5/PM10) with a Forecast / Air quality toggle
- "Chance of rain" chart based on hourly precipitation probability
- Weather data refreshes automatically every 2 minutes
- °C / °F switch (mobile also supports km/h / mph, hPa / inHg and 12 h / 24 h)

**Trip planning**
- Travel Planner: enter a start, a destination and a departure time to get a driving route with the forecast for the hour you reach each point, plus warnings for storms, snow, frost, rain, fog and strong gusts

**Locations and search**
- City search with Google Places autocomplete and a history of recent searches
- Saved locations synced across devices
- GPS location button and a configurable startup location (GPS or saved location)
- Global map with weather markers for 480 cities, plus a list of 15 of the world's largest metropolises

**Account**
- Email + password sign-up with a 6-digit email verification code (OTP)
- Google sign-in (including One Tap); GitHub and Apple sign-in in the mobile login panel
- Theme, saved cities, recent searches, notifications, feed subscriptions and the mobile tile layout are stored per user

**Notifications and feeds**
- A priority-based notification engine (toasts, bell panel, unread counters)
- Automatic weather alerts: heatwave, severe storm, freezing conditions, rapid pressure drop, high UV, gale, heavy snow
- Optional subscription feeds: SpaceX launches, NASA picture of the day, cosmic physics facts, USGS earthquakes, Apple and Samsung news, botanical and fauna data for your location

**Visuals**
- Seasonal photo backgrounds (desktop and mobile) with a liquid-glass interface and a staged intro animation after the loading screen
- Animated transitions between Today / Tomorrow / Next 7 days / Air quality and an animated wide-map mode
- Dark and light theme with an animated sun/moon switch
- Animated Lottie weather icons
- Canvas weather background on mobile (rain, clouds, fog, stars, shooting stars, sun glow, dust, frost) that reacts to weather, time of day, season and real wind speed

**Installable and offline-ready**
- Progressive Web App: install it on desktop or phone; offline it opens instantly and shows the last saved weather with an "Offline" badge and the time of the last update

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Vanilla JavaScript (ES modules, no bundler), HTML5, CSS3, Tailwind CSS 3.4 (local CLI build) |
| Animation | GSAP 3.12.5 + ScrollTrigger, dotLottie, HTML canvas |
| Maps | Leaflet 1.9, Google Map Tiles API (2D tiles), Google Maps JavaScript API (Places, Geocoder), Google Routes API (Travel Planner), RainViewer radar overlay |
| UI helpers | Phosphor Icons 2.1 (regular and fill), jQuery 3.7, smooth-scrollbar 8.3 (with Overscroll plugin) |
| Auth and database | Firebase Authentication, Cloud Firestore (Firebase JS SDK 10.8), Google Identity Services |
| Backend | Firebase Cloud Functions v2 (Node.js 24), `firebase-admin`, `nodemailer` |
| Weather data | Open-Meteo (ICON model), OpenWeatherMap (air quality, current weather) |
| Hosting and PWA | Firebase Hosting (security headers, CSP), Service Worker (offline cache), Web App Manifest |
| Tooling | Firebase CLI and Emulator Suite, Tailwind CLI (npm scripts), Git |

---

## Architecture

```
┌─────────────────────────────── Browser ───────────────────────────────┐
│  index.html                                                           │
│   ├─ deviceMode.js ── picks desktop (style.css) or mobile (style-     │
│   │                   mobile.css) at 768 px and reacts to resizes     │
│   ├─ main.js ──────── orchestrates auth, state, search, views, feeds  │
│   ├─ api/ ─────────── Open-Meteo client + refresh scheduler           │
│   ├─ ui/ ──────────── layout (map/chart), mobile shell, background    │
│   └─ services/ ────── notification engine                             │
└───────┬──────────────────────┬──────────────────────┬─────────────────┘
        │                      │                      │
        ▼                      ▼                      ▼
  Open-Meteo,            Firebase Auth +        Cloud Functions (v2)
  RainViewer,            Firestore              ├─ getGoogleWeather
  Nominatim, Google      (users, emailOtps)     ├─ fetchExternalService
  Maps/Tiles                                    └─ manageEmailVerification
                                                      │
                                                      ▼
                                        OpenWeatherMap, NASA, USGS,
                                        The Space Devs, GBIF, RSS feeds, SMTP
```

The browser talks directly to Open-Meteo for forecasts. Anything that needs a secret key or CORS-unfriendly sources (OpenWeatherMap, NASA, RSS feeds, e-mail) goes through the Cloud Functions proxy.

---

## Frontend in detail

### Entry point and device modes

`src/index.html` contains both layouts: the desktop dashboard (`#app-root`) and the mobile shell (`#mobile-shell`). An inline script picks the mode before first paint and enables only the matching stylesheet. `js/deviceMode.js` then keeps it in sync: it watches `matchMedia('(max-width: 768px)')`, swaps stylesheets, prefetches the opposite stylesheet during idle time, lazy-loads GSAP on mobile and notifies subscribers through `onChange`. `js/ui/loader.js` shows a five-step loading screen once per session.

### Desktop dashboard

- **Sidebar**: saved locations, the *Advanced Settings* panel and sign-out. The settings panel contains core units (°C/°F), clear cache, telemetry report, auto-refresh and the Notification Center where feeds are followed or unfollowed.
- **Header**: city search (Google Places autocomplete, recent searches), GPS button, dark/light switch and the notification bell.
- **Main area**: *Today / Tomorrow / Next 7 days* tabs, Forecast / Air quality toggle and the **Global map**.
- **Global map** (`ui/layout.js`): a Leaflet map using Google 2D tiles in matching dark and light styles. It shows weather markers for 480 cities from `cities.json`, fetched in batches of 10 from Open-Meteo with a 30-minute cache and a 5-minute pause if the API returns HTTP 429. It also offers a wide mode, layer switch, zoom controls and "my location".
- **Right column**: chance-of-rain chart and a scrollable list of large cities with current conditions.

### Mobile shell

Built as a vertical stack of frosted-glass cards (`ui/mobileShell.js`):

| Card | What it shows |
| --- | --- |
| Hero | City, temperature, description, min/max, feels like; sticky location pill on scroll |
| Hourly strip | Next hours with a temperature graph and precipitation row, expandable to 48 hours |
| Alert carousel | Today, tomorrow, temperature trend and the following days |
| Daily list | Daily summary including yesterday |
| Activity | 3-hour outlook for running, cycling and gardening, rated from temperature, weather code and rain chance |
| Radar | RainViewer precipitation overlay on a Leaflet map |
| AQI and pollen | US AQI plus tree, grass and weed pollen levels (Open-Meteo air quality API) |
| Metrics grid | UV index, humidity, wind compass, dew point, pressure gauge, visibility |
| Sun and moon | Sun arc with sunrise/sunset, moon phase, moonrise and moonset |

Other mobile behaviour:
- **Drag-to-reorder tiles**; the order is saved locally and to Firestore.
- **Swipe** between saved cities and navigation dots in the bottom hub.
- **Search and map panel**: search or tap the map, with a popup (Details / Add) and Nominatim reverse geocoding.
- **Login panel**: email/password with OTP boxes, plus Apple, Google and GitHub buttons.
- **Settings panel**: background performance (Auto, Low, Medium, High, Ultra), temperature / wind / pressure units, 12 h / 24 h and startup location.

### Desktop visuals

- **Seasonal backgrounds** (`ui/desktopBackground.js`, `assets/backgrounds/`): one optimised WebP photo per season for desktop and for mobile, shown behind frosted "liquid glass" panels (blur, saturation and a soft sheen defined as shared CSS variables).
- **View transitions** (`ui/viewTransition.js`): animated switching between Today, Tomorrow, Next 7 days and Air quality.
- **Intro** (`ui/appIntro.js`, `ui/loader.js`): after the loading screen the interface builds itself in acts (header, forecast tiles, rain chart, city cards, map). The motion is plain CSS attached to selectors, so tiles and markers that are re-rendered or arrive late animate as well. It is skipped for `prefers-reduced-motion`.
- **Wide map mode** (`css/glassFixes.css`): the day tiles fade out one by one while the map grows in both directions. Only the tiles themselves are faded (never their parent), because a parent with `opacity` below 1 switches off the backdrop blur of the glass cards inside it.
- **Search suggestions** (`ui/searchMotion.js`): rows animate in once when the list opens; the list closes on any press outside it, even over widgets that stop click propagation (map controls, popups).

### Travel Planner (`ui/travelPlanner.js`)

A full-screen map with a floating glass panel (a bottom sheet on phones). The route comes from the Google Routes API (`computeRoutes`, driving, GeoJSON polyline). The route is sampled at 6 points evenly spaced by distance, the arrival time at each point is estimated proportionally to the distance, and one Open-Meteo request returns the hourly forecast for all points. Each point gets an icon, temperature, rain chance and gusts, and is flagged for storm, freezing rain, snow, frost, rain of 50% or more, fog or gusts of 55 km/h or more. The route is drawn with an animated stroke. Limits: departure up to 14 days ahead, travel time without live traffic, signed-in users only (the same gate as the world map, which keeps paid API usage in check).

### PWA and offline mode (`sw.js`, `js/pwa.js`, `manifest.webmanifest`)

| Request | Strategy |
| --- | --- |
| HTML, JS, CSS | Network first, falls back to the precached copy offline |
| `assets/` (images, fonts, backgrounds) | Cache first (only the photos that were actually shown are stored) |
| CDN libraries (Leaflet, GSAP, Firebase SDK, Lottie, fonts) | Stale while revalidate |
| Weather data (Open-Meteo, Cloud Functions) | Network first; offline the last saved response is served and the page shows an "Offline" pill with the time it was saved |
| Firebase Auth, Firestore, Google tiles, Routes API, any non-GET request | Never cached |

The cache version is set by `VERSION` in `sw.js`; bump it whenever the precache list changes.

### Weather background (`ui/weatherBackground.js`)

A single canvas composed of independent particle layers (rain with splashes, parallax clouds, banded fog, stars, moon, shooting stars, sun glow with lens flare, dust, frost). Each weather preset is a combination of layers, with seasonal colour overrides. Production safeguards include:
- adaptive quality tiers driven by live FPS measurement (or forced manually in settings)
- `prefers-reduced-motion` support (gradient only)
- rendering paused while the tab is hidden
- `ResizeObserver` for viewport changes and density scaled to screen area
- smooth crossfade when the weather changes

### Weather data pipeline (`api/`)

- **`openMeteo.js`**: forecast, hourly and daily-summary fetchers. Identical in-flight requests are merged (request coalescing), hourly requests are batched through a microtask, and results are reused when coordinates differ by less than 0.01°. Uses a single model (`icon_seamless`), because mixing models changes Open-Meteo's field names.
- **`weatherScheduler.js`**: a pub/sub scheduler that refreshes the active location every 2 minutes with one combined hourly + daily request. A newer request aborts the previous one, and HTTP 503/429 are retried up to 3 times with exponential backoff and jitter.
- **`utils/weatherUtils.js`**: unit conversion, WMO weather code to icon mapping and text descriptions.

### Notification engine (`services/notifications.js`)

Notifications have five priority levels (critical, high alert, warning, info, news) and are kept in a sorted queue with de-duplication and a maximum queue size. They appear as toasts and in the bell panel with unread dots, expand/collapse animations and relative timestamps. Weather alert rules run once per session on today's and tomorrow's data. The state is persisted to Firestore and `localStorage`, and a telemetry object counts processed and dropped items. Notification titles are HTML-escaped and descriptions pass through a sanitizer that keeps only the meta header markup, so third-party feed content can never inject HTML.

### Feed subscriptions

Followed feeds are fetched through `fetchExternalService` with a 10-second timeout. Botanical and fauna feeds are cached client-side: the active item rotates every 5 minutes and the cloud is queried at most every 10 minutes.

---

## Backend in detail

The backend lives in `src/js/functions` and is deployed as three public HTTPS Cloud Functions (v2, CORS enabled, capped at 10 instances). Secrets are provided through Firebase Secret Manager. `lat` and `lon` are validated (numeric, within range) before they reach any upstream URL; invalid values return `400`.

### `getGoogleWeather`

Proxy to OpenWeatherMap that keeps the API key off the client. Secret: `OWM_API_KEY`.

| Request | Result |
| --- | --- |
| `?lat=&lon=` | Current weather, with added `temperature`, `conditionCode` and `isDay` fields |
| `?lat=&lon=&type=aqi` | Air pollution forecast (used for the AQI view) |

### `fetchExternalService`

One endpoint that fans out to many sources, selected by `?serviceId=`. Secret: `NASA_API_KEY`. Every response has the shape `{ success, source, data }`, and most services return a cached fallback payload when the upstream source fails.

| `serviceId` | Source | Notes |
| --- | --- | --- |
| `spacex_launch` | The Space Devs Launch Library 2.2 | Next upcoming SpaceX launch, mapped to a SpaceX-API-like structure |
| `nasa_deep_space` | NASA APOD | Falls back to a mirrored entry when NASA returns 429/503 |
| `cosmic_physics` | Built-in list | Random theoretical-physics fact with its formula |
| `usgs_seismology` | USGS | Latest earthquake from the M2.5+ daily feed |
| `apple_ecosystem` | MacRumors, 9to5Mac (RSS) | Merged news items |
| `samsung_galaxy` | SamMobile, Samsung Newsroom (RSS) | Falls back to the official newsroom |
| `botanical_intel` | ScienceDaily / Phys.org (RSS) + NASA POWER | With `lat` and `lon`, adds satellite metrics for the location |
| `fauna_telemetry` | ScienceDaily / Phys.org (RSS) + GBIF | With `lat` and `lon`, adds up to 3 unique species observed within roughly 80 km |

A universal RSS/Atom parser normalises titles, descriptions, authors, dates and thumbnails across all feeds.

### `manageEmailVerification`

Email verification for sign-up (SMTP through `nodemailer`). Secrets: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.

| `?action=` | Request | Behaviour |
| --- | --- | --- |
| `send-code` | body `{ email }` | Rejects invalid addresses and existing accounts (409), enforces a 60 s resend cooldown and a per-IP limit (10 per hour), generates a 6-digit code with `crypto.randomInt`, stores only its salted SHA-256 hash (valid for 10 minutes) in `emailOtps` and e-mails the code |
| `verify-code` | body `{ email, code }` | Per-IP limit (60 per hour), at most 5 attempts per code, timing-safe hash comparison. On success the document is replaced by a `verified` marker instead of being deleted |
| `mark-verified` | header `Authorization: Bearer <Firebase ID token>` | Verifies the token, then sets `emailVerified` only if that account's email was verified with a code within the last 30 minutes. The marker is consumed afterwards |

---

## Data model

**Cloud Firestore**

| Collection / document | Contents | Access |
| --- | --- | --- |
| `users/{uid}` | `savedLocations`, `lastSearches` (last 10), `theme`, `mobileLayout`, `notifications`, `subscribedServices` (followed feeds), `preferredUnit`, `lastUpdated`, `updatedAt` | Owner only (see [Security](#security)) |
| `emailOtps/{email}` | `codeHash`, `salt`, `expiresAt`, `lastSentAt`, `attempts`, then `verified` and `verifiedAt` (temporary) | Cloud Functions only |
| `rateLimits/{hash}` | `windowStart`, `count`, `expireAt` (per-IP counters, IP stored only as a hash) | Cloud Functions only; removed by a Firestore TTL policy on `expireAt` |

**Browser storage** keeps the same preferences locally for fast startup (theme, units, saved locations, active location, mobile layout, feed caches).

---

## Security

- **Firestore rules** (`firestore.rules`): a user can read and write only their own `users/{uid}` document, with a whitelist of fields plus type and size checks. Every other collection (`emailOtps`, `rateLimits`) is closed to clients; Cloud Functions reach it through the Admin SDK.
- **E-mail verification**: OTP codes are generated with a cryptographic RNG and stored as salted hashes. `mark-verified` requires a valid Firebase ID token and a recently verified code for the same address.
- **Abuse protection**: per-IP rate limits on `send-code` and `verify-code`, a resend cooldown, an attempt limit per code, a cap on Cloud Functions instances and strict validation of coordinates.
- **XSS protection**: untrusted text (feed items, place names, profile data) is escaped with `utils/escapeHtml.js` before it reaches `innerHTML`, inline handler arguments are passed as JSON-encoded attribute values, and notification descriptions are sanitized.
- **Browser hardening**: `firebase.json` sets a Content-Security-Policy with explicit script, connect, image and frame allowlists, plus `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` and `Permissions-Policy`. The service worker never caches authenticated or non-GET requests.
- **Supply chain**: third-party scripts and stylesheets are pinned to exact versions and loaded with Subresource Integrity hashes where the file is self-contained. Tailwind is built locally and committed as `src/css/tailwind.css`.
- **Secrets**: API keys and SMTP credentials live in Firebase Secret Manager. Browser keys are restricted by HTTP referrer and API in the Google Cloud console, and quotas plus a budget alert limit the cost of the paid APIs (Routes, Places, Map Tiles). Service-account files and `.env` files are git-ignored.

---

## Project structure

```
.
├── docs/
│   └── screenshots/                # README screenshots (one per season)
├── src/
│   ├── index.html                  # desktop + mobile markup, third-party scripts
│   ├── sw.js                       # service worker (offline cache)
│   ├── manifest.webmanifest        # PWA manifest
│   ├── assets/
│   │   ├── backgrounds/            # seasonal WebP photos (desktop and mobile)
│   │   ├── icons/                  # PWA icons (180, 192, 512, maskable)
│   │   ├── fonts/  images/
│   │   └── weather.png
│   ├── css/
│   │   ├── core.css                # shared base styles and variables
│   │   ├── style.css               # desktop styles
│   │   ├── style-mobile.css        # mobile styles
│   │   ├── theme-switch.css        # animated dark/light switch
│   │   ├── load.css                # loading screen and desktop intro
│   │   ├── glassFixes.css          # glass suggestions, wide-map choreography
│   │   ├── travelPlanner.css       # Travel Planner view
│   │   ├── pwa.css                 # offline pill
│   │   ├── tailwindInput.css       # Tailwind entry file (@tailwind directives)
│   │   └── tailwind.css            # generated by "npm run build:css" (committed)
│   └── js/
│       ├── main.js                 # app orchestration, auth, search, views, feeds
│       ├── deviceMode.js           # desktop/mobile switching
│       ├── pwa.js                  # service worker registration, offline pill
│       ├── cities.json             # 480 cities for the world map
│       ├── api/
│       │   ├── openMeteo.js        # forecast client (dedup, batching, cache)
│       │   └── weatherScheduler.js # periodic refresh with retry/backoff
│       ├── config/firebase.js      # Firebase init and endpoint URLs
│       ├── services/notifications.js
│       ├── ui/
│       │   ├── layout.js           # Leaflet map, rain chart, scroll lists
│       │   ├── mobileShell.js      # mobile cards, panels, reorder, radar
│       │   ├── travelPlanner.js    # route + forecast along the route
│       │   ├── weatherBackground.js
│       │   ├── desktopBackground.js
│       │   ├── viewTransition.js
│       │   ├── appIntro.js
│       │   ├── searchMotion.js
│       │   ├── hourlyForecast.js
│       │   ├── theme.js
│       │   └── loader.js
│       ├── utils/
│       │   ├── weatherUtils.js
│       │   ├── googleTiles.js      # Google Map Tiles session + Leaflet layer
│       │   ├── networkNotice.js    # fetch wrapper with user-facing notices
│       │   ├── mapGate.js          # sign-in gate for paid map features
│       │   ├── domActions.js
│       │   └── escapeHtml.js       # HTML escaping helpers
│       └── functions/              # Firebase Cloud Functions (Node 24)
│           ├── index.js
│           └── package.json
├── firebase.json                   # hosting + security headers, functions, emulator ports
├── firestore.rules                 # Firestore security rules
├── package.json                    # Tailwind build scripts
├── package-lock.json
├── tailwind.config.js              # Tailwind content paths
├── jsconfig.json
└── .firebaserc                     # Firebase project alias
```

---

## Getting started

### Prerequisites

- Node.js 24 and npm
- Firebase CLI (`npm install -g firebase-tools`)
- A Firebase project with Authentication (Email/Password, Google, GitHub, Apple as needed) and Firestore enabled
- API keys: Google Maps Platform (Maps JavaScript API, Places API, Map Tiles API and Routes API enabled), OpenWeatherMap, NASA, plus SMTP credentials

### 1. Clone

```bash
git clone https://github.com/vscode-magic/weather.git
cd weather
```

### 2. Configure Firebase

```bash
firebase login
firebase use --add          # select your project
```

Then replace the placeholders listed in [Configuration and secrets](#configuration-and-secrets).

### 3. Run the backend locally

```bash
cd src/js/functions
npm install
cd ../../..
firebase emulators:start
```

The emulators use these ports: Functions 5002, Firestore 8081, Emulator UI 4002. For local secrets, create `src/js/functions/.secret.local` (keep it out of Git) with entries like `OWM_API_KEY=...` and `NASA_API_KEY=...`.

### 4. Build the CSS and serve the frontend

Install the dev dependency once and build Tailwind (the generated `src/css/tailwind.css` is committed, so you only need to rebuild after adding new Tailwind classes):

```bash
npm install
npm run build:css       # or: npm run watch:css while developing
```

Then serve the `src/` folder with any static server, for example:

```bash
npx serve src
```

Or use the Firebase Hosting emulator, which also applies the security headers and serves the service worker from the site root: `firebase emulators:start` (Hosting on port 5000).

On `localhost` the app uses the deployed functions. To send feed requests to the local emulator instead, open the page with `?emulator=1` (for example `http://localhost:3000/?emulator=1`).

### 5. Deploy the backend and the Firestore rules

```bash
firebase functions:secrets:set OWM_API_KEY
firebase functions:secrets:set NASA_API_KEY
firebase functions:secrets:set SMTP_HOST   # and SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
firebase deploy --only functions
firebase deploy --only firestore:rules
```

In the Firebase console, add a Firestore TTL policy for the collection group `rateLimits` on the field `expireAt` so old rate-limit counters are removed automatically.

After deploying, update the function URLs in `src/js/config/firebase.js`. The frontend is static; the project is hosted on Firebase Hosting:

```bash
firebase deploy --only hosting
```

The security headers and cache rules for the service worker live in `firebase.json`; on another host they have to be configured there as well.

---

## Configuration and secrets

| What | Where to set it |
| --- | --- |
| Firebase web config and Cloud Function URLs | `src/js/config/firebase.js` |
| Google Maps JavaScript API key | `<script>` tag in `src/index.html` |
| Google Map Tiles API key (also used by the Travel Planner for the Routes API) | `GOOGLE_MAPS_TILES_KEY` in `src/js/utils/googleTiles.js` and `src/js/ui/layout.js` |
| Google Identity Services client ID | `src/js/main.js` (One Tap initialisation) |
| OpenWeatherMap, NASA, SMTP credentials | Firebase Secret Manager (never in the repository) |

Browser keys (Firebase web config, Google Maps keys) are visible to anyone using the app, so **restrict them** by HTTP referrer and by API in the Google Cloud console. Server credentials, such as service-account files, `.env` files and SMTP passwords, must never be committed.

---

## Data sources

[Open-Meteo](https://open-meteo.com) (forecast and air quality) · [OpenWeatherMap](https://openweathermap.org) · [RainViewer](https://www.rainviewer.com/api.html) · [NASA APOD and NASA POWER](https://api.nasa.gov) · [USGS Earthquake Hazards](https://earthquake.usgs.gov) · [The Space Devs](https://thespacedevs.com) · [GBIF](https://www.gbif.org) · [Nominatim / OpenStreetMap](https://nominatim.org) · Google Maps Platform (Map Tiles, Places, Routes) · ScienceDaily, Phys.org, MacRumors, 9to5Mac, SamMobile and Samsung Newsroom RSS feeds.

---

## Project status

SkyCast is a working portfolio project, deployed on Firebase Hosting. The desktop and mobile interfaces, accounts with cloud sync, the notification feeds, the Travel Planner and offline mode are implemented.

Ideas for the next iteration:
- Save and share planned trips, and compare alternative departure times
- Push notifications for severe weather alerts
- Automated tests for the weather pipeline and the Cloud Functions
- Additional interface languages (the UI is English only today)