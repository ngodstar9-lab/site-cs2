import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';
import { TurnstileGate } from './turnstile.js';

const $ = (selector) => document.querySelector(selector);
let currentAdmin = null;
const DELIVERY_PACKAGE_BUCKET = 'mazesta-deliveries';
const DELIVERY_PACKAGE_PATH = 'releases/MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip';
const DELIVERY_PACKAGE_NAME = 'MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip';
const DELIVERY_PACKAGE_MAX_BYTES = 20 * 1024 * 1024;
let currentDeliveryPackageUrl = '';
let currentDeliveryGuideBaseBody = '';
let productMap = new Map();
let allRequests = [];
let selectedSubscriptionUser = null;
let resetCooldownUntil = Number(localStorage.getItem('mazesta-admin-reset-cooldown') || 0);
let resetCooldownTicker = 0;
let adminCaptcha = null;
const SUBSCRIPTION_PLAN_LABELS_FA = {plus:'Plus · مرکز یادگیری',pro:'Pro · مرکز + ASTRAL، بدون برنامه‌ریزی هوشمند',max:'Max · همه قابلیت‌ها و ابزارها'};
function subscriptionPlanLabel(code){return SUBSCRIPTION_PLAN_LABELS_FA[String(code||'').toLowerCase()]||String(code||'—').toUpperCase();}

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
    localStorage.removeItem('mazesta-admin-reset-cooldown');
    if (resetCooldownTicker) window.clearInterval(resetCooldownTicker);
    resetCooldownTicker = 0;
    return;
  }
  button.disabled = true;
  button.textContent = `ارسال دوباره پس از ${Math.ceil(remaining / 1000)} ثانیه`;
}

