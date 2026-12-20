import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SecureStorage } from '@capnative/capacitor-secure-storage';

const $ = id => document.getElementById(id);
const cfg = window.MAZESTA_MOBILE_CONFIG || {};
const base = String(cfg.authUrl || '').replace(/\/$/, '');
const publicKey = String(cfg.publishableKey || '');
const redirectTo = String(cfg.emailRedirectTo || 'com.mazesta.astral://auth/callback');
const sessionKey = 'mazesta_astral_refresh_v1';
let session = null;
let user = null;
let busy = false;

function setStatus(message, kind) {
  const box = $('status');
  box.textContent = message;
  box.className = 'status' + (kind ? ' ' + kind : '');
  box.classList.remove('hidden');
}
function clearStatus() { $('status').classList.add('hidden'); }
function safeError(error) {
  const message = String(error && error.message || '');
  if (/rate limit|too many requests/i.test(message)) return 'درخواست‌های زیادی ارسال شده؛ کمی بعد دوباره تلاش کن.';
  if (/redirect|url not allowed|not whitelisted/i.test(message)) return 'پیوند بازگشت برنامه هنوز در تنظیمات ورود فعال نشده است.';
  if (/network|fetch|timeout/i.test(message)) return 'اتصال اینترنت برقرار نیست؛ اتصال را بررسی کن.';
  if (/expired|invalid|token/i.test(message)) return 'لینک ورود نامعتبر یا منقضی شده است؛ لینک تازه بگیر.';
  return 'عملیات انجام نشد. اطلاعات را بررسی و دوباره تلاش کن.';
}
async function request(path, options) {
  options = options || {};
  if (!base || !publicKey) throw new Error('missing_config');
  const headers = { apikey: publicKey, Accept: 'application/json' };
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method: options.method || 'GET',
    headers: headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store',
    credentials: 'omit'
  });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}
  if (!response.ok) {
    throw new Error(String(data.msg || data.message || data.error_description || data.error || 'request_failed'));
  }
  return data;
}
async function saveRefreshToken(value) {
  if (Capacitor.isNativePlatform() && value) await SecureStorage.set({ key: sessionKey, value: value });
}
async function removeRefreshToken() {
  if (Capacitor.isNativePlatform()) {
    try { await SecureStorage.remove({ key: sessionKey }); } catch (_) {}
  }
}
async function loadUser(token) {
  const profile = await request('/auth/v1/user', { token: token });
  if (!profile || !profile.id) throw new Error('invalid_session');
  return profile;
}
async function showAccount() {
  $('authView').classList.add('hidden');
  $('sentView').classList.add('hidden');
  $('accountView').classList.remove('hidden');
  $('accountEmail').textContent = user && user.email ? user.email : '—';
  clearStatus();
  await loadSubscription();
}
async function loadSubscription() {
  const box = $('subscriptionInfo');
  box.textContent = 'در حال دریافت وضعیت اشتراک…';
  box.className = 'info';
  try {
    const path = '/rest/v1/subscriptions?select=plan_code,status,expires_at,revoked_at,created_at&user_id=eq.' +
      encodeURIComponent(user.id) + '&order=created_at.desc&limit=1';
    const rows = await request(path, { token: session.access_token });
    const row = Array.isArray(rows) ? rows[0] : null;
    const planCode = String(row && row.plan_code || '').toLowerCase();
    const statusCode = String(row && row.status || '').toLowerCase();
    const end = row && row.expires_at ? new Date(row.expires_at) : null;
    const active = Boolean(row && statusCode === 'active' && !row.revoked_at && (!end || end.getTime() > Date.now()));
    const names = { plus: 'Plus', pro: 'Pro', max: 'Max' };
    $('planName').textContent = names[planCode] || 'بدون اشتراک';
    $('planStatus').textContent = active ? 'فعال' : (row ? 'غیرفعال' : 'بدون اشتراک');
    $('expiry').textContent = end ? end.toLocaleDateString('fa-IR') : '—';
    box.textContent = active ? 'اشتراک این حساب فعال است.' : 'برای این حساب اشتراک فعالی ثبت نشده است.';
    if (active) box.classList.add('ok');
  } catch (_) {
    $('planName').textContent = '—';
    $('planStatus').textContent = 'نامشخص';
    $('expiry').textContent = '—';
    box.textContent = 'وضعیت اشتراک فعلاً دریافت نشد؛ اتصال اینترنت را بررسی کن.';
    box.classList.add('error');
  }
}
async function acceptTokens(tokens) {
  if (!tokens || !tokens.access_token || !tokens.refresh_token) throw new Error('invalid_link');
  session = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
  };
  await saveRefreshToken(session.refresh_token);
  user = await loadUser(session.access_token);
  await showAccount();
  setStatus('ورود به حساب MAZESTA ASTRAL با موفقیت انجام شد.', 'ok');
}
async function parseAuthLink(rawUrl) {
  const url = new URL(rawUrl);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const query = url.searchParams;
  const get = name => hash.get(name) || query.get(name) || '';
  if (get('error')) throw new Error(get('error_description') || get('error'));
  let tokens = {
    access_token: get('access_token'),
    refresh_token: get('refresh_token'),
    expires_in: get('expires_in')
  };
  if ((!tokens.access_token || !tokens.refresh_token) && get('token_hash')) {
    tokens = await request('/auth/v1/verify', {
      method: 'POST',
      body: { token_hash: get('token_hash'), type: get('type') || 'email' }
    });
  }
  await acceptTokens(tokens);
}
async function handleLink(rawUrl) {
  if (!rawUrl || rawUrl.indexOf('com.mazesta.astral://auth/callback') !== 0) return;
  try {
    await parseAuthLink(rawUrl);
  } catch (error) {
    $('accountView').classList.add('hidden');
    $('authView').classList.remove('hidden');
    setStatus(safeError(error), 'error');
  }
}
async function restoreSession() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const stored = await SecureStorage.get({ key: sessionKey });
    if (!stored || !stored.value) return;
    const tokens = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: stored.value }
    });
    if (!tokens.access_token || !tokens.refresh_token) throw new Error('invalid_session');
    session = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
    };
    await saveRefreshToken(session.refresh_token);
    user = tokens.user || await loadUser(session.access_token);
    await showAccount();
  } catch (_) {
    session = null;
    user = null;
    await removeRefreshToken();
  }
}
async function refreshSession() {
  if (!session || session.expires_at - Date.now() > 90000) return;
  const tokens = await request('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: { refresh_token: session.refresh_token }
  });
  if (!tokens.access_token || !tokens.refresh_token) throw new Error('expired_session');
  session = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
  };
  await saveRefreshToken(session.refresh_token);
}

