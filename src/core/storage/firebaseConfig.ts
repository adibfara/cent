import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

export interface FirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
}

const FIREBASE_CONFIG: FirebaseEnvConfig = {
  apiKey: 'AIzaSyAEY1oEQV4aCgUeO1pV0K_taId2XrsnbZY',
  authDomain: 'accent-11ce1.firebaseapp.com',
  projectId: 'accent-11ce1',
  storageBucket: 'accent-11ce1.firebasestorage.app',
  messagingSenderId: '447655089590',
  appId: '1:447655089590:web:f0fab6052abecc376add17',
  measurementId: 'G-14Q27MGGDM',
};

function readConfig(): FirebaseEnvConfig {
  return FIREBASE_CONFIG;
}

export function isFirebaseConfigured(): boolean {
  const env = import.meta.env ?? {};
  // Keep Vitest unit tests offline
  if (env.MODE === 'test') {
    return false;
  }
  const cfg = readConfig();
  return Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedProvider: GoogleAuthProvider | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(readConfig());
  }
  return cachedApp;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedAuth) {
    cachedAuth = getAuth(app);
  }
  return cachedAuth;
}

export function getFirebaseDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedDb) {
    cachedDb = getFirestore(app);
  }
  return cachedDb;
}

export function getGoogleProvider(): GoogleAuthProvider {
  if (!cachedProvider) {
    cachedProvider = new GoogleAuthProvider();
    cachedProvider.setCustomParameters({ prompt: 'select_account' });
  }
  return cachedProvider;
}
