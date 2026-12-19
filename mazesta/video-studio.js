import { supabase } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
const LOCAL_BRIDGE = 'http://127.0.0.1:43822';
const REQUIRED_MODELS = [
  'wan2.2_ti2v_5B_fp16.safetensors',
  'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  'wan2.2_vae.safetensors'
];
const NEGATIVE_PROMPT = 'low quality, blurry, flickering, distorted motion, duplicated frames, text, logo, watermark';
const PLAN_MAX_SECONDS = Object.freeze({ pro: 60, plus: 180, max: 300 });
const SEGMENT_SECONDS = 5;
const SEGMENT_FRAMES = 121;
const PROMPT_BLOCKS = [
  /explicit sexual content|self[- ]?harm|suicid(e|al)|graphic violence|dangerous activity|dangerous challenge|dangerous stunt/i,
  /محتوای\s*جنسی|خودآسیب‌رسان|آسیب\s*به\s*خود|خشونت\s*گرافیکی|فعالیت\s*خطرناک|چالش\s*خطرناک/
];
let localToken = '';
let engineReady = false;
let selectedMode = 'text';
let resultUrl = '';
let busy = false;
let currentPlanCode = '';
let maxDurationSeconds = 0;

function setFeedback(selector, message, type = '') {
  const node = $(selector);
  if (!node) return;
  node.textContent = message;
  node.className = 'video-feedback' + (type ? ' ' + type : '');
}

function showGate(title, message, linkText, linkHref = 'index.html#plans') {
  $('#videoStudioPanel').classList.add('hidden');
  $('#videoAccessGate').classList.remove('hidden');
  $('#videoAccessTitle').textContent = title;
  $('#videoAccessMessage').textContent = message;
  const link = $('#videoAccessLink');
  link.textContent = linkText;
  link.href = linkHref;
}

function showStudio() {
  $('#videoAccessGate').classList.add('hidden');
  $('#videoStudioPanel').classList.remove('hidden');
}

function dateMillis(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : NaN;
}

