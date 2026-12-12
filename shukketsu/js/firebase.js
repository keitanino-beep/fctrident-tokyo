// Firebase init. Exports `auth`, `db` and the SDK functions other modules need,
// so the CDN version lives in one place (config.js SDK_VERSION).
import { FIREBASE_CONFIG, SDK_VERSION, USE_EMULATOR, EMULATOR } from './config.js';

const base = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
export const fbApp = await import(`${base}/firebase-app.js`);
export const fbAuth = await import(`${base}/firebase-auth.js`);
export const fbStore = await import(`${base}/firebase-firestore.js`);

const config = USE_EMULATOR
  ? { apiKey: 'demo-key', authDomain: `${EMULATOR.projectId}.firebaseapp.com`, projectId: EMULATOR.projectId, appId: 'demo-app' }
  : FIREBASE_CONFIG;

const app = fbApp.initializeApp(config);

// Stay logged in on this phone (browserLocalPersistence).
export const auth = fbAuth.initializeAuth(app, { persistence: fbAuth.browserLocalPersistence });
export const db = initDb();

// Production: keep a copy of read data on the phone (IndexedDB), so a reload / a new tab
// re-reads only what changed (free plan: 50,000 reads/day). Shared by all open tabs.
// Emulator (?emu=1): memory only, so a restarted emulator never shows stale data.
// If IndexedDB is missing (some private modes), the app still works with memory cache
// (the SDK itself also falls back to memory if IndexedDB fails later).
function initDb() {
  if (!USE_EMULATOR && typeof indexedDB !== 'undefined') {
    try {
      return fbStore.initializeFirestore(app, {
        localCache: fbStore.persistentLocalCache({ tabManager: fbStore.persistentMultipleTabManager() }),
      });
    } catch (e) {
      console.warn('Firestore persistent cache unavailable; using memory cache', e);
    }
  }
  try {
    return fbStore.initializeFirestore(app, { localCache: fbStore.memoryLocalCache() });
  } catch {
    return fbStore.getFirestore(app); // already initialized
  }
}

if (USE_EMULATOR) {
  fbAuth.connectAuthEmulator(auth, EMULATOR.auth, { disableWarnings: true });
  fbStore.connectFirestoreEmulator(db, EMULATOR.firestoreHost, EMULATOR.firestorePort);
}
