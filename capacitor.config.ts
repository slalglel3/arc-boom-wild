import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.slalglel.arcboomwild',
  appName: 'Arc-Boom Wild',
  webDir: 'dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  loggingBehavior: 'none',
};

export default config;
