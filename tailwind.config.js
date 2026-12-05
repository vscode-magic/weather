/** @type {import('tailwindcss').Config} */
module.exports = {
    // Pliki, w których Tailwind szuka nazw klas (HTML oraz szablony w JS).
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