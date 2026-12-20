import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.mazesta.astral',
  appName: 'MAZESTA ASTRAL',
  webDir: 'www',
  android: { allowMixedContent: false },
  server: { androidScheme: 'https' }
};
export default config;