import { supabase } from './auth-client.js';

const BUCKET = 'mazesta-deliveries';
const RELEASE_PATH = 'releases';
const PACKAGE_NAME = 'MAZESTA_ASTRAL_15_0_7_WINDOWS_INSTALL_BUNDLE.zip';
const $ = (selector) => document.querySelector(selector);
let checking = false;

function setStatus(message, type = '') {
  const element = $('#downloadStatus');
  element.textContent = message;
  element.className = 'download-status' + (type ? ' ' + type : '');
}

async function checkPackage() {
  if (checking) return;
  checking = true;
  const button = $('#downloadRetry');
  const link = $('#downloadPackageLink');
  button.disabled = true;
  link.hidden = true;
  setStatus('در حال بررسی فایل واقعی در فضای دانلود MAZESTA…');
  try {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .list(RELEASE_PATH, { limit: 100, search: PACKAGE_NAME });
    if (error) throw error;
    const file = (data || []).find(item => item.name === PACKAGE_NAME && Number(item.metadata?.size || 0) > 0);
    if (!file) {
      setStatus('فایل بستهٔ 15.0.7 هنوز در فضای دانلود بارگذاری نشده است. لینک خراب نمایش داده نمی‌شود؛ مدیر باید از پنل «مدیریت فایل دانلود برنامه» بستهٔ ZIP رسمی را بارگذاری کند.', 'error');
      return;
    }
    const { data: publicData, error: publicError } = supabase.storage
      .from(BUCKET)
      .getPublicUrl(RELEASE_PATH + '/' + PACKAGE_NAME);
    if (publicError) throw publicError;
    if (!publicData?.publicUrl) throw new Error('آدرس عمومی فایل از Storage دریافت نشد.');
    const url = new URL(publicData.publicUrl);
    url.searchParams.set('download', PACKAGE_NAME);
    link.href = url.toString();
    link.download = PACKAGE_NAME;
    link.hidden = false;
    const size = Number(file.metadata?.size || 0);
    const sizeText = size ? ' · ' + Math.max(1, Math.round(size / 1024)) + ' کیلوبایت' : '';
    setStatus('بستهٔ رسمی MAZESTA ASTRAL 15.0.7 آمادهٔ دریافت است' + sizeText + '.', 'success');
  } catch (error) {
    setStatus('بررسی دانلود ناموفق بود: ' + (error.message || 'خطای ارتباط با فضای ذخیره‌سازی'), 'error');
  } finally {
    button.disabled = false;
    checking = false;
  }
}

$('#downloadRetry').addEventListener('click', checkPackage);
checkPackage().catch(error => {
  console.error('MAZESTA download page:', error);
  setStatus('بررسی فایل دانلود با خطا روبه‌رو شد. اتصال اینترنت را بررسی و دوباره تلاش کن.', 'error');
});
