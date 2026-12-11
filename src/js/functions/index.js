const { onRequest } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const https = require("https");
const admin = require("firebase-admin");
const crypto = require("crypto");

if (admin.apps.length === 0) {
    admin.initializeApp();
}

// Limit równoległych instancji = bezpiecznik kosztów (nie zmienia adresów URL funkcji)
setGlobalOptions({ maxInstances: 10 });

// Zwraca { lat, lon } jako liczby albo null, gdy brak współrzędnych / są nieprawidłowe.
// Dzięki temu do adresów URL zewnętrznych API trafiają wyłącznie liczby.
function parseCoords(latRaw, lonRaw) {
    const isNumeric = (v) => typeof v === "string" && /^-?\d{1,3}(\.\d+)?$/.test(v.trim());
    if (!isNumeric(latRaw) || !isNumeric(lonRaw)) return null;
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon };
}

// Adres IP klienta. Bierzemy OSTATNI wpis X-Forwarded-For (dopisuje go infrastruktura Google),
// bo pierwszy może zostać podstawiony przez klienta.
function getClientIp(req) {
    const parts = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : (req.ip || "unknown");
}

// Prosty limiter w Firestore: max `limit` wywołań na `windowMs` dla danego IP i koszyka (bucket).
// IP jest zapisywane wyłącznie jako hash. Przy błędzie Firestore NIE blokujemy użytkownika.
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
        console.error("[RateLimit] Błąd limitera, przepuszczam żądanie:", err.message);
        return { allowed: true };
    }
}

