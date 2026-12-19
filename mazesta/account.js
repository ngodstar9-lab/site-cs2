import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
let activeSession = null;
let products = new Map();
let busy = false;
const PLAN_LABELS_FA = {plus:'Plus · مرکز یادگیری',pro:'Pro · یادگیری + ASTRAL، بدون برنامه‌ریزی هوشمند',max:'Max · همه قابلیت‌ها'};
function planLabelFa(code){return PLAN_LABELS_FA[String(code||'').toLowerCase()]||String(code||'—').toUpperCase();}

function setFeedback(selector, message, type = '') {
  const element = $(selector);
  element.textContent = message;
  element.className = 'account-feedback' + (type ? ' ' + type : '');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatToman(value) {
  return new Intl.NumberFormat('fa-IR').format(Number(value || 0)) + ' تومان';
}

function showSignedOut() {
  $('#accountCurrentEmail').value = '';
  $('#accountSignedOut').classList.remove('account-hidden');
  $('#accountContent').classList.add('account-hidden');
  $('#accountSignOut').classList.add('account-hidden');
  $('#accountAdminLink').classList.add('account-hidden');
}

function showSignedIn(session) {
  const user = session.user;
  $('#accountSignedOut').classList.add('account-hidden');
  $('#accountContent').classList.remove('account-hidden');
  $('#accountSignOut').classList.remove('account-hidden');
  const email = user.email || '';
  $('#accountEmail').textContent = email || 'ایمیل ثبت نشده';
  $('#accountCurrentEmail').value = email;
}

function setEmpty(container, message) {
  container.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'account-list-empty';
  empty.textContent = message;
  container.append(empty);
}

function appendText(parent, tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value == null ? '' : String(value);
  parent.append(node);
  return node;
}

function statusLabel(status) {
  return ({
    new: 'در انتظار بررسی',
    reviewing: 'در حال بررسی',
    offer_sent: 'پیشنهاد ارسال شد',
    accepted_by_customer: 'پیشنهاد پذیرفته شد',
    rejected: 'رد شده',
    completed: 'تکمیل شد',
    cancelled: 'لغو شده',
    created: 'ثبت شده',
    pending: 'در انتظار پرداخت',
    paid: 'پرداخت شده',
    failed: 'ناموفق',
    refunded: 'بازپرداخت شده'
  })[status] || status || 'نامشخص';
}

async function syncProfileEmail(user) {
  if (!user?.id || !user?.email) return;
  const { data, error } = await supabase.from('profiles')
    .select('email')
    .eq('id', user.id)
    .maybeSingle();
  if (error || !data || data.email === user.email) return;
  const { error: updateError } = await supabase.from('profiles')
    .update({ email: user.email, updated_at: new Date().toISOString() })
    .eq('id', user.id);
  if (updateError) console.warn('MAZESTA profile email sync:', updateError.message);
}

function renderRequests(rows) {
  const container = $('#accountRequests');
  container.replaceChildren();
  if (!rows.length) return setEmpty(container, 'هنوز درخواستی ثبت نکرده‌ای.');
  rows.forEach((row) => {
    const card = document.createElement('article');
    card.className = 'account-list-card';
    const head = document.createElement('div');
    head.className = 'account-list-head';
    appendText(head, 'strong', '', products.get(row.product_code)?.name_fa || row.product_code.toUpperCase());
    const badge = appendText(head, 'span', 'request-status', statusLabel(row.status));
    card.append(head);
    appendText(card, 'p', 'account-list-meta', `${row.purchase_type === 'one_time' ? 'خرید یک‌باره' : row.billing_interval === 'year' ? 'اشتراک سالانه' : 'اشتراک ماهانه'} · ${formatDate(row.created_at)}`);
    if (row.customer_note) appendText(card, 'p', 'account-list-note', 'توضیح تو: ' + row.customer_note);
    if (row.quoted_amount_toman !== null && row.quoted_amount_toman !== undefined) appendText(card, 'p', 'account-list-quote', 'مبلغ پیشنهادی: ' + formatToman(row.quoted_amount_toman));
    if (row.admin_response) appendText(card, 'p', 'account-list-response', 'پاسخ مدیریت: ' + row.admin_response);
    if (row.status === 'offer_sent') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-primary btn-small';
      button.textContent = 'پذیرفتن پیشنهاد';
      button.addEventListener('click', () => acceptOffer(row.id, button));
      card.append(button);
    }
    if (row.status === 'accepted_by_customer') appendText(card, 'p', 'account-list-meta', 'پذیرش پیشنهاد، پرداخت یا تکمیل خرید محسوب نمی‌شود.');
    container.append(card);
  });
}

