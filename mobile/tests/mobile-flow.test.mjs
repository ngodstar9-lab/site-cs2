import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('www/index.html','utf8');
const js = readFileSync('src/app.js','utf8');

test('branded email-link login only', () => {
  assert.match(html,/ارسال لینک امن ورود/);
  assert.match(html,/MOBILE ASTRAL/);
  assert.match(html,/astral-emblem\.svg/);
  assert.doesNotMatch(html,/type="password"/i);
  assert.doesNotMatch(html,/Supabase/i);
  assert.match(js,/create_user: true/);
  assert.match(js,/auth\/v1\/otp/);
  assert.match(js,/getEmailLinkLimitState/);
  assert.match(js,/retryEmailButton/);
  assert.match(js,/محدودیت‌های سمت سرویس/);
  assert.doesNotMatch(js,/در یک ساعت اخیر سه درخواست ثبت شده است/);
  assert.match(html,/astral-emblem\.svg/);
  assert.match(html,/MOBILE ASTRAL/);
});

test('Android callback is registered before launch URL is inspected', () => {
  const listener = js.indexOf("App.addListener('appUrlOpen'");
  const launch = js.indexOf('App.getLaunchUrl()');
  assert.ok(listener >= 0 && launch > listener);
  assert.match(js,/appStateChange/);
  assert.match(js,/parseAuthCallback/);
  assert.match(js,/DesktopBridge\.open/);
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

test('email sending locks before async work and failed requests do not consume retries', () => {
  const start = js.indexOf('async function sendEmailLink(');
  const end = js.indexOf("$('emailForm').addEventListener", start);
  assert.ok(start >= 0 && end > start);
  const flow = js.slice(start, end);
  const lock = flow.indexOf('busy = true;');
  const readAttempts = flow.indexOf('await readEmailAttempts(');
  const sendRequest = flow.indexOf('await request(');
  const recordAttempt = flow.indexOf('recordEmailLinkAttempt(');
  assert.ok(lock >= 0 && lock < readAttempts, 'busy lock must be set before the first await');
  assert.ok(sendRequest >= 0 && recordAttempt > sendRequest, 'attempts are counted only after the API accepts the request');
  assert.match(flow,/Number\(error && error\.status\) === 429/,'server rate-limit responses must activate the local cooldown');
});

test('callback duplicate protection allows retry after transient failure', () => {
  const start = js.indexOf('async function handleLink(');
  const end = js.indexOf('function isInvalidRefreshToken', start);
  const handler = js.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(js, /let processingCallback = ''/);
  assert.ok(handler.includes('processingCallback = rawUrl'));
  assert.ok(handler.includes('lastHandledCallback = rawUrl;'));
  assert.ok(handler.includes('finally'));
});

test('authenticated workspace contains real subscription features, purchase requests and private chat', () => {
  for (const id of ['tab-home','tab-tools','tab-requests','tab-account','featureGrid','requestList','messagePanel','messageStatus','refreshMessages','purchaseForm','messageForm']) assert.match(html,new RegExp('id="'+id+'"'));
  for (const path of ['/rest/v1/subscription_plan_features','/rest/v1/subscription_feature_overrides','/rest/v1/purchase_requests','/rest/v1/purchase_request_messages']) assert.ok(js.includes(path), 'missing data source '+path);
  assert.match(js,/sender_role:'customer'/);
  assert.match(js,/request_id:activeRequestId/);
  assert.match(html,/data-tab="tools"/);
  assert.match(js,/restoreActiveChat/);
  assert.match(js,/activeChatStorageKey/);
  assert.match(js,/refreshMessages/);
});

test('Android student studio and managed agent file downloads route to real ASTRAL modules', () => {
  for (const id of ['tab-student','tab-agent-files','openStudentOverview','openStudentMistakes','openStudentAdaptive','openStudentHomework','openStudentExam','openStudentMath','openStudentConceptMaps','openStudentRevision','openStudentFocus','openStudentFlashcards','openAgentFilesButton','agentFilesStatus']) {
    assert.match(html,new RegExp('id="'+id+'"'));
  }
  assert.match(js,/view: 'study'/);
  assert.match(js,/view: 'agent-files'/);
  assert.match(js,/openStudentModule/);
  assert.match(js,/openAgentFiles/);
  assert.match(js,/STUDY_TABS/);
});


test('offline student studio works without the desktop bridge and persists per account', () => {
  for (const id of ['tab-offline','offlineFocusClock','offlineFocusStart','offlineFocusPause','offlineFocusReset','offlineTaskForm','offlineTaskList','offlineFlashcardForm','offlineFlashcardQuestion','offlineFlashcardAnswerInput','offlineFlashcardReveal','offlineFlashcardKnown','offlineFlashcardAgain','offlineExamForm','offlineExamCountdown','offlineAchievements']) {
    assert.match(html,new RegExp('id="'+id+'"'));
  }
  assert.match(html,/data-tab="offline"/);
  assert.match(js,/from '\.\/offline-study\.js'/);
  assert.match(js,/await initializeOfflineStudy\(\)/);
  assert.match(js,/SecureStorage\.set\(\{ key: offlineStorageKey/);
  assert.match(js,/recordOfflineFocusSession/);
  assert.match(js,/reviewOfflineFlashcard/);
  assert.match(js,/getStudyStreak/);
  assert.match(js,/visibilitychange/);
  assert.doesNotMatch(js,/localStorage\./);
});
