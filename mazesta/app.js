import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// The publishable key is designed for browser use. Never put a service_role key here.
const SUPABASE_URL = 'https://hikjvtvtexzdpkrstugx.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_kqMNndRFoqWrzRAdcBmk0A_gkqBrgej';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
    storage: window.localStorage
  }
});

const $ = (selector) => document.querySelector(selector);
const authDialog = $('#authDialog');
const recoveryDialog = $('#recoveryDialog');
let authMode = 'signin';
let currentSession = null;
let toastTimer;

function showToast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 3500);
}

function setAuthFeedback(message, isError = false) {
  const el = $('#authFeedback');
  el.textContent = message;
  el.style.color = isError ? '#ff9caa' : 'var(--accent)';
}

// Always return Auth confirmation and recovery links to the published MAZESTA page.
// This prevents localhost development URLs from leaking into production email links.
const PRODUCTION_REDIRECT_URL = 'https://ngodstar9-lab.github.io/site-cs2/mazesta/';

function pageRedirectUrl() {
  return PRODUCTION_REDIRECT_URL;
}

function friendlyAuthError(error) {
  const code = error?.code || '';
  const message = error?.message || '';

  if (code === 'invalid_credentials') {
    return 'ایمیل یا گذرواژه درست نیست. اگر حساب را قبلاً ساخته‌ای، از تب «بازیابی رمز» برای تعیین گذرواژهٔ تازه استفاده کن.';
  }
  if (code === 'email_not_confirmed') {
    return 'ایمیل حساب هنوز تأیید نشده است. صندوق ورودی و پوشهٔ Spam را بررسی کن و لینک تأیید را باز کن.';
  }
  if (code === 'over_email_send_rate_limit' || message.includes('For security purposes')) {
    return 'ارسال ایمیل در بازهٔ کوتاه محدود شده است. ایمیل قبلی را بررسی کن و درخواست تازه را پشت‌سرهم نفرست.';
  }
  if (code === 'user_already_exists' || code === 'email_exists') {
    return 'با این ایمیل حساب وجود دارد. از بخش ورود یا بازیابی گذرواژه استفاده کن.';
  }
  if (code === 'weak_password') {
    return 'گذرواژه انتخابی ضعیف است؛ یک گذرواژهٔ قوی‌تر وارد کن.';
  }
  return message || 'خطای نامشخص رخ داد. دوباره تلاش کن.';
}

function openAuth(mode = 'signin') {
  setAuthMode(mode);
  if (!authDialog.open) authDialog.showModal();
}

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll('.auth-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.mode === mode));
  const title = $('#authTitle');
  const intro = $('#authIntro');
  const submit = $('#authSubmit');
  const passwordFields = $('#passwordFields');
  const confirmFields = $('#confirmFields');
  const password = $('#authPassword');
  if (mode === 'signup') {
    title.textContent = 'حساب MAZESTA بساز';
    intro.textContent = 'ایمیل و یک گذرواژهٔ قوی وارد کن.';
    submit.textContent = 'ساخت حساب';
    passwordFields.classList.remove('hidden');
    confirmFields.classList.remove('hidden');
    password.autocomplete = 'new-password';
    password.required = true;
  } else if (mode === 'reset') {
    title.textContent = 'بازیابی گذرواژه';
    intro.textContent = 'لینک بازیابی به ایمیلت ارسال می‌شود.';
    submit.textContent = 'ارسال لینک بازیابی';
    passwordFields.classList.add('hidden');
    confirmFields.classList.add('hidden');
    password.required = false;
  } else {
    title.textContent = 'به MAZESTA خوش آمدی';
    intro.textContent = 'با ایمیل و گذرواژه وارد حساب خودت شو.';
    submit.textContent = 'ورود به حساب';
    passwordFields.classList.remove('hidden');
    confirmFields.classList.add('hidden');
    password.autocomplete = 'current-password';
    password.required = true;
  }
  setAuthFeedback('');
}

function formatPrice(product) {
  if (product.price_minor === null || product.price_minor === undefined) return 'به‌زودی';
  try {
    return new Intl.NumberFormat('fa-IR', { style: 'currency', currency: product.currency || 'EUR', maximumFractionDigits: 2 }).format(Number(product.price_minor) / 100);
  } catch {
    return `${Number(product.price_minor) / 100} ${product.currency || ''}`;
  }
}

