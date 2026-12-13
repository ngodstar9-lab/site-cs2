import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';
import { TurnstileGate } from './turnstile.js';

const $ = (selector) => document.querySelector(selector);
let currentAdmin = null;
let productMap = new Map();
let allRequests = [];
let resetCooldownUntil = Number(sessionStorage.getItem('mazesta-admin-reset-cooldown') || 0);
let resetCooldownTicker = 0;
const adminCaptcha = new TurnstileGate({
  container: $('#adminTurnstile'),
  status: $('#adminCaptchaStatus')
});

const statusLabels = {
  new: 'در انتظار بررسی',
  reviewing: 'در حال بررسی',
  offer_sent: 'پیشنهاد ارسال شد',
  accepted_by_customer: 'پیشنهاد پذیرفته شد',
  rejected: 'رد شده',
  completed: 'تکمیل شد',
  cancelled: 'لغو شده'
};

function setNotice(element, message, type = '') {
  element.textContent = message;
  element.className = `admin-notice ${type}`.trim();
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function purchaseTypeLabel(row) {
  if (row.purchase_type === 'one_time') return 'خرید یک‌باره';
  return row.billing_interval === 'year' ? 'اشتراک سالانه' : 'اشتراک ماهانه';
}

function showLogin() {
  $('#adminLoginPanel').classList.remove('hidden');
  $('#adminDeniedPanel').classList.add('hidden');
  $('#adminDashboard').classList.add('hidden');
  $('#adminSignOut').classList.add('hidden');
}

function showDenied(message) {
  $('#adminLoginPanel').classList.add('hidden');
  $('#adminDashboard').classList.add('hidden');
  $('#adminDeniedPanel').classList.remove('hidden');
  $('#adminSignOut').classList.remove('hidden');
  $('#adminDeniedMessage').textContent = message;
}

function showDashboard(user) {
  $('#adminLoginPanel').classList.add('hidden');
  $('#adminDeniedPanel').classList.add('hidden');
  $('#adminDashboard').classList.remove('hidden');
  $('#adminSignOut').classList.remove('hidden');
  $('#adminWelcome').textContent = user?.email ? `واردشده با ${user.email} · مدیریت امن درخواست‌ها` : 'مدیریت درخواست‌ها، پاسخ‌ها و پیشنهادهای قیمت.';
  const emailLabel = $('#adminCurrentEmail');
  if (emailLabel) emailLabel.textContent = user?.email || '—';
  const displayName = $('#adminDisplayName');
  if (displayName && !displayName.dataset.edited) displayName.value = user?.user_metadata?.display_name || '';
}

function updateResetCooldownButton() {
  const button = $('#adminForgotPassword');
  if (!button) return;
  const remaining = Math.max(0, resetCooldownUntil - Date.now());
  if (!remaining) {
    button.disabled = false;
    button.textContent = 'فراموشی گذرواژه';
    sessionStorage.removeItem('mazesta-admin-reset-cooldown');
    if (resetCooldownTicker) window.clearInterval(resetCooldownTicker);
    resetCooldownTicker = 0;
    return;
  }
  button.disabled = true;
  button.textContent = `ارسال دوباره پس از ${Math.ceil(remaining / 1000)} ثانیه`;
}

function startResetCooldown(durationMs) {
  resetCooldownUntil = Date.now() + durationMs;
  sessionStorage.setItem('mazesta-admin-reset-cooldown', String(resetCooldownUntil));
  updateResetCooldownButton();
  if (resetCooldownTicker) window.clearInterval(resetCooldownTicker);
  resetCooldownTicker = window.setInterval(updateResetCooldownButton, 1000);
}

async function verifyAdmin(session) {
  const user = session?.user;
  if (!user) {
    currentAdmin = null;
    showLogin();
    return false;
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (error || data?.role !== 'admin') {
    currentAdmin = null;
    showDenied(error ? `بررسی نقش مدیر ناموفق بود: ${error.message}` : 'این حساب نقش مدیر ندارد. با حساب مدیر وارد شو.');
    return false;
  }
  currentAdmin = user;
  showDashboard(user);
  await loadRequests();
  return true;
}

async function handleLogin(event) {
  event.preventDefault();
  const button = $('#adminLoginButton');
  const notice = $('#adminLoginNotice');
  button.disabled = true;
  setNotice(notice, 'در حال ورود و بررسی دسترسی…');
  const email = $('#adminEmail').value.trim().toLowerCase();
  const password = $('#adminPassword').value;
  try {
    const captchaToken = adminCaptcha.getToken();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: captchaToken ? { captchaToken } : undefined
    });
    if (error) throw error;
    const ok = await verifyAdmin(data.session);
    if (!ok) return;
    setNotice(notice, 'ورود مدیر موفق بود.', 'success');
  } catch (error) {
    if (error?.code === 'invalid_credentials' || error?.code === 'invalid_grant' || /invalid login credentials/i.test(String(error?.message || ''))) {
      setNotice(notice, 'ایمیل یا گذرواژه با حساب مطابقت ندارد. گذرواژه در فرم نگه داشته شده؛ برای تعیین گذرواژهٔ تازه «فراموشی گذرواژه» را بزن.', 'error');
    } else if (error?.code === 'email_not_confirmed') {
      setNotice(notice, 'ایمیل حسابت هنوز تأیید نشده است. ابتدا لینک تأیید ایمیل را باز کن.', 'error');
    } else {
      setNotice(notice, error.message || 'ورود انجام نشد.', 'error');
    }
  } finally {
    $('#adminPassword').value = password;
    button.disabled = false;
    adminCaptcha.reset();
    adminCaptcha.mount().catch((error) => console.error('Admin Turnstile refresh failed:', error));
  }
}