function startResetCooldown(durationMs) {
  resetCooldownUntil = Date.now() + durationMs;
  localStorage.setItem('mazesta-admin-reset-cooldown', String(resetCooldownUntil));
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
  await Promise.all([loadRequests(), loadSubscriptions()]);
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


let activeAdminChat = null;
function appendAdminChatText(parent,tag,className,value) {
  const node=document.createElement(tag); if(className) node.className=className;
  node.textContent=value==null?'':String(value); parent.append(node); return node;
}
function setAdminChatEmpty(container,message) {
  container.replaceChildren(); const empty=document.createElement('div'); empty.className='empty-state'; empty.textContent=message; container.append(empty);
}
function closeAdminRequestChat() {
  if(!activeAdminChat) return;
  if(activeAdminChat.interval) window.clearInterval(activeAdminChat.interval);
  if(activeAdminChat.channel) supabase.removeChannel(activeAdminChat.channel).catch((error)=>console.warn('Admin chat unsubscribe:',error));
  if(activeAdminChat.panel) activeAdminChat.panel.classList.add('hidden');
  if(activeAdminChat.button) activeAdminChat.button.textContent='گفت‌وگوی خصوصی';
  activeAdminChat=null;
}
function normalizePaymentDigits(value) {
  const persian='۰۱۲۳۴۵۶۷۸۹', arabic='٠١٢٣٤٥٦٧٨٩';
  return String(value??'').replace(/[۰-۹]/g,d=>String(persian.indexOf(d))).replace(/[٠-٩]/g,d=>String(arabic.indexOf(d))).replace(/[\s-]/g,'');
}
function formatTomanChat(value){return new Intl.NumberFormat('fa-IR').format(Number(value||0))+' تومان';}
function copyAdminChatValue(value,feedback) {
  const text=String(value??'');
  const fallback=()=>{const f=document.createElement('textarea');f.value=text;f.setAttribute('readonly','');f.style.position='fixed';f.style.opacity='0';document.body.append(f);f.select();const ok=document.execCommand('copy');f.remove();if(!ok)throw new Error('clipboard_unavailable');};
  const op=navigator.clipboard?.writeText&&window.isSecureContext?navigator.clipboard.writeText(text):Promise.resolve().then(fallback);
  op.then(()=>{if(feedback)feedback.textContent='کپی شد.';}).catch(()=>{if(feedback)feedback.textContent='کپی خودکار انجام نشد؛ شماره را دستی انتخاب کن.';});
}
function appendAdminChatMessage(message,timeline) {
  const bubble=document.createElement('article');bubble.className='private-chat-message '+(message.sender_role==='admin'?'from-admin':'from-customer');
  const head=document.createElement('div');head.className='private-chat-message-head';
  appendAdminChatText(head,'strong','',message.sender_role==='admin'?'مدیریت':'مشتری');
  const time=document.createElement('time');time.dateTime=message.created_at||'';time.textContent=formatDate(message.created_at);head.append(time);bubble.append(head);
  appendAdminChatText(bubble,'p','private-chat-message-body',message.body||'');
  if(message.message_type==='payment_details'){
    const payment=document.createElement('div');payment.className='private-chat-payment';
    appendAdminChatText(payment,'strong','','مبلغ: '+formatTomanChat(message.quoted_amount_toman));
    appendAdminChatText(payment,'p','','صاحب حساب: '+(message.card_holder||'—'));
    appendAdminChatText(payment,'span','','شماره کارت مقصد');
    const card=document.createElement('code');card.dir='ltr';card.textContent=String(message.card_number||'').replace(/(\d{4})(?=\d)/g,'$1 ');payment.append(card);
    const copy=document.createElement('button');copy.type='button';copy.className='btn btn-ghost btn-small';copy.textContent='کپی شماره کارت';
    const notice=document.createElement('small');copy.addEventListener('click',()=>copyAdminChatValue(message.card_number,notice));payment.append(copy,notice);bubble.append(payment);
  } else if(message.message_type==='payment_reported'){
    bubble.classList.add('payment-reported');appendAdminChatText(bubble,'small','','مشتری اعلام کرده واریز را انجام داده؛ فقط پس از بررسی تراکنش در حساب بانکی تأیید کن.');
  }
  timeline.append(bubble);
}
async function loadAdminChatMessages(row,chat) {
  const results=await Promise.all([
    supabase.from('purchase_request_messages').select('id,request_id,sender_id,sender_role,message_type,body,quoted_amount_toman,card_holder,card_number,created_at').eq('request_id',row.id).order('created_at',{ascending:true}).limit(150),
    supabase.from('purchase_requests').select('status,quoted_amount_toman,updated_at').eq('id',row.id).maybeSingle()
  ]);
  if(results[0].error)throw results[0].error;if(results[1].error)throw results[1].error;
  if(results[1].data){row.status=results[1].data.status;row.quoted_amount_toman=results[1].data.quoted_amount_toman;chat.badge.textContent=statusLabels[row.status]||row.status;chat.statusControl.value=row.status;}
  const messages=Array.isArray(results[0].data)?results[0].data:[];
  chat.timeline.replaceChildren();if(!messages.length)setAdminChatEmpty(chat.timeline,'هنوز پیامی در این گفتگو ثبت نشده است.');else messages.forEach(m=>appendAdminChatMessage(m,chat.timeline));
  const hasReport=messages.some(m=>m.message_type==='payment_reported'&&m.sender_id===row.user_id);
  chat.activateButton.disabled=!(hasReport&&row.status==='accepted_by_customer');
  if(row.status==='completed')chat.feedback.textContent='این درخواست تکمیل شده و اشتراک پس از تأیید مدیریت فعال شده است.';
  else if(row.status!=='accepted_by_customer')chat.feedback.textContent='مشتری باید ابتدا پیشنهاد را بپذیرد؛ بعد از اعلام واریز، مدیریت می‌تواند تراکنش را بررسی کند.';
  else if(!hasReport)chat.feedback.textContent='در انتظار اعلام واریز مشتری پس از پذیرش پیشنهاد.';
  else chat.feedback.textContent='مشتری اعلام واریز کرده است؛ فقط پس از بررسی واقعی تراکنش، فعال‌سازی را تأیید کن.';
  chat.timeline.scrollTop=chat.timeline.scrollHeight;return messages;
}
async function sendAdminChatText(row,chat) {
  const body=chat.textInput.value.trim();if(!body||chat.sendText.disabled||!currentAdmin?.id)return;
  chat.sendText.disabled=true;chat.feedback.textContent='در حال ارسال پیام…';
  try{const r=await supabase.from('purchase_request_messages').insert({request_id:row.id,sender_id:currentAdmin.id,sender_role:'admin',message_type:'text',body});if(r.error)throw r.error;chat.textInput.value='';await loadAdminChatMessages(row,chat);chat.feedback.textContent='پیام ارسال شد.';}
  catch(e){chat.feedback.textContent='ارسال پیام ناموفق بود: '+(e.message||'خطای ارتباط');}
  finally{chat.sendText.disabled=false;}
}
async function sendAdminPaymentDetails(row,chat) {
  const amount=Number(chat.amount.value),holder=chat.cardHolder.value.trim(),number=normalizePaymentDigits(chat.cardNumber.value),body=chat.paymentNote.value.trim()||'مبلغ نهایی و اطلاعات واریز:';
  if(!Number.isSafeInteger(amount)||amount<1)return chat.feedback.textContent='مبلغ باید عدد صحیح و مثبت و برحسب تومان باشد.';
  if(holder.length<3||holder.length>120)return chat.feedback.textContent='نام صاحب کارت را کامل وارد کن.';
  if(!/^[0-9]{16}$/.test(number))return chat.feedback.textContent='شماره کارت باید دقیقاً ۱۶ رقم باشد.';
  if(body.length>2000)return chat.feedback.textContent='توضیح پرداخت نباید بیشتر از ۲۰۰۰ نویسه باشد.';
  chat.sendPayment.disabled=true;chat.feedback.textContent='در حال ارسال امن مبلغ و اطلاعات واریز…';
  try{
    const r=await supabase.functions.invoke('admin-purchase-requests',{body:{action:'send_payment_details',request_id:row.id,amount_toman:amount,card_holder:holder,card_number:number,body}});
    if(r.error)throw r.error;if(r.data?.error||!r.data?.ok)throw new Error(r.data?.error||'ارسال اطلاعات واریز تأیید نشد.');
    row.status='offer_sent';row.quoted_amount_toman=amount;chat.badge.textContent=statusLabels.offer_sent;chat.statusControl.value='offer_sent';chat.paymentNote.value='';chat.cardNumber.value='';
    chat.feedback.textContent='مبلغ و شماره کارت فقط در گفت‌وگوی خصوصی همین مشتری ارسال شد.';await loadAdminChatMessages(row,chat);
  }catch(e){chat.feedback.textContent='ارسال اطلاعات واریز انجام نشد: '+(e.message||'خطای ارتباط');}
  finally{chat.sendPayment.disabled=false;}
}
async function completeAdminPurchasePayment(row,chat) {
  if(row.status!=='accepted_by_customer'){chat.feedback.textContent='ابتدا منتظر پذیرش پیشنهاد توسط مشتری بمان.';return;}
  const days=Number(chat.activateDays.value);if(!Number.isInteger(days)||days<1||days>366){chat.feedback.textContent='مدت اشتراک باید بین ۱ تا ۳۶۶ روز باشد.';return;}
  if(!window.confirm('فقط پس از مشاهده و تأیید واقعی واریز در حساب بانکی، اشتراک این مشتری فعال شود؟'))return;
  chat.activateButton.disabled=true;chat.feedback.textContent='در حال تأیید پرداخت و فعال‌سازی اشتراک…';
  try{
    const r=await supabase.functions.invoke('admin-purchase-requests',{body:{action:'complete_payment',request_id:row.id,days,admin_note:'پرداخت پس از بررسی بانکی مدیریت تأیید شد.'}});
    if(r.error)throw r.error;if(r.data?.error||!r.data?.ok)throw new Error(r.data?.error||'تأیید پرداخت ناموفق بود.');
    const expires=r.data.completion?.subscription?.expires_at;
    setNotice($('#adminDashboardNotice'),'پرداخت تأیید و اشتراک '+subscriptionPlanLabel(row.product_code)+' فعال شد. اعتبار تا: '+formatDate(expires),'success');
    row.status='completed';await loadRequests();
  }catch(e){chat.feedback.textContent='تأیید پرداخت و فعال‌سازی انجام نشد: '+(e.message||'خطای ارتباط');chat.activateButton.disabled=false;}
}
function createAdminRequestChat(row,badge,statusControl) {
  const panel=document.createElement('section');panel.className='private-chat-panel hidden';panel.setAttribute('aria-label','گفت‌وگوی خصوصی با مشتری');
  const heading=document.createElement('div');heading.className='private-chat-heading';
  appendAdminChatText(heading,'strong','','گفت‌وگو با '+(row.customer_email||'مشتری'));
  appendAdminChatText(heading,'small','','این گفتگو فقط برای مدیریت و صاحب همین درخواست قابل مشاهده است.');
  const timeline=document.createElement('div');timeline.className='private-chat-timeline';timeline.setAttribute('aria-live','polite');
  const textForm=document.createElement('form');textForm.className='private-chat-compose';
  const textInput=document.createElement('textarea');textInput.rows=2;textInput.maxLength=2000;textInput.required=true;textInput.placeholder='پاسخ، مذاکره یا توضیح برای مشتری…';
  const sendText=document.createElement('button');sendText.type='submit';sendText.className='btn btn-primary btn-small';sendText.textContent='ارسال پیام';textForm.append(textInput,sendText);
  const paymentTitle=document.createElement('h4');paymentTitle.className='private-chat-subheading';paymentTitle.textContent='ارسال مبلغ توافق‌شده و اطلاعات واریز';
  const paymentForm=document.createElement('form');paymentForm.className='private-chat-payment-form';
  const amount=document.createElement('input');amount.type='number';amount.min='1';amount.step='1';amount.inputMode='numeric';amount.required=true;amount.value=row.quoted_amount_toman??'';amount.placeholder='مبلغ نهایی به تومان';
  const cardHolder=document.createElement('input');cardHolder.type='text';cardHolder.maxLength=120;cardHolder.required=true;cardHolder.autocomplete='off';cardHolder.placeholder='نام صاحب کارت';
  const cardNumber=document.createElement('input');cardNumber.type='password';cardNumber.inputMode='numeric';cardNumber.maxLength=23;cardNumber.required=true;cardNumber.autocomplete='off';cardNumber.placeholder='شماره کارت ۱۶ رقمی';
  const paymentNote=document.createElement('textarea');paymentNote.rows=2;paymentNote.maxLength=2000;paymentNote.placeholder='توضیح اختیاری دربارهٔ پرداخت…';
  const sendPayment=document.createElement('button');sendPayment.type='submit';sendPayment.className='btn btn-ghost btn-small';sendPayment.textContent='ارسال مبلغ و شماره کارت به مشتری';
  paymentForm.append(makeField('مبلغ نهایی (تومان)',amount),makeField('نام صاحب کارت',cardHolder),makeField('شماره کارت مقصد (کادر ماسک‌شده)',cardNumber),makeField('توضیح (اختیاری)',paymentNote),sendPayment);
  const activationTitle=document.createElement('h4');activationTitle.className='private-chat-subheading';activationTitle.textContent='تأیید دستی پرداخت و فعال‌سازی';
  const activateRow=document.createElement('div');activateRow.className='private-chat-activate';
  const activateDays=document.createElement('input');activateDays.type='number';activateDays.min='1';activateDays.max='366';activateDays.step='1';activateDays.value=row.billing_interval==='year'?'365':'30';
  const activateButton=document.createElement('button');activateButton.type='button';activateButton.className='btn btn-primary btn-small';activateButton.textContent='تأیید پرداخت و فعال‌سازی پلن';activateButton.disabled=true;
  activateRow.append(makeField('مدت اشتراک (روز)',activateDays),activateButton);
  const safety=document.createElement('small');safety.className='private-chat-safety';safety.textContent='اعلام مشتری رسید بانکی نیست. فقط پس از بررسی تراکنش در حساب بانکی تأیید کن. CVV2، رمز، تاریخ انقضا و رمز پویا را درخواست یا ذخیره نکن.';
  const feedback=document.createElement('p');feedback.className='private-chat-feedback';feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
  const chat={panel,timeline,badge,statusControl,textInput,sendText,amount,cardHolder,cardNumber,paymentNote,sendPayment,activateDays,activateButton,feedback};
  textForm.addEventListener('submit',e=>{e.preventDefault();sendAdminChatText(row,chat);});
  paymentForm.addEventListener('submit',e=>{e.preventDefault();sendAdminPaymentDetails(row,chat);});
  activateButton.addEventListener('click',()=>completeAdminPurchasePayment(row,chat));
  const refresh=document.createElement('button');refresh.type='button';refresh.className='btn btn-ghost btn-small';refresh.textContent='تازه‌سازی گفتگو';
  refresh.addEventListener('click',()=>loadAdminChatMessages(row,chat).catch(e=>{feedback.textContent=e.message||'تازه‌سازی ناموفق بود.';}));
  panel.append(heading,timeline,refresh,textForm,paymentTitle,paymentForm,activationTitle,activateRow,safety,feedback);
  return chat;
}
function toggleAdminRequestChat(row,chat,button) {
  if(activeAdminChat?.requestId===row.id){closeAdminRequestChat();chat.panel.classList.add('hidden');button.textContent='گفت‌وگوی خصوصی';return;}
  closeAdminRequestChat();chat.panel.classList.remove('hidden');button.textContent='بستن گفتگو';
  activeAdminChat={requestId:row.id,channel:null,interval:null,panel:chat.panel,button};
  loadAdminChatMessages(row,chat).catch(e=>{chat.feedback.textContent=e.message||'دریافت گفتگو ناموفق بود.';});
  const channel=supabase.channel('admin-purchase-chat-'+row.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'purchase_request_messages',filter:'request_id=eq.'+row.id},()=>{
    loadAdminChatMessages(row,chat).catch(e=>{chat.feedback.textContent=e.message||'به‌روزرسانی گفتگو ناموفق بود.';});
  });
  activeAdminChat.channel=channel;
  channel.subscribe(status=>{if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')chat.feedback.textContent='اتصال زنده برقرار نشد؛ تازه‌سازی دوره‌ای فعال است.';});
  activeAdminChat.interval=window.setInterval(()=>{loadAdminChatMessages(row,chat).catch(e=>{chat.feedback.textContent=e.message||'تازه‌سازی خودکار ناموفق بود.';});},20000);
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
  const deliveryInstall = document.createElement('button');
  deliveryInstall.type = 'button';
  deliveryInstall.className = 'btn btn-ghost btn-small';
  deliveryInstall.textContent = 'نمایش راهنمای نصب برای مشتری';
  deliveryInstall.addEventListener('click', () => prepareRequestDelivery(row, 'install'));

  const deliveryUpdate = document.createElement('button');
  deliveryUpdate.type = 'button';
  deliveryUpdate.className = 'btn btn-ghost btn-small';
  deliveryUpdate.textContent = 'نمایش راهنمای به‌روزرسانی';
  deliveryUpdate.addEventListener('click', () => prepareRequestDelivery(row, 'update'));

  const chatButton = document.createElement('button');
  chatButton.type = 'button';
  chatButton.className = 'btn btn-ghost btn-small';
  chatButton.textContent = 'گفت‌وگوی خصوصی';
  const chat = createAdminRequestChat(row, badge, status);
  chatButton.addEventListener('click', () => toggleAdminRequestChat(row, chat, chatButton));

  footer.append(id, save, deliveryInstall, deliveryUpdate, chatButton);
  card.append(footer, chat.panel);

  return card;
}

function renderRequests() {
  closeAdminRequestChat();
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
  if (status === 'completed') {
    return setNotice($('#adminDashboardNotice'), 'درخواست را فقط از گفت‌وگوی خصوصی و پس از بررسی واریز، با دکمهٔ تأیید پرداخت تکمیل کن.', 'error');
  }
  if (status === 'offer_sent' && (!quoteAmount || quoteAmount < 1 || !adminResponse)) {
    return setNotice($('#adminDashboardNotice'), 'برای ارسال پیشنهاد، مبلغ و پاسخ برای مشتری را وارد کن.', 'error');
  }

  button.disabled = true;
  try {
    const { data, error } = await supabase.functions.invoke('admin-purchase-requests', {
      body: {
        action: 'update',
        request_id: id,
        status,
        admin_response: adminResponse,
        quoted_amount_toman: quoteAmount
      }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    if (!data?.ok) throw new Error('پاسخ معتبر از سرویس امن دریافت نشد.');
    await loadRequests();
    setNotice($('#adminDashboardNotice'), 'درخواست با موفقیت به‌روزرسانی شد.', 'success');
  } catch (error) {
    setNotice($('#adminDashboardNotice'), `ذخیره انجام نشد: ${error.message || 'خطای ارتباط'}`, 'error');
  } finally {
    button.disabled = false;
  }
}


const subscriptionStatusLabels = {
  active: 'فعال',
  suspended: 'تعلیق‌شده',
  expired: 'منقضی‌شده',
  revoked: 'لغوشده',
  cancelled: 'لغوشده'
};

async function subscriptionApi(payload) {
  const { data, error } = await supabase.functions.invoke('admin-subscriptions', { body: payload });
  if (error) throw new Error(error.message || 'ارتباط با سرویس مدیریت اشتراک ناموفق بود.');
  if (data?.error) throw new Error(data.error);
  return data || {};
}

function renderSubscriptionUser(user) {
  const host = $('#subscriptionUserResult');
  host.replaceChildren();
  const card = document.createElement('div');
  card.className = 'subscription-user-result';
  const details = document.createElement('div');
  const email = document.createElement('strong');
  email.textContent = user.email || 'بدون ایمیل';
  const meta = document.createElement('small');
  meta.textContent = [user.display_name || 'بدون نام نمایشی', user.created_at ? `عضویت: ${formatDate(user.created_at)}` : ''].filter(Boolean).join(' · ');
  details.append(email, meta);
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'btn btn-primary btn-small';
  choose.textContent = selectedSubscriptionUser?.id === user.id ? 'انتخاب شده' : 'انتخاب حساب';
  choose.disabled = selectedSubscriptionUser?.id === user.id;
  choose.addEventListener('click', () => {
    selectedSubscriptionUser = user;
    $('#subscriptionSelectedUser').textContent = `حساب انتخاب‌شده: ${user.email || user.id}`;
    $('#subscriptionGrantButton').disabled = false;
    choose.textContent = 'انتخاب شده';
    choose.disabled = true;
    setNotice($('#subscriptionAdminNotice'), 'حساب کاربر انتخاب شد. طرح و مدت را مشخص کن.', 'success');
  });
  card.append(details, choose);
  host.append(card);
}

async function findSubscriptionUser(event) {
  event.preventDefault();
  const emailInput = $('#subscriptionUserEmail');
  const email = emailInput.value.trim().toLowerCase();
  if (!emailInput.checkValidity() || !email) {
    setNotice($('#subscriptionAdminNotice'), 'یک ایمیل کامل و معتبر وارد کن.', 'error');
    emailInput.focus();
    return;
  }
  const button = $('#subscriptionUserSearchButton');
  button.disabled = true;
  setNotice($('#subscriptionAdminNotice'), 'در حال جست‌وجوی حساب…');
  $('#subscriptionUserResult').replaceChildren();
  try {
    const data = await subscriptionApi({ action: 'find_users', query: email });
    const users = Array.isArray(data.users) ? data.users : [];
    if (!users.length) {
      $('#subscriptionUserResult').textContent = 'حسابی با این ایمیل پیدا نشد. ابتدا کاربر باید در سایت MAZESTA ثبت‌نام کرده باشد.';
      selectedSubscriptionUser = null;
      $('#subscriptionSelectedUser').textContent = 'ابتدا حساب کاربر را جست‌وجو و انتخاب کن.';
      $('#subscriptionGrantButton').disabled = true;
      setNotice($('#subscriptionAdminNotice'), 'کاربری با این ایمیل پیدا نشد.', 'error');
      return;
    }
    selectedSubscriptionUser = null;
    $('#subscriptionSelectedUser').textContent = 'یکی از حساب‌های پیدا‌شده را انتخاب کن.';
    $('#subscriptionGrantButton').disabled = true;
    users.forEach(renderSubscriptionUser);
    setNotice($('#subscriptionAdminNotice'), `${users.length} حساب پیدا شد. حساب درست را انتخاب کن.`, 'success');
  } catch (error) {
    setNotice($('#subscriptionAdminNotice'), `جست‌وجوی کاربر ناموفق بود: ${error.message}`, 'error');
  } finally {
    button.disabled = false;
  }
}

async function grantSubscription(event) {
  event.preventDefault();
  if (!selectedSubscriptionUser?.id) {
    setNotice($('#subscriptionAdminNotice'), 'ابتدا یک حساب کاربری را جست‌وجو و انتخاب کن.', 'error');
    return;
  }
  const days = Number($('#subscriptionDays').value);
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    setNotice($('#subscriptionAdminNotice'), 'مدت اشتراک باید عدد صحیح بین ۱ تا ۳۶۶ روز باشد.', 'error');
    return;
  }
  const button = $('#subscriptionGrantButton');
  button.disabled = true;
  setNotice($('#subscriptionAdminNotice'), 'در حال ثبت و فعال‌سازی اشتراک…');
  try {
    const data = await subscriptionApi({
      action: 'grant',
      user_id: selectedSubscriptionUser.id,
      plan_code: $('#subscriptionPlan').value,
      days,
      admin_note: $('#subscriptionAdminNote').value.trim()
    });
    const grantedCount = Number(data.granted_feature_count || 0);
    const planLabel = subscriptionPlanLabel(data.subscription?.plan_code || $('#subscriptionPlan').value);
    const successMessage = data.feature_matrix_warning
      ? `اشتراک ${planLabel} برای ${selectedSubscriptionUser.email} به مدت ${days} روز فعال شد و استثناهای قدیمی پلن پاک شدند؛ اما فهرست قابلیت‌ها موقتاً بارگذاری نشد. خودِ اشتراک ثبت شده است؛ برای دیدن جزئیات بعداً فهرست را تازه‌سازی کن.`
      : `اشتراک ${planLabel} برای ${selectedSubscriptionUser.email} به مدت ${days} روز فعال شد؛ ${grantedCount} قابلیت مطابق ماتریس رسمی ثبت شد و استثناهای قدیمی پلن پاک شدند.`;
    setNotice($('#subscriptionAdminNotice'), successMessage, 'success');
    await loadSubscriptions();
  } catch (error) {
    setNotice($('#subscriptionAdminNotice'), `فعال‌سازی اشتراک ناموفق بود: ${error.message}`, 'error');
  } finally {
    button.disabled = !selectedSubscriptionUser?.id;
  }
}

function isActiveSubscription(row) {
  const starts = row?.starts_at ? Date.parse(row.starts_at) : NaN;
  const expires = row?.expires_at ? Date.parse(row.expires_at) : NaN;
  return Boolean(row && row.status === 'active' && !row.revoked_at &&
    Number.isFinite(starts) && starts <= Date.now() &&
    Number.isFinite(expires) && expires > Date.now());
}

function makeCustomerDelivery(row, kind) {
  const email = String(row.user?.email || row.customer_email || '').trim();
  const install = kind === 'install';
  const fileName = 'MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip';
  const subject = `MAZESTA ASTRAL | ${install ? 'راهنمای نصب اولیه' : 'راهنمای به‌روزرسانی'} | ${subscriptionPlanLabel(row.plan_code)}`;
  const steps = install
    ? '۱) لینک دانلود بستهٔ برنامه را باز کن و فایل ZIP را ذخیره کن.\n۲) ZIP دانلودشده را در یک پوشهٔ تازه استخراج کن.\n۳) برای نصب اولیه فایل SETUP_MAZESTA_ASTRAL.bat را اجرا کن.\n۴) پس از پایان نصب، VERIFY_MAZESTA_1610.bat و سپس CHECK_MAZESTA_BRIDGE.bat را اجرا کن.\n۵) برنامه را از میان‌بر MAZESTA ASTRAL باز کن. در صفحهٔ ورود، «ساخت لینک امن ورود» را بزن و لینک را در مرورگر باز کن.\n۶) در سایت وارد حساب خودت شو، کد هشت‌رقمی مرورگر را با کد برنامه مقایسه کن و «تأیید و اتصال این دستگاه» را بزن. سپس به برنامه برگرد.'
    : '۱) ابتدا MAZESTA ASTRAL را کامل ببند.\n۲) لینک دانلود را باز کن و ZIP جدید را ذخیره و در یک پوشهٔ تازه استخراج کن.\n۳) UPDATE_ONLY.bat را اجرا کن؛ این گزینه فقط برای برنامه‌ای است که قبلاً نصب شده.\n۴) پس از پایان به‌روزرسانی، VERIFY_MAZESTA_1610.bat و CHECK_MAZESTA_BRIDGE.bat را اجرا کن و سپس برنامه را باز کن.\n۵) برای ورود Cloud، از داخل برنامه لینک امن بساز، آن را در مرورگر باز کن و پس از مقایسهٔ کد، اتصال دستگاه را تأیید کن.';
  const body = [
    'سلام،',
    '',
    'اشتراک MAZESTA ASTRAL شما فعال است.',
    `پلن: ${subscriptionPlanLabel(row.plan_code)} (${String(row.plan_code || '').toUpperCase()})`,
    `اعتبار تا: ${formatDate(row.expires_at)}`,
    '',
    `بستهٔ برنامه: ${fileName}`,
    '',
    steps,
    '',
    'بازیابی قفل محلی: از فایل UNLOCK_MAZESTA_ASTRAL.bat استفاده کن و طبق راهنمای بازیابی داخل برنامه، با همان حساب Cloud احراز هویت کن. این ابزار اشتراک یا ورود Cloud را دور نمی‌زند.',
    '',
    'برای دسترسی به قابلیت‌های پلن، اتصال اینترنت و ورود به همان حساب MAZESTA Cloud لازم است.',
    '',
    'اگر هنگام نصب یا Verify خطایی دیدی، متن کامل خطا یا گزارش Verify را برای پشتیبانی بفرست.',
    '',
    'با احترام،',
    'پشتیبانی MAZESTA ASTRAL'
  ].join('\n');
  return { email, subject, body, fileName, install };
}

function getDeliveryPackagePublicUrl() {
  const { data, error } = supabase.storage
    .from(DELIVERY_PACKAGE_BUCKET)
    .getPublicUrl(DELIVERY_PACKAGE_PATH);
  if (error) throw error;
  if (!data?.publicUrl) throw new Error('آدرس دانلود فایل از فضای ذخیره‌سازی دریافت نشد.');
  const url = new URL(data.publicUrl);
  url.searchParams.set('download', DELIVERY_PACKAGE_NAME);
  return url.toString();
}

function updateDeliveryGuideBodyWithPackageLink() {
  if (!currentDeliveryPackageUrl) return;
  const baseBody = currentDeliveryGuideBaseBody || $('#deliveryGuideBody').dataset.baseBody || '';
  $('#deliveryGuideBody').value = `${baseBody}\n\nلینک دریافت بستهٔ برنامه: ${currentDeliveryPackageUrl}`;
}

async function refreshDeliveryPackageLink() {
  const status = $('#deliveryPackageStatus');
  const download = $('#deliveryGuideDownload');
  const copy = $('#deliveryGuideCopyLink');
  currentDeliveryPackageUrl = '';
  download.hidden = true;
  copy.disabled = true;
  status.textContent = 'در حال بررسی فایل بارگذاری‌شده…';

  try {
    const { data, error } = await supabase.storage
      .from(DELIVERY_PACKAGE_BUCKET)
      .list('releases', { limit: 20, search: DELIVERY_PACKAGE_NAME });
    if (error) throw error;
    const file = (data || []).find(item => item.name === DELIVERY_PACKAGE_NAME);
    if (!file) {
      status.textContent = 'هنوز فایل برنامه بارگذاری نشده است. ZIP را از قسمت پایین انتخاب و بارگذاری کن.';
      $('#deliveryGuideBody').value = currentDeliveryGuideBaseBody;
      return false;
    }

    currentDeliveryPackageUrl = getDeliveryPackagePublicUrl();
    download.href = currentDeliveryPackageUrl;
    download.hidden = false;
    copy.disabled = false;
    const size = Number(file.metadata?.size || 0);
    const sizeLabel = size ? ` · ${Math.max(1, Math.round(size / 1024))} کیلوبایت` : '';
    status.textContent = `بستهٔ برنامه آمادهٔ دانلود است${sizeLabel}.`;
    updateDeliveryGuideBodyWithPackageLink();
    return true;
  } catch (error) {
    status.textContent = `بررسی فایل ممکن نشد: ${error.message || 'خطای نامشخص'}`;
    $('#deliveryGuideBody').value = currentDeliveryGuideBaseBody;
    return false;
  }
}

async function uploadDeliveryPackage() {
  const file = $('#deliveryPackageFile').files?.[0];
  const status = $('#deliveryPackageStatus');
  const button = $('#deliveryPackageUploadButton');
  if (!file) {
    status.textContent = 'ابتدا فایل ZIP برنامه را انتخاب کن.';
    return;
  }
  if (!file.name.toLowerCase().endsWith('.zip') || !file.size || file.size > DELIVERY_PACKAGE_MAX_BYTES) {
    status.textContent = 'فقط فایل ZIP معتبر با حجم حداکثر ۲۰ مگابایت پذیرفته می‌شود.';
    return;
  }

  try {
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const isZip = signature[0] === 0x50 && signature[1] === 0x4b &&
      ((signature[2] === 0x03 && signature[3] === 0x04) ||
       (signature[2] === 0x05 && signature[3] === 0x06) ||
       (signature[2] === 0x07 && signature[3] === 0x08));
    if (!isZip) {
      status.textContent = 'محتوای فایل ZIP معتبر نیست؛ فایل بستهٔ اصلی را انتخاب کن.';
      return;
    }

    button.disabled = true;
    status.textContent = 'در حال بارگذاری امن بستهٔ برنامه…';
    const { error } = await supabase.storage
      .from(DELIVERY_PACKAGE_BUCKET)
      .upload(DELIVERY_PACKAGE_PATH, file, {
        cacheControl: '3600',
        contentType: 'application/zip',
        upsert: true
      });
    if (error) throw error;

    const available = await refreshDeliveryPackageLink();
    if (!available) throw new Error('فایل بارگذاری شد اما لینک دانلود تأیید نشد؛ وضعیت Storage را بررسی کن.');
    status.textContent = 'بستهٔ برنامه بارگذاری شد و لینک دانلود آماده است.';
    $('#deliveryGuideNotice').textContent = 'فایل آماده است؛ لینک دانلود در متن ایمیل مشتری قرار گرفت.';
    $('#deliveryGuideNotice').style.color = 'var(--success)';
    setNotice($('#adminDashboardNotice'), 'بستهٔ برنامه با موفقیت بارگذاری شد.', 'success');
    setNotice($('#subscriptionAdminNotice'), 'بستهٔ برنامه با موفقیت بارگذاری شد.', 'success');
  } catch (error) {
    status.textContent = `بارگذاری انجام نشد: ${error.message || 'خطای نامشخص'}`;
  } finally {
    button.disabled = false;
  }
}

async function copyDeliveryPackageLink() {
  if (!currentDeliveryPackageUrl) return;
  const status = $('#deliveryPackageStatus');
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(currentDeliveryPackageUrl);
    } else {
      const field = document.createElement('textarea');
      field.value = currentDeliveryPackageUrl;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('clipboard_unavailable');
    }
    status.textContent = 'لینک دانلود کپی شد؛ می‌توانی آن را برای مشتری بفرستی.';
  } catch {
    status.textContent = 'کپی خودکار انجام نشد؛ لینک دانلود را از نوار آدرس دکمهٔ دانلود کپی کن.';
  }
}


function openDeliveryPackageManager() {
  const dialog = $('#deliveryGuideDialog');
  dialog.dataset.mode = 'package-manager';
  $('#deliveryGuideTitle').textContent = 'مدیریت فایل دانلود MAZESTA ASTRAL';
  $('#deliveryGuideIntro').textContent = 'بستهٔ نصب ویندوز را یک‌بار در فضای دانلود بارگذاری کن. لینک عمومی فقط پس از تأیید وجود فایل فعال می‌شود.';
  $('#deliveryGuideRecipient').parentElement.hidden = true;
  $('#deliveryGuidePlan').parentElement.hidden = true;
  $('#deliveryGuidePackage').parentElement.hidden = false;
  $('#deliveryGuidePackage').textContent = DELIVERY_PACKAGE_NAME;
  $('#deliveryGuideSubject').closest('label').hidden = true;
  $('#deliveryGuideBody').closest('label').hidden = true;
  $('#deliveryGuideCopy').hidden = true;
  $('#deliveryGuideOpenEmail').hidden = true;
  $('#deliveryGuideCloseBottom').textContent = 'بستن';
  currentDeliveryGuideBaseBody = 'مدیریت بستهٔ دانلود MAZESTA ASTRAL. پس از بارگذاری موفق، لینک صفحهٔ عمومی دانلود برای کاربران فعال می‌شود.';
  $('#deliveryGuideBody').dataset.baseBody = currentDeliveryGuideBaseBody;
  $('#deliveryGuideNotice').textContent = 'فایل ZIP نسخهٔ 16.1.0 را انتخاب و بارگذاری کن.';
  if (!dialog.open) dialog.showModal();
  void refreshDeliveryPackageLink();
}

function openCustomerDelivery(row, kind, noticeElement = $('#subscriptionAdminNotice')) {
  const email = String(row.user?.email || row.customer_email || '').trim();
  if (!email) {
    setNotice(noticeElement, 'ایمیل مشتری در این رکورد ثبت نشده است؛ راهنمای ارسال آماده نشد.', 'error');
    return false;
  }
  if (!isActiveSubscription(row)) {
    setNotice(noticeElement, 'برای این حساب اشتراک فعال و معتبر پیدا نشد. ابتدا اشتراک را فعال یا تمدید کن.', 'error');
    return false;
  }

  const guide = makeCustomerDelivery(row, kind);
  const dialog = $('#deliveryGuideDialog');
  dialog.dataset.mode = 'customer';
  $('#deliveryGuideRecipient').parentElement.hidden = false;
  $('#deliveryGuidePlan').parentElement.hidden = false;
  $('#deliveryGuidePackage').parentElement.hidden = false;
  $('#deliveryGuideSubject').closest('label').hidden = false;
  $('#deliveryGuideBody').closest('label').hidden = false;
  $('#deliveryGuideCopy').hidden = false;
  $('#deliveryGuideOpenEmail').hidden = false;
  $('#deliveryGuideCloseBottom').textContent = 'بستن';
  $('#deliveryGuideTitle').textContent = guide.install ? 'راهنمای نصب اولیه برای مشتری' : 'راهنمای به‌روزرسانی برای مشتری';
  $('#deliveryGuideIntro').textContent = 'خروجی آماده شده است؛ متن را می‌توانی ببینی، کپی کنی یا در برنامهٔ ایمیل باز کنی.';
  $('#deliveryGuideRecipient').textContent = guide.email;
  $('#deliveryGuidePlan').textContent = `${subscriptionPlanLabel(row.plan_code)} · ${formatDate(row.expires_at)}`;
  $('#deliveryGuidePackage').textContent = guide.fileName;
  $('#deliveryGuideSubject').value = guide.subject;
  currentDeliveryGuideBaseBody = guide.body;
  $('#deliveryGuideBody').dataset.baseBody = guide.body;
  $('#deliveryGuideBody').value = guide.body;
  $('#deliveryPackageFile').value = '';
  $('#deliveryPackageStatus').textContent = 'در حال بررسی فایل برنامه…';
  $('#deliveryGuideDownload').hidden = true;
  $('#deliveryGuideCopyLink').disabled = true;
  $('#deliveryGuideNotice').textContent = 'راهنما آماده است. وضعیت بستهٔ برنامه در همین پنجره بررسی می‌شود.';
  $('#deliveryGuideCopy').disabled = false;
  $('#deliveryGuideOpenEmail').dataset.email = guide.email;
  $('#deliveryGuideOpenEmail').dataset.subject = guide.subject;
  $('#deliveryGuideOpenEmail').dataset.body = guide.body;

  if (!dialog.open) dialog.showModal();
  void refreshDeliveryPackageLink();
  setNotice(noticeElement, `راهنمای ${guide.install ? 'نصب' : 'به‌روزرسانی'} برای ${guide.email} آماده و در پنجره نمایش داده شد.`, 'success');
  return true;
}

async function copyDeliveryGuide() {
  const subject = $('#deliveryGuideSubject').value;
  const body = $('#deliveryGuideBody').value;
  const text = `Subject: ${subject}\n\n${body}`;
  const notice = $('#deliveryGuideNotice');
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const fallback = document.createElement('textarea');
      fallback.value = text;
      fallback.setAttribute('readonly', '');
      fallback.style.position = 'fixed';
      fallback.style.opacity = '0';
      fallback.style.pointerEvents = 'none';
      document.body.append(fallback);
      fallback.select();
      const copied = document.execCommand('copy');
      fallback.remove();
      if (!copied) throw new Error('clipboard_unavailable');
    }
    notice.textContent = 'موضوع و متن کامل ایمیل کپی شد. حالا در ایمیل مشتری Paste کن و ZIP را پیوست کن.';
    notice.style.color = 'var(--success)';
    setNotice($('#adminDashboardNotice'), 'متن راهنمای مشتری کپی شد.', 'success');
    setNotice($('#subscriptionAdminNotice'), 'متن راهنمای مشتری کپی شد.', 'success');
  } catch (error) {
    notice.textContent = 'کپی خودکار توسط مرورگر مسدود شد؛ متن کامل هنوز در کادر بالاست و می‌توانی آن را انتخاب و کپی کنی.';
    notice.style.color = '#ffcb82';
  }
}