function renderProducts(products) {
  const grid = $('#plansGrid');
  if (!Array.isArray(products) || products.length === 0) {
    grid.innerHTML = '<div class="loading-card">فعلاً پلنی برای نمایش ثبت نشده است.</div>';
    return;
  }
  grid.replaceChildren();
  products.forEach((product, index) => {
    const card = document.createElement('article');
    card.className = `plan-card ${index === 1 ? 'featured' : ''}`;
    const label = index === 1 ? 'پیشنهادی' : index === 0 ? 'شروع' : 'تیمی';
    const heading = document.createElement('div');
    heading.className = 'plan-label';
    heading.textContent = label;
    const name = document.createElement('h3');
    name.textContent = product.name_fa || product.code;
    const description = document.createElement('p');
    description.textContent = product.tagline_fa || product.description_fa || 'جزئیات به‌زودی اعلام می‌شود.';
    const price = document.createElement('div');
    price.className = 'plan-price';
    price.textContent = formatPrice(product);
    const period = document.createElement('small');
    period.textContent = product.billing_interval === 'month' ? ' / ماهانه' : product.billing_interval === 'year' ? ' / سالانه' : ' / یک‌بار';
    price.append(period);
    const list = document.createElement('ul');
    list.className = 'plan-features';
    (Array.isArray(product.features) ? product.features : []).forEach((feature) => {
      const li = document.createElement('li');
      li.textContent = String(feature);
      list.append(li);
    });
    const button = document.createElement('button');
    button.className = 'btn btn-disabled';
    button.type = 'button';
    button.disabled = true;
    button.textContent = product.checkout_enabled ? 'در انتظار اتصال درگاه' : 'خرید هنوز فعال نیست';
    button.addEventListener('click', () => showToast('خرید فعلاً غیرفعال است؛ هیچ پرداختی انجام نمی‌شود.'));
    card.append(heading, name, description, price, list, button);
    grid.append(card);
  });
}

async function loadProducts() {
  const { data, error } = await supabase
    .from('store_products')
    .select('code,name_fa,tagline_fa,description_fa,features,billing_interval,price_minor,currency,is_active,checkout_enabled,sort_order')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (error) {
    $('#plansGrid').innerHTML = '<div class="loading-card">دریافت پلن‌ها ممکن نشد. اتصال سایت به Supabase را بررسی کن.</div>';
    console.error('Product catalog error:', error.message);
    return;
  }
  renderProducts(data || []);
}

function renderSignedOut() {
  $('#sessionPill').classList.remove('signed-in');
  $('#sessionPill').innerHTML = '<i></i> مهمان';
  $('#accountTitle').textContent = 'هنوز وارد نشده‌ای';
  $('#accountSub').textContent = 'برای دیدن وضعیت حساب و اشتراک وارد شو یا حساب جدید بساز.';
  $('#accountActions').innerHTML = '<button class="btn btn-primary btn-small" id="accountLogin">ورود / ثبت‌نام</button>';
  $('#accountLogin').addEventListener('click', () => openAuth('signin'));
  $('#accountData').classList.add('hidden');
  $('#accountMessage').textContent = 'برای ساخت حساب، از ایمیل معتبر خودت استفاده کن.';
}

async function loadAccountData(session) {
  const user = session?.user;
  if (!user) return renderSignedOut();
  $('#sessionPill').classList.add('signed-in');
  $('#sessionPill').innerHTML = '<i></i> واردشده';
  $('#accountTitle').textContent = 'حساب تو فعال است';
  $('#accountSub').textContent = user.email || 'کاربر MAZESTA';
  $('#accountActions').innerHTML = '<button class="btn btn-ghost btn-small" id="refreshAccount">به‌روزرسانی</button><button class="btn btn-primary btn-small" id="signOutButton">خروج از حساب</button>';
  $('#refreshAccount').addEventListener('click', () => loadAccountData(currentSession));
  $('#signOutButton').addEventListener('click', signOut);
  $('#accountData').classList.remove('hidden');
  $('#accountMessage').textContent = 'نشست ورود در این مرورگر ذخیره شده است.';

  const [subscriptionResult, ordersResult] = await Promise.all([
    supabase.from('subscriptions').select('plan_code,status,starts_at,expires_at,revoked_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('store_orders').select('id,status,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(5)
  ]);
  if (subscriptionResult.error) {
    $('#subscriptionValue').textContent = 'نامشخص';
    console.warn('Subscription lookup:', subscriptionResult.error.message);
  } else {
    const sub = subscriptionResult.data;
    const active = sub && sub.status === 'active' && !sub.revoked_at && Date.parse(sub.expires_at) > Date.now();
    $('#subscriptionValue').textContent = active ? 'فعال' : sub ? 'غیرفعال / منقضی' : 'بدون اشتراک';
    $('#planValue').textContent = sub?.plan_code ? String(sub.plan_code).toUpperCase() : '—';
  }
  if (ordersResult.error) {
    $('#ordersValue').textContent = 'نامشخص';
    console.warn('Orders lookup:', ordersResult.error.message);
  } else {
    $('#ordersValue').textContent = new Intl.NumberFormat('fa-IR').format((ordersResult.data || []).length);
  }
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) return showToast(`خروج انجام نشد: ${error.message}`);
  currentSession = null;
  renderSignedOut();
  showToast('از حساب خارج شدی.');
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const email = $('#authEmail').value.trim().toLowerCase();
  const password = $('#authPassword').value;
  const submit = $('#authSubmit');
  submit.disabled = true;
  submit.textContent = 'در حال انجام…';
  setAuthFeedback('');
  try {
    if (authMode === 'signup') {
      const confirm = $('#authPasswordConfirm').value;
      if (password.length < 8) throw new Error('گذرواژه باید حداقل ۸ نویسه داشته باشد.');
      if (password !== confirm) throw new Error('تکرار گذرواژه با گذرواژه یکسان نیست.');
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: pageRedirectUrl() } });
      if (error) throw error;
      if (data.session) {
        setAuthFeedback('حساب ساخته شد و وارد شدی.');
        showToast('حساب MAZESTA ساخته شد.');
      } else {
        setAuthFeedback('حساب ساخته شد. ایمیلت را برای تأیید باز کن، سپس وارد شو.');
      }
    } else if (authMode === 'reset') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: pageRedirectUrl() });
      if (error) throw error;
      setAuthFeedback('اگر این ایمیل حساب داشته باشد، لینک بازیابی برایش ارسال می‌شود.');
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      setAuthFeedback('ورود موفق بود.');
      showToast('خوش آمدی!');
      window.setTimeout(() => authDialog.close(), 550);
    }
  } catch (error) {
    setAuthFeedback(friendlyAuthError(error), true);
  } finally {
    submit.disabled = false;
    submit.textContent = authMode === 'signup' ? 'ساخت حساب' : authMode === 'reset' ? 'ارسال لینک بازیابی' : 'ورود به حساب';
  }
}

