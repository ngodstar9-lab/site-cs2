import { supabase } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const tokenHash = params.get('token_hash') || '';
const verificationType = params.get('type') || '';
const authFlow = params.get('flow') || '';
const supportedType = ['email', 'recovery', 'email_change'].includes(verificationType);
const hasPkceCode = params.has('code');
const PENDING_DEVICE_AUTH_KEY = 'mazesta.desktop-device-login.pending.v1';
const PENDING_DEVICE_AUTH_FLOW_KEY = 'mazesta.desktop-device-login.flow.v1';
let deviceLoginRedirectStarted = false;

function hasPendingDeviceLogin() {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_DEVICE_AUTH_KEY) || 'null');
    if (!value || typeof value !== 'object') return false;
    const expiresAt = Date.parse(value.expires_at || '');
    return /^[0-9a-f-]{36}$/i.test(String(value.request_id || '')) &&
      /^[A-Za-z0-9_-]{40,100}$/.test(String(value.request_key || '')) &&
      /^[A-HJ-NP-Z2-9]{8}$/.test(String(value.code || '').toUpperCase()) &&
      Number.isFinite(expiresAt) && expiresAt > Date.now();
  } catch {
    return false;
  }
}

function isPendingDeviceLoginFlow() {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_DEVICE_AUTH_KEY) || 'null');
    const flow = JSON.parse(localStorage.getItem(PENDING_DEVICE_AUTH_FLOW_KEY) || 'null');
    if (!pending || !flow || typeof pending !== 'object' || typeof flow !== 'object') return false;
    const pendingExpiry = Date.parse(pending.expires_at || '');
    const flowExpiry = Date.parse(flow.expires_at || '');
    return String(flow.request_id || '') === String(pending.request_id || '') &&
      Number.isFinite(pendingExpiry) && pendingExpiry > Date.now() &&
      Number.isFinite(flowExpiry) && flowExpiry > Date.now();
  } catch {
    return false;
  }
}

function setFeedback(message, isError = false) {
  const element = $('#verifyFeedback');
  element.textContent = message;
  element.classList.toggle('error', isError);
}

function showInvalidLink(message) {
  $('#verifyTitle').textContent = 'پیوند معتبر نیست';
  $('#verifyIntro').textContent = message;
  $('#verifyLinkPanel').classList.add('verify-hidden');
  setFeedback('از صفحهٔ MAZESTA یک درخواست تازه برای تأیید ایمیل یا بازیابی گذرواژه ثبت کن.', true);
}

function showPasswordRecoveryForm() {
  $('#verifyLinkPanel').classList.add('verify-hidden');
  $('#verifyDonePanel').classList.add('verify-hidden');
  $('#verifyTitle').textContent = 'انتخاب گذرواژهٔ تازه';
  $('#verifyIntro').textContent = 'پیوند بازیابی تأیید شد. حالا گذرواژهٔ تازه را دو بار وارد کن.';
  $('#verifyPasswordForm').classList.remove('verify-hidden');
  setFeedback('نشست بازیابی معتبر است؛ گذرواژهٔ تازه را وارد کن.');
  $('#verifyNewPassword').focus();
}

async function syncProfileEmail(session) {
  const user = session?.user;
  if (!user?.id || !user?.email) return;
  const { error } = await supabase.from('profiles')
    .update({ email: user.email, updated_at: new Date().toISOString() })
    .eq('id', user.id);
  if (error) console.warn('MAZESTA profile email sync:', error.message);
}

function showPkceSuccess() {
  if (authFlow === 'device-login' || isPendingDeviceLoginFlow()) {
    if (hasPendingDeviceLogin()) {
      if (!deviceLoginRedirectStarted) {
        deviceLoginRedirectStarted = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        $('#verifyTitle').textContent = 'ورود امن تکمیل شد';
        $('#verifyIntro').textContent = 'در حال بازگشت به درخواست اتصال دستگاه…';
        setFeedback('نشست امن تأیید شد. صفحهٔ اتصال دستگاه باز می‌شود.');
        window.location.replace('device-login.html?resume=1');
      }
      return;
    }

    window.history.replaceState({}, document.title, window.location.pathname);
    $('#verifyLinkPanel').classList.add('verify-hidden');
    $('#verifyPasswordForm').classList.add('verify-hidden');
    $('#verifyTitle').textContent = 'ورود امن انجام شد';
    $('#verifyIntro').textContent = 'نشست حساب ساخته شد، اما درخواست اتصال دستگاه در این مرورگر پیدا نشد. لینک ایمیل را در همان مرورگری باز کن که اتصال دستگاه را از آن شروع کرده بودی.';
    $('#verifyDonePanel').classList.remove('verify-hidden');
    setFeedback('برای تکمیل اتصال، از همان مرورگر یک درخواست تازه از داخل برنامه باز کن.');
    return;
  }

  window.history.replaceState({}, document.title, window.location.pathname);
  $('#verifyLinkPanel').classList.add('verify-hidden');
  $('#verifyPasswordForm').classList.add('verify-hidden');
  $('#verifyTitle').textContent = 'ورود با موفقیت انجام شد';
  $('#verifyIntro').textContent = 'حساب MAZESTA تأیید شد. می‌توانی به سایت برگردی؛ نشست ورود ذخیره شده است.';
  $('#verifyDonePanel').classList.remove('verify-hidden');
  setFeedback('ورود به حساب MAZESTA ASTRAL با موفقیت انجام شد.');
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    // The client has exchanged the PKCE recovery code; remove one-time values from the address bar.
    window.history.replaceState({}, document.title, window.location.pathname);
    showPasswordRecoveryForm();
  } else if ((event === 'USER_UPDATED' || event === 'SIGNED_IN') && session?.user?.email) {
    queueMicrotask(() => syncProfileEmail(session).catch((error) => console.warn('Profile email sync failed:', error)));
    if (hasPkceCode && verificationType !== 'recovery') showPkceSuccess();
  } else if (hasPkceCode && event === 'SIGNED_IN' && verificationType !== 'recovery') {
    showPkceSuccess();
  }
});

