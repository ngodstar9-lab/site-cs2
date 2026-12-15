import { supabase } from './auth-client.js';

const BRIDGE_BASE = 'http://127.0.1.1:43821';
const REQUIRED_VERSION = '15.0.4';
const $ = (selector) => document.querySelector(selector);
let checking = false;

function compareVersion(left, right) {
  const a = String(left || '').split('.').map(value => Number.parseInt(value, 10) || 0);
  const b = String(right || '').split('.').map(value => Number.parseInt(value, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const delta = (a[i] || 0) - (b[i] || 0);
    if (delta) return delta > 0 ? 1 : -1;
  }
  return 0;
}

function setMessage(message, type = '') {
  const element = $('#desktopStatusMessage');
  element.textContent = message;
  element.className = 'desktop-status-message' + (type ? ' ' + type : '');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(date);
}

async function fetchBridge(path, options = {}) {
  const response = await fetch(BRIDGE_BASE + path, {
    mode: 'cors',
    // Chrome/Edge Local Network Access requires an explicit loopback target.
    // The request is initiated only after the visitor clicks the connection button.
    targetAddressSpace: 'loopback',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Bridge error ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function getLoopbackPermissionState() {
  if (!navigator.permissions?.query) return 'prompt';
  try {
    // Do not query the legacy "local-network-access" alias.
    const permission = await navigator.permissions.query({ name: 'loopback-network' });
    return ['granted', 'denied', 'prompt'].includes(permission?.state) ? permission.state : 'prompt';
  } catch {
    // Older browsers may not recognize the granular permission name.
    return 'prompt';
  }
}

function showDesktopResult(data) {
  $('#desktopAppVersion').textContent = data.app_version || 'نامشخص';
  if (!data.account_matches) {
    $('#desktopIdentityStatus').textContent = 'یکسان نیست';
    $('#desktopPlanValue').textContent = '—';
    if (data.reason === 'different_account') {
      $('#desktopBridgeBadge').textContent = 'حساب متفاوت';
      setMessage('برنامه باز است، اما داخل برنامه با حساب دیگری وارد شده‌ای. در خود برنامه از Cloud خارج شو و با همان حساب سایت وارد شو.', 'error');
    } else {
      $('#desktopBridgeBadge').textContent = 'ورود لازم است';
      setMessage('برنامه روی این دستگاه اجراست، اما هنوز به حساب Cloud وارد نشده‌ای. داخل برنامه با همان ایمیل سایت وارد شو و دوباره بررسی کن.', 'error');
    }
    return;
  }

  $('#desktopIdentityStatus').textContent = 'حساب یکسان است';
  $('#desktopPlanValue').textContent = data.has_active_subscription
    ? `${String(data.plan_code || 'فعال').toUpperCase()} · تا ${formatDate(data.expires_at)}`
    : (data.subscription_status || 'بدون اشتراک');

  if (data.has_active_subscription) {
    $('#desktopBridgeBadge').textContent = 'متصل';
    setMessage('حساب وب و برنامه یکسان است. اشتراک فعال از Supabase تأیید شده و برنامه آمادهٔ استفاده است.', 'success');
  } else if (data.subscription_status === 'unavailable') {
    $('#desktopBridgeBadge').textContent = 'حساب متصل · بررسی پلن ناموفق';
    setMessage('حساب وب و برنامه یکسان است، اما برنامه نتوانست وضعیت اشتراک را از Cloud تأیید کند. اتصال اینترنت برنامه را بررسی کن و دوباره تلاش کن.', 'error');
  } else {
    $('#desktopBridgeBadge').textContent = 'حساب متصل · اشتراک غیرفعال';
    setMessage('حساب Cloud سایت و برنامه یکسان است، اما برای این حساب اشتراک فعال تأیید نشد. وضعیت پلن را در حساب کاربری بررسی کن.', 'error');
  }
}

async function checkDesktop() {
  if (checking) return;
  checking = true;
  const button = $('#desktopCheckButton');
  button.disabled = true;
  button.textContent = 'در حال بررسی…';
  $('#desktopBridgeBadge').textContent = 'در حال اتصال';
  $('#desktopIdentityStatus').textContent = 'در حال بررسی';
  $('#desktopAppVersion').textContent = '—';
  $('#desktopPlanValue').textContent = '—';
  setMessage('در حال بررسی برنامهٔ محلی و اعتبار حساب Cloud…');

  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const session = sessionData?.session;
    if (!session?.access_token) {
      $('#desktopBridgeBadge').textContent = 'ورود به سایت لازم است';
      $('#desktopIdentityStatus').textContent = 'مهمان';
      setMessage('ابتدا در سایت MAZESTA وارد حساب خودت شو؛ سپس اتصال برنامه را بررسی کن.', 'error');
      return;
    }

    const permissionState = await getLoopbackPermissionState();
    if (permissionState === 'denied') {
      $('#desktopBridgeBadge').textContent = 'مجوز شبکه مسدود است';
      $('#desktopIdentityStatus').textContent = 'اجازهٔ مرورگر لازم است';
      setMessage('مرورگر اجازهٔ اتصال محلی MAZESTA را مسدود کرده است. در Chrome یا Edge روی آیکن کنار نشانی سایت بزن، وارد Site settings شو و دسترسی Loopback network را روی Allow بگذار؛ سپس صفحه را تازه‌سازی کن و دوباره اتصال را بررسی کن.', 'error');
      return;
    }
    if (permissionState === 'prompt') {
      setMessage('برای شناسایی برنامهٔ MAZESTA، مرورگر ممکن است اجازهٔ دسترسی Loopback بخواهد. در پنجرهٔ مرورگر گزینهٔ Allow را انتخاب کن.');
    }

    const health = await fetchBridge('/api/site-bridge/health');
    if (!health.ok || health.bridge !== 'mazesta-site-bridge-v1') {
      throw new Error('پاسخ برنامه با نسخهٔ رسمی اتصال MAZESTA سازگار نیست.');
    }
    $('#desktopAppVersion').textContent = health.app_version || 'نامشخص';
    if (compareVersion(health.app_version, REQUIRED_VERSION) < 0) {
      $('#desktopBridgeBadge').textContent = 'نیاز به به‌روزرسانی';
      $('#desktopIdentityStatus').textContent = 'نسخهٔ قدیمی';
      setMessage(`نسخهٔ ${health.app_version || 'قدیمی'} اجراست. برای اتصال امن سایت، MAZESTA ${REQUIRED_VERSION} یا جدیدتر را نصب کن.`, 'error');
      return;
    }

    const status = await fetchBridge('/api/site-bridge/status', {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}` }
    });
    showDesktopResult(status);
  } catch (error) {
    $('#desktopBridgeBadge').textContent = 'در دسترس نیست';
    $('#desktopIdentityStatus').textContent = error.status === 401 ? 'نشست سایت نامعتبر' : 'اتصال ناموفق';
    const message = error.status === 401
      ? 'نشست حساب سایت معتبر نیست یا منقضی شده است. از سایت خارج شو، دوباره وارد شو و اتصال را بررسی کن.'
      : (error.status === 403
        ? 'درخواست از مبدأ مجاز نبود. صفحهٔ رسمی MAZESTA را باز کن و از همان نشانی اتصال بگیر.'
        : ((await getLoopbackPermissionState()) === 'denied'
          ? 'مجوز Loopback network برای این سایت مسدود است. در تنظیمات سایت مرورگر، دسترسی Loopback network را روی Allow بگذار و صفحه را تازه‌سازی کن.'
          : 'برنامهٔ MAZESTA پیدا نشد یا هنوز اجازهٔ دسترسی Loopback داده نشده است. برنامه را اجرا کن، در صورت نمایش پنجرهٔ مجوز مرورگر Allow را انتخاب کن و دوباره تلاش کن.'));
    setMessage(message + ' جزئیات: ' + (error.message || 'خطای ارتباط'), 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'بررسی دوبارهٔ اتصال';
    checking = false;
  }
}

$('#desktopCheckButton').addEventListener('click', checkDesktop);
