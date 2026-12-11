window.googleSdkReady = false;
window.onGoogleSdkLoad = function () {
    window.googleSdkReady = true;
    if (typeof window.triggerGoogleOneTap === 'function') {
        window.triggerGoogleOneTap();
    }
};
window.onGoogleLibraryLoad = window.onGoogleSdkLoad;

(function () {
    const savedTheme = localStorage.getItem('theme') || 'dark';
    if (savedTheme === 'light') {
        document.documentElement.classList.add('light-theme');
        document.body ? document.body.classList.add('light-theme') : document.addEventListener('DOMContentLoaded', () => document.body.classList.add('light-theme'));
    } else {
        document.documentElement.classList.remove('light-theme');
    }
})();