function renderOrders(rows) {
  const container = $('#accountOrders');
  container.replaceChildren();
  if (!rows.length) return setEmpty(container, 'هنوز سفارشی برای حسابت ثبت نشده است.');
  rows.forEach((row) => {
    const card = document.createElement('article');
    card.className = 'account-list-card';
    const head = document.createElement('div');
    head.className = 'account-list-head';
    appendText(head, 'strong', '', products.get(row.product_code)?.name_fa || row.product_code.toUpperCase());
    appendText(head, 'span', 'request-status', statusLabel(row.status));
    card.append(head);
    appendText(card, 'p', 'account-list-meta', `مبلغ: ${new Intl.NumberFormat('fa-IR').format(Number(row.amount_minor || 0) / 100)} ${row.currency || ''} · ${formatDate(row.created_at)}`);
    if (row.paid_at) appendText(card, 'p', 'account-list-meta', 'تاریخ پرداخت: ' + formatDate(row.paid_at));
    container.append(card);
  });
}

async function acceptOffer(id, button) {
  if (!activeSession?.user || button.disabled) return;
  button.disabled = true;
  try {
    const { error } = await supabase.from('purchase_requests')
      .update({ status: 'accepted_by_customer' })
      .eq('id', id);
    if (error) throw error;
    $('#accountPageNotice').textContent = 'پیشنهاد پذیرفته شد؛ مدیریت از پاسخ تو باخبر می‌شود. این مرحله پرداخت نیست.';
    await refreshAccount();
  } catch (error) {
    $('#accountPageNotice').textContent = 'پذیرش پیشنهاد انجام نشد: ' + (error.message || 'خطای ارتباط');
  } finally {
    button.disabled = false;
  }
}

