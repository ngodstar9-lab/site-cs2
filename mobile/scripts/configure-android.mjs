import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchAndroidManifest } from './android-manifest.mjs';
import { resolveAndroidVersion } from './android-version.mjs';

const manifest = resolve('android/app/src/main/AndroidManifest.xml');
const xml = patchAndroidManifest(readFileSync(manifest, 'utf8'));
writeFileSync(manifest, xml);

const javaPackage = resolve('android/app/src/main/java/com/mazesta/astral');
mkdirSync(javaPackage, { recursive: true });
for (const source of ['DesktopBridgePlugin.java', 'DesktopBridgeActivity.java', 'MainActivity.java']) {
  copyFileSync(resolve('native/android', source), resolve(javaPackage, source));
}

const res = resolve('android/app/src/main/res');
const drawable = resolve(res, 'drawable');
const values = resolve(res, 'values');
const anyDpi = resolve(res, 'mipmap-anydpi');
const adaptiveDpi = resolve(res, 'mipmap-anydpi-v26');
for (const directory of [drawable, values, anyDpi, adaptiveDpi]) {
  mkdirSync(directory, { recursive: true });
}

const vector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="128" android:viewportHeight="128">
  <path android:fillColor="#0A1028" android:pathData="M64,4 C97,4 124,31 124,64 C124,97 97,124 64,124 C31,124 4,97 4,64 C4,31 31,4 64,4Z"/>
  <path android:fillColor="#172653" android:fillAlpha="0.85" android:pathData="M64,13 C92,13 115,36 115,64 C115,92 92,115 64,115 C36,115 13,92 13,64 C13,36 36,13 64,13Z"/>
  <path android:fillColor="#00000000" android:strokeColor="#536FE0" android:strokeAlpha="0.9" android:strokeWidth="2.5" android:pathData="M64,8 C95,8 120,33 120,64 C120,95 95,120 64,120 C33,120 8,95 8,64 C8,33 33,8 64,8Z"/>
  <path android:fillColor="#00000000" android:strokeColor="#5AE7FF" android:strokeWidth="2.6" android:strokeLineCap="round" android:pathData="M8,78 C27,38 86,16 120,49 C139,68 93,109 45,110 C17,111 -1,96 8,78Z"/>
  <path android:fillColor="#00000000" android:strokeColor="#A477FF" android:strokeAlpha="0.85" android:strokeWidth="2" android:pathData="M19,40 C49,5 108,24 111,64 C114,99 58,124 28,90"/>
  <path android:fillColor="#254A9B" android:fillAlpha="0.92" android:pathData="M64,18 L73,48 L102,64 L73,76 L64,109 L55,76 L26,64 L55,48Z"/>
  <path android:fillColor="#75EFFF" android:pathData="M64,18 L73,48 L102,64 L73,76 L64,109 L55,76 L26,64 L55,48Z"/>
  <path android:fillColor="#0E1A3A" android:pathData="M64,35 L86,64 L64,94 L42,64Z"/>
  <path android:fillColor="#DDFBFF" android:pathData="M64,38 L78,64 L64,90 L50,64Z"/>
  <path android:fillColor="#FFFFFF" android:pathData="M64,51 L71,64 L64,77 L57,64Z"/>
  <path android:fillColor="#B8F8FF" android:pathData="M64,7 L68,20 L81,24 L68,28 L64,41 L60,28 L47,24 L60,20Z"/>
  <path android:fillColor="#B8F8FF" android:pathData="M113,60 L116,69 L125,72 L116,75 L113,84 L110,75 L101,72 L110,69Z"/>
  <path android:fillColor="#B8F8FF" android:pathData="M15,60 L18,69 L27,72 L18,75 L15,84 L12,75 L3,72 L12,69Z"/>
</vector>`;
writeFileSync(resolve(drawable, 'mazesta_icon_foreground.xml'), vector);

// Pre-Android 8 devices use a vector launcher icon; Android 8+ uses adaptive layers.
writeFileSync(resolve(anyDpi, 'ic_launcher.xml'), vector);
writeFileSync(resolve(anyDpi, 'ic_launcher_round.xml'), vector);
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/mazesta_icon_bg"/>
  <foreground android:drawable="@drawable/mazesta_icon_foreground"/>
</adaptive-icon>`;
writeFileSync(resolve(adaptiveDpi, 'ic_launcher.xml'), adaptive);
writeFileSync(resolve(adaptiveDpi, 'ic_launcher_round.xml'), adaptive);
writeFileSync(resolve(values, 'mazesta_icon_colors.xml'),
  '<?xml version="1.0" encoding="utf-8"?><resources><color name="mazesta_icon_bg">#080D24</color></resources>');

const gradleFile = resolve('android/app/build.gradle');
let gradle = readFileSync(gradleFile, 'utf8');
if (!/versionCode\s+\d+/.test(gradle) || !/versionName\s+["'][^"']+["']/.test(gradle)) {
  throw new Error('Android versionCode/versionName entries were not found.');
}
const { versionCode, versionName } = resolveAndroidVersion();
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+["'][^"']+["']/, `versionName "${versionName}"`);
writeFileSync(gradleFile, gradle);

console.log(`MAZESTA ASTRAL ${versionName} identity, launcher emblem, deep link and Android version configured.`);
