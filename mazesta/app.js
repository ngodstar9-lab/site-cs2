import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';
import { TurnstileGate } from './turnstile.js';
import { getEmailLinkLimitState, recordEmailLinkAttempt, formatEmailLinkWait } from './email-link-limit.js';

const $ = (selector) => document.querySelector(selector);
const authDialog = $('#authDialog');
const recoveryDialog = $('#recoveryDialog');
const requestDialog = $('#requestDialog');
const authCaptcha = new TurnstileGate({
  container: $('#authTurnstile'),
  status: $('#authCaptchaStatus')
});
let currentSession = null;
let authBusy = false;
let currentAuthEmail = '';
let resendTimer = null;
const emailAttemptMemory = new Map();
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
  const code = String(error?.code || '');
  const message = String(error?.message || '');

  if (/over_email_send_rate_limit|over_request_rate_limit|too many requests/i.test(code + ' ' + message)) {
    return 'درخواست‌های ارسال ایمیل زیاد شده است. کمی صبر کن و دوباره تلاش کن.';
  }
  if (/captcha_failed|captcha_required|آزمون امنیتی Cloudflare/i.test(code + ' ' + message)) {
    return 'بررسی امنیتی کامل نشد. آزمون ضدربات را دوباره انجام بده.';
  }
  if (/redirect_url_not_allowed|redirect url/i.test(code + ' ' + message)) {
    return 'لینک بازگشت ورود هنوز در تنظیمات MAZESTA فعال نشده است.';
  }
  if (/network|fetch|timeout|aborterror/i.test(code + ' ' + message)) {
    return 'اتصال اینترنت برقرار نیست؛ اتصال را بررسی کن.';
  }
  if (/email_not_confirmed/i.test(code + ' ' + message)) {
    return 'ایمیل حساب هنوز تأیید نشده است. یک لینک ورود تازه درخواست کن.';
  }
  return 'ارسال لینک انجام نشد. ایمیل را بررسی کن و دوباره تلاش کن.';
}

