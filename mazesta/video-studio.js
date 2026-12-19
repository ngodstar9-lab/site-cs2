import { supabase } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
const LOCAL_BRIDGE = 'http://127.0.0.1:43822';
const REQUIRED_MODELS = [
  'wan2.2_ti2v_5B_fp16.safetensors',
  'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  'wan2.2_vae.safetensors'
];
const NEGATIVE_PROMPT = 'low quality, blurry, flickering, distorted motion, duplicated frames, text, logo, watermark';
const PROMPT_BLOCKS = [
  /sexual|\bnud(e|ity)\b|\bporn|\berotic|\bstrip(ping)?\b|\bundress\b|\bself[- ]?harm\b|\bsuicid(e|al)\b|gore|graphic violence|\bviolence\b|\bviolent\b|\bfight(ing)?\b|\battack\b|\bshooting\b|\bstabbing\b|\bkilling\b|\bmurder\b|\bassault\b|\bweapon(s)?\b|\bfirearm(s)?\b|\bgun(s)?\b|\brifle(s)?\b|\bknife\b|\bsword(s)?\b|\bbomb(s)?\b|\bexplosive(s)?\b|\bdrug(s)?\b|\bcocaine\b|\bheroin\b|\bmeth(amphetamine)?\b|\bcannabis\b|\bmarijuana\b|\bweed\b|\bvape(s)?\b|\bcigarette(s)?\b|\balcohol\b|\bcasino\b|\bgambling\b|\bbetting\b|\blottery\b|\bdangerous challenge\b|\bdeath[- ]?defying\b|\bhigh[- ]risk stunt\b/i,
  /برهنه|پورن|محتوای\s*جنسی|درآوردن\s*لباس|خودکشی|خودزنی|خشونت|دعوا|حمله|تیراندازی|چاقوکشی|قتل|خونریزی|سلاح|اسلحه|تفنگ|چاقو|شمشیر|بمب|مواد\s*مخدر|کوکائین|هروئین|شیشه|ماریجوانا|حشیش|ویپ|سیگار|الکل|قمار|شرط‌بندی|کازینو|بخت‌آزمایی|چالش\s*خطرناک|حرکت\s*مرگبار/
];
let localToken = '';
let engineReady = false;
let selectedMode = 'text';
let selectedImage = null;
let previewUrl = '';
let resultUrl = '';
let busy = false;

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
    showGate('اشتراک فعال لازم است', 'استودیوی ساخت ویدیو قابلیت اختصاصی پلن Max است و فقط با اشتراک فعال در دسترس خواهد بود.', 'مشاهده پلن Max');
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
    showGate('این قابلیت در پلن فعلی نیست', 'ساخت ویدیو در حال حاضر برای پلن Max فعال است.', 'مشاهده پلن Max');
    return false;
  }
  showStudio();
  return true;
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
  selectedMode = mode;
  const imageMode = mode === 'image';
  $('#videoModeText').classList.toggle('active', !imageMode);
  $('#videoModeImage').classList.toggle('active', imageMode);
  $('#videoModeText').setAttribute('aria-pressed', String(!imageMode));
  $('#videoModeImage').setAttribute('aria-pressed', String(imageMode));
  $('#videoImageField').classList.toggle('hidden', !imageMode);
}

function showImagePreview(file) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  const image = $('#videoReferencePreview');
  image.src = previewUrl;
  image.classList.remove('hidden');
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خواندن تصویر انتخاب‌شده ناموفق بود.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) return reject(new Error('ساختار تصویر معتبر نیست.'));
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function isSafePrompt(prompt) {
  return !PROMPT_BLOCKS.some((pattern) => pattern.test(prompt));
}

function videoDimensions(ratio) {
  if (ratio === 'portrait') return { width: 480, height: 832 };
  if (ratio === 'square') return { width: 640, height: 640 };
  return { width: 832, height: 480 };
}