$('emailForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const email = $('email').value.trim().toLowerCase();
  const displayName = $('displayName').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setStatus('ایمیل را به شکل درست وارد کن.', 'error');
  if (displayName.length > 80) return setStatus('نام نمایشی نباید بیشتر از ۸۰ نویسه باشد.', 'error');
  busy = true;
  $('sendLink').disabled = true;
  $('sendLink').textContent = 'در حال ارسال لینک امن…';
  clearStatus();
  try {
    await request('/auth/v1/otp?redirect_to=' + encodeURIComponent(redirectTo), {
      method: 'POST',
      body: { email: email, create_user: true, data: displayName ? { display_name: displayName } : {} }
    });
    $('authView').classList.add('hidden');
    $('sentView').classList.remove('hidden');
    $('sentEmail').textContent = email;
    setStatus('لینک امن به ایمیل ارسال شد. پوشهٔ Spam را هم بررسی کن.', 'ok');
  } catch (error) {
    setStatus(safeError(error), 'error');
  } finally {
    busy = false;
    $('sendLink').disabled = false;
    $('sendLink').innerHTML = '<span>ارسال لینک امن ورود</span><b dir="ltr">CONTINUE →</b>';
  }
});
$('editEmail').addEventListener('click', () => {
  $('sentView').classList.add('hidden');
  $('authView').classList.remove('hidden');
  $('email').focus();
  clearStatus();
});
$('refresh').addEventListener('click', async () => {
  try {
    await refreshSession();
    user = await loadUser(session.access_token);
    await loadSubscription();
  } catch (error) { setStatus(safeError(error), 'error'); }
});
$('logout').addEventListener('click', async () => {
  const token = session && session.access_token;
  session = null;
  user = null;
  await removeRefreshToken();
  if (token) {
    try { await request('/auth/v1/logout', { method: 'POST', token: token, body: {} }); } catch (_) {}
  }
  $('accountView').classList.add('hidden');
  $('authView').classList.remove('hidden');
  setStatus('از حساب خارج شدی. برای ورود دوباره، ایمیلت را وارد کن.');
});
async function boot() {
  try {
    const opened = await App.getLaunchUrl();
    if (opened && opened.url) await handleLink(opened.url);
    App.addListener('appUrlOpen', event => handleLink(event.url));
  } catch (_) {}
  if ($('accountView').classList.contains('hidden')) await restoreSession();
}
boot().catch(() => setStatus('برنامه آماده نشد؛ آن را دوباره باز کن.', 'error'));