function openDeliveryEmailDraft() {
  const email = $('#deliveryGuideOpenEmail').dataset.email || '';
  const subject = $('#deliveryGuideSubject').value;
  const body = $('#deliveryGuideBody').value;
  const url = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.location.href = url;
}

async function prepareRequestDelivery(row, kind) {
  const notice = $('#adminDashboardNotice');
  const email = String(row.customer_email || '').trim();
  if (!row.user_id || !email) {
    setNotice(notice, 'برای این درخواست ایمیل یا شناسهٔ حساب موجود نیست.', 'error');
    return;
  }
  setNotice(notice, 'در حال بررسی اشتراک مشتری…');
  try {
    const { data: sub, error } = await supabase.from('subscriptions')
      .select('plan_code,status,starts_at,expires_at,revoked_at')
      .eq('user_id', row.user_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!isActiveSubscription(sub)) {
      setNotice(notice, 'برای این حساب اشتراک فعال پیدا نشد. ابتدا در بخش مدیریت اشتراک، دسترسی را فعال کن؛ بعد راهنما را آماده کن.', 'error');
      return;
    }
    openCustomerDelivery({
      customer_email: email,
      plan_code: sub.plan_code,
      starts_at: sub.starts_at,
      expires_at: sub.expires_at,
      status: sub.status,
      revoked_at: sub.revoked_at
    }, kind, notice);
  } catch (error) {
    setNotice(notice, 'بررسی اشتراک قبل از آماده‌سازی راهنما ناموفق بود: ' + (error.message || 'خطای ارتباط'), 'error');
  }
}