async function handlePasswordReset() {
  const emailInput = $('#adminEmail');
  const email = emailInput.value.trim().toLowerCase();
  const button = $('#adminForgotPassword');
  const notice = $('#adminLoginNotice');
  if (button.disabled || Date.now() < resetCooldownUntil) {
    updateResetCooldownButton();
    return;
  }
  if (!email || !emailInput.checkValidity()) {
    setNotice(notice, 'ابتدا ایمیل معتبر حساب مدیریتی را وارد کن؛ نیازی به واردکردن گذرواژه نیست.', 'error');
    emailInput.focus();
    return;
  }

  button.disabled = true;
  setNotice(notice, 'در حال ارسال درخواست بازیابی…');
  let cooldownStarted = false;
  try {
    const captchaToken = adminCaptcha.getToken();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: MAZESTA_VERIFY_URL,
      ...(captchaToken ? { captchaToken } : {})
    });
    if (error) throw error;

    startResetCooldown(60 * 1000);
    cooldownStarted = true;
    setNotice(notice, 'درخواست بازیابی ارسال شد. ایمیل قبلی را باز کن؛ در صفحهٔ بازشده «تأیید و ادامه» را بزن و گذرواژهٔ تازه را انتخاب کن. ایمیل‌های تکراری پشت‌سرهم نفرست.', 'success');
  } catch (error) {
    if (error?.code === 'over_email_send_rate_limit') {
      startResetCooldown(15 * 60 * 1000);
      cooldownStarted = true;
      setNotice(notice, 'Supabase ارسال ایمیل تازه را به‌دلیل درخواست‌های متعدد موقتاً محدود کرده است. ایمیل قبلی و پوشهٔ Spam را بررسی کن؛ درخواست تازه را پشت‌سرهم نفرست.', 'error');
    } else if (error?.code === 'captcha_failed' || error?.code === 'captcha_required') {
      setNotice(notice, 'بررسی ضدربات تأیید نشد. آزمون Cloudflare را کامل کن و دوباره تلاش کن.', 'error');
    } else if (error?.code === 'redirect_url_not_allowed' || /redirect url/i.test(String(error?.message || ''))) {
      setNotice(notice, 'آدرس verify.html در Supabase → Authentication → URL Configuration → Redirect URLs ثبت نشده است.', 'error');
    } else {
      setNotice(notice, error.message || 'ارسال لینک بازیابی انجام نشد.', 'error');
    }
  } finally {
    if (!cooldownStarted) button.disabled = false;
    adminCaptcha.reset();
    adminCaptcha.mount().catch((error) => console.error('Admin Turnstile refresh failed:', error));
    updateResetCooldownButton();
  }
}