function openAuth() {
  $("#authTitle").textContent = "ورود یا ساخت حساب";
  $("#authIntro").textContent = "ایمیلت را وارد کن؛ لینک یک‌بارمصرف ورود برایت می‌فرستیم. اگر قبلاً حساب نداشته باشی، حساب جدید ساخته می‌شود.";
  $("#authForm").classList.remove("hidden");
  $("#authSentPanel").classList.add("hidden");
  setAuthFeedback("");
  if (!authDialog.open) authDialog.showModal();
  authCaptcha.mount().catch((error) => {
    console.error("Cloudflare Turnstile initialization failed:", error);
    setAuthFeedback("آزمون امنیتی در دسترس نیست. اتصال اینترنت را بررسی کن.", true);
  });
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
    $('#plansGrid').innerHTML = '<div class="loading-card">دریافت پلن‌ها ممکن نشد. اتصال اینترنت را بررسی کن و دوباره صفحه را تازه‌سازی کن.</div>';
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
    $('#planValue').textContent = sub?.plan_code ? ({plus:'Plus',pro:'Pro',max:'Max'})[sub.plan_code] || String(sub.plan_code).toUpperCase() : '—';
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

async function emailBucketKey(email) {
  const normalized = email.trim().toLowerCase();
  if (window.crypto?.subtle && window.TextEncoder) {
    const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
    return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
  }
  // Fallback hash is only used for local UI throttling, never authentication.
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

async function readEmailLinkAttempts(email) {
  const key = await emailBucketKey(email);
  try {
    const buckets = JSON.parse(localStorage.getItem("mazesta_email_link_attempts_v1") || "{}");
    const rows = Array.isArray(buckets[key]) ? buckets[key] : [];
    return { key, rows };
  } catch {
    return { key, rows: emailAttemptMemory.get(key) || [] };
  }
}

async function saveEmailLinkAttempts(key, rows) {
  emailAttemptMemory.set(key, rows);
  try {
    const buckets = JSON.parse(localStorage.getItem("mazesta_email_link_attempts_v1") || "{}");
    buckets[key] = rows;
    const entries = Object.entries(buckets).slice(-40);
    localStorage.setItem("mazesta_email_link_attempts_v1", JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // The in-memory fallback still prevents rapid duplicate clicks this session.
  }
}

async function updateAuthResendState() {
  const button = $("#authResendButton");
  const hint = $("#authResendHint");
  if (!button || !currentAuthEmail || $("#authSentPanel").classList.contains("hidden")) return;
  const { rows } = await readEmailLinkAttempts(currentAuthEmail);
  const state = getEmailLinkLimitState(rows);
  button.disabled = !state.canSend || authBusy;
  if (state.reason === "hourly_limit") {
    button.textContent = "سهمیهٔ ارسال این ایمیل کامل شده";
    hint.textContent = "برای حفظ امنیت حساب، تا پایان بازهٔ یک‌ساعته درخواست دیگری نمی‌توانی بفرستی.";
  } else if (state.reason === "cooldown") {
    button.textContent = "ارسال دوباره پس از " + formatEmailLinkWait(state.retryAt - Date.now());
    hint.textContent = "بین هر دو درخواست حداقل ۶۰ ثانیه فاصله لازم است؛ " + state.remaining + " فرصت دیگر باقی مانده.";
  } else {
    button.textContent = "ارسال دوباره لینک";
    hint.textContent = "برای این ایمیل " + state.remaining + " فرصت ارسال در این ساعت باقی مانده است.";
  }
}

function startAuthResendTimer() {
  if (resendTimer) window.clearInterval(resendTimer);
  updateAuthResendState().catch((error) => console.warn("Email resend status:", error));
  resendTimer = window.setInterval(() => {
    updateAuthResendState().catch((error) => console.warn("Email resend status:", error));
  }, 1000);
}

async function sendEmailAccessLink(email, isResend = false) {
  if (authBusy) return;
  const normalizedEmail = email.trim().toLowerCase();
  const displayName = $("#authDisplayName").value.trim();
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalizedEmail)) {
    setAuthFeedback("ایمیل را به شکل درست وارد کن.", true);
    return;
  }
  if (displayName.length > 80) {
    setAuthFeedback("نام نمایشی نباید بیشتر از ۸۰ نویسه باشد.", true);
    return;
  }

  // Lock synchronously before the first await. This prevents rapid submits
  // from racing through the async hash/localStorage reads and sending twice.
  authBusy = true;
  $("#authSubmit").disabled = true;
  $("#authResendButton").disabled = true;
  if (isResend) $("#authResendButton").textContent = "در حال ارسال لینک…";
  else $("#authSubmit").textContent = "در حال ارسال لینک امن…";

  let attemptKey = "";
  try {
    const captchaToken = authCaptcha.getToken();
    const bucket = await readEmailLinkAttempts(normalizedEmail);
    attemptKey = bucket.key;
    const state = getEmailLinkLimitState(bucket.rows);
    if (!state.canSend) {
      setAuthFeedback(
        state.reason === "hourly_limit"
          ? "برای این ایمیل در یک ساعت اخیر سه درخواست ثبت شده است. بعداً دوباره تلاش کن."
          : "برای ارسال درخواست بعدی " + formatEmailLinkWait(state.retryAt - Date.now()) + " صبر کن.",
        true
      );
      return;
    }

    setAuthFeedback("");
    const { error } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: {
        emailRedirectTo: pageRedirectUrl(),
        shouldCreateUser: true,
        data: displayName ? { display_name: displayName } : {},
        ...(captchaToken ? { captchaToken } : {})
      }
    });
    if (error) throw error;

    // Count only requests accepted by Supabase. A network, CAPTCHA, or
    // provider failure must not consume the user's local resend allowance.
    await saveEmailLinkAttempts(attemptKey, recordEmailLinkAttempt(state.attempts));

    currentAuthEmail = normalizedEmail;
    $("#authSentEmail").textContent = normalizedEmail;
    $("#authForm").classList.add("hidden");
    $("#authSentPanel").classList.remove("hidden");
    setAuthFeedback("لینک یک‌بارمصرف به ایمیلت ارسال شد. پوشهٔ Spam را هم بررسی کن.");
    showToast("درخواست لینک ورود ثبت شد.");
    startAuthResendTimer();
  } catch (error) {
    setAuthFeedback(friendlyAuthError(error), true);
  } finally {
    authBusy = false;
    $("#authSubmit").disabled = false;
    $("#authSubmit").textContent = "ارسال لینک امن ورود";
    if ($("#authDialog").open) {
      authCaptcha.reset();
      authCaptcha.mount().catch((error) => {
        console.error("Turnstile refresh failed:", error);
        $("#authCaptchaStatus").textContent = "آزمون امنیتی بارگذاری نشد؛ اتصال اینترنت را بررسی کن.";
      });
    }
    if (currentAuthEmail) await updateAuthResendState().catch((error) => console.warn("Email resend status:", error));
    else $("#authResendButton").disabled = false;
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  await sendEmailAccessLink($("#authEmail").value);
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
  $('#authResendButton').addEventListener('click', () => sendEmailAccessLink(currentAuthEmail, true));
  $('#authChangeEmail').addEventListener('click', () => {
    if (resendTimer) window.clearInterval(resendTimer);
    $('#authSentPanel').classList.add('hidden');
    $('#authForm').classList.remove('hidden');
    $('#authEmail').value = currentAuthEmail;
    setAuthFeedback('');
    authCaptcha.reset();
    authCaptcha.mount().catch((error) => console.error('Turnstile refresh failed:', error));
    $('#authEmail').focus();
  });
  $('#recoveryForm').addEventListener('submit', handlePasswordRecovery);
  $('#requestForm').addEventListener('submit', handlePurchaseRequestSubmit);
  $('#requestPurchaseType').addEventListener('change', () => $('#requestIntervalWrap').classList.toggle('hidden', $('#requestPurchaseType').value === 'one_time'));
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
