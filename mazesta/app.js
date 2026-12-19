import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';
import { TurnstileGate } from './turnstile.js';

const $ = (selector) => document.querySelector(selector);
const authDialog = $('#authDialog');
const recoveryDialog = $('#recoveryDialog');
const requestDialog = $('#requestDialog');
const authCaptcha = new TurnstileGate({
  container: $('#authTurnstile'),
  status: $('#authCaptchaStatus')
});
let authMode = 'signin';
let currentSession = null;
let selectedProductForRequest = null;
let productCatalog = new Map();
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
const PRODUCTION_REDIRECT_URL = MAZESTA_VERIFY_URL;

function pageRedirectUrl() {
  return PRODUCTION_REDIRECT_URL;
}

function friendlyAuthError(error) {
  const code = error?.code || '';
  const message = error?.message || '';

  if (code === 'invalid_credentials' || code === 'invalid_grant' || /invalid login credentials/i.test(message)) {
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
  if (code === 'captcha_failed' || code === 'captcha_required') {
    return 'بررسی ضدربات تأیید نشد. آزمون Cloudflare را دوباره انجام بده.';
  }
  if (code === 'redirect_url_not_allowed' || message.toLowerCase().includes('redirect url')) {
    return 'آدرس بازگشت در Supabase مجاز نیست. نشانی verify.html باید در Redirect URLs ثبت شود.';
  }
  if (code === 'otp_expired' || message.toLowerCase().includes('one-time token')) {
    return 'پیوند ایمیل قبلاً استفاده شده یا اعتبارش تمام شده است. درخواست تازه‌ای بفرست.';
  }
  return message || 'خطای نامشخص رخ داد. دوباره تلاش کن.';
}

function openAuth(mode = 'signin') {
  setAuthMode(mode);
  if (!authDialog.open) authDialog.showModal();
  authCaptcha.mount().catch((error) => {
    console.error('Cloudflare Turnstile initialization failed:', error);
    setAuthFeedback('بارگذاری آزمون ضدربات انجام نشد. اتصال اینترنت را بررسی کن.', true);
  });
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
  const passwordConfirm = $('#authPasswordConfirm');
  if (mode === 'signup') {
    title.textContent = 'حساب MAZESTA بساز';
    intro.textContent = 'ایمیل و یک گذرواژهٔ قوی وارد کن.';
    submit.textContent = 'ساخت حساب';
    passwordFields.classList.remove('hidden');
    confirmFields.classList.remove('hidden');
    password.autocomplete = 'new-password';
    password.required = true;
    passwordConfirm.required = true;
  } else if (mode === 'reset') {
    title.textContent = 'بازیابی گذرواژه';
    intro.textContent = 'لینک بازیابی به ایمیلت ارسال می‌شود.';
    submit.textContent = 'ارسال لینک بازیابی';
    passwordFields.classList.add('hidden');
    confirmFields.classList.add('hidden');
    password.required = false;
    passwordConfirm.required = false;
  } else {
    title.textContent = 'به MAZESTA خوش آمدی';
    intro.textContent = 'با ایمیل و گذرواژه وارد حساب خودت شو.';
    submit.textContent = 'ورود به حساب';
    passwordFields.classList.remove('hidden');
    confirmFields.classList.add('hidden');
    password.autocomplete = 'current-password';
    password.required = true;
    passwordConfirm.required = false;
  }
  setAuthFeedback('');
  authCaptcha.reset();
  if (authDialog.open) {
    authCaptcha.mount().catch((error) => {
      console.error('Cloudflare Turnstile initialization failed:', error);
      setAuthFeedback('بارگذاری آزمون ضدربات انجام نشد. اتصال اینترنت را بررسی کن.', true);
    });
  }
}

function formatPrice(product) {
  if (product.price_minor === null || product.price_minor === undefined) return 'قیمت پس از بررسی درخواست اعلام می‌شود';
  const storedAmount = Number(product.price_minor);
  if (!Number.isFinite(storedAmount) || storedAmount < 0) return 'قیمت نامعتبر است';
  if (String(product.currency || '').toUpperCase() === 'IRR') {
    return new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 }).format(Math.round(storedAmount / 10)) + ' تومان';
  }
  try {
    return new Intl.NumberFormat('fa-IR', { style: 'currency', currency: product.currency || 'EUR', maximumFractionDigits: 2 }).format(storedAmount / 100);
  } catch {
    return (storedAmount / 100) + ' ' + (product.currency || '');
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
    card.className = `plan-card ${product.code === 'max' ? 'featured' : ''}`;
    const labels = { plus: 'مرکز یادگیری · آموزشی', pro: 'مرکز یادگیری + ASTRAL', max: 'کامل · همه ابزارها و ساخت محتوا' };
    const label = labels[product.code] || 'پلن MAZESTA';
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
    button.className = 'btn btn-primary request-purchase';
    button.type = 'button';
    button.textContent = 'درخواست خرید';
    button.addEventListener('click', () => openPurchaseRequest(product));
    card.append(heading, name, description, price, list, button);
    grid.append(card);
  });
}

