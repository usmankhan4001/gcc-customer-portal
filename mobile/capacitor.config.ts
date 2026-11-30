import type { CapacitorConfig } from '@capacitor/cli';

// The app loads the deployed portal. There is deliberately no default: a build must say which site it is for.
const url = process.env.CAP_SERVER_URL;
if (!url?.startsWith('https://')) {
  throw new Error('Set CAP_SERVER_URL to the https address of the portal before running a cap command.');
}

const config: CapacitorConfig = {
  // Owner: confirm before the first Play upload. The application id can never be changed afterwards.
  appId: 'com.gccstartup.portal',
  appName: 'GCC Startup',
  webDir: 'www',
  server: { url, errorPath: 'index.html' },
  plugins: { PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] } },
};

export default config;
