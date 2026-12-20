import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchAndroidManifest } from './android-manifest.mjs';

const manifest = resolve('android/app/src/main/AndroidManifest.xml');
const xml = patchAndroidManifest(readFileSync(manifest, 'utf8'));
writeFileSync(manifest, xml);

const res = resolve('android/app/src/main/res');
mkdirSync(resolve(res, 'mipmap-anydpi-v26'), { recursive: true });
mkdirSync(resolve(res, 'drawable'), { recursive: true });
const icon = '<?xml version="1.0" encoding="utf-8"?><adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@android:color/black"/><foreground android:drawable="@drawable/mazesta_icon_foreground"/></adaptive-icon>';
writeFileSync(resolve(res, 'mipmap-anydpi-v26/ic_launcher.xml'), icon);
writeFileSync(resolve(res, 'mipmap-anydpi-v26/ic_launcher_round.xml'), icon);
const vector = '<?xml version="1.0" encoding="utf-8"?><vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="128" android:viewportHeight="128"><path android:fillColor="#00000000" android:strokeColor="#9CB2FF" android:strokeWidth="6" android:pathData="M64,7 L112,35 L112,93 L64,121 L16,93 L16,35 Z"/><path android:fillColor="#00000000" android:strokeColor="#59D7E8" android:strokeWidth="8" android:strokeLineCap="round" android:pathData="M35,84 L64,36 L93,84 M46,66 L82,66"/></vector>';
writeFileSync(resolve(res, 'drawable/mazesta_icon_foreground.xml'), vector);
console.log('Android deep link and app icon configured.');
