import { existsSync, readFileSync } from 'node:fs';
const required = ['www/index.html','www/styles.css','www/config.js','src/app.js','scripts/build-web.mjs','scripts/configure-android.mjs','email-templates/magic-link.html','email-templates/confirm-signup.html'];
for (const file of required) if (!existsSync(file)) throw new Error('Missing: ' + file);
const html = readFileSync('www/index.html','utf8');
const app = readFileSync('src/app.js','utf8');
if (/Supabase/i.test(html)) throw new Error('Backend name must not appear in UI.');
for (const id of ['emailForm','email','sentView','accountView','planName','logout']) if (!html.includes('id="' + id + '"')) throw new Error('Missing UI id: ' + id);
for (const feature of ['/auth/v1/otp','appUrlOpen','SecureStorage','/rest/v1/subscriptions']) if (!app.includes(feature)) throw new Error('Missing mobile flow: ' + feature);
console.log('MAZESTA mobile source checks passed.');