function renderSubscriptions(rows) {
  const host = $('#subscriptionsList');
  host.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'هنوز اشتراکی ثبت نشده است.';
    host.append(empty);
    return;
  }
  rows.forEach((row) => {
    const card = document.createElement('article');
    card.className = 'subscription-row';
    const head = document.createElement('div');
    head.className = 'subscription-row-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = row.user?.email || row.user?.display_name || row.user_id || 'حساب کاربر';
    const subline = document.createElement('p');
    subline.className = 'request-card-meta';
    subline.textContent = `طرح ${subscriptionPlanLabel(row.plan_code)} · شناسه: ${String(row.id || '').slice(0, 8)}`;
    titleWrap.append(title, subline);
    const badge = document.createElement('span');
    badge.className = 'subscription-state';
    badge.textContent = subscriptionStatusLabels[row.status] || row.status || 'نامشخص';
    head.append(titleWrap, badge);
    const dataGrid = document.createElement('div');
    dataGrid.className = 'subscription-data';
    const fields = [
      ['شروع', formatDate(row.starts_at)],
      ['پایان', formatDate(row.expires_at)],
      ['قابلیت‌های پلن', ({plus:'۱ قابلیت',pro:'۶ قابلیت',max:'۸ قابلیت'})[row.plan_code] || '—'],
      ['ثبت شده', formatDate(row.created_at)]
    ];
    fields.forEach(([label, value]) => {
      const field = document.createElement('div');
      const caption = document.createElement('span');
      caption.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = value;
      field.append(caption, strong);
      dataGrid.append(field);
    });
    card.append(head, dataGrid);
    if (row.admin_note) {
      const note = document.createElement('p');
      note.className = 'request-card-meta';
      note.textContent = `یادداشت مدیر: ${row.admin_note}`;
      card.append(note);
    }
    const actions = document.createElement('div');
    actions.className = 'subscription-row-actions';
    const diagnose = document.createElement('a');
    diagnose.href = `access-control.html?email=${encodeURIComponent(row.user?.email || '')}`;
    diagnose.className = 'btn btn-ghost btn-small';
    diagnose.textContent = 'تشخیص و مدیریت دسترسی';
    actions.append(diagnose);
    const manage = document.createElement('button');
    manage.type = 'button';
    manage.className = 'btn btn-ghost btn-small';
    manage.textContent = 'ثبت دورهٔ جدید / فعال‌سازی مجدد';
    manage.addEventListener('click', () => {
      selectedSubscriptionUser = {
        id: row.user_id,
        email: row.user?.email || '',
        display_name: row.user?.display_name || ''
      };
      $('#subscriptionSelectedUser').textContent = `حساب انتخاب‌شده: ${selectedSubscriptionUser.email || selectedSubscriptionUser.id}`;
      $('#subscriptionPlan').value = ['plus', 'pro', 'max'].includes(row.plan_code) ? row.plan_code : 'pro';
      $('#subscriptionGrantButton').disabled = false;
      $('#subscriptionAdminNote').value = '';
      $('#subscriptionAdminPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
      setNotice($('#subscriptionAdminNotice'), 'طرح و مدت تازه را انتخاب و ثبت کن. این کار یک دورهٔ جدید می‌سازد.', 'success');
    });
    actions.append(manage);
    if (row.status === 'active') {
      const suspend = document.createElement('button');
      suspend.type = 'button';
      suspend.className = 'btn btn-ghost btn-small';
      suspend.textContent = 'تعلیق دسترسی';
      suspend.addEventListener('click', () => changeSubscriptionStatus(row, 'suspend', suspend));
      const revoke = document.createElement('button');
      revoke.type = 'button';
      revoke.className = 'btn btn-ghost btn-small';
      revoke.textContent = 'لغو کامل';
      revoke.addEventListener('click', () => changeSubscriptionStatus(row, 'revoke', revoke));
      actions.append(suspend, revoke);
    } else if (row.status === 'suspended') {
      const revoke = document.createElement('button');
      revoke.type = 'button';
      revoke.className = 'btn btn-ghost btn-small';
      revoke.textContent = 'لغو کامل';
      revoke.addEventListener('click', () => changeSubscriptionStatus(row, 'revoke', revoke));
      actions.append(revoke);
    }
    card.append(actions);
    const deliveryNote = document.createElement('p');
    deliveryNote.className = 'subscription-delivery-note';
    deliveryNote.textContent = 'تحویل مشتری: متن آمادهٔ ایمیل را کپی کن و فایل ZIP مناسب را دستی ضمیمه کن. نصب اولیه با Setup و به‌روزرسانی با Update Only انجام می‌شود.';
    const deliveryActions = document.createElement('div');
    deliveryActions.className = 'subscription-row-actions';
    const installDraft = document.createElement('button');
    installDraft.type = 'button';
    installDraft.className = 'btn btn-ghost btn-small';
    installDraft.textContent = 'نمایش راهنمای نصب اولیه';
    installDraft.addEventListener('click', () => openCustomerDelivery(row, 'install', $('#subscriptionAdminNotice')));
    const updateDraft = document.createElement('button');
    updateDraft.type = 'button';
    updateDraft.className = 'btn btn-ghost btn-small';
    updateDraft.textContent = 'نمایش راهنمای به‌روزرسانی';
    updateDraft.addEventListener('click', () => openCustomerDelivery(row, 'update', $('#subscriptionAdminNotice')));
    deliveryActions.append(installDraft, updateDraft);
    card.append(deliveryNote, deliveryActions);
    host.append(card);
  });
}