async function handlePasswordRecovery(event) {
  event.preventDefault();
  const first = $('#newPassword').value;
  const second = $('#newPasswordAgain').value;
  const feedback = $('#recoveryFeedback');
  const submit = event.currentTarget.querySelector('button[type="submit"]');

  if (first.length < 8 || first !== second) {
    feedback.textContent = first !== second ? 'گذرواژه‌ها یکسان نیستند.' : 'گذرواژه باید حداقل ۸ نویسه داشته باشد.';
    feedback.style.color = '#ff9caa';
    return;
  }

  submit.disabled = true;
  try {
    const { error } = await supabase.auth.updateUser({ password: first });
    if (error) throw error;
    feedback.textContent = 'گذرواژه تغییر کرد. حالا می‌توانی وارد حساب شوی.';
    feedback.style.color = 'var(--success)';
    window.setTimeout(() => recoveryDialog.close(), 1000);
  } catch (error) {
    feedback.textContent = friendlyAuthError(error);
    feedback.style.color = '#ff9caa';
  } finally {
    submit.disabled = false;
  }
}

function wireUi() {
  $('#year').textContent = new Date().getFullYear();
  $('#openAuthTop').addEventListener('click', () => openAuth('signin'));
  $('#heroAuth').addEventListener('click', () => openAuth('signup'));
  $('#openAuthAccount').addEventListener('click', () => openAuth('signin'));
  $('#authForm').addEventListener('submit', handleAuthSubmit);
  $('#recoveryForm').addEventListener('submit', handlePasswordRecovery);
  document.querySelectorAll('.auth-tab').forEach((tab) => tab.addEventListener('click', () => setAuthMode(tab.dataset.mode)));
  $('#menuToggle').addEventListener('click', () => {
    const nav = $('#mainNav');
    const isOpen = nav.classList.toggle('open');
    $('#menuToggle').setAttribute('aria-expanded', String(isOpen));
  });
  document.querySelectorAll('#mainNav a').forEach((link) => link.addEventListener('click', () => {
    $('#mainNav').classList.remove('open');
    $('#menuToggle').setAttribute('aria-expanded', 'false');
  }));
}

async function init() {
  wireUi();
  await loadProducts();
  const { data, error } = await supabase.auth.getSession();
  if (error) console.warn('Session restore:', error.message);
  currentSession = data?.session || null;
  await loadAccountData(currentSession);
  supabase.auth.onAuthStateChange((event, session) => {
    currentSession = session;
    queueMicrotask(() => loadAccountData(session));
    if (event === 'PASSWORD_RECOVERY') {
      if (!recoveryDialog.open) recoveryDialog.showModal();
    }
  });
}

init().catch((error) => {
  console.error('MAZESTA initialization failed:', error);
  showToast('راه‌اندازی کامل نشد. اتصال اینترنت و تنظیمات Supabase را بررسی کن.');
});
