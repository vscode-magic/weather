export const GOOGLE_MAPS_TILES_KEY = 'AIzaSyDK1nJW6xssncdrW-B0dvzrqnrGiP2mng8';

export const DARK_MAP_STYLE = [
    { elementType: "geometry", stylers: [{ color: "#212121" }] },
    { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#212121" }] },
    { featureType: "administrative", elementType: "geometry", stylers: [{ color: "#757575" }] },
    { featureType: "administrative.country", elementType: "labels.text.fill", stylers: [{ color: "#9e9e9e" }] },
    { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
    { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#bdbdbd" }] },
    { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#181818" }] },
    { featureType: "poi.park", elementType: "labels.text.fill", stylers: [{ color: "#616161" }] },
    { featureType: "poi.park", elementType: "labels.text.stroke", stylers: [{ color: "#1b1b1b" }] },
    { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#2c2c2c" }] },
    { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#8a8a8a" }] },
    { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#373737" }] },
    { featureType: "road.highway.controlled_access", elementType: "geometry", stylers: [{ color: "#4e4e4e" }] },
    { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#616161" }] },
    { featureType: "transit", elementType: "labels.text.fill", stylers: [{ color: "#757575" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#000000" }] },
    { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#3d3d3d" }] }
];

const NO_LABELS_STYLE = [{ elementType: "labels", stylers: [{ visibility: "off" }] }];
let GoogleTileLayerClass = null;

function getGoogleTileLayerClass() {
    if (GoogleTileLayerClass) return GoogleTileLayerClass;

    GoogleTileLayerClass = L.GridLayer.extend({
        initialize: function (options) {
            L.GridLayer.prototype.initialize.call(this, options);
            this._sessionToken = null;
            this._sessionPromise = null; // created lazily, see _getSession()
        },

        _getSession: function () {
            if (!this._sessionPromise) this._sessionPromise = this._createSession();
            return this._sessionPromise;
        },

        _createSession: async function () {
            const body = {
                mapType: this.options.googleMapType || 'roadmap',
                language: 'en-US',
                region: 'US'
            };
            if (this.options.styles && body.mapType === 'roadmap') {
                body.styles = this.options.styles;
            }

            try {
                const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${this.options.apiKey}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body)
                });

                if (!res.ok) {
                    const errorBody = await res.text();
                    console.error('[SkyCast Map] Failed to create a Google Tiles session:', res.status, errorBody);
                    return null;
                }

                const data = await res.json();
                this._sessionToken = data.session;
                this.redraw();
                return this._sessionToken;
            } catch (err) {
                console.error('[SkyCast Map] Network error while creating a Google Tiles session:', err);
                return null;
            }
        },

        createTile: function (coords, done) {
            const tile = document.createElement('img');
            tile.setAttribute('role', 'presentation');

            // Maps are for signed-in users only: no session and no tile requests otherwise.
            if (window.__skycastMapAllowed !== true) {
                setTimeout(() => done(null, tile), 0);
                return tile;
            }

            const applySrc = (token) => {
                if (token) {
                    tile.src = `https://tile.googleapis.com/v1/2dtiles/${coords.z}/${coords.x}/${coords.y}?session=${token}&key=${this.options.apiKey}`;
                }
            };

            if (!this._sessionToken) {
                this._getSession().then(applySrc);
            } else {
                applySrc(this._sessionToken);
            }

            tile.addEventListener('load', () => done(null, tile));
            tile.addEventListener('error', () => done(null, tile));

            return tile;
        }
    });

    return GoogleTileLayerClass;
}

export function createGoogleTileLayer(options) {
    const GoogleTileLayer = getGoogleTileLayerClass();
    const layer = new GoogleTileLayer(options);
    window.addEventListener('skycast:map-access', (e) => {
        if (e.detail && e.detail.allowed) layer.redraw();
    });
    return layer;
}


export function createMobileBaseLayer(isLightTheme) {
    return createGoogleTileLayer({
        apiKey: GOOGLE_MAPS_TILES_KEY,
        googleMapType: 'roadmap',
        styles: isLightTheme ? undefined : DARK_MAP_STYLE,
        maxZoom: 20,
        minZoom: 2,
        updateWhenIdle: true,
        updateWhenZooming: false
    });
}

export function createRadarBaseLayer() {
    return createGoogleTileLayer({
        apiKey: GOOGLE_MAPS_TILES_KEY,
        googleMapType: 'roadmap',
        styles: NO_LABELS_STYLE,
        maxZoom: 12
    });
}