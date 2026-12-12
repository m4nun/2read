import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.contextread.reader',
  appName: 'ContextRead',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // When running locally against your Cloudflare Worker domain, set VITE_API_BASE_URL
    // in .env.production before `pnpm android:sync`.
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#faf8f5',
    captureInput: false,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#faf8f5',
    },
  },
};

export default config;
