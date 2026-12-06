/**
 * Firebase Configuration and Initialization Module
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
    getAuth,
    GoogleAuthProvider,
    GithubAuthProvider,
    OAuthProvider,
    setPersistence,
    browserLocalPersistence,
    onAuthStateChanged,
    signInWithPopup,
    signInWithCredential,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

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

// Service exports
export const db = getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const githubProvider = new GithubAuthProvider();
// Apple Sign In via the generic OAuthProvider (Firebase has no dedicated AppleAuthProvider class)
export const appleProvider = new OAuthProvider('apple.com');

// Also re-export onAuthStateChanged for use elsewhere in the app
export {
    onAuthStateChanged,
    signInWithPopup,
    signInWithCredential,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    signOut,
    GoogleAuthProvider,
    GithubAuthProvider,
    OAuthProvider
};

// ============================================================================
// --- APPLICATION GLOBAL ENDPOINTS ---
// ============================================================================

// Separate addresses for independent Cloud Run containers (Firebase v2)
export const FIREBASE_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app"; // Kept for backward compatibility with the weather call in main.js
export const WEATHER_FUNCTION_URL = "https://getgoogleweather-qveh37fgia-uc.a.run.app";
export const NOTIFICATION_FUNCTION_URL = "https://fetchexternalservice-qveh37fgia-uc.a.run.app";
export const EMAIL_OTP_FUNCTION_URL = "https://manageemailverification-qveh37fgia-uc.a.run.app";

export const GCP_WEATHER_API_URL = "https://weather.googleapis.com/v1/current";