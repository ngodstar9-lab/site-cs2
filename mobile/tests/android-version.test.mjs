import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAndroidVersion } from '../scripts/android-version.mjs';

test('uses Update 2 defaults for local Android builds', () => {
  assert.deepEqual(resolveAndroidVersion({}), { versionCode: 2, versionName: '1.1.0' });
});

test('uses the CI run number as an Android version code', () => {
  assert.deepEqual(
    resolveAndroidVersion({ MAZESTA_ANDROID_VERSION_CODE: '42', MAZESTA_ANDROID_VERSION_NAME: '1.1.0' }),
    { versionCode: 42, versionName: '1.1.0' }
  );
});

test('rejects invalid Android version values', () => {
  assert.throws(() => resolveAndroidVersion({ MAZESTA_ANDROID_VERSION_CODE: '0' }), /MAZESTA_ANDROID_VERSION_CODE/);
  assert.throws(() => resolveAndroidVersion({ MAZESTA_ANDROID_VERSION_CODE: '1.5' }), /MAZESTA_ANDROID_VERSION_CODE/);
  assert.throws(() => resolveAndroidVersion({ MAZESTA_ANDROID_VERSION_NAME: 'unsafe"; delete' }), /MAZESTA_ANDROID_VERSION_NAME/);
});
