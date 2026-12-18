const { onRequest } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const https = require("https");
const admin = require("firebase-admin");
const crypto = require("crypto");

if (admin.apps.length === 0) {
    admin.initializeApp();
}

// Concurrent instance limit = cost safeguard (does not change function URLs)
setGlobalOptions({ maxInstances: 10 });

// Returns { lat, lon } as numbers, or null when coordinates are missing or invalid.
// This way only numbers ever reach external API URLs.
function parseCoords(latRaw, lonRaw) {
    const isNumeric = (v) => typeof v === "string" && /^-?\d{1,3}(\.\d+)?$/.test(v.trim());
    if (!isNumeric(latRaw) || !isNumeric(lonRaw)) return null;
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon };
}

// Adres IP klienta. Bierzemy OSTATNI wpis X-Forwarded-For (dopisuje go infrastruktura Google),
// because the first one can be spoofed by the client.
function getClientIp(req) {
    const parts = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : (req.ip || "unknown");
}

// Simple Firestore limiter: max `limit` calls per `windowMs` for an IP and bucket.
// The IP is stored only as a hash. A Firestore error does NOT block the user.
async function consumeRateLimit(req, bucket, limit, windowMs) {
    try {
        const key = crypto.createHash("sha256").update(`${bucket}:${getClientIp(req)}`).digest("hex");
        const ref = admin.firestore().collection("rateLimits").doc(key);
        const now = Date.now();
        return await admin.firestore().runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const data = snap.exists ? snap.data() : null;
            if (!data || now - data.windowStart >= windowMs) {
                tx.set(ref, {
                    windowStart: now,
                    count: 1,
                    expireAt: admin.firestore.Timestamp.fromMillis(now + windowMs * 2),
                });
                return { allowed: true };
            }
            if (data.count >= limit) {
                return { allowed: false, retryAfterSec: Math.ceil((data.windowStart + windowMs - now) / 1000) };
            }
            tx.update(ref, { count: data.count + 1 });
            return { allowed: true };
        });
    } catch (err) {
        console.error("[RateLimit] Limiter error, letting the request through:", err.message);
        return { allowed: true };
    }
}