async function loadProducts() {
  try {
    const { data, error } = await supabase
      .from('store_products')
      .select('code,name_fa,tagline_fa,description_fa,features,billing_interval,price_minor,currency,is_active,checkout_enabled,sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    productCatalog = new Map((data || []).map((product) => [product.code, product]));
    renderProducts(data || []);
  } catch (error) {
    $('#plansGrid').innerHTML = '<div class="loading-card">دریافت پلن‌ها ممکن نشد. اتصال اینترنت و Supabase را بررسی کن و دوباره صفحه را تازه‌سازی کن.</div>';
    console.error('Product catalog error:', error);
  }
}

function renderSignedOut() {
  $('#sessionPill').classList.remove('signed-in');
  $('#sessionPill').innerHTML = '<i></i> مهمان';
  $('#accountTitle').textContent = 'هنوز وارد نشده‌ای';
  $('#accountSub').textContent = 'برای دیدن وضعیت حساب و اشتراک وارد شو یا حساب جدید بساز.';
  $('#accountActions').innerHTML = '<button class="btn btn-primary btn-small" id="accountLogin">ورود / ثبت‌نام</button><a class="btn btn-ghost btn-small" id="accountPageLink" href="account.html">صفحهٔ کامل حساب</a>';
  $('#accountLogin').addEventListener('click', () => openAuth('signin'));
  $('#accountData').classList.add('hidden');
  $('#accountMessage').textContent = 'برای ساخت حساب، از ایمیل معتبر خودت استفاده کن.';
}

function requestStatusLabel(status) {
  return ({
    new: 'در انتظار بررسی',
    reviewing: 'در حال بررسی',
    offer_sent: 'پیشنهاد ارسال شد',
    accepted_by_customer: 'پیشنهاد پذیرفته شد',
    rejected: 'رد شده',
    completed: 'تکمیل شد',
    cancelled: 'لغو شده'
  })[status] || status;
}

function requestTypeLabel(row) {
  if (row.purchase_type === 'one_time') return 'خرید یک‌باره';
  return row.billing_interval === 'year' ? 'اشتراک سالانه' : 'اشتراک ماهانه';
}

function renderUserPurchaseRequests(requests) {
  const panel = $('#userRequestsPanel');
  const list = $('#userRequestsList');
  if (!panel || !list) return;
  list.replaceChildren();
  if (!Array.isArray(requests) || requests.length === 0) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  requests.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'user-request-card';
    const header = document.createElement('div');
    header.className = 'user-request-head';
    const title = document.createElement('strong');
    const product = productCatalog.get(item.product_code);
    title.textContent = product?.name_fa || item.product_code.toUpperCase();
    const status = document.createElement('span');
    status.className = 'request-status';
    status.textContent = requestStatusLabel(item.status);
    header.append(title, status);
    const meta = document.createElement('p');
    meta.className = 'user-request-meta';
    meta.textContent = `${requestTypeLabel(item)} · ${new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(item.created_at))}`;
    card.append(header, meta);
    if (item.customer_note) {
      const note = document.createElement('p');
      note.className = 'user-request-note';
      note.textContent = `توضیح تو: ${item.customer_note}`;
      card.append(note);
    }
    if (item.quoted_amount_toman !== null && item.quoted_amount_toman !== undefined) {
      const quote = document.createElement('p');
      quote.className = 'user-request-quote';
      quote.textContent = `مبلغ پیشنهادی: ${new Intl.NumberFormat('fa-IR').format(Number(item.quoted_amount_toman))} تومان`;
      card.append(quote);
    }
    if (item.admin_response) {
      const response = document.createElement('p');
      response.className = 'user-request-response';
      response.textContent = `پاسخ مدیریت: ${item.admin_response}`;
      card.append(response);
    }
    if (item.status === 'offer_sent') {
      const accept = document.createElement('button');
      accept.type = 'button';
      accept.className = 'btn btn-primary btn-small';
      accept.textContent = 'پذیرفتن پیشنهاد';
      accept.addEventListener('click', () => acceptPurchaseOffer(item.id, accept));
      card.append(accept);
    }
    if (item.status === 'accepted_by_customer') {
      const note = document.createElement('small');
      note.className = 'user-request-meta';
      note.textContent = 'پذیرش پیشنهاد، پرداخت یا تکمیل خرید محسوب نمی‌شود.';
      card.append(note);
    }
    list.append(card);
  });
}

