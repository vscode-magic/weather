// Escapuje tekst wstawiany do HTML (treść elementów oraz wartości atrybutów w cudzysłowach).
const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

// Bezpieczny argument tekstowy dla inline onclick="fn(...)": literał JS (JSON) zamieniony na HTML-safe.
export function jsStringForAttr(value) {
    return escapeHtml(JSON.stringify(String(value ?? "")));
}