async function refreshAccount() {
  if (busy) return;
  busy = true;
  const refresh = $('#accountRefresh');
  refresh.disabled = true;
  $('#accountPageNotice').textContent = 'در حال دریافت اطلاعات حساب…';
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    activeSession = sessionData.session;
    if (!activeSession?.user) {
      showSignedOut();
      $('#accountPageNotice').textContent = 'نشستی برای این مرورگر پیدا نشد. اگر وارد شده بودی، مطمئن شو با همان مرورگر و نشانی سایت برگشته‌ای.';
      return;
    }
    showSignedIn(activeSession);
    const user = activeSession.user;
    $('#accountCurrentEmail').value = user.email || '';
    const [profileResult, subResult, ordersResult, requestsResult, productsResult, planFeaturesResult, featureOverridesResult] = await Promise.all([
      supabase.from('profiles').select('email,display_name,role,created_at').eq('id', user.id).maybeSingle(),
      supabase.from('subscriptions').select('plan_code,status,starts_at,expires_at,revoked_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('store_orders').select('id,product_code,status,amount_minor,currency,created_at,paid_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
      supabase.from('purchase_requests').select('id,product_code,purchase_type,billing_interval,customer_note,status,admin_response,quoted_amount_toman,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
      supabase.from('store_products').select('code,name_fa'),
      supabase.from('subscription_plan_features').select('plan_code,feature_key,label_fa,sort_order,included').order('sort_order'),
      supabase.from('subscription_feature_overrides').select('feature_key,enabled').eq('user_id', user.id)
    ]);
    if (profileResult.error) throw profileResult.error;
    if (subResult.error) console.warn('Subscription lookup:', subResult.error.message);
    if (ordersResult.error) throw ordersResult.error;
    if (requestsResult.error) throw requestsResult.error;
    if (productsResult.error) throw productsResult.error;
    if (planFeaturesResult.error) console.warn('Plan feature catalog lookup:', planFeaturesResult.error.message);
    if (featureOverridesResult.error) console.warn('Feature override lookup:', featureOverridesResult.error.message);
    products = new Map((Array.isArray(productsResult.data) ? productsResult.data : []).map((product) => [product.code, product]));
    await syncProfileEmail(user);

    const profile = profileResult.data || {};
    const displayName = profile.display_name || user.email || 'حساب MAZESTA';
    $('#accountDisplayName').textContent = displayName;
    $('#accountDisplayNameInput').value = profile.display_name || '';
    $('#accountAvatar').textContent = [...displayName][0]?.toUpperCase() || 'M';
    $('#accountRoleBadge').textContent = profile.role === 'admin' ? 'مدیر MAZESTA' : 'حساب کاربری';
    if (profile.role === 'admin') $('#accountAdminLink').classList.remove('account-hidden');
    else $('#accountAdminLink').classList.add('account-hidden');

    const sub = subResult.data;
    const now = Date.now();
    const starts = sub?.starts_at ? Date.parse(sub.starts_at) : NaN;
    const expires = sub?.expires_at ? Date.parse(sub.expires_at) : NaN;
    const active = Boolean(sub && sub.status === 'active' && !sub.revoked_at && Number.isFinite(starts) && starts <= now && Number.isFinite(expires) && expires > now);
    $('#accountSubscription').textContent = active ? 'فعال' : sub ? 'غیرفعال / منقضی' : 'بدون اشتراک';
    $('#accountPlan').textContent = sub?.plan_code ? planLabelFa(sub.plan_code) : '—';
    $('#accountSubPlan').textContent = sub?.plan_code ? 'پلن ' + planLabelFa(sub.plan_code) : 'بدون اشتراک';
    $('#accountSubStatus').textContent = active ? 'فعال' : sub ? statusLabel(sub.status) : 'بدون اشتراک';
    $('#accountSubDates').textContent = sub ? `شروع: ${formatDate(sub.starts_at)} · پایان: ${formatDate(sub.expires_at)}` : 'هنوز اشتراکی برای حساب ثبت نشده است.';
    const planFeatures = $('#accountPlanFeatures');
    planFeatures.replaceChildren();
    const featureLabels = {
      astral_ai: 'هوش مصنوعی اصلی ASTRAL',
      learning_center: 'مرکز یادگیری',
      translation_tools: 'جعبه‌ابزار حرفه‌ای و تولید محتوا',
      smart_tutor: 'معلم هوشمند',
      math_solver: 'حل‌یار ریاضی',
      exam_prep: 'آمادگی امتحان',
      homework_inbox: 'صندوق تکالیف',
      smart_planning: 'برنامه‌ریزی هوشمند'
    };
    const planRows = (Array.isArray(planFeaturesResult.data) ? planFeaturesResult.data : []).filter((row) => row.plan_code === sub?.plan_code);
    const featureOverrides = Object.fromEntries((Array.isArray(featureOverridesResult.data) ? featureOverridesResult.data : []).map((row) => [row.feature_key, row.enabled === true]));
    const allFeatureKeys = Object.keys(featureLabels);
    if (active && sub?.plan_code) {
      allFeatureKeys.forEach((key) => {
        const included = planRows.some((row) => row.feature_key === key && row.included === true);
        const hasOverride = Object.prototype.hasOwnProperty.call(featureOverrides, key);
        const enabled = hasOverride ? featureOverrides[key] : included;
        const label = featureLabels[key] || key;
        const state = enabled ? 'فعال' : hasOverride ? 'غیرفعال با استثنای مدیریت' : 'در این پلن نیست';
        appendText(planFeatures, 'li', '', label + ' — ' + state);
      });
    } else {
      appendText(planFeatures, 'li', '', 'برای نمایش دسترسی‌ها، یک اشتراک فعال لازم است.');
    }
    $('#accountActivityCount').textContent = new Intl.NumberFormat('fa-IR').format((ordersResult.data || []).length + (requestsResult.data || []).length);
    renderRequests(requestsResult.data || []);
    renderOrders(ordersResult.data || []);
    $('#accountPageNotice').textContent = 'اطلاعات حساب به‌روز است. نشست ورود روی همین مرورگر ذخیره می‌شود.';
  } catch (error) {
    $('#accountPageNotice').textContent = 'دریافت اطلاعات انجام نشد: ' + (error.message || 'خطای ارتباط');
  } finally {
    refresh.disabled = false;
    busy = false;
  }
}

async function saveProfile(event) {
  event.preventDefault();
  if (!activeSession?.user) return;
  const button = $('#accountProfileSave');
  const name = $('#accountDisplayNameInput').value.trim();
  if (name.length > 80) return setFeedback('#accountProfileFeedback', 'نام نباید بیشتر از ۸۰ نویسه باشد.', 'error');
  button.disabled = true;
  try {
    const { error } = await supabase.from('profiles')
      .update({ display_name: name, updated_at: new Date().toISOString() })
      .eq('id', activeSession.user.id);
    if (error) throw error;
    setFeedback('#accountProfileFeedback', 'پروفایل ذخیره شد.', 'success');
    $('#accountDisplayName').textContent = name || activeSession.user.email;
    $('#accountAvatar').textContent = [...(name || 'M')][0]?.toUpperCase() || 'M';
  } catch (error) {
    setFeedback('#accountProfileFeedback', error.message || 'ذخیرهٔ پروفایل انجام نشد.', 'error');
  } finally {
    button.disabled = false;
  }
}

async function changeEmail(event) {
  event.preventDefault();
  if (!activeSession?.user) return;
  const nextEmail = $('#accountNewEmail').value.trim().toLowerCase();
  const button = $('#accountEmailSave');
  if (!nextEmail || !$('#accountNewEmail').checkValidity()) return setFeedback('#accountEmailFeedback', 'ایمیل معتبر وارد کن.', 'error');
  if (nextEmail === String(activeSession.user.email || '').toLowerCase()) return setFeedback('#accountEmailFeedback', 'این همان ایمیل فعلی است.', 'error');
  button.disabled = true;
  setFeedback('#accountEmailFeedback', 'در حال ثبت درخواست تغییر ایمیل…');
  try {
    const { error } = await supabase.auth.updateUser({ email: nextEmail }, { emailRedirectTo: MAZESTA_VERIFY_URL });
    if (error) throw error;
    setFeedback('#accountEmailFeedback', 'درخواست ثبت شد. ایمیل جدید را باز کن و پیوند تأیید را بزن؛ اگر تأیید دو مرحله‌ای فعال است، ایمیل فعلی را هم بررسی کن.', 'success');
    $('#accountNewEmail').value = '';
  } catch (error) {
    setFeedback('#accountEmailFeedback', error.message || 'تغییر ایمیل انجام نشد.', 'error');
  } finally {
    button.disabled = false;
  }
}

async function changePassword(event) {
  event.preventDefault();
  if (!activeSession?.user) return;
  const currentPassword = $('#accountCurrentPassword').value;
  const first = $('#accountNewPassword').value;
  const second = $('#accountNewPasswordAgain').value;
  const button = $('#accountPasswordSave');
  if (!currentPassword) return setFeedback('#accountPasswordFeedback', 'گذرواژهٔ فعلی را وارد کن.', 'error');
  if (first.length < 12) return setFeedback('#accountPasswordFeedback', 'گذرواژهٔ تازه باید حداقل ۱۲ نویسه داشته باشد.', 'error');
  if (first !== second) return setFeedback('#accountPasswordFeedback', 'دو گذرواژهٔ تازه یکسان نیستند.', 'error');
  if (first === currentPassword) return setFeedback('#accountPasswordFeedback', 'گذرواژهٔ تازه باید با گذرواژهٔ فعلی متفاوت باشد.', 'error');
  button.disabled = true;
  setFeedback('#accountPasswordFeedback', 'در حال بررسی گذرواژهٔ فعلی و ذخیرهٔ گذرواژهٔ تازه…');
  try {
    const { error } = await supabase.auth.updateUser({
      current_password: currentPassword,
      password: first
    });
    if (error) throw error;
    setFeedback('#accountPasswordFeedback', 'گذرواژه با موفقیت تغییر کرد.', 'success');
    $('#accountCurrentPassword').value = '';
    $('#accountNewPassword').value = '';
    $('#accountNewPasswordAgain').value = '';
  } catch (error) {
    const message = String(error?.message || '');
    const code = String(error?.code || '');
    if (/invalid.*password|incorrect.*password|current_password/i.test(message) || /invalid.*password/i.test(code)) {
      setFeedback('#accountPasswordFeedback', 'گذرواژهٔ فعلی درست نیست؛ آن را بررسی و دوباره وارد کن.', 'error');
    } else if (/recent|reauth|nonce/i.test(message) || /reauth/i.test(code)) {
      setFeedback('#accountPasswordFeedback', 'برای تغییر گذرواژه باید دوباره وارد حساب شوی. خارج شو، دوباره وارد شو و تلاش کن.', 'error');
    } else {
      setFeedback('#accountPasswordFeedback', message || 'تغییر گذرواژه انجام نشد؛ اتصال را بررسی کن.', 'error');
    }
  } finally {
    button.disabled = false;
  }
}

async function copyAccountEmail() {
  const email = String($('#accountCurrentEmail').value || activeSession?.user?.email || '').trim();
  if (!email) return setFeedback('#accountSecurityFeedback', 'ایمیل حساب در دسترس نیست؛ صفحه را تازه‌سازی کن.', 'error');
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(email);
    } else {
      const field = document.createElement('textarea');
      field.value = email;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('clipboard_unavailable');
    }
    setFeedback('#accountSecurityFeedback', 'ایمیل حساب کپی شد.', 'success');
  } catch {
    setFeedback('#accountSecurityFeedback', 'کپی خودکار انجام نشد؛ ایمیل را از کادر بالا انتخاب و کپی کن.', 'error');
  }
}

