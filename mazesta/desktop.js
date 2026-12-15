import { supabase } from './auth-client.js';

// Prefer the canonical Windows loopback host. Probe the prior release as a
// compatibility fallback so that the site can identify an old installation
// and ask the user to update instead of falsely saying no app is installed.
const BRIDGE_BASES = [
  { url: 'http://127.0.0.1:43821', host: '127.0.0.1' },
  { url: 'http://127.0.1.1:43821', host: '127.0.1.1', legacy: true }
];
const REQUIRED_VERSION = '15.0.6';
const $ = (selector) => document.querySelector(selector);
let checking = false;
let loopbackPermissionStatus = null;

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

async function fetchBridge(base, path, options = {}) {
  const response = await fetch(base.url + path, {
    mode: 'cors',
    // Required for HTTPS pages connecting to an HTTP loopback companion app.
    // These requests are made only after the visitor explicitly clicks Connect.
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
    const permission = await navigator.permissions.query({ name: 'loopback-network' });
    if (permission && typeof permission.addEventListener === 'function' && permission !== loopbackPermissionStatus) {
      loopbackPermissionStatus = permission;
      permission.addEventListener('change', () => {
        if (permission.state === 'denied' && !checking) {
          $('#desktopBridgeBadge').textContent = 'مجوز شبکه مسدود است';
          $('#desktopIdentityStatus').textContent = 'اجازهٔ مرورگر لازم است';
          setMessage('مجوز Loopback network برای این سایت مسدود شده است. در تنظیمات سایت مرورگر آن را روی Allow بگذار و دوباره بررسی کن.', 'error');
        } else if (permission.state === 'granted' && !checking) {
          $('#desktopBridgeBadge').textContent = 'مجوز شبکه فعال شد';
          setMessage('مجوز Loopback network فعال شد. حالا روی «بررسی دوبارهٔ اتصال» بزن.', 'success');
        }
      });
    }
    return ['granted', 'denied', 'prompt'].includes(permission?.state) ? permission.state : 'prompt';
  } catch {
    // Older browsers may not recognize the granular permission name.
    // The first request will still run only after the visitor clicks Connect.
    return 'prompt';
  }
}
function discoverLocalBridge() {
  // Start the fetch synchronously from the Connect button's click event.
  // Chrome's Local Network Access prompt requires a user gesture; waiting for
  // Supabase auth or Permissions.query first can lose that transient activation.
  return (async () => {
    let lastError = null;
    for (const candidate of BRIDGE_BASES) {
      try {
        const health = await fetchBridge(candidate, '/api/site-bridge/health');
        return { health, selectedBridge: candidate, error: null };
      } catch (error) {
        lastError = error;
      }
    }
    return { health: null, selectedBridge: null, error: lastError };
  })();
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
    $('#deskasync function checkDesktop() {
  if (checking) return;
  checking = true;
  let stage = 'session';
  let selectedBridge = null;
  let bridgeProbePromise = null;
  const button = $('#desktopCheckButton');
  button.disabled = true;
  button.textContent = 'در حال بررسی…';
  $('#desktopBridgeBadge').textContent = 'در حال اتصال';
  $('#desktopIdentityStatus').textContent = 'در حال بررسی';
  $('#desktopAppVersion').textContent = '—';
  $('#desktopPlanValue').textContent = '—';
  setMessage('در حال بررسی برنامهٔ محلی و اعتبار حساب Cloud…');

  try {
    if (!window.isSecureContext) {
      $('#desktopBridgeBadge').textContent = 'صفحهٔ امن لازم است';
      $('#desktopIdentityStatus').textContent = 'HTTPS لازم است';
      setMessage('برای اتصال به برنامهٔ محلی، صفحه باید با HTTPS باز شده باشد. از لینک رسمی سایت MAZESTA استفاده کن.', 'error');
      return;
    }

    // IMPORTANT: launch the loopback fetch before the first await so Chrome
    // can associate its Local Network Access permission prompt with this click.
    stage = 'health';
    bridgeProbePromise = discoverLocalBridge();

    stage = 'session';
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const session = sessionData?.session;
    if (!session?.access_token) {
      $('#desktopBridgeBadge').textContent = 'ورود به سایت لازم است';
      $('#desktopIdentityStatus').textContent = 'مهمان';
      setMessage('ابتدا در سایت MAZESTA وارد حساب خودت شو؛ سپس اتصال برنامه را بررسی کن.', 'error');
      return;
    }

    stage = 'permission';
    const permissionState = await getLoopbackPermissionState();
    if (permissionState === 'denied') {
      $('#desktopBridgeBadge').textContent = 'مجوز شبکه مسدود است';
      $('#desktopIdentityStatus').textContent = 'اجازهٔ مرورگر لازم است';
      setMessage('مرورگر اجازهٔ اتصال Loopback را مسدود کرده است. در Chrome یا Edge روی آیکن کنار نشانی سایت بزن، Site settings را باز کن و دسترسی Loopback network را روی Allow بگذار؛ سپس صفحه را تازه‌سازی کن.', 'error');
      return;
    }
    if (permissionState === 'prompt') {
      setMessage('برای شناسایی برنامهٔ MAZESTA، مرورگر ممکن است اجازهٔ Loopback network بخواهد. اگر پنجرهٔ اجازه ظاهر شد، Allow را انتخاب کن.');
    }

    stage = 'health';
    const probe = await bridgeProbePromise;
    const health = probe.health;
    selectedBridge = probe.selectedBridge;
    if (!health || !selectedBridge) {
      throw probe.error || new Error('No local MAZESTA bridge responded.');
    }
    if (!health.ok || health.bridge !== 'mazesta-site-bridge-v1') {
      throw new Error('پاسخ سرور محلی با Bridge رسمی MAZESTA سازگار نیست.');
    }
    $('#desktopAppVersion').textContent = health.app_version || 'نامشخص';

    const isCurrentRelease = compareVersion(health.app_version, REQUIRED_VERSION) >= 0;
    if (isCurrentRelease && (health.bridge_host !== '127.0.0.1' || Number(health.bridge_port) !== 43821)) {
      throw new Error('آدرس یا پورت Bridge با نسخهٔ رسمی 15.0.6 مطابقت ندارد.');
    }
    if (!isCurrentRelease) {
      $('#desktopBridgeBadge').textContent = 'نیاز به به‌روزرسانی';
      $('#desktopIdentityStatus').textContent = 'نسخهٔ قدیمی';
      setMessage(`برنامه پیدا شد؛ نسخهٔ فعلی ${health.app_version || 'نامشخص'} است. برای رفع مشکل اتصال، نسخهٔ MAZESTA ${REQUIRED_VERSION} را نصب کن.`, 'error');
      return;
    }

    stage = 'status';
    const status = await fetchBridge(selectedBridge, '/api/site-bridge/status', {
      method: 'GET',
      headers: { Authorization: `Bearer ${session.access_token}` }
    });
    showDesktopResult(status);
  } catch (error) {
    $('#desktopBridgeBadge').textContent = 'در دسترس نیست';
    $('#desktopIdentityStatus').textContent = error.status === 401 ? 'نشست سایت نامعتبر' : 'اتصال ناموفق';

    let message;
    if (error.status === 401) {
      message = 'نشست حساب سایت معتبر نیست یا منقضی شده است. از سایت خارج شو، دوباره وارد شو و اتصال را بررسی کن.';
    } else if (error.status === 403) {
      message = 'سرور محلی درخواست را به‌دلیل مبدأ یا مجوز امنیتی رد کرد. مطمئن شو صفحهٔ رسمی سایت MAZESTA را باز کرده‌ای.';
    } else if (stage === 'health') {
      const permission = await getLoopbackPermissionState();
      message = permission === 'denied'
        ? 'مجوز Loopback network مسدود است. در تنظیمات سایت مرورگر آن را روی Allow بگذار.'
        : error?.name === 'TypeError'
          ? 'مرورگر اجازهٔ اتصال به برنامهٔ محلی را نداده یا دسترسی شبکهٔ Loopback را مسدود کرده است. در Site settings دامنهٔ سایت، Loopback network را Allow کن؛ بعد تست مستقیم سرور را باز کن.'
          : 'هیچ سرور MAZESTA روی آدرس محلی جدید یا قدیمی پاسخ نداد. برنامه را اجرا و باز نگه دار؛ سپس تست مستقیم سرور محلی را باز کن. اگر تست مستقیم هم باز نشد، سرور برنامه اجرا نشده یا پورت 43821 مسدود/اشغال است.';
    } else if (stage === 'status') {
      message = 'سرور MAZESTA پیدا شد، اما بررسی حساب Cloud تکمیل نشد. اینترنت برنامه و ورود Cloud آن را بررسی کن.';
    } else {
      message = 'بررسی نشست سایت انجام نشد. یک بار از حساب سایت خارج شو و دوباره وارد شو.';
    }
    setMessage(message + ' جزئیات: ' + (error.message || 'خطای ارتباط'), 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'بررسی دوبارهٔ اتصال';
    checking = false;
  }
}رور MAZESTA روی آدرس محلی جدید یا قدیمی پاسخ نداد. برنامه را اجرا و باز نگه دار؛ سپس تست مستقیم سرور محلی را باز کن. اگر تست مستقیم هم باز نشد، سرور برنامه اجرا نشده یا پورت 43821 مسدود/اشغال است.';
    } else if (stage === 'status') {
      message = 'سرور MAZESTA پیدا شد، اما بررسی حساب Cloud تکمیل نشد. اینترنت برنامه و ورود Cloud آن را بررسی کن.';
    } else {
      message = 'بررسی نشست سایت انجام نشد. یک بار از حساب سایت خارج شو و دوباره وارد شو.';
    }
    setMessage(message + ' جزئیات: ' + (error.message || 'خطای ارتباط'), 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'بررسی دوبارهٔ اتصال';
    checking = false;
  }
}

$('#desktopCheckButton').addEventListener('click', checkDesktop);