async function handleAdminEmailUpdate(event) {
  event.preventDefault();
  const nextEmail = $('#adminNewEmail').value.trim().toLowerCase();
  const button = $('#adminEmailUpdateButton');
  const notice = $('#adminSettingsNotice');
  if (!currentAdmin) return setNotice(notice, 'ابتدا با حساب مدیر وارد شو.', 'error');
  if (!nextEmail || !$('#adminNewEmail').checkValidity()) return setNotice(notice, 'یک ایمیل معتبر وارد کن.', 'error');
  if (nextEmail === String(currentAdmin.email || '').toLowerCase()) return setNotice(notice, 'این همان ایمیل فعلی حساب است.', 'error');

  button.disabled = true;
  setNotice(notice, 'در حال ثبت درخواست تغییر ایمیل…');
  try {
    const { error } = await supabase.auth.updateUser(
      { email: nextEmail },
      { emailRedirectTo: MAZESTA_VERIFY_URL }
    );
    if (error) throw error;
    setNotice(notice, 'درخواست تغییر ایمیل ثبت شد. صندوق ایمیل جدید را بررسی و پیوند تأیید را باز کن؛ در صورت فعال بودن تأیید دو مرحله‌ای ایمیل، صندوق ایمیل فعلی را هم بررسی کن.', 'success');
    $('#adminNewEmail').value = '';
  } catch (error) {
    setNotice(notice, error.message || 'تغییر ایمیل انجام نشد. شاید لازم باشد دوباره وارد شوی.', 'error');
  } finally {
    button.disabled = false;
  }
}

async function handleAdminPasswordChange(event) {
  event.preventDefault();
  const first = $('#adminNewPassword').value;
  const second = $('#adminNewPasswordAgain').value;
  const button = $('#adminPasswordUpdateButton');
  const notice = $('#adminSettingsNotice');
  if (!currentAdmin) return setNotice(notice, 'ابتدا با حساب مدیر وارد شو.', 'error');
  if (first.length < 12) return setNotice(notice, 'گذرواژه باید حداقل ۱۲ نویسه داشته باشد.', 'error');
  if (first !== second) return setNotice(notice, 'تکرار گذرواژه با گذرواژهٔ تازه یکسان نیست.', 'error');

  button.disabled = true;
  setNotice(notice, 'در حال تغییر گذرواژه…');
  try {
    const { error } = await supabase.auth.updateUser({ password: first });
    if (error) throw error;
    setNotice(notice, 'گذرواژهٔ حساب مدیر با موفقیت تغییر کرد.', 'success');
    $('#adminNewPassword').value = '';
    $('#adminNewPasswordAgain').value = '';
  } catch (error) {
    const message = String(error?.message || '');
    setNotice(notice, /recent|reauth|nonce/i.test(message)
      ? 'برای امنیت، نشست ورودت قدیمی شده است. از حساب خارج شو، دوباره با گذرواژهٔ فعلی وارد شو و سپس گذرواژهٔ تازه را ثبت کن.'
      : (message || 'تغییر گذرواژه انجام نشد.'), 'error');
  } finally {
    button.disabled = false;
  }
}