function buildWorkflow(promptText, negativeText, fileName) {
  const { width, height } = videoDimensions($('#videoAspectRatio').value);
  const frames = $('#videoDuration').value === '3' ? 73 : 49;
  const seedArray = new Uint32Array(1);
  crypto.getRandomValues(seedArray);
  const prompt = {
    "37": { class_type: "UNETLoader", inputs: { unet_name: "wan2.2_ti2v_5B_fp16.safetensors", weight_dtype: "default" } },
    "38": { class_type: "CLIPLoader", inputs: { clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", type: "wan", device: "default" } },
    "39": { class_type: "VAELoader", inputs: { vae_name: "wan2.2_vae.safetensors" } },
    "48": { class_type: "ModelSamplingSD3", inputs: { model: ["37", 0], shift: 8 } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: promptText, clip: ["38", 0] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: negativeText || NEGATIVE_PROMPT, clip: ["38", 0] } },
    "55": { class_type: "Wan22ImageToVideoLatent", inputs: { width, height, length: frames, batch_size: 1, vae: ["39", 0] } },
    "3": { class_type: "KSampler", inputs: {
      seed: seedArray[0], steps: 20, cfg: 5, sampler_name: "uni_pc", scheduler: "simple", denoise: 1,
      model: ["48", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["55", 0]
    } },
    "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["39", 0] } },
    "47": { class_type: "SaveWEBM", inputs: { images: ["8", 0], filename_prefix: "MAZESTA_Video", codec: "vp9", fps: 24, crf: 20 } }
  };
  if (fileName) {
    prompt["57"] = { class_type: "LoadImage", inputs: { image: fileName } };
    prompt["55"].inputs.start_image = ["57", 0];
  }
  return prompt;
}

function findVideoFile(value) {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findVideoFile(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof value.filename === 'string' && /\.(webm|mp4)$/i.test(value.filename)) {
    return {
      filename: value.filename,
      subfolder: value.subfolder || '',
      type: value.type || 'output'
    };
  }
  for (const item of Object.values(value)) {
    const found = findVideoFile(item);
    if (found) return found;
  }
  return null;
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function pollVideo(promptId) {
  const started = Date.now();
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const history = await localRequest('/api/history?prompt_id=' + encodeURIComponent(promptId), {}, 20000);
    const record = history[promptId] || history;
    const file = findVideoFile(record?.outputs || {});
    if (file) return file;
    if (record?.status?.status_str === 'error') throw new Error('موتور محلی نتوانست این ویدیو را بسازد. تنظیمات و فضای حافظه را بررسی کن.');
    const elapsed = Math.floor((Date.now() - started) / 1000);
    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;
    setFeedback('#videoGenerationStatus', 'در حال تولید روی کامپیوتر… زمان سپری‌شده: ' + minutes + ':' + String(seconds).padStart(2, '0'));
    await wait(3000);
  }
  throw new Error('ساخت ویدیو بیش از ۱۵ دقیقه طول کشید. وضعیت موتور محلی و حافظهٔ GPU را بررسی کن.');
}

async function showVideo(file) {
  const query = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder || '',
    type: file.type || 'output'
  });
  const response = await localRequest('/api/view?' + query.toString(), {}, 120000);
  const blob = await response.blob();
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(blob);
  $('#videoResult').src = resultUrl;
  $('#videoDownload').href = resultUrl;
  $('#videoDownload').download = file.filename;
  $('#videoResultPanel').classList.remove('hidden');
}

async function generateVideo() {
  if (busy || !engineReady || !localToken) return;
  const promptText = $('#videoPrompt').value.trim();
  if (promptText.length < 8) {
    setFeedback('#videoGenerationStatus', 'توضیح ویدیو را کمی کامل‌تر بنویس.', 'error');
    return;
  }
  if (promptText.length > 1600) {
    setFeedback('#videoGenerationStatus', 'توضیح ویدیو بیش از حد طولانی است.', 'error');
    return;
  }
  if (!isSafePrompt(promptText)) {
    setFeedback('#videoGenerationStatus', 'این درخواست با قواعد ایمنی سازگار نیست؛ موضوع امن دیگری انتخاب کن.', 'error');
    return;
  }
  if (selectedMode === 'image' && !selectedImage) {
    setFeedback('#videoGenerationStatus', 'برای حالت تصویر به ویدیو ابتدا یک تصویر انتخاب کن.', 'error');
    return;
  }
  busy = true;
  const button = $('#videoGenerateButton');
  button.disabled = true;
  button.textContent = 'در حال ساخت…';
  $('#videoResultPanel').classList.add('hidden');
  setFeedback('#videoGenerationStatus', 'در حال آماده‌سازی ورودی‌ها و ارسال درخواست به موتور محلی…');
  try {
    let uploadedName = '';
    if (selectedMode === 'image') {
      const base64 = await readFileAsBase64(selectedImage);
      const upload = await localRequest('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: selectedImage.name, mime: selectedImage.type, data: base64 })
      }, 60000);
      uploadedName = upload.name;
    }
    const workflow = buildWorkflow(promptText, $('#videoNegativePrompt')?.value?.trim() || '', uploadedName);
    const submitted = await localRequest('/api/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow })
    }, 60000);
    if (!submitted.prompt_id) throw new Error(submitted.error || 'شناسهٔ کار از موتور محلی دریافت نشد.');
    setFeedback('#videoGenerationStatus', 'درخواست در صف ComfyUI ثبت شد. ساخت ویدیو روی کامپیوتر شروع می‌شود…');
    const videoFile = await pollVideo(submitted.prompt_id);
    await showVideo(videoFile);
    setFeedback('#videoGenerationStatus', 'ویدیو با موفقیت ساخته شد. می‌توانی آن را پخش یا دانلود کنی.', 'success');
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
  $('#videoReferenceImage').addEventListener('change', (event) => {
    const file = event.target.files?.[0] || null;
    selectedImage = null;
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      event.target.value = '';
      setFeedback('#videoGenerationStatus', 'تصویر باید PNG، JPG یا WebP و حداکثر ۱۰ مگابایت باشد.', 'error');
      return;
    }
    selectedImage = file;
    showImagePreview(file);
    setFeedback('#videoGenerationStatus', 'تصویر آماده است؛ برای شروع ساخت دکمه را بزن.');
  });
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
