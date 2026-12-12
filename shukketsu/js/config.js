// Firebase の設定。SETUP.md の手順で Firebase コンソールの値をここに貼る。
// 'REPLACE_ME' のままだと本番ではつながらない（?emu=1 のエミュレーターでは動く）。
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDFn1maSN3V06zEIMyHzZ5R-tK04V4GSRM',
  authDomain: 'fctrident-shukketsu.firebaseapp.com',
  projectId: 'fctrident-shukketsu',
  appId: '1:907183119129:web:cb33959ab38cf84a64c388',
};

export const SITE_URL = 'https://keitanino-beep.github.io/fctrident-tokyo/shukketsu/';

// Firebase JS SDK (gstatic CDN). One exact version for app/auth/firestore.
export const SDK_VERSION = '12.19.0';

// ?emu=1 → local emulators (shukketsu-dev: npm run emu)
export const USE_EMULATOR = new URLSearchParams(location.search).get('emu') === '1';
export const EMULATOR = { projectId: 'demo-trident', auth: 'http://127.0.0.1:9099', firestoreHost: '127.0.0.1', firestorePort: 8080 };

export const IS_CONFIGURED = USE_EMULATOR || FIREBASE_CONFIG.projectId !== 'REPLACE_ME';