async function handleAdminDisplayNameSave(event) {
  event.preventDefault();
  const name = $('#adminDisplayName').value.trim();
  const button = $('#adminDisplayNameButton');
  const notice = $('#adminSettingsNotice');
  if (!currentAdmin) return setNotice(notice, 'ابتدا با حساب مدیر وارد شو.', 'error');
  if (name.length > 80) return setNotice(notice, 'نام نمایشی نباید بیشتر از ۸۰ نویسه باشد.', 'error');

  button.disabled = true;
  try {
    const { error } = await supabase.from('profiles')
      .update({ display_name: name, updated_at: new Date().toISOString() })
      .eq('id', currentAdmin.id);
    if (error) throw error;
    setNotice(notice, 'نام نمایشی ذخیره شد.', 'success');
  } catch (error) {
    setNotice(notice, error.message || 'ذخیرهٔ نام نمایشی انجام نشد.', 'error');
  } finally {
    button.disabled = false;
  }
}

function filteredRequests() {
  const filter = $('#statusFilter').value;
  const query = ($('#requestSearch')?.value || '').trim().toLocaleLowerCase('fa-IR');
  return allRequests.filter((row) => {
    if (filter !== 'all' && row.status !== filter) return false;
    if (!query) return true;
    const productName = productMap.get(row.product_code)?.name_fa || '';
    const haystack = [
      row.customer_email, row.product_code, productName,
      row.customer_note, row.admin_response, row.id
    ].join(' ').toLocaleLowerCase('fa-IR');
    return haystack.includes(query);
  });
}

function exportRequestsCsv() {
  const rows = filteredRequests();
  if (!rows.length) {
    setNotice($('#adminDashboardNotice'), 'درخواستی برای خروجی با فیلتر فعلی پیدا نشد.', 'error');
    return;
  }
  const headers = ['شناسه', 'ایمیل مشتری', 'کد پلن', 'نوع درخواست', 'وضعیت', 'مبلغ پیشنهادی (تومان)', 'توضیحات مشتری', 'پاسخ مدیریت', 'تاریخ ثبت'];
  const fields = ['id', 'customer_email', 'product_code', 'purchase_type', 'status', 'quoted_amount_toman', 'customer_note', 'admin_response', 'created_at'];
  const cell = (value) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
  };
  const csv = '\ufeff' + [headers, ...rows.map((row) => fields.map((field) => row[field]))]
    .map((line) => line.map(cell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mazesta-requests-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setNotice($('#adminDashboardNotice'), 'خروجی CSV فیلترشده آماده شد.', 'success');
}

async function signOut() {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    currentAdmin = null;
    showLogin();
    setNotice($('#adminLoginNotice'), 'از حساب خارج شدی.', 'success');
  } catch (error) {
    setNotice($('#adminLoginNotice'), `خروج انجام نشد: ${error.message || 'خطای ارتباط'}`, 'error');
  }
}

function updateStats(rows) {
  $('#statTotal').textContent = new Intl.NumberFormat('fa-IR').format(rows.length);
  $('#statNew').textContent = new Intl.NumberFormat('fa-IR').format(rows.filter((r) => r.status === 'new').length);
  $('#statReviewing').textContent = new Intl.NumberFormat('fa-IR').format(rows.filter((r) => r.status === 'reviewing').length);
  $('#statAccepted').textContent = new Intl.NumberFormat('fa-IR').format(rows.filter((r) => r.status === 'accepted_by_customer').length);
}

function makeField(labelText, control) {
  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  const label = document.createElement('label');
  label.textContent = labelText;
  wrapper.append(label, control);
  return wrapper;
}

