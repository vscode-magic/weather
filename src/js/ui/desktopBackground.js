// Seasonal forest photo behind the desktop UI. Desktop only; if the image is missing
// or data saver is on, nothing changes and the regular dark/light background stays.

const BASE = new URL('../../assets/backgrounds/', import.meta.url);

function getSeason(date = new Date()) {
    if (window.__wxSeasonOverride) return window.__wxSeasonOverride; // debug only
    const month = date.getMonth();
    if (month >= 2 && month <= 4) return 'spring';
    if (month >= 5 && month <= 7) return 'summer';
    if (month >= 8 && month <= 10) return 'autumn';
    return 'winter';
}

function applyPhoto() {
    if (navigator.connection && navigator.connection.saveData) return;

    let photo = document.getElementById('desktop-photo');
    if (!photo) {
        photo = document.createElement('div');
        photo.id = 'desktop-photo';
        photo.setAttribute('aria-hidden', 'true');
        document.body.prepend(photo);
    }

    const season = getSeason();
    if (photo.dataset.season === season || photo.dataset.loading === season) return;
    photo.dataset.loading = season;

    const url = new URL(`desktop-${season}.webp`, BASE).href;
    const img = new Image();
    img.onload = () => {
        photo.style.backgroundImage = `url("${url}")`;
        photo.dataset.season = season;
        photo.classList.add('is-on');
        document.body.classList.add('has-desktop-photo');
    };
    img.onerror = () => { delete photo.dataset.loading; };
    img.src = url;
}

export function initDesktopBackground() {
    applyPhoto();
    // Debug helper: window.__wxSeasonOverride = 'summer'; window.__wxRefreshDesktopPhoto();
    window.__wxRefreshDesktopPhoto = applyPhoto;
}