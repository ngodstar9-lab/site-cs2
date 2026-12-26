import { existsSync, readFileSync } from 'node:fs';
const required = [
  'www/index.html','www/styles.css','www/config.js','www/assets/astral-emblem.svg','src/app.js','src/auth-utils.js','src/email-limit.js','src/offline-study.js',
  'scripts/build-web.mjs','scripts/configure-android.mjs','scripts/android-manifest.mjs','scripts/android-version.mjs',
  'email-templates/magic-link.html','email-templates/confirm-signup.html',
  'tests/auth-utils.test.mjs','tests/android-manifest.test.mjs','tests/android-version.test.mjs','tests/email-limit.test.mjs','tests/mobile-flow.test.mjs','tests/offline-study.test.mjs','native/android/DesktopBridgePlugin.java','native/android/DesktopBridgeActivity.java','native/android/MainActivity.java'
];
for (const file of required) if (!existsSync(file)) throw new Error('Missing: ' + file);
const html = readFileSync('www/index.html','utf8');
const app = readFileSync('src/app.js','utf8');
const manifestScript = readFileSync('scripts/configure-android.mjs','utf8');
if (/Supabase/i.test(html)) throw new Error('Backend name must not appear in UI.');
const ids = html.split('id="').slice(1).map(part => part.split('"')[0]);
if (new Set(ids).size !== ids.length) throw new Error('Duplicate HTML id found in mobile UI.');
for (const id of ['emailForm','email','sentView','accountView','planName','logout','retryEmailButton','tab-home','tab-tools','tab-requests','tab-account','featureGrid','requestList','messagePanel','messageStatus','refreshMessages','purchaseForm','messageForm','tab-pc','pcBridgeForm','pcBridgeUrl','pcPairCode','pcPairButton','pcOpenAstral','pcConnectionStatus','tab-student','tab-offline','tab-agent-files','offlineFocusClock','offlineFocusStart','offlineFocusPause','offlineFocusReset','offlineTaskForm','offlineTaskList','offlineFlashcardForm','offlineFlashcardQuestion','offlineFlashcardAnswerInput','offlineFlashcardAnswer','offlineFlashcardReveal','offlineFlashcardKnown','offlineFlashcardAgain','offlineExamForm','offlineExamCountdown','offlineAchievements','openStudentOverview','openStudentMistakes','openStudentAdaptive','openStudentHomework','openStudentExam','openStudentMath','openStudentConceptMaps','openStudentRevision','openStudentFocus','openStudentFlashcards','openAgentFilesButton','agentFilesStatus']) {
  if (!html.includes('id="' + id + '"')) throw new Error('Missing UI id: ' + id);
}
for (const feature of ['/auth/v1/otp','appUrlOpen','appStateChange','SecureStorage','/rest/v1/subscriptions','/rest/v1/subscription_plan_features','/rest/v1/purchase_requests','/rest/v1/purchase_request_messages','parseAuthCallback','normalizeDesktopBridgeUrl','SecureStorage.set','DesktopBridge.open','view: \'study\'','view: \'agent-files\'','initializeOfflineStudy','SecureStorage.set({ key: offlineStorageKey','recordOfflineFocusSession','reviewOfflineFlashcard','getStudyStreak']) {
  if (!app.includes(feature)) throw new Error('Missing mobile flow: ' + feature);
}
if (!manifestScript.includes('patchAndroidManifest')) throw new Error('Android manifest patch helper is not used.');
if (!app.includes("registerPlugin('DesktopBridge')")) throw new Error('Native DesktopBridge plugin is not registered in the mobile client.');
const nativeActivity = readFileSync('native/android/DesktopBridgeActivity.java','utf8');
if (!nativeActivity.includes('/bridge/v1/pair-form') || !nativeActivity.includes('getInitialPageUrl') || !nativeActivity.includes('/mobile-agent-files') || !nativeActivity.includes('isAllowedBaseUrl') || !nativeActivity.includes('onReceivedSslError') || !nativeActivity.includes('setAllowFileAccess(false)')) throw new Error('Native desktop WebView security checks are incomplete.');
const sendStart = app.indexOf('async function sendEmailLink(');
const sendEnd = app.indexOf("$('emailForm').addEventListener", sendStart);
const sendFlow = app.slice(sendStart, sendEnd);
if (!(sendFlow.indexOf('busy = true;') < sendFlow.indexOf('await readEmailAttempts('))) {
  throw new Error('Email send lock must be acquired before asynchronous storage reads.');
}
if (!(sendFlow.indexOf('await request(') < sendFlow.indexOf('recordEmailLinkAttempt('))) {
  throw new Error('Email attempts must only be counted after successful API response.');
}

if (!html.includes('Device Bridge') || !html.includes('tailnet.ts.net')) throw new Error('Missing secure desktop bridge guidance.');
console.log('MAZESTA mobile source checks passed.');
