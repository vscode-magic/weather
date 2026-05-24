const { onRequest } = require("firebase-functions/v2/https");
const https = require("https");

exports.getGoogleWeather = onRequest({ cors: true, invoker: "public" }, (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const { lat, lon } = req.query;
    const apiKey = "e8ebe54e4a7282cfd99bff09fe0c71f6";
    const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`;

    https.get(url, (resp) => {
        let data = '';
        resp.on('data', (chunk) => data += chunk);
        resp.on('end', () => {
            try {
                const json = JSON.parse(data);
                if (json.cod !== 200) throw new Error(json.message);

                // Sprawdzamy czy ikona kończy się na 'd' (dzień), w przeciwnym razie to noc
                const iconCode = json.weather[0].icon || "01d";
                const isDay = iconCode.endsWith('d') ? 1 : 0;

                res.json({
                    temperature: Math.round(json.main.temp),
                    conditionCode: json.weather[0].main,
                    isDay: isDay // <--- Przekazujemy 1 lub 0 do frontendu
                });
            } catch (e) {
                res.status(500).json({ error: e.message });
            }
        });
    }).on("error", (err) => res.status(500).json({ error: err.message }));
});