// ============================================================================
// --- POGODA & AQI (OpenWeatherMap) ---
// ============================================================================
exports.getGoogleWeather = onRequest({ cors: true, invoker: "public", secrets: ["OWM_API_KEY"] }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
    if (isEmulator) {
        const projectId = process.env.GCLOUD_PROJECT;
        if (!projectId || projectId === 'undefined') {
            console.warn("⚠️ [Emulator Warning] GCLOUD_PROJECT nie jest ustawiony w emulatorze. Kontynuacja trybu dev.");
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
        console.error("❌ Brak klucza API OpenWeatherMap. Sprawdź konfigurację Secrets lub uprawnienia.");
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
                    if (!json.list) throw new Error(json.message || "Błąd struktury danych AQI");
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
    // Wsparcie zarówno dla RSS <item>, jak i Atom <entry>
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
        throw new Error("Otrzymano odpowiedź HTML zamiast nagłówka XML/RSS (prawdopodobnie blokada Cloudflare/WAF).");
    }

    const items = parseRssItems(xmlText, limit, defaultAuthor);

    if (items.length === 0) {
        throw new Error("Nie znaleziono żadnych <item> ani <entry> w odpowiedzi RSS.");
    }

    return items;
}

// ============================================================================
// --- PROXY DLA ZEWNĘTRZNYCH USŁUG (fetchExternalService) ---
// ============================================================================
exports.fetchExternalService = onRequest({ cors: true, invoker: "public", secrets: ["NASA_API_KEY"] }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const { serviceId } = req.query;
    const coords = parseCoords(req.query.lat, req.query.lon); // null, jeśli brak lub nieprawidłowe
    const lat = coords ? coords.lat : undefined;
    const lon = coords ? coords.lon : undefined;

    if (!serviceId) {
        return res.status(400).json({ success: false, error: "Missing serviceId parameter" });
    }

    if (serviceId === "nasa_deep_space" && !process.env.NASA_API_KEY) {
        console.error("❌ Brak klucza API NASA. Sprawdź konfigurację Secrets.");
        return res.status(500).json({ success: false, error: "Server configuration error: Missing API Key." });
    }
    const BACKEND_NASA_KEY = process.env.NASA_API_KEY;

    if (serviceId === "apple_ecosystem" || serviceId === "samsung_galaxy") {
        try {
            let primaryNews, secondaryNews = [], sourceString;

            if (serviceId === "apple_ecosystem") {
                console.log("🍏 [SkyCast Apple Proxy] Pobieranie RSS...");
                primaryNews = await fetchRssAsItems("https://macrumors.com/macrumors.xml", 3, "MacRumors Team");
                sourceString = "MacRumors Live Technology Stream";

                try {
                    secondaryNews = await fetchRssAsItems("https://9to5mac.com/feed/", 2, "9to5Mac Team");
                    sourceString = "SkyCast Consolidated Apple News Aggregator (MacRumors & 9to5Mac)";
                } catch (secError) {
                    console.warn("⚠️ [Apple Proxy] Fallback wyłącznie do MacRumors:", secError.message);
                }
            } else {
                console.log("📱 [SkyCast Samsung Proxy] Pobieranie RSS...");
                try {
                    primaryNews = await fetchRssAsItems("https://www.sammobile.com/feed/", 3, "SamMobile Team");
                    sourceString = "SamMobile Premium Intelligence Feed";
                } catch (samErr) {
                    console.warn("⚠️ SamMobile niedostępny, przełączanie na źródło oficjalne Samsung:", samErr.message);
                    primaryNews = await fetchRssAsItems("https://news.samsung.com/global/feed", 3, "Samsung Corporate Newsroom");
                    sourceString = "Samsung Official Newsroom Feed";
                }

                try {
                    secondaryNews = await fetchRssAsItems("https://news.samsung.com/global/feed", 2, "Samsung Corporate Newsroom");
                    sourceString = "SkyCast Consolidated Samsung Data Stream (SamMobile & Official Newsroom)";
                } catch (secError) {
                    console.warn("⚠️ [Samsung Newsroom Bridge] Pomijanie dodatkowego feedu:", secError.message);
                }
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
                            description: "Nie można w tej chwili załadować najnowszych wiadomości technologicznych. Sprawdź swoje połączenie sieciowe lub spróbuj ponownie później."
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
                        description: "Usługa agregacji strumienia Samsung Galaxy jest chwilowo niedostępna. Wyświetlasz zabezpieczoną kopię buforowaną w celu zachowania ciągłości działania aplikacji."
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
                    console.warn("⚠️ [Biosphere ScienceDaily Bridge] Próba Phys.org jako fallback:", rssErr.message);
                    try {
                        rssItems = await fetchRssAsItems("https://phys.org/rss-feed/earth-news/", 4, "Phys.org Earth Science");
                    } catch (fallbackErr) {
                        console.warn("⚠️ [Biosphere RSS Bridge] Pomijanie zewnętrznych artykułów RSS:", fallbackErr.message);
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
                        // NASA POWER zwykle potrzebuje kilku dni buforu zanim dane satelitarne zostaną przetworzone,
                        // więc pytamy o okno 5 dni kończące się 3 dni temu i bierzemy najnowszy dostępny wpis.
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
                        if (!params) throw new Error("Brak pola properties.parameter w odpowiedzi NASA POWER");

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
                                title: "Indeks Aktywności Fotosyntetycznej (PAR)",
                                value: `Całkowite promieniowanie fotosyntetycznie czynne dla tej lokalizacji wynosi ${parValue.toFixed(1)} W/m² (dane z ${parKey.slice(0, 4)}-${parKey.slice(4, 6)}-${parKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }

                        if (gwetKey) {
                            const gwetValue = params.GWETROOT[gwetKey] * 100;
                            biosphereMetrics.push({
                                id: "bio_metric_soil",
                                type: "api_index",
                                title: "Wskaźnik Wilgotności Gleby (strefa korzeniowa)",
                                value: `Nasycenie wilgocią w strefie korzeniowej wynosi ${gwetValue.toFixed(0)}% pojemności polowej (dane z ${gwetKey.slice(0, 4)}-${gwetKey.slice(4, 6)}-${gwetKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }

                        if (evapKey) {
                            const evapValue = params.EVPTRNS[evapKey];
                            biosphereMetrics.push({
                                id: "bio_metric_evap",
                                type: "api_index",
                                title: "Wskaźnik Ewapotranspiracji Roślinności",
                                value: `Dobowa ewapotranspiracja szacowana jest na ${evapValue.toFixed(2)} mm (dane z ${evapKey.slice(0, 4)}-${evapKey.slice(4, 6)}-${evapKey.slice(6, 8)}).`,
                                timestamp: new Date().toISOString(),
                                sourceName: "NASA POWER (LaRC)"
                            });
                        }
                    } catch (powerErr) {
                        console.warn("⚠️ [Biosphere NASA POWER Bridge] Nie udało się pobrać metryk satelitarnych:", powerErr.message);
                    }
                } else {
                    console.warn("⚠️ [Biosphere NASA POWER Bridge] Brak współrzędnych (lat/lon) w zapytaniu — pomijam metryki satelitarne.");
                }

                let combinedData = [...unifiedRss, ...biosphereMetrics];
                if (combinedData.length === 0) {
                    combinedData = [{
                        id: "bio_fallback_01",
                        type: "rss_article",
                        title: "Dane biosfery chwilowo niedostępne",
                        value: "Nie udało się pobrać aktualnych danych o roślinności ani artykułów naukowych. Spróbuj ponownie za chwilę.",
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
                console.error("❌ Błąd krytyczny silnika Botanical Intelligence:", e.message);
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
                    console.warn("⚠️ [Fauna ScienceDaily Bridge] Próba Phys.org jako fallback:", rssErr.message);
                    try {
                        rssItems = await fetchRssAsItems("https://phys.org/rss-feed/biology-news/", 4, "Phys.org Zoology");
                    } catch (fallbackErr) {
                        console.warn("⚠️ [Fauna RSS Bridge] Pomijanie zewnętrznych artykułów RSS:", fallbackErr.message);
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
                        // Promień wyszukiwania ok. 0.75 stopnia (~80km w szerokości geograficznej) wokół użytkownika.
                        const latNum = parseFloat(lat);
                        const lonNum = parseFloat(lon);
                        const radius = 0.75;

                        const gbifUrl = `https://api.gbif.org/v1/occurrence/search?decimalLatitude=${(latNum - radius).toFixed(4)},${(latNum + radius).toFixed(4)}&decimalLongitude=${(lonNum - radius).toFixed(4)},${(lonNum + radius).toFixed(4)}&kingdomKey=1&hasCoordinate=true&hasGeospatialIssue=false&limit=10&order=DESC&sortBy=eventDate`;

                        const gbifRes = await fetch(gbifUrl);
                        if (!gbifRes.ok) throw new Error(`GBIF HTTP ${gbifRes.status}`);
                        const gbifData = await gbifRes.json();
                        const records = Array.isArray(gbifData?.results) ? gbifData.results : [];

                        // Wybieramy do 3 unikalnych gatunków, żeby uniknąć powtórzeń tego samego obserwatora/rekordu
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
                                value: `Zarejestrowana obserwacja w rejonie: ${place}, dnia ${dateStr}. Źródło: ${rec.institutionCode || rec.datasetName || "GBIF"}.`,
                                timestamp: new Date().toISOString(),
                                sourceName: "GBIF (Global Biodiversity Information Facility)"
                            };
                        });
                    } catch (gbifErr) {
                        console.warn("⚠️ [Fauna GBIF Bridge] Nie udało się pobrać obserwacji gatunków:", gbifErr.message);
                    }
                } else {
                    console.warn("⚠️ [Fauna GBIF Bridge] Brak współrzędnych (lat/lon) w zapytaniu — pomijam telemetrię gatunków.");
                }

                let combinedData = [...unifiedRss, ...telemetryMetrics];
                if (combinedData.length === 0) {
                    combinedData = [{
                        id: "fauna_fallback_01",
                        type: "rss_article",
                        title: "Dane o faunie chwilowo niedostępne",
                        value: "Nie udało się pobrać aktualnych obserwacji gatunków ani artykułów naukowych. Spróbuj ponownie za chwilę.",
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
                console.error("❌ Błąd krytyczny silnika Fauna Telemetry:", e.message);
                return res.status(502).json({ success: false, error: "Bad Gateway", message: e.message });
            }
            break;
        }

        case "spacex_launch": {
            console.log("🚀 [SkyCast SpaceX Proxy] Pobieranie danych o najbliższym starcie z The Space Devs API...");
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
                const launch = json.results?.[0];

                if (!launch) {
                    throw new Error("Brak nadchodzących misji w odpowiedzi API.");
                }

                // Mapowanie danych z Launch Library v2 do struktury SpaceX API oczekiwanej przez frontend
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
                        details: launch.mission?.description || launch.status?.description || "Brak szczegółowego opisu misji.",
                        links: {
                            patch: {
                                small: launch.image || launch.rocket?.configuration?.image_url || DEFAULT_THUMBNAIL
                            },
                            webcast: launch.vidURLs?.[0]?.url || "https://www.youtube.com/@SpaceX"
                        }
                    }
                });
            } catch (e) {
                console.warn("⚠️ Błąd pobierania live z Launch Library API, serwuję buforowany fallback:", e.message);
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
                        details: "Zautomatyzowana misja orbitalna konstelacji Starlink. Wyświetlasz dane z pamięci podręcznej ze względu na chwilowy brak odpowiedzi serwera zewnętrznego.",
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
                { id: "cp_01", theorem: "Dylatacja czasu (Teoria Względności)", formula: "t' = t / sqrt(1 - v²/c²)", fact: "Z perspektywy fotonu, podróżuje on z prędkością światła, co oznacza, że dla niego czas nie płynie – rodzi się i umiera w tej samej milisekundzie, niezależnie od przebytego dystansu kosmicznego." },
                { id: "cp_02", theorem: "Splątanie Kwantowe", formula: "EPR Paradox / Bell's Inequality", fact: "Cząstki splątane kwantowo wpływają na swój stan natychmiastowo, bez względu na to, czy dzieli je 1 metr, czy 10 lat świetlnych. Einstein nazywał to 'upiornym działaniem na odległość'." },
                { id: "cp_03", theorem: "Promieniowanie Hawkinga", formula: "T = (hbar * c³) / (8 * pi * G * M * k_B)", fact: "Czarne dziury nie są wieczne. Powoli parują, emitując promieniowanie termiczne z powodu efektów kwantowych w pobliżu horyzontu zdarzeń." },
                { id: "cp_04", theorem: "Granica Chandrasekhara", formula: "M_Ch ≈ 1.4 M_☉", fact: "Określa ona maksymalną masę stabilnej białej karłowatej gwiazdy. Przekroczenie tej wartości skutkuje nieuchronnym zapadnięciem się gwiazdy w gwiazdę neutronową lub czarną dziurę." },
                { id: "cp_05", theorem: "Zasada Nieoznaczoności Heisenberga", formula: "Δx * Δp ≥ hbar / 2", fact: "Nie da się jednocześnie z dowolną dokładnością zmierzyć pędu i położenia cząstki elementarnej. To nie wynika z niedoskonałości przyrządów, lecz z samej natury rzeczywistości." }
            ];

            const randomIndex = Math.floor(Math.random() * physicsFacts.length);
            const selectedFact = physicsFacts[randomIndex];

            console.log("⚛️ [SkyCast Cosmic Proxy] Wywołano silnik fizyki teoretycznej.");
            console.log(`💾 Losowanie pomyślne: ${selectedFact.theorem}`);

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
                console.warn("⚠️ Serwer NASA zwrócił status przeciążenia/limitu. Serwuję dane z lokalnego Mirror Cache...");
                return res.json({
                    success: true,
                    source: "SkyCast Static Data Engine (v5 Mirror Fallback)",
                    data: {
                        date: new Date().toISOString().split('T')[0],
                        title: "SDO Observes a Coronal Mass Ejection [Cached]",
                        media_type: "video",
                        url: "https://apod.nasa.gov/apod/image/2606/sdo_cme.mp4",
                        explanation: "Serwer NASA APOD jest w tej chwili przeciążony masowymi zapytaniami. Wyświetlasz zabezpieczoną kopię buforowaną systemu SkyCast, aby utrzymać ciągłość pracy aplikacji."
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

        if (serviceId === "nasa_deep_space") {
            return res.json({
                success: true,
                source: "SkyCast Static Data Engine (v5 Mirror Fallback)",
                data: {
                    date: new Date().toISOString().split('T')[0],
                    title: "NASA Service Temporary Offline",
                    media_type: "image",
                    url: "https://images2.imgbox.com/eb/0f/Vev7xkUX_o.png",
                    explanation: "Brak stabilnego połączenia sieciowego z serwerami NASA upstream."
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

// ============================================================================
// --- WERYFIKACJA EMAIL PRZY REJESTRACJI (6-CYFROWY KOD) ---
// ============================================================================
const nodemailer = require("nodemailer");

const OTP_COLLECTION = "emailOtps";
const otpCollection = admin.firestore().collection(OTP_COLLECTION);
const OTP_CODE_TTL_MS = 10 * 60 * 1000;      // kod ważny 10 minut
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;    // min. 60s między wysyłkami
const OTP_MAX_ATTEMPTS = 5;                  // maks. 5 błędnych prób na kod
const OTP_VERIFIED_TTL_MS = 30 * 60 * 1000;  // po potwierdzeniu kodu klient ma 30 min na założenie konta

function generateOtpCode() {
    return String(crypto.randomInt(100000, 1000000)); // zawsze dokładnie 6 cyfr, kryptograficznie bezpieczny
}

function hashOtpCode(email, code, salt) {
    return crypto.createHash("sha256").update(`${email}:${code}:${salt}`).digest("hex");
}

function safeEqualHex(a, b) {
    const bufA = Buffer.from(String(a || ""), "hex");
    const bufB = Buffer.from(String(b || ""), "hex");
    return bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function isValidEmailAddress(email) {
    return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createSmtpTransporter() {
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: false,
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
        },
    });
}

exports.manageEmailVerification = onRequest(
    { cors: true, invoker: "public", secrets: ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"] },
    async (req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        if (req.method === 'OPTIONS') return res.status(204).send('');

        const { action } = req.query;
        if (!action) {
            return res.status(400).json({ success: false, error: "Missing action parameter" });
        }


        // Limit na adres IP (hash w Firestore): chroni SMTP przed spamem i kody przed zgadywaniem
        if (action === "send-code" || action === "verify-code") {
            const maxPerHour = action === "send-code" ? 10 : 60;
            const rate = await consumeRateLimit(req, action, maxPerHour, 60 * 60 * 1000);
            if (!rate.allowed) {
                res.set("Retry-After", String(rate.retryAfterSec));
                return res.status(429).json({ success: false, error: "rate-limited", message: "Zbyt wiele prób z tego adresu. Spróbuj ponownie później." });
            }
        }

        // ------------------------------------------------------------------
        // action=send-code
        // ------------------------------------------------------------------
        if (action === "send-code") {
            try {
                const email = String(req.body?.email || "").trim().toLowerCase();
                if (!isValidEmailAddress(email)) {
                    return res.status(400).json({ success: false, error: "invalid-email", message: "Nieprawidłowy adres email." });
                }

                // Nie wysyłaj kodu, jeśli konto z tym adresem już istnieje (email/password lub OAuth)
                try {
                    await admin.auth().getUserByEmail(email);
                    return res.status(409).json({ success: false, error: "email-already-in-use", message: "Konto z tym adresem email już istnieje." });
                } catch (err) {
                    if (err.code !== "auth/user-not-found") throw err;
                    // user-not-found = dobrze, kontynuujemy
                }

                const docRef = otpCollection.doc(email);
                const existing = await docRef.get();
                if (existing.exists) {
                    const data = existing.data();
                    if (data.lastSentAt && Date.now() - data.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
                        const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (Date.now() - data.lastSentAt)) / 1000);
                        return res.status(429).json({ success: false, error: "cooldown", message: `Poczekaj ${waitSec}s przed ponownym wysłaniem kodu.`, retryAfterSeconds: waitSec });
                    }
                }

                const code = generateOtpCode();
                const salt = crypto.randomBytes(16).toString("hex");
                await docRef.set({
                    codeHash: hashOtpCode(email, code, salt),
                    salt,
                    expiresAt: Date.now() + OTP_CODE_TTL_MS,
                    lastSentAt: Date.now(),
                    attempts: 0,
                });

                const transporter = createSmtpTransporter();
                await transporter.sendMail({
                    from: process.env.SMTP_FROM || process.env.SMTP_USER,
                    to: email,
                    subject: "Twój kod weryfikacyjny SkyCast",
                    text: `Twój kod weryfikacyjny to: ${code}\n\nKod jest ważny przez 10 minut.`,
                    html: `<div style="font-family:sans-serif;font-size:16px;">
                             <p>Twój kod weryfikacyjny to:</p>
                             <p style="font-size:32px;font-weight:700;letter-spacing:6px;">${code}</p>
                             <p style="color:#666;">Kod jest ważny przez 10 minut.</p>
                           </div>`,
                });

                console.log(`✉️ [EmailOTP] Kod wysłany do ${email}`);
                return res.status(200).json({ success: true });
            } catch (e) {
                console.error("❌ [EmailOTP] Błąd send-code:", e.message);
                return res.status(500).json({ success: false, error: "internal-error", message: "Nie udało się wysłać kodu. Spróbuj ponownie." });
            }
        }

        // ------------------------------------------------------------------
        // action=verify-code
        // ------------------------------------------------------------------
        if (action === "verify-code") {
            try {
                const email = String(req.body?.email || "").trim().toLowerCase();
                const code = String(req.body?.code || "").trim();

                if (!isValidEmailAddress(email) || !/^\d{6}$/.test(code)) {
                    return res.status(400).json({ success: false, error: "invalid-input", message: "Nieprawidłowe dane." });
                }

                const docRef = otpCollection.doc(email);
                const snap = await docRef.get();

                if (!snap.exists) {
                    return res.status(400).json({ success: false, error: "no-code", message: "Najpierw wyślij kod weryfikacyjny." });
                }

                const data = snap.data();

                if (data.verified) {
                    return res.status(400).json({ success: false, error: "already-verified", message: "Ten kod został już potwierdzony. Wyślij nowy." });
                }

                if (Date.now() > data.expiresAt) {
                    await docRef.delete();
                    return res.status(400).json({ success: false, error: "code-expired", message: "Kod wygasł. Wyślij nowy." });
                }

                if (data.attempts >= OTP_MAX_ATTEMPTS) {
                    await docRef.delete();
                    return res.status(429).json({ success: false, error: "too-many-attempts", message: "Zbyt wiele błędnych prób. Wyślij nowy kod." });
                }

                if (!safeEqualHex(hashOtpCode(email, code, data.salt), data.codeHash)) {
                    await docRef.update({ attempts: admin.firestore.FieldValue.increment(1) });
                    const remaining = OTP_MAX_ATTEMPTS - (data.attempts + 1);
                    return res.status(400).json({ success: false, error: "wrong-code", message: `Nieprawidłowy kod. Pozostało prób: ${remaining}.` });
                }

                await docRef.set({
                    verified: true,
                    verifiedAt: Date.now(),
                });
                console.log(`✅ [EmailOTP] Kod potwierdzony dla ${email}`);
                return res.status(200).json({ success: true, verified: true });
            } catch (e) {
                console.error("❌ [EmailOTP] Błąd verify-code:", e.message);
                return res.status(500).json({ success: false, error: "internal-error", message: "Nie udało się zweryfikować kodu." });
            }
        }

        // ------------------------------------------------------------------
        // action=mark-verified (wywoływane PO utworzeniu konta przez klienta)
        // ------------------------------------------------------------------
        if (action === "mark-verified") {
            try {
                const authHeader = String(req.headers.authorization || "");
                const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
                if (!idToken) {
                    return res.status(401).json({ success: false, error: "unauthenticated", message: "Brak tokenu uwierzytelniającego." });
                }

                let decoded;
                try {
                    decoded = await admin.auth().verifyIdToken(idToken);
                } catch (err) {
                    return res.status(401).json({ success: false, error: "invalid-token", message: "Nieprawidłowy token." });
                }

                const email = String(decoded.email || "").trim().toLowerCase();
                if (!email) {
                    return res.status(400).json({ success: false, error: "invalid-input", message: "Konto nie ma adresu email." });
                }

                // Weryfikacja jest możliwa tylko, jeśli ten adres wcześniej przeszedł potwierdzenie kodem
                const docRef = otpCollection.doc(email);
                const snap = await docRef.get();
                const data = snap.exists ? snap.data() : null;
                if (!data || data.verified !== true || Date.now() - data.verifiedAt > OTP_VERIFIED_TTL_MS) {
                    return res.status(403).json({ success: false, error: "not-verified", message: "Ten adres email nie został potwierdzony kodem." });
                }

                await admin.auth().updateUser(decoded.uid, { emailVerified: true });
                await docRef.delete();
                return res.status(200).json({ success: true });
            } catch (e) {
                console.error("❌ [EmailOTP] Błąd mark-verified:", e.message);
                return res.status(500).json({ success: false, error: "internal-error", message: "Nie udało się zaktualizować statusu weryfikacji." });
            }
        }

        return res.status(400).json({ success: false, error: `Action '${action}' not supported.` });
    }
);