function renderRequest(row) {
  const card = document.createElement('article');
  card.className = 'request-card';

  const header = document.createElement('div');
  header.className = 'request-card-head';
  const titleBox = document.createElement('div');
  const title = document.createElement('h3');
  const product = productMap.get(row.product_code);
  title.textContent = product?.name_fa || row.product_code.toUpperCase();
  const meta = document.createElement('div');
  meta.className = 'request-card-meta';
  meta.textContent = `${row.customer_email || 'ایمیل ثبت نشده'} · ${purchaseTypeLabel(row)} · ${formatDate(row.created_at)}`;
  titleBox.append(title, meta);
  const badge = document.createElement('span');
  badge.className = 'request-status';
  badge.textContent = statusLabels[row.status] || row.status;
  header.append(titleBox, badge);
  card.append(header);

  if (row.customer_note) {
    const note = document.createElement('p');
    note.className = 'request-card-note';
    note.textContent = row.customer_note;
    card.append(note);
  }

  const status = document.createElement('select');
  status.setAttribute('aria-label', 'وضعیت درخواست');
  Object.entries(statusLabels).forEach(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    status.append(option);
  });
  status.value = row.status;

  const response = document.createElement('textarea');
  response.rows = 3;
  response.maxLength = 1200;
  response.setAttribute('aria-label', 'پاسخ قابل مشاهده برای مشتری');
  response.placeholder = 'پاسخ یا توضیحی که مشتری در حسابش می‌بیند…';
  response.value = row.admin_response || '';

  const quote = document.createElement('input');
  quote.type = 'number';
  quote.min = '0';
  quote.step = '1000';
  quote.inputMode = 'numeric';
  quote.setAttribute('aria-label', 'مبلغ پیشنهادی به تومان');
  quote.placeholder = 'مثلاً 250000';
  quote.value = row.quoted_amount_toman ?? '';

  const editGrid = document.createElement('div');
  editGrid.className = 'request-edit-grid';
  editGrid.append(
    makeField('وضعیت', status),
    makeField('پاسخ برای مشتری', response),
    makeField('مبلغ پیشنهادی (تومان)', quote)
  );
  card.append(editGrid);

  const footer = document.createElement('div');
  footer.className = 'request-footer';
  const id = document.createElement('small');
  id.className = 'request-card-meta';
  id.textContent = `شناسه درخواست: ${row.id.slice(0, 8)} · آخرین تغییر: ${formatDate(row.updated_at)}`;
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn btn-primary btn-small';
  save.textContent = 'ذخیره وضعیت و پاسخ';
  save.addEventListener('click', () => saveRequest(row.id, status, response, quote, save));
  footer.append(id, save);
  card.append(footer);

  return card;
}

function renderRequests() {
  const list = $('#requestsList');
  list.replaceChildren();
  const rows = filteredRequests();
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'درخواستی با این فیلتر پیدا نشد.';
    list.append(empty);
    return;
  }
  rows.forEach((row) => list.append(renderRequest(row)));
}

async function loadRequests() {
  if (!currentAdmin) return;
  const list = $('#requestsList');
  list.innerHTML = '<div class="empty-state">در حال دریافت درخواست‌ها…</div>';
  setNotice($('#adminDashboardNotice'), '');
  try {
    const [requestsResult, productsResult] = await Promise.all([
      supabase.from('purchase_requests')
        .select('id,user_id,customer_email,product_code,purchase_type,billing_interval,customer_note,status,admin_response,quoted_amount_toman,created_at,updated_at,responded_at')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase.from('store_products').select('code,name_fa')
    ]);
    if (productsResult.error) {
      setNotice($('#adminDashboardNotice'), `دریافت نام پلن‌ها ناموفق بود: ${productsResult.error.message}`, 'error');
    } else {
      productMap = new Map((productsResult.data || []).map((p) => [p.code, p]));
    }
    if (requestsResult.error) throw requestsResult.error;
    allRequests = requestsResult.data || [];
    updateStats(allRequests);
    renderRequests();
  } catch (error) {
    list.replaceChildren();
    setNotice($('#adminDashboardNotice'), `دریافت درخواست‌ها ناموفق بود: ${error.message || 'خطای ارتباط'}`, 'error');
  }
}

