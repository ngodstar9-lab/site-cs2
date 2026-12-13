import { supabase } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
const params = new URLSearchParams(window.location.search);
const tokenHash = params.get('token_hash') || '';
const verificationType = params.get('type') || '';
const supportedType = ['email', 'recovery', 'email_change'].includes(verificationType);
const hasPkceCode = params.has('code');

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

supabase.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    // The client has exchanged the PKCE recovery code; remove one-time values from the address bar.
    window.history.replaceState({}, document.title, window.location.pathname);
    showPasswordRecoveryForm();
  } else if ((event === 'USER_UPDATED' || event === 'SIGNED_IN') && session?.user?.email) {
    queueMicrotask(() => syncProfileEmail(session).catch((error) => console.warn('Profile email sync failed:', error)));
    if (hasPkceCode && verificationType !== 'recovery') {
      $('#verifyLinkPanel').classList.add('verify-hidden');
      $('#verifyTitle').textContent = 'تأیید انجام شد';
      $('#verifyIntro').textContent = 'تأیید ایمیل حساب انجام شد. می‌توانی به MAZESTA برگردی.';
      $('#verifyDonePanel').classList.remove('verify-hidden');
      setFeedback('پیوند ایمیل با موفقیت تأیید شد.');
    }
  } else if (hasPkceCode && event === 'SIGNED_IN' && verificationType !== 'recovery') {
    $('#verifyLinkPanel').classList.add('verify-hidden');
    $('#verifyTitle').textContent = 'تأیید انجام شد';
    $('#verifyIntro').textContent = 'حساب تأیید شد. حالا می‌توانی به MAZESTA برگردی.';
    $('#verifyDonePanel').classList.remove('verify-hidden');
    setFeedback('پیوند ایمیل با موفقیت تأیید شد.');
  }
});

if (hasPkceCode) {
  $('#verifyLinkPanel').classList.add('verify-hidden');
  $('#verifyTitle').textContent = 'در حال تأیید پیوند…';
  $('#verifyIntro').textContent = 'در حال بررسی پیوند امن Supabase هستیم. صفحه را نبند.';
  setFeedback('در حال ساخت نشست امن…');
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