if (hasPkceCode) {
  $('#verifyLinkPanel').classList.add('verify-hidden');
  $('#verifyTitle').textContent = 'در حال ورود امن…';
  $('#verifyIntro').textContent = 'در حال بررسی لینک ورود MAZESTA هستیم. صفحه را نبند.';
  setFeedback('در حال تکمیل ورود…');
  // getSession waits for the SDK's PKCE callback exchange to finish. Without
  // this fallback, a failed exchange could leave the page on an endless spinner.
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    if (data?.session && verificationType !== 'recovery') showPkceSuccess();
    else if (!data?.session && verificationType !== 'recovery') {
      showInvalidLink('پیوند ورود کامل نشد یا اعتبارش پایان یافته است. از سایت یک لینک تازه بگیر.');
    }
  }).catch((error) => {
    console.error('MAZESTA callback exchange:', error);
    showInvalidLink('ورود کامل نشد. از صفحهٔ اصلی یک لینک ورود تازه درخواست کن.');
  });
}

async function confirmEmailAction() {
  const button = $('#verifyEmailButton');
  button.disabled = true;
  button.textContent = 'در حال تأیید…';
  setFeedback('');

  try {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: verificationType
    });
    if (error) throw error;

    // Remove the one-time token from the visible URL only after successful verification.
    window.history.replaceState({}, document.title, window.location.pathname);
    $('#verifyLinkPanel').classList.add('verify-hidden');

    if (verificationType === 'recovery') {
      showPasswordRecoveryForm();
      setFeedback('تأیید انجام شد. هنوز گذرواژه تغییر نکرده است.');
    } else if (verificationType === 'email_change') {
      $('#verifyTitle').textContent = 'ایمیل حساب تغییر کرد';
      $('#verifyIntro').textContent = 'تأیید تغییر ایمیل انجام شد. آدرس جدید در حساب کاربری ذخیره شد.';
      $('#verifyDonePanel').classList.remove('verify-hidden');
      await syncProfileEmail((await supabase.auth.getSession()).data?.session);
      setFeedback('ایمیل حساب با موفقیت تأیید و به‌روزرسانی شد.');
    } else {
      $('#verifyTitle').textContent = 'ایمیل تأیید شد';
      $('#verifyIntro').textContent = 'حساب تأیید شد. می‌توانی به MAZESTA برگردی و از همان حساب وارد شوی.';
      $('#verifyDonePanel').classList.remove('verify-hidden');
      setFeedback('تأیید ایمیل با موفقیت انجام شد.');
    }
  } catch (error) {
    console.error('MAZESTA email verification failed:', error);
    const message = error?.code === 'otp_expired' || String(error?.message || '').toLowerCase().includes('one-time token')
      ? 'این پیوند قبلاً استفاده شده یا منقضی شده است. از سایت یک درخواست تازه بفرست.'
      : error?.message || 'تأیید انجام نشد. پیوند یا اتصال را بررسی کن.';
    setFeedback(message, true);
  } finally {
    button.disabled = false;
    button.textContent = 'تأیید و ادامه';
  }
}

async function saveNewPassword(event) {
  event.preventDefault();
  const first = $('#verifyNewPassword').value;
  const second = $('#verifyNewPasswordAgain').value;
  const button = $('#verifyPasswordButton');

  if (first.length < 12) {
    setFeedback('برای امنیت بیشتر، گذرواژه باید حداقل ۱۲ نویسه داشته باشد.', true);
    return;
  }
  if (first !== second) {
    setFeedback('دو گذرواژه یکسان نیستند.', true);
    return;
  }

  button.disabled = true;
  button.textContent = 'در حال ذخیره…';
  try {
    const { error } = await supabase.auth.updateUser({ password: first });
    if (error) throw error;

    $('#verifyPasswordForm').classList.add('verify-hidden');
    $('#verifyTitle').textContent = 'گذرواژه تغییر کرد';
    $('#verifyIntro').textContent = 'گذرواژهٔ جدید با موفقیت ذخیره شد. حالا می‌توانی با آن وارد پنل مدیریت شوی.';
    $('#verifyDonePanel').classList.remove('verify-hidden');
    setFeedback('گذرواژه با موفقیت به‌روزرسانی شد.');
    $('#verifyNewPassword').value = '';
    $('#verifyNewPasswordAgain').value = '';
  } catch (error) {
    console.error('MAZESTA password update failed:', error);
    setFeedback(error?.message || 'ذخیرهٔ گذرواژه انجام نشد. دوباره تلاش کن.', true);
  } finally {
    button.disabled = false;
    button.textContent = 'ذخیرهٔ گذرواژه';
  }
}

if (tokenHash && supportedType) {
  $('#verifyEmailButton').addEventListener('click', confirmEmailAction);
} else if (!hasPkceCode) {
  showInvalidLink('این صفحه از یک پیوند تأیید معتبر باز نشده است.');
}
$('#verifyPasswordForm').addEventListener('submit', saveNewPassword);