// ============================================================================
// --- WEATHER & AQI (OpenWeatherMap) ---
// ============================================================================
exports.getGoogleWeather = onRequest({ cors: true, invoker: "public", secrets: ["OWM_API_KEY"] }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
    if (isEmulator) {
        const projectId = process.env.GCLOUD_PROJECT;
        if (!projectId || projectId === 'undefined') {
            console.warn("⚠️ [Emulator Warning] GCLOUD_PROJECT is not set in the emulator. Continuing in dev mode.");
        }
    }

    const coords = parseCoords(req.query.lat, req.query.lon);
    if (!coords) {
        return res.status(400).json({ error: "Invalid coordinates." });
    }
    const { lat, lon } = coords;
    const { type } = req.query;
    const apiKey = process.env.OWM_API_KEY;

    if (!apiKey) {
        console.error("❌ Missing OpenWeatherMap API key. Check the Secrets configuration or permissions.");
        return res.status(500).json({ error: "Server configuration error: Missing API Key." });
    }

    if (type === 'aqi') {
        const url = `https://api.openweathermap.org/data/2.5/air_pollution/forecast?lat=${lat}&lon=${lon}&appid=${apiKey}`;

        https.get(url, (resp) => {
            let data = '';
            resp.on('data', (chunk) => data += chunk);
            resp.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (!json.list) throw new Error(json.message || "Invalid AQI data structure");
                    res.json(json);
                } catch (e) {
                    res.status(500).json({ error: e.message });
                }
            });
        }).on("error", (err) => res.status(500).json({ error: err.message }));

    } else {
        const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`;

        https.get(url, (resp) => {
            let data = '';
            resp.on('data', (chunk) => data += chunk);
            resp.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (json.cod !== 200) throw new Error(json.message);

                    const iconCode = json.weather[0]?.icon || "01d";
                    const isDay = iconCode.endsWith('d') ? 1 : 0;

                    res.json({
                        ...json,
                        temperature: Math.round(json.main.temp),
                        conditionCode: json.weather[0]?.main || "Clear",
                        isDay: isDay
                    });
                } catch (e) {
                    res.status(500).json({ error: e.message });
                }
            });
        }).on("error", (err) => res.status(500).json({ error: err.message }));
    }
});

// ============================================================================
// --- UNIWERSALNY PARSER RSS & ATOM XML ---
// ============================================================================

const DEFAULT_THUMBNAIL = "https://images2.imgbox.com/eb/0f/Vev7xkUX_o.png";

function decodeHtmlEntities(str) {
    if (!str) return "";
    return str
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code))
        .trim();
}

function stripHtmlTags(str) {
    if (!str) return "";
    return str.replace(/<[^>]*>/g, "").trim();
}

function extractTagContent(itemXml, tagName) {
    const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
    const match = itemXml.match(regex);
    return match ? match[1].trim() : "";
}

function extractAttrFromTag(itemXml, tagName, attrName) {
    const regex = new RegExp(`<${tagName}[^>]*\\s${attrName}=["']([^"']+)["'][^>]*/?>`, "i");
    const match = itemXml.match(regex);
    return match ? match[1] : "";
}

function parseRssItems(xmlText, limit, defaultAuthor) {
    // Supports both RSS <item> and Atom <entry>
    const itemBlocks = xmlText.match(/<(item|entry)[\s\S]*?<\/(item|entry)>/gi) || [];

    return itemBlocks.slice(0, limit).map((itemXml) => {
        const rawTitle = extractTagContent(itemXml, "title");
        const title = stripHtmlTags(decodeHtmlEntities(rawTitle));

        let link = extractTagContent(itemXml, "link");
        if (!link || link.startsWith("<")) {
            link = extractAttrFromTag(itemXml, "link", "href");
        }
        link = decodeHtmlEntities(link);

        const pubDate =
            extractTagContent(itemXml, "pubDate") ||
            extractTagContent(itemXml, "dc:date") ||
            extractTagContent(itemXml, "published") ||
            extractTagContent(itemXml, "updated") ||
            new Date().toISOString();

        let author =
            extractTagContent(itemXml, "dc:creator") ||
            extractTagContent(itemXml, "author") ||
            extractTagContent(itemXml, "name") ||
            defaultAuthor;
        author = stripHtmlTags(decodeHtmlEntities(author)) || defaultAuthor;

        const rawDescription =
            extractTagContent(itemXml, "content:encoded") ||
            extractTagContent(itemXml, "content") ||
            extractTagContent(itemXml, "description") ||
            extractTagContent(itemXml, "summary") ||
            "";
        let description = stripHtmlTags(decodeHtmlEntities(rawDescription));
        if (description.length > 180) {
            description = description.substring(0, 180) + "...";
        }

        let thumbnail =
            extractAttrFromTag(itemXml, "media:content", "url") ||
            extractAttrFromTag(itemXml, "media:thumbnail", "url") ||
            extractAttrFromTag(itemXml, "enclosure", "url");

        if (!thumbnail) {
            const imgMatch = rawDescription.match(/<img[^>]*src=["']([^"']+)["']/i);
            if (imgMatch) thumbnail = imgMatch[1];
        }

        if (!thumbnail) thumbnail = DEFAULT_THUMBNAIL;

        return { title, pubDate, link, author, thumbnail, description };
    });
}

async function fetchRssAsItems(url, limit, defaultAuthor) {
    const response = await fetch(url, {
        method: "GET",
        headers: {
            "Accept": "application/rss+xml, application/xml, text/xml, application/atom+xml, text/html, */*",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9,pl;q=0.8",
            "Cache-Control": "no-cache"
        }
    });

    if (!response.ok) {
        throw new Error(`RSS source returned status code: ${response.status}`);
    }

    const xmlText = await response.text();

    if (xmlText.trim().startsWith("<!DOCTYPE html>") || xmlText.trim().startsWith("<html")) {
        throw new Error("Received HTML instead of XML/RSS (probably a Cloudflare/WAF block).");
    }

    const items = parseRssItems(xmlText, limit, defaultAuthor);

    if (items.length === 0) {
        throw new Error("No <item> or <entry> found in the RSS response.");
    }

    return items;
}

// ============================================================================
// --- PROXY FOR EXTERNAL SERVICES (fetchExternalService) ---
// ============================================================================
// Cache of the last successful Space Devs response (the free API limit is low)
let spaceDevsCache = { launch: null, ts: 0 };
const SPACE_DEVS_TTL_MS = 10 * 60 * 1000;

// NASA APOD cache (the picture changes once a day)
let nasaApodCache = { data: null, ts: 0 };
const NASA_APOD_TTL_MS = 6 * 60 * 60 * 1000;

exports.fetchExternalService = onRequest({ cors: true, invoker: "public", secrets: ["NASA_API_KEY"] }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const { serviceId } = req.query;
    const coords = parseCoords(req.query.lat, req.query.lon); // null if missing or invalid
    const lat = coords ? coords.lat : undefined;
    const lon = coords ? coords.lon : undefined;

    if (!serviceId) {
        return res.status(400).json({ success: false, error: "Missing serviceId parameter" });
    }

    if (serviceId === "nasa_deep_space" && !process.env.NASA_API_KEY) {
        console.error("❌ Missing NASA API key. Check the Secrets configuration.");
        return res.status(500).json({ success: false, error: "Server configuration error: Missing API Key." });
    }
    const BACKEND_NASA_KEY = process.env.NASA_API_KEY;

    if (serviceId === "apple_ecosystem" || serviceId === "samsung_galaxy") {
        try {
            let primaryNews, secondaryNews = [], sourceString;

            if (serviceId === "apple_ecosystem") {
                console.log("🍏 [SkyCast Apple Proxy] Fetching RSS...");
                primaryNews = await fetchRssAsItems("https://macrumors.com/macrumors.xml", 3, "MacRumors Team");
                sourceString = "MacRumors Live Technology Stream";

                try {
                    secondaryNews = await fetchRssAsItems("https://9to5mac.com/feed/", 2, "9to5Mac Team");
                    sourceString = "SkyCast Consolidated Apple News Aggregator (MacRumors & 9to5Mac)";
                } catch (secError) {
                    console.warn("⚠️ [Apple Proxy] Falling back to MacRumors only:", secError.message);
                }
            } else {
                console.log("📱 [SkyCast Samsung Proxy] Fetching RSS...");
                const samsungSources = [
                    { name: "SamMobile", url: "https://www.sammobile.com/feed/", author: "SamMobile Team" },
                    { name: "Samsung Newsroom", url: "https://news.samsung.com/global/feed", author: "Samsung Corporate Newsroom" },
                    { name: "SammyFans", url: "https://www.sammyfans.com/feed/", author: "SammyFans Team" },
                ];
                const samsungResults = [];
                for (const src of samsungSources) {
                    if (samsungResults.length >= 2) break;
                    try {
                        const items = await fetchRssAsItems(src.url, samsungResults.length === 0 ? 3 : 2, src.author);
                        samsungResults.push({ name: src.name, items });
                    } catch (srcErr) {
                        console.warn(`⚠️ [Samsung Proxy] ${src.name} unavailable:`, srcErr.message);
                    }
                }
                if (samsungResults.length === 0) {
                    throw new Error("All Samsung sources returned an error.");
                }
                primaryNews = samsungResults[0].items;
                secondaryNews = samsungResults.slice(1).flatMap(r => r.items);
                sourceString = "SkyCast Samsung Data Stream (" + samsungResults.map(r => r.name).join(" & ") + ")";
            }

            return res.json({
                success: true,
                source: sourceString,
                data: [...primaryNews, ...secondaryNews]
            });

        } catch (e) {
            console.error(`❌ Error occurred on proxying ${serviceId}:`, e.message);

            if (serviceId === "apple_ecosystem") {
                return res.json({
                    success: true,
                    source: "SkyCast Static Data Engine (v5 Apple News Fallback)",
                    data: [
                        {
                            title: "Apple Ecosystem Services Stream Temporary Offline",
                            pubDate: new Date().toISOString(),
                            link: "https://www.apple.com/newsroom/",
                            author: "SkyCast System Cache",
                            thumbnail: DEFAULT_THUMBNAIL,
                            description: "The latest tech news cannot be loaded right now. Check your connection or try again later."
                        }
                    ]
                });
            }

            return res.json({
                success: true,
                source: "SkyCast Static Data Engine (v5 Samsung News Fallback)",
                data: [
                    {
                        title: "Samsung Galaxy Insights Stream Temporary Offline",
                        pubDate: new Date().toISOString(),
                        link: "https://news.samsung.com/global/",
                        author: "SkyCast System Cache",
                        thumbnail: DEFAULT_THUMBNAIL,
                        description: "The Samsung Galaxy news service is temporarily unavailable. You are seeing a cached copy."
                    }
                ]
            });
        }
    }

    let url = "";
    let isStaticResponse = false;
    let staticPayload = null;

    switch (serviceId) {
        case "botanical_intel": {
            console.log("🌿 [SkyCast Biosphere Proxy] Inicjalizacja Botanical Intelligence...");
            try {
                let rssItems = [];
                try {
                    rssItems = await fetchRssAsItems("https://www.sciencedaily.com/rss/earth_climate/earth_science.xml", 4, "ScienceDaily Biosphere");
                } catch (rssErr) {
                    console.warn("⚠️ [Biosphere ScienceDaily Bridge] Trying Phys.org as fallback:", rssErr.message);
                    try {
                        rssItems = await fetchRssAsItems("https://phys.org/rss-feed/earth-news/", 4, "Phys.org Earth Science");
                    } catch (fallbackErr) {
                        console.warn("⚠️ [Biosphere RSS Bridge] Skipping external RSS articles:", fallbackErr.message);
                    }
                }

                const unifiedRss = rssItems.map((item) => ({
                    id: `bio_rss_${Buffer.from(item.link || item.title).toString('base64').substring(0, 12)}`,
                    type: "rss_article",
                    title: item.title,
                    value: item.description,
                    timestamp: item.pubDate,
                    sourceName: item.author || "Earth Science Intelligence"
                }));

                let biosphereMetrics = [];
                const hasCoords = lat !== undefined && lon !== undefined && !isNaN(parseFloat(lat)) && !isNaN(parseFloat(lon));

                if (hasCoords) {
                    try {
                        // NASA POWER usually needs a few days to process satellite data,
                        // so we ask for a 5-day window ending 3 days ago and take the newest entry.
                        const end = new Date();
                        end.setUTCDate(end.getUTCDate() - 3);
                        const start = new Date(end);
                        start.setUTCDate(start.getUTCDate() - 4);
                        const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

                        const powerUrl = `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=ALLSKY_SFC_PAR_TOT,GWETROOT,EVPTRNS&community=AG&longitude=${lon}&latitude=${lat}&start=${fmt(start)}&end=${fmt(end)}&format=JSON`;

                        const powerRes = await fetch(powerUrl);
                        if (!powerRes.ok) throw new Error(`NASA POWER HTTP ${powerRes.status}`);
                        const powerData = await powerRes.json();
                        const params = powerData?.properties?.parameter;
                        if (!params) throw new Error("NASA POWER response has no properties.parameter field");

                        const latestKeyFor = (series) => {
                            const keys = Object.keys(series || {}).filter((k) => series[k] !== -999 && series[k] !== undefined);
                            return keys.sort().pop();
                        };

                        const parKey = latestKeyFor(params.ALLSKY_SFC_PAR_TOT);
                        const gwetKey = latestKeyFor(params.GWETROOT);
                        const evapKey = latestKeyFor(params.EVPTRNS);

                        if (parKey) {
                            const parValue = params.ALLSKY_SFC_PAR_TOT[parKey];
                            biosphereMetrics.push({
                                id: "bio_metric_par",
                                type: "api_index",
                                title: "Photosynthetically Active Radiation (PAR) Index",
                                value: `Total photosynthetically active radiation at this location is ${parValue.toFixed(1)} W/m² (data from ${parKey.slice(0, 4)}-${parKey.slice(4, 6)}-${parKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }

                        if (gwetKey) {
                            const gwetValue = params.GWETROOT[gwetKey] * 100;
                            biosphereMetrics.push({
                                id: "bio_metric_soil",
                                type: "api_index",
                                title: "Root Zone Soil Moisture",
                                value: `Root zone soil moisture is at ${gwetValue.toFixed(0)}% of field capacity (data from ${gwetKey.slice(0, 4)}-${gwetKey.slice(4, 6)}-${gwetKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }

                        if (evapKey) {
                            const evapValue = params.EVPTRNS[evapKey];
                            biosphereMetrics.push({
                                id: "bio_metric_evap",
                                type: "api_index",
                                title: "Vegetation Evapotranspiration Index",
                                value: `Estimated daily evapotranspiration is ${evapValue.toFixed(2)} mm (data from ${evapKey.slice(0, 4)}-${evapKey.slice(4, 6)}-${evapKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }
                    } catch (powerErr) {
                        console.warn("⚠️ [Biosphere NASA POWER Bridge] Failed to fetch satellite metrics:", powerErr.message);
                    }
                } else {
                    console.warn("⚠️ [Biosphere NASA POWER Bridge] No coordinates (lat/lon) in the request - skipping satellite metrics.");
                }

                let combinedData = [...unifiedRss, ...biosphereMetrics];
                if (combinedData.length === 0) {
                    combinedData = [{
                        id: "bio_fallback_01",
                        type: "rss_article",
                        title: "Biosphere data temporarily unavailable",
                        value: "Could not fetch vegetation data or science articles. Try again in a moment.",
                        timestamp: new Date().toISOString(),
                        sourceName: "SkyCast System Cache"
                    }];
                }

                isStaticResponse = true;
                staticPayload = {
                    success: true,
                    source: "SkyCast Combined Biosphere Engine (NASA POWER & Live Earth Science RSS)",
                    data: combinedData
                };
            } catch (e) {
                console.error("❌ Botanical Intelligence critical error:", e.message);
                return res.status(502).json({ success: false, error: "Bad Gateway", message: e.message });
            }
            break;
        }

        case "fauna_telemetry": {
            console.log("🐾 [SkyCast Biosphere Proxy] Inicjalizacja Fauna Telemetry...");
            try {
                let rssItems = [];
                try {
                    rssItems = await fetchRssAsItems("https://www.sciencedaily.com/rss/plants_animals/zoology.xml", 4, "ScienceDaily Zoology");
                } catch (rssErr) {
                    console.warn("⚠️ [Fauna ScienceDaily Bridge] Trying Phys.org as fallback:", rssErr.message);
                    try {
                        rssItems = await fetchRssAsItems("https://phys.org/rss-feed/biology-news/", 4, "Phys.org Zoology");
                    } catch (fallbackErr) {
                        console.warn("⚠️ [Fauna RSS Bridge] Skipping external RSS articles:", fallbackErr.message);
                    }
                }

                const unifiedRss = rssItems.map((item) => ({
                    id: `fauna_rss_${Buffer.from(item.link || item.title).toString('base64').substring(0, 12)}`,
                    type: "rss_article",
                    title: item.title,
                    value: item.description,
                    timestamp: item.pubDate,
                    sourceName: item.author || "Zoology Intelligence"
                }));

                let telemetryMetrics = [];
                const hasCoords = lat !== undefined && lon !== undefined && !isNaN(parseFloat(lat)) && !isNaN(parseFloat(lon));

                if (hasCoords) {
                    try {
                        // Search radius of about 0.75 degrees (about 80 km of latitude) around the user.
                        const latNum = parseFloat(lat);
                        const lonNum = parseFloat(lon);
                        const radius = 0.75;

                        const gbifUrl = `https://api.gbif.org/v1/occurrence/search?decimalLatitude=${(latNum - radius).toFixed(4)},${(latNum + radius).toFixed(4)}&decimalLongitude=${(lonNum - radius).toFixed(4)},${(lonNum + radius).toFixed(4)}&kingdomKey=1&hasCoordinate=true&hasGeospatialIssue=false&limit=10&order=DESC&sortBy=eventDate`;

                        const gbifRes = await fetch(gbifUrl);
                        if (!gbifRes.ok) throw new Error(`GBIF HTTP ${gbifRes.status}`);
                        const gbifData = await gbifRes.json();
                        const records = Array.isArray(gbifData?.results) ? gbifData.results : [];

                        // Pick up to 3 unique species to avoid repeating the same observer or record
                        const seenSpecies = new Set();
                        const picked = [];
                        for (const rec of records) {
                            const speciesName = rec.species || rec.scientificName;
                            if (!speciesName || seenSpecies.has(speciesName)) continue;
                            seenSpecies.add(speciesName);
                            picked.push(rec);
                            if (picked.length >= 3) break;
                        }

                        telemetryMetrics = picked.map((rec, idx) => {
                            const speciesName = rec.species || rec.scientificName || "Nieznany gatunek";
                            const vernacular = rec.vernacularName ? ` (${rec.vernacularName})` : "";
                            const place = rec.locality || rec.county || rec.stateProvince || rec.country || "okolicy tej lokalizacji";
                            const dateStr = rec.eventDate ? rec.eventDate.slice(0, 10) : "nieznana data";

                            return {
                                id: `fauna_metric_${idx + 1}`,
                                type: "api_index",
                                title: `Obserwacja gatunku: ${speciesName}${vernacular}`,
                                value: `Sighting recorded near ${place} on ${dateStr}. Source: ${rec.institutionCode || rec.datasetName || "GBIF"}.`,
                                timestamp: new Date().toISOString(),
                                sourceName: "GBIF (Global Biodiversity Information Facility)"
                            };
                        });
                    } catch (gbifErr) {
                        console.warn("⚠️ [Fauna GBIF Bridge] Failed to fetch species sightings:", gbifErr.message);
                    }
                } else {
                    console.warn("⚠️ [Fauna GBIF Bridge] No coordinates (lat/lon) in the request - skipping species telemetry.");
                }

                let combinedData = [...unifiedRss, ...telemetryMetrics];
                if (combinedData.length === 0) {
                    combinedData = [{
                        id: "fauna_fallback_01",
                        type: "rss_article",
                        title: "Fauna data temporarily unavailable",
                        value: "Could not fetch species sightings or science articles. Try again in a moment.",
                        timestamp: new Date().toISOString(),
                        sourceName: "SkyCast System Cache"
                    }];
                }

                isStaticResponse = true;
                staticPayload = {
                    success: true,
                    source: "SkyCast Combined Biosphere Engine (GBIF Fauna Telemetry & Live Zoology RSS)",
                    data: combinedData
                };
            } catch (e) {
                console.error("❌ Fauna Telemetry critical error:", e.message);
                return res.status(502).json({ success: false, error: "Bad Gateway", message: e.message });
            }
            break;
        }

        case "spacex_launch": {
            console.log("🚀 [SkyCast SpaceX Proxy] Fetching the next launch from The Space Devs API...");
            try {
                let launch;
                if (spaceDevsCache.launch && Date.now() - spaceDevsCache.ts < SPACE_DEVS_TTL_MS) {
                    launch = spaceDevsCache.launch;
                } else {
                    try {
                        const spaceDevsUrl = "https://ll.thespacedevs.com/2.2.0/launch/upcoming/?lsp__name=SpaceX&limit=1";
                        const upstreamResponse = await fetch(spaceDevsUrl, {
                            method: "GET",
                            headers: {
                                "Accept": "application/json",
                                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                            }
                        });

                        if (!upstreamResponse.ok) {
                            throw new Error(`The Space Devs API returned status code: ${upstreamResponse.status}`);
                        }

                        const json = await upstreamResponse.json();
                        launch = json.results?.[0];
                        if (launch) spaceDevsCache = { launch, ts: Date.now() };
                    } catch (fetchErr) {
                        // 429 or network error: use the last good response if there is one
                        if (!spaceDevsCache.launch) throw fetchErr;
                        console.warn("⚠️ Space Devs unavailable, using the last successful response:", fetchErr.message);
                        launch = spaceDevsCache.launch;
                    }
                }

                if (!launch) {
                    throw new Error("No upcoming missions in the API response.");
                }

                // Map Launch Library v2 data to the SpaceX API shape the frontend expects
                return res.json({
                    success: true,
                    source: "The Space Devs Launch Library API v2.2",
                    data: {
                        id: launch.id,
                        name: launch.name,
                        flight_number: null,
                        date_utc: launch.net || launch.window_start,
                        date_precision: "hour",
                        upcoming: true,
                        details: launch.mission?.description || launch.status?.description || "No detailed mission description.",
                        links: {
                            patch: {
                                small: launch.image || launch.rocket?.configuration?.image_url || DEFAULT_THUMBNAIL
                            },
                            webcast: launch.vidURLs?.[0]?.url || "https://www.youtube.com/@SpaceX"
                        }
                    }
                });
            } catch (e) {
                console.warn("⚠️ Live Launch Library fetch failed, serving the cached fallback:", e.message);
                return res.json({
                    success: true,
                    source: "SkyCast Static Data Engine (SpaceX Fallback Cache)",
                    data: {
                        id: "spacex_fallback_01",
                        name: "Starlink Mission (SkyCast Cache)",
                        flight_number: 294,
                        date_utc: new Date(Date.now() + 86400000 * 2).toISOString(),
                        date_precision: "hour",
                        upcoming: true,
                        details: "Automated Starlink constellation mission. Showing cached data because the external server is not responding.",
                        links: {
                            patch: { small: DEFAULT_THUMBNAIL },
                            webcast: "https://www.youtube.com/@SpaceX"
                        }
                    }
                });
            }
        }

        case "nasa_deep_space":
            console.log("🌌 [SkyCast Node Proxy] Handshake z NASA APOD Server...");
            url = `https://api.nasa.gov/planetary/apod?api_key=${BACKEND_NASA_KEY}`;
            break;

        case "usgs_seismology":
            url = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
            break;

        case "cosmic_physics": {
            const physicsFacts = [
                { id: "cp_01", theorem: "Time Dilation (Theory of Relativity)", formula: "t' = t / sqrt(1 - v²/c²)", fact: "A photon travels at the speed of light, so from its point of view no time passes: emission and absorption happen at once, however far it goes." },
                { id: "cp_02", theorem: "Quantum Entanglement", formula: "EPR Paradox / Bell's Inequality", fact: "Entangled particles show correlated states instantly, whether they are 1 metre or 10 light-years apart. Einstein called it 'spooky action at a distance'." },
                { id: "cp_03", theorem: "Hawking Radiation", formula: "T = (hbar * c³) / (8 * pi * G * M * k_B)", fact: "Black holes are not eternal. Quantum effects near the event horizon make them emit thermal radiation and slowly evaporate." },
                { id: "cp_04", theorem: "Chandrasekhar Limit", formula: "M_Ch ≈ 1.4 M_☉", fact: "It is the maximum mass of a stable white dwarf. Above it, the star inevitably collapses into a neutron star or a black hole." },
                { id: "cp_05", theorem: "Heisenberg Uncertainty Principle", formula: "Δx * Δp ≥ hbar / 2", fact: "A particle's position and momentum cannot both be known with arbitrary precision. This is not a flaw of instruments but the nature of reality." }
            ];

            const randomIndex = Math.floor(Math.random() * physicsFacts.length);
            const selectedFact = physicsFacts[randomIndex];

            console.log("⚛️ [SkyCast Cosmic Proxy] Theoretical physics engine called.");
            console.log(`💾 Picked: ${selectedFact.theorem}`);

            isStaticResponse = true;
            staticPayload = {
                success: true,
                source: "SkyCast Quantum Physics & Math Engine (v1 Randomizer)",
                data: selectedFact
            };
            break;
        }

        default:
            return res.status(400).json({ success: false, error: `Service '${serviceId}' proxy bridge not supported.` });
    }

    if (isStaticResponse) {
        return res.json(staticPayload);
    }

    if (serviceId === "nasa_deep_space" && nasaApodCache.data && Date.now() - nasaApodCache.ts < NASA_APOD_TTL_MS) {
        return res.json({ success: true, source: "NASA APOD Cloud Infrastructure", data: nasaApodCache.data });
    }

    try {
        const upstreamResponse = await fetch(url, {
            method: "GET",
            signal: serviceId === "nasa_deep_space" ? AbortSignal.timeout(6000) : undefined,
            headers: {
                "Accept": "application/json",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            }
        });

        if (!upstreamResponse.ok) {
            if (serviceId === "nasa_deep_space" && (upstreamResponse.status === 503 || upstreamResponse.status === 429)) {
                console.warn("⚠️ NASA server reported overload/rate limit. Serving the local cache...");
                if (nasaApodCache.data) {
                    return res.json({ success: true, source: "NASA APOD Cloud Infrastructure", data: nasaApodCache.data });
                }
                return res.json({
                    success: true,
                    source: "SkyCast Static Data Engine (v5 Mirror Fallback)",
                    data: {
                        date: new Date().toISOString().split('T')[0],
                        title: "SDO Observes a Coronal Mass Ejection [Cached]",
                        media_type: "video",
                        url: "https://apod.nasa.gov/apod/image/2606/sdo_cme.mp4",
                        explanation: "The NASA APOD server is currently overloaded. You are seeing SkyCast's cached copy."
                    }
                });
            }
            throw new Error(`Upstream service returned status code: ${upstreamResponse.status}`);
        }

        const json = await upstreamResponse.json();
        let finalPayload = json;
        let sourceString = "";

        if (serviceId === "nasa_deep_space") {
            sourceString = "NASA APOD Cloud Infrastructure";
            console.log(`🚀 [200 OK] NASA APOD: ${json.title}`);
            nasaApodCache = { data: json, ts: Date.now() };
        } else if (serviceId === "usgs_seismology") {
            finalPayload = json.features?.[0]?.properties || null;
            sourceString = "USGS Global Seismology Stream";
        }

        return res.json({
            success: true,
            source: sourceString,
            data: finalPayload
        });

    } catch (e) {
        console.error(`❌ Error occurred on proxying ${serviceId}:`, e.message);

        if (serviceId === "nasa_deep_space" && nasaApodCache.data) {
            return res.json({ success: true, source: "NASA APOD Cloud Infrastructure", data: nasaApodCache.data });
        }

        if (serviceId === "nasa_deep_space") {
            return res.json({
                success: true,
                source: "SkyCast Static Data Engine (v5 Mirror Fallback)",
                data: {
                    date: new Date().toISOString().split('T')[0],
                    title: "NASA Service Temporary Offline",
                    media_type: "image",
                    url: "https://images2.imgbox.com/eb/0f/Vev7xkUX_o.png",
                    explanation: "No stable connection to NASA's upstream servers."
                }
            });
        }

        return res.status(502).json({
            success: false,
            error: "Bad Gateway",
            message: e.message
        });
    }
});