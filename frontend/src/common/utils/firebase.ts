import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";

// Firebase client config comes from env (see frontend/.env.example).
// Nothing here is tied to a specific Firebase project.
const firebaseConfig = Object.freeze({
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
});
// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Local login: point the Auth SDK at the Firebase Auth Emulator instead of Google.
// Only runs when NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true (never set this in production).
const EMULATOR_URL =
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL ?? "http://127.0.0.1:9099";

if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true") {
  try {
    connectAuthEmulator(auth, EMULATOR_URL, { disableWarnings: true });
  } catch (e) {
    // Hot reload can run this module twice; the emulator is already connected then.
    console.warn("Firebase Auth emulator was already connected.");
  }
}