async function acceptPurchaseOffer(id, button) {
  if (!currentSession?.user) return openAuth('signin');
  button.disabled = true;
  try {
    const { error } = await supabase
      .from('purchase_requests')
      .update({ status: 'accepted_by_customer' })
      .eq('id', id);
    if (error) throw error;
  } catch (error) {
    showToast(`پذیرش پیشنهاد انجام نشد: ${error.message || 'خطای ارتباط'}`);
    return;
  } finally {
    button.disabled = false;
  }
  showToast('پیشنهاد ثبت شد؛ مدیریت از پذیرش تو باخبر می‌شود.');
  await loadAccountData(currentSession).catch((refreshError) => {
    console.error('Account refresh after offer acceptance:', refreshError);
    $('#accountMessage').textContent = 'پیشنهاد ثبت شد، اما تازه‌سازی اطلاعات حساب انجام نشد.';
  });
}

async function openPurchaseRequest(product) {
  if (!currentSession?.user) {
    showToast('برای ثبت درخواست، اول وارد حسابت شو.');
    return openAuth('signin');
  }
  selectedProductForRequest = product;
  $('#requestProductName').textContent = product.name_fa || product.code;
  const type = $('#requestPurchaseType');
  const interval = $('#requestBillingInterval');
  type.value = product.billing_interval === 'one_time' ? 'one_time' : 'subscription';
  interval.value = product.billing_interval === 'year' ? 'year' : 'month';
  $('#requestIntervalWrap').classList.toggle('hidden', type.value === 'one_time');
  $('#requestNote').value = '';
  $('#requestFeedback').textContent = '';
  if (!requestDialog.open) requestDialog.showModal();
}

async function handlePurchaseRequestSubmit(event) {
  event.preventDefault();
  if (!currentSession?.user || !selectedProductForRequest) {
    showToast('برای ثبت درخواست ابتدا وارد حساب شو و دوباره پلن را انتخاب کن.');
    requestDialog.close();
    return openAuth('signin');
  }
  const submit = $('#requestSubmit');
  const feedback = $('#requestFeedback');
  const purchaseType = $('#requestPurchaseType').value;
  const billingInterval = purchaseType === 'one_time' ? 'one_time' : $('#requestBillingInterval').value;
  const customerNote = $('#requestNote').value.trim();
  submit.disabled = true;
  feedback.textContent = 'در حال ثبت درخواست…';
  feedback.style.color = 'var(--accent)';
  try {
    const { error } = await supabase.from('purchase_requests').insert({
      product_code: selectedProductForRequest.code,
      purchase_type: purchaseType,
      billing_interval: billingInterval,
      customer_note: customerNote
    });
    if (error) throw error;
    feedback.textContent = 'درخواستت ثبت شد. برای صحبت دربارهٔ قیمت، تخفیف و پرداخت، از صفحهٔ حساب کاربری گفت‌وگوی خصوصی با مدیریت را باز کن.';
    feedback.style.color = 'var(--success)';
    showToast('درخواست خرید ثبت شد؛ هیچ پرداختی انجام نشده است.');
    selectedProductForRequest = null;
    await loadAccountData(currentSession).catch((refreshError) => {
      console.error('Account refresh after request submission:', refreshError);
      $('#accountMessage').textContent = 'درخواست ثبت شد؛ برای دیدن آخرین وضعیت، حساب را تازه‌سازی کن.';
    });
    window.setTimeout(() => requestDialog.close(), 1100);
  } catch (error) {
    feedback.textContent = `ثبت درخواست انجام نشد: ${error.message || 'خطای نامشخص'}`;
    feedback.style.color = '#ff9caa';
  } finally {
    submit.disabled = false;
  }
}