async function changeSubscriptionStatus(row, action, button) {
  const verb = action === 'suspend' ? 'تعلیق موقت' : 'لغو کامل';
  const email = row.user?.email || row.user_id;
  if (!window.confirm(`دسترسی ${email} به MAZESTA ASTRAL با عملیات «${verb}» تغییر کند؟`)) return;
  button.disabled = true;
  try {
    await subscriptionApi({ action, subscription_id: row.id });
    setNotice($('#subscriptionAdminNotice'), `عملیات ${verb} برای ${email} انجام شد.`, 'success');
    await loadSubscriptions();
  } catch (error) {
    setNotice($('#subscriptionAdminNotice'), `تغییر وضعیت ناموفق بود: ${error.message}`, 'error');
    button.disabled = false;
  }
}

async function loadSubscriptions() {
  if (!currentAdmin) return;
  const host = $('#subscriptionsList');
  host.innerHTML = '<div class="empty-state">در حال دریافت فهرست اشتراک‌ها…</div>';
  try {
    const data = await subscriptionApi({ action: 'list' });
    renderSubscriptions(Array.isArray(data.subscriptions) ? data.subscriptions : []);
  } catch (error) {
    host.replaceChildren();
    const message = document.createElement('div');
    message.className = 'empty-state';
    message.textContent = `دریافت اشتراک‌ها ناموفق بود: ${error.message}`;
    host.append(message);
  }
}

