# SkyCast

SkyCast is a responsive weather web app with a built-in "intelligence feed" layer. It combines a 7-day and hourly forecast, air quality, an interactive world map, weather alerts and animated visuals with a small serverless backend that aggregates external data (NASA, USGS, SpaceX launches, biosphere data, tech news).

It ships two separate interfaces from one codebase: a **desktop dashboard** and a **mobile app-style shell** (switched automatically at 768 px), both synced to the user's account through Firebase.

![SkyCast – application overview](docs/screenshots/skycast.png)

---

## Table of contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Architecture](#architecture)
4. [Frontend in detail](#frontend-in-detail)
5. [Backend in detail](#backend-in-detail)
6. [Data model](#data-model)
7. [Project structure](#project-structure)
8. [Getting started](#getting-started)
9. [Configuration and secrets](#configuration-and-secrets)
10. [Data sources](#data-sources)
11. [Project status](#project-status)

---

## Features

**Weather**
- 7-day forecast cards, plus hourly views for *Today* and *Tomorrow*
- Current conditions, feels-like, min/max, wind, humidity, pressure, sunrise and sunset
- Air quality (US AQI computed from PM2.5/PM10) with a Forecast / Air quality toggle
- "Chance of rain" chart based on hourly precipitation probability
- Weather data refreshes automatically every 2 minutes
- °C / °F switch (mobile also supports km/h / mph, hPa / inHg and 12 h / 24 h)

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
- Dark and light theme with an animated sun/moon switch
- Animated Lottie weather icons
- Canvas weather background on mobile (rain, clouds, fog, stars, shooting stars, sun glow, dust, frost) that reacts to weather, time of day, season and real wind speed

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Vanilla JavaScript (ES modules, no bundler), HTML5, CSS3, Tailwind CSS (CDN) |
| Animation | GSAP 3.12 + ScrollTrigger, dotLottie, HTML canvas |
| Maps | Leaflet 1.9, Google Map Tiles API (2D tiles), Google Maps JavaScript API (Places, Geocoder), RainViewer radar overlay |
| UI helpers | Phosphor Icons, jQuery, smooth-scrollbar (with Overscroll plugin) |
| Auth and database | Firebase Authentication, Cloud Firestore (Firebase JS SDK 10.8), Google Identity Services |
| Backend | Firebase Cloud Functions v2 (Node.js 24), `firebase-admin`, `nodemailer` |
| Weather data | Open-Meteo (ICON model), OpenWeatherMap (air quality, current weather) |
| Tooling | Firebase CLI and Emulator Suite, Git |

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

Notifications have five priority levels (critical, high alert, warning, info, news) and are kept in a sorted queue with de-duplication and a maximum queue size. They appear as toasts and in the bell panel with unread dots, expand/collapse animations and relative timestamps. Weather alert rules run once per session on today's and tomorrow's data. The state is persisted to Firestore and `localStorage`, and a telemetry object counts processed and dropped items.

### Feed subscriptions

Followed feeds are fetched through `fetchExternalService` with a 10-second timeout. Botanical and fauna feeds are cached client-side: the active item rotates every 5 minutes and the cloud is queried at most every 10 minutes.

---

## Backend in detail

The backend lives in `src/js/functions` and is deployed as three public HTTPS Cloud Functions (v2, CORS enabled). Secrets are provided through Firebase Secret Manager.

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

| `?action=` | Body | Behaviour |
| --- | --- | --- |
| `send-code` | `{ email }` | Rejects invalid addresses and existing accounts (409), enforces a 60 s resend cooldown, stores a 6-digit code valid for 10 minutes in the `emailOtps` collection and e-mails it |
| `verify-code` | `{ email, code }` | Allows at most 5 attempts, deletes the code after success or expiry |
| `mark-verified` | `{ uid }` | Sets `emailVerified` on the Firebase user after the client creates the account |

---

## Data model

**Cloud Firestore**

| Collection / document | Contents |
| --- | --- |
| `users/{uid}` | `savedLocations`, `lastSearches` (last 10), `theme`, `mobileLayout`, notifications, `subscribedServices` (followed feeds), `lastUpdated` |
| `emailOtps/{email}` | `code`, `expiresAt`, `lastSentAt`, `attempts` (temporary, server-side only) |

**Browser storage** keeps the same preferences locally for fast startup (theme, units, saved locations, active location, mobile layout, feed caches).

---

## Project structure

```
.
├── docs/
│   └── screenshot.png              # README screenshot
├── src/
│   ├── index.html                  # desktop + mobile markup, third-party scripts
│   ├── assets/                     # fonts and images
│   ├── css/
│   │   ├── core.css                # shared base styles and variables
│   │   ├── style.css               # desktop styles
│   │   ├── style-mobile.css        # mobile styles
│   │   ├── theme-switch.css        # animated dark/light switch
│   │   └── load.css                # loading screen
│   └── js/
│       ├── main.js                 # app orchestration, auth, search, views, feeds
│       ├── deviceMode.js           # desktop/mobile switching
│       ├── cities.json             # 480 cities for the world map
│       ├── api/
│       │   ├── openMeteo.js        # forecast client (dedup, batching, cache)
│       │   └── weatherScheduler.js # periodic refresh with retry/backoff
│       ├── config/firebase.js      # Firebase init and endpoint URLs
│       ├── services/notifications.js
│       ├── ui/
│       │   ├── layout.js           # Leaflet map, rain chart, scroll lists
│       │   ├── mobileShell.js      # mobile cards, panels, reorder, radar
│       │   ├── weatherBackground.js
│       │   ├── hourlyForecast.js
│       │   ├── theme.js
│       │   └── loader.js
│       ├── utils/weatherUtils.js
│       └── functions/              # Firebase Cloud Functions (Node 24)
│           ├── index.js
│           └── package.json
├── firebase.json                   # functions + emulator ports
└── .firebaserc                     # Firebase project alias
```

---

## Getting started

### Prerequisites

- Node.js 24 and npm
- Firebase CLI (`npm install -g firebase-tools`)
- A Firebase project with Authentication (Email/Password, Google, GitHub, Apple as needed) and Firestore enabled
- API keys: Google Maps (Maps JavaScript + Places + Map Tiles), OpenWeatherMap, NASA, plus SMTP credentials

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

### 4. Serve the frontend

There is no build step. Serve the `src/` folder with any static server, for example:

```bash
npx serve src
```

On `localhost`, the feed requests go to the local emulator; all other traffic uses the deployed functions.

### 5. Deploy the backend

```bash
firebase functions:secrets:set OWM_API_KEY
firebase functions:secrets:set NASA_API_KEY
firebase functions:secrets:set SMTP_HOST   # and SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
firebase deploy --only functions
```

After deploying, update the function URLs in `src/js/config/firebase.js`. The frontend is static and can be hosted on any static host.

---

## Configuration and secrets

| What | Where to set it |
| --- | --- |
| Firebase web config and Cloud Function URLs | `src/js/config/firebase.js` |
| Google Maps JavaScript API key | `<script>` tag in `src/index.html` |
| Google Map Tiles API key | `GOOGLE_MAPS_TILES_KEY` in `src/js/ui/layout.js` |
| Google Identity Services client ID | `src/js/main.js` (One Tap initialisation) |
| OpenWeatherMap, NASA, SMTP credentials | Firebase Secret Manager (never in the repository) |

Browser keys (Firebase web config, Google Maps keys) are visible to anyone using the app, so **restrict them** by HTTP referrer and by API in the Google Cloud console. Server credentials, such as service-account files, `.env` files and SMTP passwords, must never be committed.

---

## Data sources

[Open-Meteo](https://open-meteo.com) (forecast and air quality) · [OpenWeatherMap](https://openweathermap.org) · [RainViewer](https://www.rainviewer.com/api.html) · [NASA APOD and NASA POWER](https://api.nasa.gov) · [USGS Earthquake Hazards](https://earthquake.usgs.gov) · [The Space Devs](https://thespacedevs.com) · [GBIF](https://www.gbif.org) · [Nominatim / OpenStreetMap](https://nominatim.org) · Google Maps Platform · ScienceDaily, Phys.org, MacRumors, 9to5Mac, SamMobile and Samsung Newsroom RSS feeds.

---

## Project status

SkyCast is an actively developed personal project (sidebar label: version 2.0). The *Travel Planner* card in the sidebar is a UI placeholder for a planned feature.
