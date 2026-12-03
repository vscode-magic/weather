// Silences console.log/info/debug unless the debug flag is enabled.
// Enable in the browser console: localStorage.setItem('skycast_debug', '1')
// Disable: localStorage.removeItem('skycast_debug')
(function () {
    var enabled = false;
    try {
        enabled = localStorage.getItem('skycast_debug') === '1';
    } catch (e) { }
    window.SKYCAST_DEBUG = enabled;
    if (enabled) return;
    var noop = function () { };
    console.log = noop;
    console.info = noop;
    console.debug = noop;
})();