async function sendPasswordRecovery() {
  const email = String(activeSession?.user?.email || '').trim();
  const button = $('#accountPasswordRecovery');
  if (!email) return setFeedback('#accountSecurityFeedback', 'ایمیل حساب پیدا نشد؛ دوباره وارد شو.', 'error');
  button.disabled = true;
  setFeedback('#accountSecurityFeedback', 'در حال ارسال لینک امن بازیابی…');
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: MAZESTA_VERIFY_URL
    });
    if (error) throw error;
    setFeedback('#accountSecurityFeedback', 'لینک بازیابی به ایمیل فعلی حساب ارسال شد. پوشهٔ Spam را هم بررسی کن.', 'success');
  } catch (error) {
    setFeedback('#accountSecurityFeedback', error.message || 'ارسال لینک بازیابی انجام نشد؛ اتصال ایمیل را بررسی کن.', 'error');
  } finally {
    button.disabled = false;
  }
}

async function signOut() {
  const button = $('#accountSignOut');
  button.disabled = true;
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    activeSession = null;
    showSignedOut();
    $('#accountPageNotice').textContent = 'از حساب خارج شدی. برای ورود دوباره به صفحهٔ اصلی برگرد.';
  } catch (error) {
    $('#accountPageNotice').textContent = 'خروج انجام نشد: ' + (error.message || 'خطای ارتباط');
  } finally {
    button.disabled = false;
  }
}

