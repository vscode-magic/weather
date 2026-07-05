/**
 * Firebase Configuration and Initialization Module
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import {
    getAuth,
    GoogleAuthProvider,
    setPersistence,
    browserLocalPersistence,
    onAuthStateChanged,
    signInWithPopup,
    signInWithCredential,
    signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyA1umqEJHBJGsxdmvweTPoAg2BJAoV6RwI",
    authDomain: "weather-app-6874d.firebaseapp.com",
    projectId: "weather-app-6874d",
    storageBucket: "weather-app-6874d.firebasestorage.app",
    messagingSenderId: "929093156634",
    appId: "1:929093156634:web:4254f5bfc2619b451eb6a3",
    measurementId: "G-185MQ9PWNE"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Eksport usług
export const db = getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// Eksportujemy też onAuthStateChanged, abyś mógł go używać w main.js
export { onAuthStateChanged, signInWithPopup, signInWithCredential, signOut, GoogleAuthProvider };

// ============================================================================
// --- APPLICATION GLOBAL ENDPOINTS ---
// ============================================================================

// Rozdzielone adresy dla niezależnych kontenerów Cloud Run (Firebase v2)
export const FIREBASE_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app"; // Zachowujemy dla kompatybilności wstecznej, jeśli main.js go używa do pogody
export const WEATHER_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app";
export const NOTIFICATION_FUNCTION_URL = "https://fetchexternalservice-qveh37fgia-uc.a.run.app";

export const GCP_WEATHER_API_URL = "https://weather.googleapis.com/v1/current";