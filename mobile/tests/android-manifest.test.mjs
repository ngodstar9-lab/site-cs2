import test from 'node:test';
import assert from 'node:assert/strict';
import { patchAndroidManifest } from '../scripts/android-manifest.mjs';

const capacitorManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application>
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
  <uses-permission android:name="android.permission.INTERNET" />
</manifest>`;

test('adds the exact MAZESTA email callback to the main activity', () => {
  const result = patchAndroidManifest(capacitorManifest);
  assert.match(result, /android:scheme="com\.mazesta\.astral"/);
  assert.match(result, /android:host="auth"/);
  assert.match(result, new RegExp('android:path="/callback"'));
  assert.match(result, /android:name="android\.intent\.action\.VIEW"/);
  assert.match(result, /android:name="com\.mazesta\.astral\.DesktopBridgeActivity"/);
});

test('manifest patch is idempotent and keeps only one callback filter', () => {
  const once = patchAndroidManifest(capacitorManifest);
  const twice = patchAndroidManifest(once);
  const count = (twice.match(/android:scheme="com\.mazesta\.astral"/g) || []).length;
  assert.equal(count, 1);
  assert.equal((twice.match(/android:name="com\.mazesta\.astral\.DesktopBridgeActivity"/g) || []).length, 1);
});

test('registers private desktop activity without exporting it', () => {
  const result = patchAndroidManifest(capacitorManifest);
  assert.match(result, /android:name="com\\.mazesta\\.astral\\.DesktopBridgeActivity"/);
  assert.match(result, /android:exported="false"/);
});

test('adds Internet permission only if the generated manifest does not already have it', () => {
  const withoutPermission = capacitorManifest.replace(
    /\s*<uses-permission android:name="android\.permission\.INTERNET" \/>/,
    ''
  );
  const result = patchAndroidManifest(withoutPermission);
  const count = (result.match(/android:name="android\.permission\.INTERNET"/g) || []).length;
  assert.equal(count, 1);
  assert.throws(() => patchAndroidManifest('<not-a-manifest/>'), /malformed/);
});
