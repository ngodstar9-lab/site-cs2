import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('www/index.html','utf8');
const js = readFileSync('src/app.js','utf8');

test('branded email-link login only', () => {
  assert.match(html,/ارسال لینک امن ورود/);
  assert.match(html,/UPDATE 1/);
  assert.match(html,/astral-emblem\\.svg/);
  assert.doesNotMatch(html,/type="password"/i);
  assert.doesNotMatch(html,/Supabase/i);
  assert.match(js,/create_user: true/);
  assert.match(js,/auth\/v1\/otp/);
  assert.match(js,/getEmailLinkLimitState/);
  assert.match(js,/retryEmailButton/);
  assert.match(html,/astral-emblem\\.svg/);
  assert.match(html,/UPDATE 1/);
});

test('Android callback is registered before launch URL is inspected', () => {
  const listener = js.indexOf("App.addListener('appUrlOpen'");
  const launch = js.indexOf('App.getLaunchUrl()');
  assert.ok(listener >= 0 && launch > listener);
  assert.match(js,/appStateChange/);
  assert.match(js,/parseAuthCallback/);
});

test('secure storage is used and temporary network failures do not erase sessions', () => {
  assert.match(js,/SecureStorage\.set/);
  assert.match(js,/SecureStorage\.get/);
  assert.match(js,/SecureStorage\.remove/);
  assert.match(js,/attemptedRefreshToken/);
  assert.match(js,/latest\.value === attemptedRefreshToken/);
  assert.match(js,/restorePromise/);
  assert.match(js,/refreshPromise/);
  assert.doesNotMatch(js,/localStorage\./);
});