async function saveRequest(id, statusControl, responseControl, quoteControl, button) {
  const status = statusControl.value;
  const adminResponse = responseControl.value.trim();
  const quoteText = quoteControl.value.trim();
  const quoteAmount = quoteText === '' ? null : Number(quoteText);

  if (quoteAmount !== null && (!Number.isSafeInteger(quoteAmount) || quoteAmount < 0)) {
    return setNotice($('#adminDashboardNotice'), 'مبلغ پیشنهادی باید یک عدد صحیح و غیرمنفی باشد.', 'error');
  }
  if (status === 'offer_sent' && (!quoteAmount || quoteAmount < 1 || !adminResponse)) {
    return setNotice($('#adminDashboardNotice'), 'برای ارسال پیشنهاد، مبلغ و پاسخ برای مشتری را وارد کن.', 'error');
  }

  button.disabled = true;
  const updateData = {
    status,
    admin_response: adminResponse,
    quoted_amount_toman: quoteAmount,
    responded_at: ['offer_sent', 'rejected', 'completed'].includes(status) ? new Date().toISOString() : null
  };
  try {
    const { error } = await supabase.from('purchase_requests').update(updateData).eq('id', id);
    if (error) throw error;
    setNotice($('#adminDashboardNotice'), 'درخواست با موفقیت به‌روزرسانی شد.', 'success');
    await loadRequests();
  } catch (error) {
    setNotice($('#adminDashboardNotice'), `ذخیره انجام نشد: ${error.message || 'خطای ارتباط'}`, 'error');
  } finally {
    button.disabled = false;
  }
}

async function init() {
  $('#adminLoginForm').addEventListener('submit', handleLogin);
  $('#adminForgotPassword').addEventListener('click', handlePasswordReset);
  $('#adminSignOut').addEventListener('click', signOut);
  $('#deniedSignOut').addEventListener('click', signOut);
  $('#refreshRequests').addEventListener('click', loadRequests);
  $('#statusFilter').addEventListener('change', renderRequests);
  $('#requestSearch').addEventListener('input', renderRequests);
  $('#exportRequests').addEventListener('click', exportRequestsCsv);
  $('#adminEmailUpdateForm').addEventListener('submit', handleAdminEmailUpdate);
  $('#adminPasswordUpdateForm').addEventListener('submit', handleAdminPasswordChange);
  $('#adminDisplayNameForm').addEventListener('submit', handleAdminDisplayNameSave);
  updateResetCooldownButton();

  adminCaptcha.mount().catch((error) => {
    console.error('Admin Turnstile initialization failed:', error);
    setNotice($('#adminLoginNotice'), 'آزمون ضدربات بارگذاری نشد؛ اتصال اینترنت را بررسی کن.', 'error');
  });

  // Keep the protected dashboard in sync when another tab signs out or changes account.
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      currentAdmin = null;
      showLogin();
      setNotice($('#adminLoginNotice'), 'نشست ورود پایان یافت. دوباره وارد شو.');
    } else if (event === 'SIGNED_IN' && session?.user) {
      queueMicrotask(() => {
        verifyAdmin(session).catch((error) => {
          console.error('Admin session revalidation failed:', error);
          currentAdmin = null;
          showLogin();
          setNotice($('#adminLoginNotice'), 'بررسی دوبارهٔ دسترسی مدیر انجام نشد. صفحه را تازه‌سازی کن.', 'error');
        });
      });
    } else if (event === 'USER_UPDATED' && session?.user) {
      currentAdmin = session.user;
      showDashboard(session.user);
      setNotice($('#adminSettingsNotice'), 'اطلاعات حساب به‌روزرسانی شد.', 'success');
    }
  });

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    showLogin();
    setNotice($('#adminLoginNotice'), `بازیابی نشست ناموفق بود: ${error.message}`, 'error');
    return;
  }
  await verifyAdmin(data.session);
}

init().catch((error) => {
  console.error('MAZESTA admin initialization:', error);
  setNotice($('#adminLoginNotice'), 'راه‌اندازی پنل ناموفق بود. اتصال را بررسی کن.', 'error');
});
