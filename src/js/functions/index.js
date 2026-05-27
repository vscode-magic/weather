const { onRequest } = require("firebase-functions/v2/https");
const https = require("https");

exports.getGoogleWeather = onRequest({ cors: true, invoker: "public", secrets: ["OWM_API_KEY"] }, (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const { lat, lon, type } = req.query;
    const apiKey = process.env.OWM_API_KEY || process.env.LOCAL_OWM_API_KEY;

    // OBSŁUGA AIR QUALITY (AQI)
    if (type === 'aqi') {
        const url = `https://api.openweathermap.org/data/2.5/air_pollution/forecast?lat=${lat}&lon=${lon}&appid=${apiKey}`;

        https.get(url, (resp) => {
            let data = '';
            resp.on('data', (chunk) => data += chunk);
            resp.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    // OpenWeatherMap przy sukcesie dla AQI nie zwraca pola .cod, sprawdzamy strukturę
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