async function verifyVideoEntitlement() {
  const sessionResult = await supabase.auth.getSession();
  if (sessionResult.error) throw sessionResult.error;
  const session = sessionResult.data.session;
  if (!session?.user) {
    showGate('ورود به حساب لازم است', 'برای استفاده از استودیوی ساخت ویدیو ابتدا وارد حساب MAZESTA شو.', 'ورود به حساب', 'index.html');
    return false;
  }

  const userId = session.user.id;
  const [profileResult, subscriptionResult] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', userId).maybeSingle(),
    supabase.from('subscriptions').select('plan_code,status,starts_at,expires_at,revoked_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  ]);
  if (profileResult.error) throw profileResult.error;
  if (subscriptionResult.error) throw subscriptionResult.error;
  if (profileResult.data?.role === 'admin') {
    currentPlanCode = 'max';
    maxDurationSeconds = PLAN_MAX_SECONDS.max;
    configureDurationLimit();
    showStudio();
    return true;
  }

  const subscription = subscriptionResult.data;
  const now = Date.now();
  const active = Boolean(
    subscription &&
    subscription.status === 'active' &&
    !subscription.revoked_at &&
    dateMillis(subscription.starts_at) <= now &&
    dateMillis(subscription.expires_at) > now
  );
  if (!active) {
    showGate('اشتراک فعال لازم است', 'برای استفاده از استودیوی ساخت ویدیو باید یکی از اشتراک‌های فعال Pro، Plus یا Max را داشته باشی.', 'مشاهده پلن‌ها');
    return false;
  }

  const planCode = String(subscription.plan_code || '').toLowerCase();
  const planLimit = PLAN_MAX_SECONDS[planCode] || 0;
  if (!planLimit) {
    showGate('پلن پشتیبانی نمی‌شود', 'برای ساخت ویدیو یکی از پلن‌های Pro، Plus یا Max لازم است.', 'مشاهده پلن‌ها');
    return false;
  }

  const [planFeatureResult, overrideResult] = await Promise.all([
    supabase.from('subscription_plan_features').select('included')
      .eq('plan_code', subscription.plan_code).eq('feature_key', 'video_studio').maybeSingle(),
    supabase.from('subscription_feature_overrides').select('enabled')
      .eq('user_id', userId).eq('feature_key', 'video_studio').maybeSingle()
  ]);
  if (planFeatureResult.error) throw planFeatureResult.error;
  if (overrideResult.error) throw overrideResult.error;
  const enabled = overrideResult.data
    ? overrideResult.data.enabled === true
    : planFeatureResult.data?.included === true;

  if (!enabled) {
    showGate('این قابلیت در پلن فعلی فعال نیست', 'دسترسی استودیوی ویدیو برای این حساب فعال نشده است. وضعیت قابلیت را از پنل مدیریت بررسی کن.', 'بازگشت به سایت');
    return false;
  }
  currentPlanCode = planCode;
  maxDurationSeconds = planLimit;
  configureDurationLimit();
  showStudio();
  return true;
}

function configureDurationLimit() {
  const input = $('#videoDuration');
  if (!input) return;
  input.max = String(maxDurationSeconds);
  input.value = '5';
  const labels = { pro: 'Pro · حداکثر ۱ دقیقه', plus: 'Plus · حداکثر ۳ دقیقه', max: 'Max · حداکثر ۵ دقیقه' };
  const minutes = maxDurationSeconds / 60;
  const durationLabel = minutes + ' دقیقه';
  $('#videoPlanLimit').textContent = (labels[currentPlanCode] || 'مدیر') +
    ' — حداکثر ' + durationLabel + '. مدت را در گام‌های ۵ ثانیه‌ای انتخاب کن.';
}

async function localRequest(path, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(options.headers || {});
    if (localToken) headers.set('X-Mazesta-Video-Token', localToken);
    const response = await fetch(LOCAL_BRIDGE + path, {
      mode: 'cors',
      targetAddressSpace: 'loopback',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      ...options,
      headers,
      signal: controller.signal
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      let detail = {};
      if (contentType.includes('application/json')) detail = await response.json().catch(() => ({}));
      throw new Error(detail.error || 'خطای موتور محلی: ' + response.status);
    }
    return contentType.includes('application/json') ? response.json() : response;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function connectLocalEngine() {
  if (busy) return;
  const button = $('#videoConnectButton');
  button.disabled = true;
  button.textContent = 'در حال اتصال…';
  $('#videoEngineBadge').textContent = 'در حال بررسی';
  $('#videoEngineTitle').textContent = 'در حال بررسی ComfyUI';
  $('#videoModelCheck').classList.add('hidden');
  setFeedback('#videoConnectFeedback', 'در حال اتصال مستقیم به موتور محلی روی همین کامپیوتر…');
  try {
    // This first loopback request is intentionally started directly by the button click.
    const response = await fetch(LOCAL_BRIDGE + '/api/health', {
      mode: 'cors',
      targetAddressSpace: 'loopback',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'پل محلی پاسخ معتبر نداد.');
    localToken = String(data.token || '');
    if (!localToken) throw new Error('توکن اتصال موتور محلی دریافت نشد.');
    if (!data.comfyui_ready) {
      engineReady = false;
      $('#videoEngineBadge').textContent = 'ComfyUI خاموش است';
      $('#videoEngineTitle').textContent = 'ComfyUI پیدا نشد';
      $('#videoEngineMessage').textContent = 'ابتدا ComfyUI را با نشانی http://127.0.0.1:8188 اجرا کن.';
      setFeedback('#videoConnectFeedback', 'پل محلی وصل شد، اما موتور ComfyUI هنوز اجرا نیست.', 'error');
      return;
    }
    const missing = Array.isArray(data.missing_models) ? data.missing_models : [];
    if (missing.length) {
      engineReady = false;
      $('#videoEngineBadge').textContent = 'مدل‌ها ناقص‌اند';
      $('#videoEngineTitle').textContent = 'ComfyUI متصل است؛ فایل مدل کامل نیست';
      $('#videoEngineMessage').textContent = 'فایل‌های لازم را از راهنمای نصب در پوشه‌های مشخص قرار بده و دوباره بررسی کن.';
      $('#videoMissingModels').replaceChildren();
      missing.forEach((name) => {
        const item = document.createElement('li');
        item.textContent = name;
        $('#videoMissingModels').append(item);
      });
      $('#videoModelCheck').classList.remove('hidden');
      setFeedback('#videoConnectFeedback', 'اتصال برقرار شد، اما تا تکمیل مدل‌ها امکان ساخت وجود ندارد.', 'error');
      return;
    }
    engineReady = true;
    $('#videoEngineBadge').textContent = 'موتور آماده است';
    $('#videoEngineBadge').classList.add('ready');
    $('#videoEngineTitle').textContent = 'ComfyUI و مدل Wan 2.2 آماده‌اند';
    $('#videoEngineMessage').textContent = 'پردازش روی همین کامپیوتر انجام می‌شود؛ خروجی روی دستگاه ساخته می‌شود.';
    setFeedback('#videoConnectFeedback', 'اتصال موفق بود. حالا می‌توانی ویدیو بسازی.', 'success');
  } catch (error) {
    engineReady = false;
    localToken = '';
    $('#videoEngineBadge').textContent = 'اتصال برقرار نشد';
    $('#videoEngineBadge').classList.remove('ready');
    $('#videoEngineTitle').textContent = 'پل ویدیوی محلی در دسترس نیست';
    $('#videoEngineMessage').textContent = 'ComfyUI را اجرا کن و فایل RUN_MAZESTA_VIDEO_BRIDGE.bat را نیز باز نگه دار.';
    setFeedback('#videoConnectFeedback', error.name === 'TypeError'
      ? 'مرورگر اجازهٔ اتصال محلی نداد یا پل محلی اجرا نیست. پیام اجازهٔ Local Network را قبول کن و دوباره تلاش کن.'
      : (error.message || 'اتصال محلی ناموفق بود.'), 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'بررسی دوباره اتصال';
    $('#videoGenerateButton').disabled = !engineReady;
  }
}

function setMode(mode) {
  if (mode === 'image') {
    setFeedback('#videoGenerationStatus', 'حالت تصویر به ویدیو فعلاً غیرفعال است؛ در حال حاضر فقط متن به ویدیو پشتیبانی می‌شود.', 'error');
    return;
  }
  selectedMode = 'text';
  $('#videoModeText').classList.add('active');
  $('#videoModeText').setAttribute('aria-pressed', 'true');
}

function isSafePrompt(prompt) {
  return !PROMPT_BLOCKS.some((pattern) => pattern.test(prompt));
}

function videoDimensions(ratio, quality) {
  const standard = {
    landscape: { width: 832, height: 480 },
    portrait: { width: 480, height: 832 },
    square: { width: 640, height: 640 }
  };
  const high = {
    landscape: { width: 1248, height: 720 },
    portrait: { width: 720, height: 1248 },
    square: { width: 960, height: 960 }
  };
  const selected = ratio === 'portrait' ? 'portrait' : ratio === 'square' ? 'square' : 'landscape';
  return (quality === 'high' ? high : standard)[selected];
}

function buildWorkflow(promptText, negativeText, quality) {
  const { width, height } = videoDimensions($('#videoAspectRatio').value, quality);
  const seedArray = new Uint32Array(1);
  crypto.getRandomValues(seedArray);
  return {
    "37": { class_type: "UNETLoader", inputs: { unet_name: "wan2.2_ti2v_5B_fp16.safetensors", weight_dtype: "default" } },
    "38": { class_type: "CLIPLoader", inputs: { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } },
    "39": { class_type: "VAELoader", inputs: { vae_name: "wan2.2_vae.safetensors" } },
    "48": { class_type: "ModelSamplingSD3", inputs: { model: ["37", 0], shift: 8 } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: promptText, clip: ["38", 0] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: negativeText || NEGATIVE_PROMPT, clip: ["38", 0] } },
    "55": { class_type: "Wan22ImageToVideoLatent", inputs: { width, height, length: SEGMENT_FRAMES, batch_size: 1, vae: ["39", 0] } },
    "3": { class_type: "KSampler", inputs: {
      seed: seedArray[0], steps: quality === 'high' ? 24 : 20, cfg: 5, sampler_name: "uni_pc", scheduler: "simple", denoise: 1,
      model: ["48", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["55", 0]
    } },
    "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["39", 0] } },
    "47": { class_type: "SaveWEBM", inputs: { images: ["8", 0], filename_prefix: "MAZESTA_Video", codec: "vp9", fps: 24, crf: quality === 'high' ? 18 : 20 } }
  };
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function pollLongJob(jobId) {
  const started = Date.now();
  for (let attempt = 0; attempt < 17280; attempt += 1) {
    const status = await localRequest('/api/jobs/status?job_id=' + encodeURIComponent(jobId), {}, 20000);
    if (status.state === 'error') throw new Error(status.error || 'ساخت یکی از بخش‌های ویدیو ناموفق شد.');
    if (status.state === 'completed') return status;
    const elapsed = Math.floor((Date.now() - started) / 1000);
    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;
    const completed = Number(status.completed_segments || 0);
    const total = Number(status.total_segments || 0);
    const current = Number(status.current_segment || Math.min(completed + 1, total));
    setFeedback('#videoGenerationStatus',
      'در حال ساخت بخش ' + current + ' از ' + total + ' و اتصال خروجی‌ها… (' +
      completed + '/' + total + ' کامل) · زمان سپری‌شده: ' + minutes + ':' + String(seconds).padStart(2, '0'));
    await wait(5000);
  }
  throw new Error('فرآیند بیش از ۲۴ ساعت باز ماند. وضعیت ComfyUI و پل محلی را بررسی کن.');
}

async function showFinalVideo(jobId, filename) {
  const response = await localRequest('/api/jobs/video?job_id=' + encodeURIComponent(jobId), {}, 180000);
  const blob = await response.blob();
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(blob);
  $('#videoResult').src = resultUrl;
  $('#videoDownload').href = resultUrl;
  $('#videoDownload').download = filename || 'MAZESTA-video.webm';
  $('#videoResultPanel').classList.remove('hidden');
}

async function generateVideo() {
  if (busy || !engineReady || !localToken) return;
  const promptText = $('#videoPrompt').value.trim();
  const negativeText = $('#videoNegativePrompt')?.value?.trim() || '';
  const duration = Number($('#videoDuration').value);
  const quality = $('#videoQuality').value;
  if (promptText.length < 8) {
    setFeedback('#videoGenerationStatus', 'توضیح ویدیو را کمی کامل‌تر بنویس.', 'error');
    return;
  }
  if (promptText.length > 1600 || negativeText.length > 800) {
    setFeedback('#videoGenerationStatus', 'متن ورودی بیش از حد طولانی است.', 'error');
    return;
  }
  if (!isSafePrompt(promptText) || !isSafePrompt(negativeText)) {
    setFeedback('#videoGenerationStatus', 'این درخواست با قواعد ایمنی سازگار نیست؛ موضوع امن دیگری انتخاب کن.', 'error');
    return;
  }
  if (!Number.isInteger(duration) || duration < SEGMENT_SECONDS ||
      duration > maxDurationSeconds || duration % SEGMENT_SECONDS !== 0) {
    setFeedback('#videoGenerationStatus', 'مدت باید مضربی از ۵ ثانیه و در محدودهٔ پلن فعال باشد.', 'error');
    return;
  }
  const segmentCount = duration / SEGMENT_SECONDS;
  busy = true;
  const button = $('#videoGenerateButton');
  button.disabled = true;
  button.textContent = 'در حال ساخت…';
  $('#videoResultPanel').classList.add('hidden');
  setFeedback('#videoGenerationStatus', 'در حال آماده‌سازی ' + segmentCount + ' بخش پنج‌ثانیه‌ای…');
  try {
    const workflows = Array.from({ length: segmentCount }, () => buildWorkflow(promptText, negativeText, quality));
    const submitted = await localRequest('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: currentPlanCode, duration_seconds: duration, workflows })
    }, 60000);
    if (!submitted.job_id) throw new Error(submitted.error || 'شناسهٔ فرایند از پل محلی دریافت نشد.');
    setFeedback('#videoGenerationStatus', 'صف ساخت ثبت شد؛ تولید بخش‌ها به‌ترتیب روی کامپیوتر انجام می‌شود…');
    const completed = await pollLongJob(submitted.job_id);
    await showFinalVideo(submitted.job_id, completed.filename);
    setFeedback('#videoGenerationStatus',
      'ویدیوی نهایی آماده شد. ' + duration + ' ثانیه خروجی در یک فایل WEBM قرار گرفت.', 'success');
  } catch (error) {
    setFeedback('#videoGenerationStatus', error.message || 'ساخت ویدیو ناموفق بود.', 'error');
  } finally {
    busy = false;
    button.disabled = !engineReady;
    button.textContent = 'ساخت ویدیو';
  }
}

function initMenu() {
  const button = $('#videoMenuToggle');
  const nav = $('#videoMainNav');
  button?.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!expanded));
    nav.classList.toggle('open', !expanded);
  });
}

async function init() {
  initMenu();
  $('#videoConnectButton').addEventListener('click', connectLocalEngine);
  $('#videoModeText').addEventListener('click', () => setMode('text'));
  $('#videoModeImage').addEventListener('click', () => setMode('image'));
  $('#videoGenerateButton').addEventListener('click', generateVideo);
  try {
    await verifyVideoEntitlement();
  } catch (error) {
    showGate('بررسی دسترسی ناموفق بود', error.message || 'وضعیت پلن از سرور دریافت نشد.', 'بازگشت به سایت', 'index.html');
  }
}

init().catch((error) => {
  console.error('MAZESTA Video Studio:', error);
  showGate('راه‌اندازی استودیو ناموفق بود', 'صفحه نتوانست راه‌اندازی شود؛ صفحه را تازه‌سازی کن.', 'بازگشت به سایت', 'index.html');
});
