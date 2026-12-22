const MAX_ANDROID_VERSION_CODE = 2_100_000_000;

export function resolveAndroidVersion(env = process.env) {
  const rawCode = env.MAZESTA_ANDROID_VERSION_CODE;
  const versionCode = rawCode === undefined || String(rawCode).trim() === ''
    ? 2
    : Number(rawCode);

  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > MAX_ANDROID_VERSION_CODE) {
    throw new Error('MAZESTA_ANDROID_VERSION_CODE must be an integer between 1 and 2100000000.');
  }

  const versionName = String(env.MAZESTA_ANDROID_VERSION_NAME || '1.1.0').trim();
  if (versionName.length > 64 || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(versionName)) {
    throw new Error('MAZESTA_ANDROID_VERSION_NAME must be a valid semantic version.');
  }

  return { versionCode, versionName };
}
