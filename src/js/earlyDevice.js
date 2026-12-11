(function () {
    var mql = window.matchMedia('(max-width: 768px)');
    var mode = mql.matches ? 'mobile' : 'desktop';
    document.documentElement.classList.add(mode === 'mobile' ? 'is-mobile' : 'is-desktop');
    window.SKYCAST_DEVICE = mode;

    var desktopLink = document.getElementById('theme-desktop-styles');
    var mobileLink = document.getElementById('theme-mobile-styles');

    if (mode === 'mobile') {
        if (desktopLink) desktopLink.disabled = true;
        if (mobileLink) mobileLink.disabled = false;
    } else {
        if (desktopLink) desktopLink.disabled = false;
        if (mobileLink) mobileLink.disabled = true;
    }
})();