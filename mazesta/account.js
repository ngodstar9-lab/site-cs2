import { supabase, MAZESTA_VERIFY_URL } from './auth-client.js';

const $ = (selector) => document.querySelector(selector);
let activeSession = null;
let products = new Map();
let busy = false;
const PLAN_LABELS_FA = {plus:'Plus · ویدیو تا ۳ دقیقه',pro:'Pro · ویدیو تا ۱ دقیقه',max:'Max · ویدیو تا ۵ دقیقه و همه قابلیت‌ها'};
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


let activeCustomerChat = null;
function closeCustomerChat() {
  if (!activeCustomerChat) return;
  if (activeCustomerChat.interval) window.clearInterval(activeCustomerChat.interval);
  if (activeCustomerChat.channel) supabase.removeChannel(activeCustomerChat.channel).catch((error) => console.warn('Customer chat unsubscribe:', error));
  if (activeCustomerChat.panel) activeCustomerChat.panel.classList.add('account-hidden');
  if (activeCustomerChat.button) activeCustomerChat.button.textContent = 'گفت‌وگوی خصوصی با مدیریت';
  activeCustomerChat = null;
}
function copyCustomerChatValue(value, feedback) {
  const text = String(value ?? '');
  const fallback = () => {
    const field = document.createElement('textarea');
    field.value = text; field.setAttribute('readonly', '');
    field.style.position = 'fixed'; field.style.opacity = '0';
    document.body.append(field); field.select();
    const copied = document.execCommand('copy'); field.remove();
    if (!copied) throw new Error('clipboard_unavailable');
  };
  const operation = navigator.clipboard?.writeText && window.isSecureContext ? navigator.clipboard.writeText(text) : Promise.resolve().then(fallback);
  operation.then(() => { if (feedback) feedback.textContent = 'شماره کارت کپی شد.'; })
    .catch(() => { if (feedback) feedback.textContent = 'کپی خودکار انجام نشد؛ شماره را دستی انتخاب کن.'; });
}
function appendCustomerChatMessage(message, timeline, userId) {
  const bubble = document.createElement('article');
  bubble.className = 'private-chat-message ' + (message.sender_id === userId ? 'from-customer' : 'from-admin');
  const header = document.createElement('div'); header.className = 'private-chat-message-head';
  appendText(header, 'strong', '', message.sender_id === userId ? 'شما' : 'مدیریت MAZESTA');
  const time = document.createElement('time'); time.dateTime = message.created_at || '';
  time.textContent = formatDate(message.created_at); header.append(time); bubble.append(header);
  appendText(bubble, 'p', 'private-chat-message-body', message.body || '');
  if (message.message_type === 'payment_details') {
    const payment = document.createElement('div'); payment.className = 'private-chat-payment';
    appendText(payment, 'strong', '', 'مبلغ توافق‌شده: ' + formatToman(message.quoted_amount_toman));
    appendText(payment, 'p', '', 'صاحب حساب: ' + (message.card_holder || '—'));
    appendText(payment, 'span', '', 'شماره کارت مقصد');
    const card = document.createElement('code'); card.dir = 'ltr';
    card.textContent = String(message.card_number || '').replace(/(\d{4})(?=\d)/g, '$1 '); payment.append(card);
    const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'btn btn-ghost btn-small'; copy.textContent = 'کپی شماره کارت';
    const note = document.createElement('small'); copy.addEventListener('click', () => copyCustomerChatValue(message.card_number, note));
    payment.append(copy, note); bubble.append(payment);
  } else if (message.message_type === 'payment_reported') {
    bubble.classList.add('payment-reported');
    appendText(bubble, 'small', '', 'اعلام واریز شما ثبت شده است؛ فعال‌سازی فقط پس از بررسی مدیریت انجام می‌شود.');
  }
  timeline.append(bubble);
}
async function loadCustomerChatMessages(row, chat) {
  const results = await Promise.all([
    supabase.from('purchase_request_messages')
      .select('id,request_id,sender_id,sender_role,message_type,body,quoted_amount_toman,card_holder,card_number,created_at')
      .eq('request_id', row.id).order('created_at', { ascending: true }).limit(150),
    supabase.from('purchase_requests').select('status,quoted_amount_toman').eq('id', row.id).maybeSingle()
  ]);
  if (results[0].error) throw results[0].error;
  if (results[1].error) throw results[1].error;
  if (results[1].data) {
    row.status = results[1].data.status;
    row.quoted_amount_toman = results[1].data.quoted_amount_toman;
    if (chat.badge) chat.badge.textContent = statusLabel(row.status);
  }
  const messages = Array.isArray(results[0].data) ? results[0].data : [];
  chat.timeline.replaceChildren();
  if (!messages.length) setEmpty(chat.timeline, 'هنوز پیامی در این گفت‌وگو ثبت نشده است.');
  else messages.forEach((message) => appendCustomerChatMessage(message, chat.timeline, activeSession?.user?.id));
  const hasPayment = messages.some((message) => message.message_type === 'payment_details');
  const reported = messages.some((message) => message.message_type === 'payment_reported' && message.sender_id === activeSession?.user?.id);
  chat.acceptButton.hidden = row.status !== 'offer_sent';
  chat.acceptButton.disabled = row.status !== 'offer_sent';
  chat.paymentButton.hidden = !(hasPayment && row.status === 'accepted_by_customer');
  chat.paymentButton.disabled = reported;
  chat.paymentButton.textContent = reported ? 'اعلام واریز ثبت شده' : 'اعلام واریز انجام‌شده';
  chat.timeline.scrollTop = chat.timeline.scrollHeight;
  return messages;
}
function createCustomerChatPanel(row, badge) {
  const panel = document.createElement('section'); panel.className = 'private-chat-panel account-hidden';
  panel.setAttribute('aria-label', 'گفت‌وگوی خصوصی با مدیریت');
  const heading = document.createElement('div'); heading.className = 'private-chat-heading';
  appendText(heading, 'strong', '', 'گفت‌وگوی خصوصی با مدیریت');
  appendText(heading, 'small', '', 'این گفتگو فقط برای حساب تو و مدیریت قابل مشاهده است.');
  const timeline = document.createElement('div'); timeline.className = 'private-chat-timeline'; timeline.setAttribute('aria-live', 'polite');
  const form = document.createElement('form'); form.className = 'private-chat-compose';
  const input = document.createElement('textarea'); input.rows = 2; input.maxLength = 2000; input.required = true;
  input.placeholder = 'پیام، پرسش دربارهٔ قیمت یا درخواست تخفیف…'; input.setAttribute('aria-label', 'پیام به مدیریت');
  const send = document.createElement('button'); send.type = 'submit'; send.className = 'btn btn-primary btn-small'; send.textContent = 'ارسال پیام';
  form.append(input, send);
  const actions = document.createElement('div'); actions.className = 'private-chat-actions';
  const acceptButton = document.createElement('button'); acceptButton.type = 'button'; acceptButton.className = 'btn btn-primary btn-small'; acceptButton.textContent = 'موافقت با پیشنهاد'; acceptButton.hidden = true;
  const paymentButton = document.createElement('button'); paymentButton.type = 'button'; paymentButton.className = 'btn btn-ghost btn-small'; paymentButton.textContent = 'اعلام واریز انجام‌شده'; paymentButton.hidden = true;
  const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'btn btn-ghost btn-small'; refresh.textContent = 'تازه‌سازی پیام‌ها';
  actions.append(acceptButton, paymentButton, refresh);
  const safety = document.createElement('small'); safety.className = 'private-chat-safety';
  safety.textContent = 'هرگز رمز کارت، CVV2، تاریخ انقضا، رمز پویا یا کد پیامکی را در چت نفرست.';
  const feedback = document.createElement('p'); feedback.className = 'private-chat-feedback'; feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite');
  const chat = {panel,timeline,acceptButton,paymentButton,feedback,badge};
  acceptButton.addEventListener('click', () => acceptOffer(row.id, acceptButton));
  refresh.addEventListener('click', () => loadCustomerChatMessages(row,chat).catch((error) => { feedback.textContent = 'دریافت پیام‌ها ناموفق بود: ' + (error.message || 'خطای ارتباط'); }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); const body = input.value.trim();
    if (!activeSession?.user || !body || send.disabled) return;
    send.disabled = true; feedback.textContent = 'در حال ارسال پیام…';
    try {
      const result = await supabase.from('purchase_request_messages').insert({request_id:row.id,sender_id:activeSession.user.id,sender_role:'customer',message_type:'text',body});
      if (result.error) throw result.error;
      input.value = ''; await loadCustomerChatMessages(row,chat); feedback.textContent = 'پیام ارسال شد.';
    } catch (error) { feedback.textContent = 'ارسال پیام ناموفق بود: ' + (error.message || 'خطای ارتباط'); }
    finally { send.disabled = false; }
  });
  paymentButton.addEventListener('click', async () => {
    if (!activeSession?.user || paymentButton.disabled) return;
    paymentButton.disabled = true; feedback.textContent = 'در حال ثبت اعلام واریز…';
    try {
      const result = await supabase.from('purchase_request_messages').insert({
        request_id:row.id,sender_id:activeSession.user.id,sender_role:'customer',message_type:'payment_reported',
        body:'واریز مبلغ توافق‌شده را انجام داده‌ام. لطفاً تراکنش را بررسی کن.'
      });
      if (result.error) throw result.error;
      await loadCustomerChatMessages(row,chat);
      feedback.textContent = 'اعلام واریز ارسال شد؛ تا بررسی واقعی تراکنش توسط مدیریت، اشتراک فعال نمی‌شود.';
    } catch (error) { paymentButton.disabled = false; feedback.textContent = 'ثبت اعلام واریز ناموفق بود: ' + (error.message || 'خطای ارتباط'); }
  });
  panel.append(heading,timeline,form,actions,safety,feedback);
  return chat;
}
function toggleCustomerChat(row, chat, button) {
  if (activeCustomerChat?.requestId === row.id) {
    closeCustomerChat(); chat.panel.classList.add('account-hidden'); button.textContent = 'گفت‌وگوی خصوصی با مدیریت'; return;
  }
  closeCustomerChat(); chat.panel.classList.remove('account-hidden'); button.textContent = 'بستن گفت‌وگو';
  activeCustomerChat = {requestId:row.id,channel:null,interval:null,panel:chat.panel,button};
  loadCustomerChatMessages(row,chat).catch((error) => { chat.feedback.textContent = error.message || 'دریافت گفتگو ناموفق بود.'; });
  const channel = supabase.channel('customer-purchase-chat-' + row.id)
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'purchase_request_messages',filter:'request_id=eq.' + row.id},() => {
      loadCustomerChatMessages(row,chat).catch((error) => { chat.feedback.textContent = error.message || 'به‌روزرسانی گفتگو ناموفق بود.'; });
    });
  activeCustomerChat.channel = channel;
  channel.subscribe((status) => { if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') chat.feedback.textContent = 'اتصال زنده برقرار نشد؛ تازه‌سازی دوره‌ای فعال است.'; });
  activeCustomerChat.interval = window.setInterval(() => {
    loadCustomerChatMessages(row,chat).catch((error) => { chat.feedback.textContent = error.message || 'تازه‌سازی خودکار ناموفق بود.'; });
  },20000);
}
function renderRequests(rows) {
  closeCustomerChat();
  const container = $('#accountRequests');
  container.replaceChildren();
  if (!rows.length) return setEmpty(container, 'هنوز درخواستی ثبت نکرده‌ای.');
  rows.forEach((row) => {
    const card = document.createElement('article'); card.className = 'account-list-card';
    const head = document.createElement('div'); head.className = 'account-list-head';
    appendText(head,'strong','',products.get(row.product_code)?.name_fa || row.product_code.toUpperCase());
    const badge = appendText(head,'span','request-status',statusLabel(row.status)); card.append(head);
    appendText(card,'p','account-list-meta',(row.purchase_type === 'one_time' ? 'خرید یک‌باره' : row.billing_interval === 'year' ? 'اشتراک سالانه' : 'اشتراک ماهانه') + ' · ' + formatDate(row.created_at));
    if (row.customer_note) appendText(card,'p','account-list-note','توضیح تو: ' + row.customer_note);
    if (row.quoted_amount_toman !== null && row.quoted_amount_toman !== undefined) appendText(card,'p','account-list-quote','مبلغ پیشنهادی: ' + formatToman(row.quoted_amount_toman));
    if (row.admin_response) appendText(card,'p','account-list-response','پاسخ مدیریت: ' + row.admin_response);
    if (row.status === 'offer_sent') {
      const accept = document.createElement('button'); accept.type = 'button'; accept.className = 'btn btn-primary btn-small';
      accept.textContent = 'پذیرفتن پیشنهاد'; accept.addEventListener('click', () => acceptOffer(row.id,accept)); card.append(accept);
    }
    if (row.status === 'accepted_by_customer') appendText(card,'p','account-list-meta','پیشنهاد پذیرفته شده است؛ اگر پرداخت را انجام دادی، از داخل گفتگو اعلام واریز کن.');
    const chatButton = document.createElement('button'); chatButton.type = 'button'; chatButton.className = 'btn btn-ghost btn-small';
    chatButton.textContent = 'گفت‌وگوی خصوصی با مدیریت';
    const chat = createCustomerChatPanel(row,badge);
    chatButton.addEventListener('click',() => toggleCustomerChat(row,chat,chatButton));
    card.append(chatButton,chat.panel); container.append(card);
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
      smart_planning: 'برنامه‌ریزی هوشمند',
      video_studio: 'استودیوی ویدیو · Pro تا ۱ دقیقه، Plus تا ۳ دقیقه، Max تا ۵ دقیقه'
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
      closeCustomerChat();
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