async function loadAccountData(session) {
  const user = session?.user;
  if (!user) {
    $('#userRequestsPanel')?.classList.add('hidden');
    return renderSignedOut();
  }
  $('#sessionPill').classList.add('signed-in');
  $('#sessionPill').innerHTML = '<i></i> واردشده';
  $('#accountTitle').textContent = 'حساب تو فعال است';
  $('#accountSub').textContent = user.email || 'کاربر MAZESTA';
  $('#accountActions').innerHTML = '<a class="btn btn-primary btn-small" id="accountPageLink" href="account.html">صفحهٔ کامل حساب</a><button class="btn btn-ghost btn-small" id="refreshAccount">به‌روزرسانی</button><button class="btn btn-primary btn-small" id="signOutButton">خروج از حساب</button>';
  $('#refreshAccount').addEventListener('click', () => {
    loadAccountData(currentSession).catch((error) => {
      console.error('Manual account refresh failed:', error);
      $('#accountMessage').textContent = 'به‌روزرسانی حساب انجام نشد. دوباره تلاش کن.';
    });
  });
  $('#signOutButton').addEventListener('click', signOut);
  $('#accountData').classList.remove('hidden');
  $('#accountMessage').textContent = 'نشست ورود در این مرورگر ذخیره شده است.';

  let subscriptionResult, ordersResult, requestsResult, profileResult;
  try {
    [subscriptionResult, ordersResult, requestsResult, profileResult] = await Promise.all([
      supabase.from('subscriptions').select('plan_code,status,starts_at,expires_at,revoked_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('store_orders').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('purchase_requests').select('id,product_code,purchase_type,billing_interval,customer_note,status,admin_response,quoted_amount_toman,created_at', { count: 'exact' }).eq('user_id', user.id).order('created_at', { ascending: false }).limit(10),
      supabase.from('profiles').select('role').eq('id', user.id).maybeSingle()
    ]);
  } catch (error) {
    console.error('Account data request failed:', error);
    $('#accountMessage').textContent = 'دریافت اطلاعات حساب انجام نشد. اتصال اینترنت را بررسی و دوباره تلاش کن.';
    return;
  }
  if (subscriptionResult.error) {
    $('#subscriptionValue').textContent = 'نامشخص';
    console.warn('Subscription lookup:', subscriptionResult.error.message);
  } else {
    const sub = subscriptionResult.data;
    const now = Date.now();
    const startsAt = sub?.starts_at ? Date.parse(sub.starts_at) : Number.NaN;
    const expiresAt = sub?.expires_at ? Date.parse(sub.expires_at) : Number.NaN;
    const active = Boolean(
      sub &&
      sub.status === 'active' &&
      !sub.revoked_at &&
      Number.isFinite(startsAt) &&
      startsAt <= now &&
      Number.isFinite(expiresAt) &&
      expiresAt > now
    );
    $('#subscriptionValue').textContent = active ? 'فعال' : sub ? 'غیرفعال / منقضی' : 'بدون اشتراک';
    $('#planValue').textContent = sub?.plan_code ? ({plus:'Plus · ویدیو تا ۳ دقیقه',pro:'Pro · ویدیو تا ۱ دقیقه',max:'Max · ویدیو تا ۵ دقیقه و همه قابلیت‌ها'})[sub.plan_code] || String(sub.plan_code).toUpperCase() : '—';
  }
  if (ordersResult.error || requestsResult.error) {
    $('#ordersValue').textContent = 'نامشخص';
    console.warn('Request lookup:', requestsResult.error?.message || ordersResult.error?.message);
  } else {
    const total = (ordersResult.count || 0) + (requestsResult.count || 0);
    $('#ordersValue').textContent = new Intl.NumberFormat('fa-IR').format(total);
    renderUserPurchaseRequests(requestsResult.data || []);
  }
  if (!profileResult.error && profileResult.data?.role === 'admin') {
    const adminLink = document.createElement('a');
    adminLink.className = 'btn btn-primary btn-small';
    adminLink.href = 'admin.html';
    adminLink.textContent = 'پنل مدیریت';
    $('#accountActions').prepend(adminLink);
  }
  if (profileResult.error) console.warn('Admin role lookup:', profileResult.error.message);
}

async function signOut() {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    currentSession = null;
    renderSignedOut();
    showToast('از حساب خارج شدی.');
  } catch (error) {
    showToast(`خروج انجام نشد: ${error.message || 'خطای ارتباط'}`);
  }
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
    const captchaToken = authCaptcha.getToken();
    const captchaOptions = captchaToken ? { captchaToken } : {};

    if (authMode === 'signup') {
      const confirm = $('#authPasswordConfirm').value;
      if (password.length < 8) throw new Error('گذرواژه باید حداقل ۸ نویسه داشته باشد.');
      if (password !== confirm) throw new Error('تکرار گذرواژه با گذرواژه یکسان نیست.');
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: pageRedirectUrl(), ...captchaOptions }
      });
      if (error) throw error;
      if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
        setAuthFeedback('این ایمیل از قبل حساب دارد. ساخت حساب تازه انجام نشد و این گذرواژه روی حساب قبلی تنظیم نشده است. از بخش ورود یا بازیابی رمز استفاده کن.', true);
      } else if (data.session) {
        setAuthFeedback('حساب ساخته شد و وارد شدی.');
        showToast('حساب MAZESTA ساخته شد.');
      } else {
        setAuthFeedback('درخواست ساخت حساب ثبت شد. ایمیل تأیید را باز کن؛ صفحهٔ MAZESTA باز می‌شود و با زدن دکمهٔ «تأیید ایمیل» حساب فعال می‌شود.');
      }
    } else if (authMode === 'reset') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: pageRedirectUrl(),
        ...captchaOptions
      });
      if (error) throw error;
      setAuthFeedback('درخواست بازیابی ثبت شد. ایمیل «بازیابی گذرواژه» را باز کن؛ در صفحهٔ MAZESTA تأیید را بزن و گذرواژهٔ تازه را انتخاب کن.');
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
        options: captchaOptions
      });
      if (error) throw error;
      setAuthFeedback('ورود موفق بود.');
      showToast('خوش آمدی!');
      window.setTimeout(() => authDialog.close(), 550);
    }
  } catch (error) {
    setAuthFeedback(friendlyAuthError(error), true);
  } finally {
    // Keep the entered sign-in password visible after a failed attempt.
    if (authMode === 'signin') $('#authPassword').value = password;
    submit.disabled = false;
    submit.textContent = authMode === 'signup' ? 'ساخت حساب' : authMode === 'reset' ? 'ارسال لینک بازیابی' : 'ورود به حساب';
    authCaptcha.reset();
    if (authDialog.open) {
      authCaptcha.mount().catch((error) => console.error('Turnstile refresh failed:', error));
    }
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
  $('#requestForm').addEventListener('submit', handlePurchaseRequestSubmit);
  $('#requestPurchaseType').addEventListener('change', () => $('#requestIntervalWrap').classList.toggle('hidden', $('#requestPurchaseType').value === 'one_time'));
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
  // Subscribe before any network awaits so PKCE recovery events cannot be missed.
  supabase.auth.onAuthStateChange((event, session) => {
    currentSession = session;
    queueMicrotask(() => {
      loadAccountData(session).catch((error) => {
        console.error('Account refresh after auth event:', error);
        $('#accountMessage').textContent = 'به‌روزرسانی حساب انجام نشد. صفحه را تازه‌سازی کن.';
      });
    });
    if (event === 'PASSWORD_RECOVERY') {
      // Supabase has already exchanged the recovery code for a valid session.
      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      if (authDialog.open) authDialog.close();
      if (!recoveryDialog.open) recoveryDialog.showModal();
    }
  });

  await loadProducts();
  const { data, error } = await supabase.auth.getSession();
  if (error) console.warn('Session restore:', error.message);
  currentSession = data?.session ?? currentSession;
  await loadAccountData(currentSession);
  const params = new URLSearchParams(window.location.search);
  if (params.get('openLogin') === '1') {
    window.history.replaceState({}, document.title, window.location.pathname + '#account');
    if (!currentSession?.user) openAuth('signin');
  }
}

init().catch((error) => {
  console.error('MAZESTA initialization failed:', error);
  showToast('راه‌اندازی کامل نشد. اتصال اینترنت و تنظیمات Supabase را بررسی کن.');
});