async function init() {
  $('#adminLoginForm').addEventListener('submit', handleLogin);
  $('#adminForgotPassword').addEventListener('click', handlePasswordReset);
  $('#adminSignOut').addEventListener('click', signOut);
  $('#deniedSignOut').addEventListener('click', signOut);
  $('#adminDeliveryPackageManage').addEventListener('click', openDeliveryPackageManager);
  $('#refreshRequests').addEventListener('click', loadRequests);
  $('#statusFilter').addEventListener('change', renderRequests);
  $('#requestSearch').addEventListener('input', renderRequests);
  $('#exportRequests').addEventListener('click', exportRequestsCsv);
  $('#adminEmailUpdateForm').addEventListener('submit', handleAdminEmailUpdate);
  $('#adminPasswordUpdateForm').addEventListener('submit', handleAdminPasswordChange);
  $('#adminDisplayNameForm').addEventListener('submit', handleAdminDisplayNameSave);
  $('#subscriptionUserSearchForm').addEventListener('submit', findSubscriptionUser);
  $('#subscriptionGrantForm').addEventListener('submit', grantSubscription);
  $('#refreshSubscriptions').addEventListener('click', loadSubscriptions);
  $('#deliveryGuideCopy').addEventListener('click', copyDeliveryGuide);
  $('#deliveryGuideOpenEmail').addEventListener('click', openDeliveryEmailDraft);
  $('#deliveryPackageUploadButton').addEventListener('click', uploadDeliveryPackage);
  $('#deliveryGuideCopyLink').addEventListener('click', copyDeliveryPackageLink);
  $('#deliveryGuideClose').addEventListener('click', () => $('#deliveryGuideDialog').close());
  $('#deliveryGuideCloseBottom').addEventListener('click', () => $('#deliveryGuideDialog').close());
  $('#deliveryGuideDialog').addEventListener('click', (event) => {
    if (event.target === $('#deliveryGuideDialog')) $('#deliveryGuideDialog').close();
  });
  updateResetCooldownButton();

  adminCaptcha = new TurnstileGate({
    container: $('#adminTurnstile'),
    status: $('#adminCaptchaStatus')
  });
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
