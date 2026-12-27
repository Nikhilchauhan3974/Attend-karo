import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Attend Kro — Capacitor config for Android APK builds.
 *
 * Build flow (documented in MOBILE.md):
 *   1. npm run build                # produces apps/web/dist
 *   2. npx cap add android          # one-time, creates android/
 *   3. npm run cap:apk              # syncs web build + assembles debug APK
 *
 * Local encrypted storage: all on-device data (snapshots, session cache)
 * lives in IndexedDB under the WebView origin and is additionally
 * AES-GCM encrypted with a Web Crypto key before write (see storage.ts).
 */
const config: CapacitorConfig = {
  appId: 'in.kluniversity.attendkro',
  appName: 'Attend Kro',
  webDir: 'dist',
  backgroundColor: '#0f172a',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    PushNotifications: {
      // Native notification hooks for "Next Class" reminders
      // are wired in src/native.ts via @capacitor/local-notifications.
    },
  },
};

export default config;
