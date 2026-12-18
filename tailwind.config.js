/** @type {import('tailwindcss').Config} */
module.exports = {
    // Files Tailwind scans for class names (HTML and JS templates).
    content: [
        "./src/index.html",
        "./src/js/**/*.js",
        "!./src/js/functions/**",
    ],
    theme: {
        extend: {},
    },
    plugins: [
        function ({ addVariant }) {
            addVariant('light', 'body.light-theme &');
        },
    ],
};