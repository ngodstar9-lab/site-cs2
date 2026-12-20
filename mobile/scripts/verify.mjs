import { existsSync, readFileSync } from 'node:fs';
const required = [
  'www/index.html','www/styles.css','www/config.js','www/assets/astral-emblem.svg','src/app.js','src/auth-utils.js','src/email-limit.js',
  'scripts/build-web.mjs','scripts/configure-android.mjs','scripts/android-manifest.mjs',
  'email-templates/magic-link.html','email-templates/confirm-signup.html',
  'tests/auth-utils.test.mjs','tests/android-manifest.test.mjs','tests/email-limit.test.mjs'
];
for (const file of required) if (!existsSync(file)) throw new Error('Missing: ' + file);
const html = readFileSync('www/index.html','utf8');
const app = readFileSync('src/app.js','utf8');
const manifestScript = readFileSync('scripts/configure-android.mjs','utf8');
if (/Supabase/i.test(html)) throw new Error('Backend name must not appear in UI.');
for (const id of ['emailForm','email','sentView','accountView','planName','logout','retryEmailButton']) {
  if (!html.includes('id="' + id + '"')) throw new Error('Missing UI id: ' + id);
}
for (const feature of ['/auth/v1/otp','appUrlOpen','appStateChange','SecureStorage','/rest/v1/subscriptions','parseAuthCallback']) {
  if (!app.includes(feature)) throw new Error('Missing mobile flow: ' + feature);
}
if (!manifestScript.includes('patchAndroidManifest')) throw new Error('Android manifest patch helper is not used.');
console.log('MAZESTA mobile source checks passed.');
