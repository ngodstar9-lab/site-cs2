import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('www/index.html','utf8');
const js = readFileSync('src/app.js','utf8');
test('branded email-link login only', () => {
  assert.match(html,/ارسال لینک امن ورود/);
  assert.doesNotMatch(html,/type="password"/i);
  assert.doesNotMatch(html,/Supabase/i);
  assert.match(js,/create_user: true/);
  assert.match(js,/auth\/v1\/otp/);
});
test('native callback and encrypted refresh storage', () => {
  assert.match(js,/appUrlOpen/);
  assert.match(js,/SecureStorage\.set/);
  assert.match(js,/SecureStorage\.get/);
  assert.match(js,/SecureStorage\.remove/);
});