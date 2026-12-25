const PACKAGE_SCHEME = 'com.mazesta.astral';
const DEEP_LINK_FILTER =
  '<intent-filter>' +
  '<action android:name="android.intent.action.VIEW"/>' +
  '<category android:name="android.intent.category.DEFAULT"/>' +
  '<category android:name="android.intent.category.BROWSABLE"/>' +
  '<data android:scheme="' + PACKAGE_SCHEME + '" android:host="auth" android:path="/callback"/>' +
  '</intent-filter>';

function hasExpectedDeepLink(xml) {
  const filters = xml.matchAll(/<intent-filter\b[^>]*>([\s\S]*?)<\/intent-filter>/gi);
  for (const match of filters) {
    const dataMatch = match[1].match(/<data\b([^>]*)\/?>/i);
    if (!dataMatch) continue;
    const attrs = dataMatch[1];
    const scheme = attrs.match(/android:scheme\s*=\s*["']([^"']+)["']/i)?.[1];
    const host = attrs.match(/android:host\s*=\s*["']([^"']+)["']/i)?.[1];
    const path = attrs.match(/android:path\s*=\s*["']([^"']+)["']/i)?.[1];
    if (scheme === PACKAGE_SCHEME && host === 'auth' && path === '/callback') return true;
  }
  return false;
}

export function patchAndroidManifest(source) {
  if (typeof source !== 'string' || !source.includes('<manifest')) {
    throw new Error('Android manifest is malformed.');
  }
  let xml = source;

  if (!hasExpectedDeepLink(xml)) {
    const activityStart = xml.indexOf('<activity');
    const activityOpenEnd = xml.indexOf('>', activityStart);
    const activityClose = xml.indexOf('</activity>', activityOpenEnd);
    if (activityStart < 0 || activityOpenEnd < 0 || activityClose < 0) {
      throw new Error('Android main activity was not found.');
    }
    xml = xml.slice(0, activityClose) + DEEP_LINK_FILTER + xml.slice(activityClose);
  }

  const hasBridgeActivity = /<activity\\b[^>]*android:name\\s*=\\s*["']com\\.mazesta\\.astral\\.DesktopBridgeActivity["']/i.test(xml);
  if (!hasBridgeActivity) {
    const appClose = xml.toLowerCase().lastIndexOf('</application>');
    if (appClose < 0) throw new Error('Android application section was not found.');
    const activity = '<activity android:name="com.mazesta.astral.DesktopBridgeActivity" android:exported="false" android:configChanges="keyboard|keyboardHidden|orientation|screenSize" android:theme="@android:style/Theme.Material.NoActionBar"/>';
    xml = xml.slice(0, appClose) + activity + xml.slice(appClose);
  }

  const hasInternetPermission =
    /<uses-permission\b[^>]*android:name\s*=\s*["']android\.permission\.INTERNET["']/i.test(xml);
  if (!hasInternetPermission) {
    const manifestStart = xml.indexOf('<manifest');
    const manifestOpenEnd = xml.indexOf('>', manifestStart);
    if (manifestStart < 0 || manifestOpenEnd < 0) {
      throw new Error('Android manifest is malformed.');
    }
    xml = xml.slice(0, manifestOpenEnd + 1) +
      '<uses-permission android:name="android.permission.INTERNET"/>' +
      xml.slice(manifestOpenEnd + 1);
  }

  return xml;
}
