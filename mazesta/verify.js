import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

const SUPABASE_URL = 'https://hikjvtvtexzdpkrstugx.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_kqMNndRFoqWrzRAdcBmk0A_gkqBrgej';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
    storage: window.localStorage
  }
});

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const tokenHash = params.get('token_hash') || '';
const verificationType = params.get('type') || '';
const supportedType = verificationType === 'email' || verificationType === 'recovery';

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
      $('#verifyTitle').textContent = 'انتخاب گذرواژهٔ تازه';
      $('#verifyIntro').textContent = 'پیوند بازیابی تأیید شد. حالا گذرواژهٔ تازه را دو بار وارد کن.';
      $('#verifyPasswordForm').classList.remove('verify-hidden');
      $('#verifyNewPassword').focus();
      setFeedback('تأیید انجام شد. هنوز گذرواژه تغییر نکرده است.');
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

if (!tokenHash || !supportedType) {
  showInvalidLink('این صفحه از یک پیوند تأیید معتبر باز نشده است.');
} else {
  $('#verifyEmailButton').addEventListener('click', confirmEmailAction);
}
$('#verifyPasswordForm').addEventListener('submit', saveNewPassword);
