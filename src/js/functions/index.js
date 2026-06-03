const { onRequest } = require("firebase-functions/v2/https");
const https = require("https");

// W wersji v2, aby mieć łatwy dostęp do weryfikacji tożsamości projektu w emulatorze, 
// opcjonalnie możemy zaimportować podstawowe narzędzia administracyjne
const admin = require("firebase-admin");
if (admin.apps.length === 0) {
    admin.initializeApp();
}

exports.getGoogleWeather = onRequest({ cors: true, invoker: "public", secrets: ["OWM_API_KEY"] }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    // ZABEZPIECZENIE: Sprawdzamy czy funkcja działa lokalnie w emulatorze
    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';

    if (isEmulator) {
        // Jeśli to emulator, a ktoś nie zainicjalizował poprawnie projektu przez Firebase CLI (brak uprawnień)
        // process.env.GCLOUD_PROJECT nie będzie prawidłowo ustawiony na Twój projekt
        if (!process.env.GCLOUD_PROJECT || process.env.GCLOUD_PROJECT === 'undefined') {
            console.error("❌ Blokada bezpieczeństwa: Brak autoryzacji Firebase CLI w VS Code!");
            return res.status(403).json({ error: "Unauthorized local environment. Please run 'firebase login' with an authorized developer account." });
        }
    }

    const { lat, lon, type } = req.query;

    // Klucz pobieramy z Google Cloud Secrets. 
    // W środowisku produkcyjnym process.env.OWM_API_KEY będzie wstrzyknięty automatycznie.
    // Lokalnie emulator pobierze go bezpiecznie z chmury tylko jeśli użytkownik jest zalogowany w Firebase CLI.
    const apiKey = process.env.OWM_API_KEY;

    if (!apiKey) {
        console.error("❌ Brak klucza API OpenWeatherMap. Sprawdź konfigurację Secrets lub uprawnienia.");
        return res.status(500).json({ error: "Server configuration error: Missing API Key." });
    }

    // OBSŁUGA AIR QUALITY (AQI)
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
        // DOTYCHCZASOWA OBSŁUGA ZWYKŁEJ POGODY
        const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`;

        https.get(url, (resp) => {
            let data = '';
            resp.on('data', (chunk) => data += chunk);
            resp.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (json.cod !== 200) throw new Error(json.message);

                    const iconCode = json.weather[0].icon || "01d";
                    const isDay = iconCode.endsWith('d') ? 1 : 0;

                    res.json({
                        ...json,
                        temperature: Math.round(json.main.temp),
                        conditionCode: json.weather[0].main,
                        isDay: isDay
                    });
                } catch (e) {
                    res.status(500).json({ error: e.message });
                }
            });
        }).on("error", (err) => res.status(500).json({ error: err.message }));
    }
});