async function init() {
  $('#accountRefresh').addEventListener('click', refreshAccount);
  $('#accountSignOut').addEventListener('click', signOut);
  $('#accountProfileForm').addEventListener('submit', saveProfile);
  $('#accountEmailForm').addEventListener('submit', changeEmail);
  $('#accountPasswordForm').addEventListener('submit', changePassword);
  $('#accountCopyEmail').addEventListener('click', copyAccountEmail);
  $('#accountPasswordRecovery').addEventListener('click', sendPasswordRecovery);
  supabase.auth.onAuthStateChange((event, session) => {
    activeSession = session;
    if (event === 'SIGNED_OUT') {
      showSignedOut();
      $('#accountPageNotice').textContent = 'از حساب خارج شدی.';
    } else if (session?.user && ['INITIAL_SESSION', 'SIGNED_IN', 'TOKEN_REFRESHED', 'USER_UPDATED'].includes(event)) {
      // Let Supabase finish its auth-state callback before starting another Auth/API request.
      window.setTimeout(() => refreshAccount().catch((error) => console.error('Account page refresh:', error)), 0);
    }
  });
  await refreshAccount();
}

init().catch((error) => {
  console.error('MAZESTA account page initialization:', error);
  $('#accountPageNotice').textContent = 'راه‌اندازی صفحهٔ حساب ناموفق بود. صفحه را تازه‌سازی کن.';
});
