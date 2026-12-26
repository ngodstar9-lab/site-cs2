import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { SecureStorage } from '@capnative/capacitor-secure-storage';
import { parseAuthCallback, isSubscriptionActive } from './auth-utils.js';
import { getEmailLinkLimitState, recordEmailLinkAttempt, formatEmailLinkWait } from './email-limit.js';
import {
  createOfflineStudyState,
  normalizeOfflineStudyState,
  localStudyDayKey,
  addStudyTask,
  toggleStudyTask,
  removeStudyTask,
  getDailyStudyStats,
  recordOfflineFocusSession,
  addOfflineFlashcard,
  getNextOfflineFlashcard,
  getUpcomingOfflineFlashcard,
  reviewOfflineFlashcard,
  getExamCountdown,
  getStudyStreak
} from './offline-study.js';

const DesktopBridge = registerPlugin('DesktopBridge');

const $ = id => document.getElementById(id);
const cfg = window.MAZESTA_MOBILE_CONFIG || {};
const base = String(cfg.authUrl || '').replace(/\/$/, '');
const publicKey = String(cfg.publishableKey || '');
const redirectTo = String(cfg.emailRedirectTo || 'com.mazesta.astral://auth/callback');
const sessionKey = 'mazesta_astral_refresh_v1';
let session = null;
let user = null;
let busy = false;
let refreshPromise = null;
let restorePromise = null;
let lastHandledCallback = '';
let processingCallback = '';
let lastEmail = '';
let resendTimer = null;
let activeRequestId = '';
let products = [];
let purchaseRequests = [];
let messagesLoading = false;
const activeChatStorageKey = 'mazesta_astral_active_purchase_chat_v1';
const desktopBridgeStorageKey = 'mazesta_astral_desktop_bridge_v1';
let desktopBridgeSettings = null;
let planFeatures = [];
let userRole = 'customer';
const emailAttemptMemory = new Map();

function setStatus(message, kind) {
  const box = $('status');
  box.textContent = message;
  box.className = 'status' + (kind ? ' ' + kind : '');
  box.classList.remove('hidden');
}
function clearStatus() { $('status').classList.add('hidden'); }
function safeError(error) {
  const message = String(error && error.message || '');
  const code = String(error && error.code || '');
  if (Number(error && error.status) === 429 || /rate limit|too many requests|over_email_send_rate_limit/i.test(message + ' ' + code)) return 'سرویس ایمیل فعلاً درخواست‌های جدید را محدود کرده است. پشت‌سرهم تلاش نکن؛ کمی بعد دوباره امتحان کن. اگر ادامه داشت، محدودیت ارسال ایمیل باید در تنظیمات سرویس بررسی شود.';
  if (/redirect|url not allowed|not whitelisted/i.test(message)) return 'پیوند بازگشت برنامه هنوز در تنظیمات ورود فعال نشده است.';
  if (/network|fetch|timeout|aborterror/i.test(message)) return 'اتصال اینترنت برقرار نیست؛ اتصال را بررسی کن.';
  if (/expired|invalid|token|otp_expired|refresh_token_not_found/i.test(message + ' ' + code)) return 'لینک ورود نامعتبر یا منقضی شده است؛ لینک تازه بگیر.';
  return 'عملیات انجام نشد. اطلاعات را بررسی و دوباره تلاش کن.';
}
async function request(path, options) {
  options = options || {};
  if (!base || !publicKey) throw new Error('missing_config');
  const headers = { apikey: publicKey, Accept: 'application/json' };
  if (options.token) headers.Authorization = 'Bearer ' + options.token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(base + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal
    });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch (_) {}
    if (!response.ok) {
      const error = new Error(String(data.msg || data.message || data.error_description || data.error || 'request_failed'));
      error.status = response.status;
      error.code = data.error_code || data.code || '';
      throw error;
    }
    return data;
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('network_timeout');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}
async function saveRefreshToken(value) {
  if (Capacitor.isNativePlatform() && value) await SecureStorage.set({ key: sessionKey, value: value });
}
async function removeRefreshToken() {
  if (Capacitor.isNativePlatform()) {
    try { await SecureStorage.remove({ key: sessionKey }); } catch (_) {}
  }
}
async function loadUser(token) {
  const profile = await request('/auth/v1/user', { token: token });
  if (!profile || !profile.id) throw new Error('invalid_session');
  return profile;
}
function showAuthView() {
  $('accountView').classList.add('hidden');
  $('sentView').classList.add('hidden');
  $('authView').classList.remove('hidden');
}

async function showAccount() {
  $('authView').classList.add('hidden');
  $('sentView').classList.add('hidden');
  $('accountView').classList.remove('hidden');
  $('accountEmail').textContent = user && user.email ? user.email : '—';
  clearStatus();
  await initializeOfflineStudy();
  await loadWorkspace();
}
async function loadSubscription() {
  const box = $('subscriptionInfo');
  box.textContent = 'در حال دریافت وضعیت اشتراک…';
  box.className = 'info';
  try {
    const path = '/rest/v1/subscriptions?select=plan_code,status,starts_at,expires_at,revoked_at,created_at&user_id=eq.' +
      encodeURIComponent(user.id) + '&order=created_at.desc&limit=1';
    const rows = await request(path, { token: session.access_token });
    const row = Array.isArray(rows) ? rows[0] : null;
    const planCode = String(row && row.plan_code || '').toLowerCase();
    const end = row && row.expires_at ? new Date(row.expires_at) : null;
    const active = isSubscriptionActive(row, Date.now());
    const names = { plus: 'Plus', pro: 'Pro', max: 'Max' };
    $('planName').textContent = names[planCode] || (planCode ? planCode.toUpperCase() : 'بدون اشتراک');
    $('planStatus').textContent = active ? 'فعال' : (row ? 'غیرفعال' : 'بدون اشتراک');
    $('expiry').textContent = end && Number.isFinite(end.getTime()) ? end.toLocaleDateString('fa-IR') : '—';
    $('accountPlanCopy').textContent = $('planName').textContent;
    $('accountStatusCopy').textContent = $('planStatus').textContent;
    box.textContent = active ? 'اشتراک این حساب فعال است.' : 'برای این حساب اشتراک فعالی ثبت نشده است.';
    if (active) box.classList.add('ok');
    return { planCode, active };
  } catch (_) {
    $('planName').textContent = '—'; $('planStatus').textContent = 'نامشخص'; $('expiry').textContent = '—';
    box.textContent = 'وضعیت اشتراک فعلاً دریافت نشد؛ اتصال اینترنت را بررسی کن.'; box.classList.add('error');
    return { planCode: '', active: false };
  }
}
function setTab(name) {
  document.querySelectorAll('.mobile-tabs [data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === name));
  document.querySelectorAll('.workspace-page').forEach(page => page.classList.toggle('hidden', page.id !== 'tab-' + name));
}
function featureLabel(key) {
  return ({astral_ai:'هوش مصنوعی ASTRAL',learning_center:'مرکز یادگیری',translation_tools:'جعبه‌ابزار حرفه‌ای',smart_tutor:'معلم هوشمند',math_solver:'حل‌یار ریاضی',exam_prep:'آمادگی امتحان',homework_inbox:'صندوق تکالیف',smart_planning:'برنامه‌ریزی هوشمند'})[key] || key;
}
async function loadFeatures() {
  const [matrix, overrides, profile] = await Promise.all([
    request('/rest/v1/subscription_plan_features?select=plan_code,feature_key,label_fa,description_fa,included,sort_order&order=sort_order.asc',{token:session.access_token}),
    request('/rest/v1/subscription_feature_overrides?select=feature_key,enabled&user_id=eq.'+encodeURIComponent(user.id),{token:session.access_token}),
    request('/rest/v1/profiles?select=role&id=eq.'+encodeURIComponent(user.id)+'&limit=1',{token:session.access_token}).catch(()=>[])
  ]);
  userRole = profile?.[0]?.role === 'admin' ? 'admin' : 'customer';
  const sub = await request('/rest/v1/subscriptions?select=plan_code,status,starts_at,expires_at,revoked_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc&limit=1',{token:session.access_token}).catch(()=>[]);
  const row = sub?.[0];
  const plan = String(row?.plan_code||'').toLowerCase();
  const active = isSubscriptionActive(row,Date.now());
  const overrideMap = new Map((overrides||[]).map(x=>[x.feature_key,x.enabled]));
  planFeatures = (matrix||[]).filter(x=>x.plan_code===plan && x.included && active && overrideMap.get(x.feature_key)!==false);
  (overrides||[]).forEach(x=>{if(x.enabled && !planFeatures.some(f=>f.feature_key===x.feature_key)) planFeatures.push({feature_key:x.feature_key,label_fa:featureLabel(x.feature_key),description_fa:'دسترسی اختصاصی حساب',included:true});});
  const chips=$('homeFeatures'); chips.replaceChildren();
  $('featureCount').textContent=planFeatures.length+' قابلیت';
  if(!planFeatures.length){chips.textContent='در حال حاضر قابلیت اشتراکی فعالی ثبت نشده است.';}
  planFeatures.forEach(f=>{const el=document.createElement('span');el.className='feature-chip';el.textContent=f.label_fa||featureLabel(f.feature_key);chips.append(el);});
  const grid=$('featureGrid');grid.replaceChildren();
  if(!planFeatures.length){const p=document.createElement('p');p.className='muted';p.textContent='با فعال شدن پلن، قابلیت‌های مجاز در این قسمت نمایش داده می‌شوند.';grid.append(p);}
  planFeatures.forEach(f=>{const card=document.createElement('article');card.className='panel feature-card';const h=document.createElement('h3');h.textContent=f.label_fa||featureLabel(f.feature_key);const d=document.createElement('p');d.className='muted';d.textContent=f.description_fa||'این قابلیت در ماتریس اشتراک حساب فعال است.';const state=document.createElement('span');state.className='active-pill';state.textContent='دسترسی فعال';card.append(h,d,state);grid.append(card);});
}
async function loadProducts() {
  const rows=await request('/rest/v1/store_products?select=code,name_fa,tagline_fa,description_fa,billing_interval,is_active,checkout_enabled&is_active=eq.true&order=sort_order.asc',{token:session.access_token});
  products=Array.isArray(rows)?rows:[];
  const select=$('productSelect');select.replaceChildren();
  products.forEach(p=>{const o=document.createElement('option');o.value=p.code;o.textContent=p.name_fa||p.code;select.append(o);});
}
const requestLabels={new:'در انتظار بررسی',reviewing:'در حال بررسی',offer_sent:'پیشنهاد ارسال شد',accepted_by_customer:'پذیرفته‌شده',rejected:'رد شده',completed:'تکمیل شده',cancelled:'لغو شده'};
async function loadRequests() {
  const rows=await request('/rest/v1/purchase_requests?select=id,product_code,purchase_type,billing_interval,customer_note,status,admin_response,quoted_amount_toman,created_at&user_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc&limit=30',{token:session.access_token});
  purchaseRequests=Array.isArray(rows)?rows:[];
  const list=$('requestList');list.replaceChildren();
  if(!rows.length){const p=document.createElement('div');p.className='panel muted';p.textContent='هنوز درخواستی ثبت نکرده‌ای.';list.append(p);return;}
  purchaseRequests.forEach(row=>{const card=document.createElement('article');card.className='panel request-card';const head=document.createElement('div');head.className='section-title';const name=document.createElement('strong');name.textContent=products.find(p=>p.code===row.product_code)?.name_fa||row.product_code.toUpperCase();const status=document.createElement('span');status.className='request-status';status.textContent=requestLabels[row.status]||row.status;head.append(name,status);const note=document.createElement('p');note.className='muted';note.textContent=(row.purchase_type==='one_time'?'خرید یک‌باره':'اشتراک '+(row.billing_interval==='year'?'سالانه':'ماهانه'))+' · '+new Date(row.created_at).toLocaleDateString('fa-IR');card.append(head,note);if(row.admin_response){const response=document.createElement('p');response.className='request-response';response.textContent='پاسخ مدیریت: '+row.admin_response;card.append(response);}if(row.quoted_amount_toman){const price=document.createElement('p');price.className='muted';price.textContent='مبلغ پیشنهادی: '+Number(row.quoted_amount_toman).toLocaleString('fa-IR')+' تومان';card.append(price);}const chat=document.createElement('button');chat.className='secondary';chat.type='button';chat.textContent='گفت‌وگوی خصوصی';chat.addEventListener('click',()=>openRequestChat(row).catch(e=>setStatus(safeError(e),'error')));card.append(chat);if(row.status==='offer_sent'){const accept=document.createElement('button');accept.className='secondary';accept.type='button';accept.textContent='پذیرفتن پیشنهاد';accept.addEventListener('click',()=>acceptOffer(row.id,accept));card.append(accept);}list.append(card);});
  return purchaseRequests;
}
async function acceptOffer(id,button){button.disabled=true;try{await request('/rest/v1/purchase_requests?id=eq.'+encodeURIComponent(id),{method:'PATCH',token:session.access_token,body:{status:'accepted_by_customer'}});await loadRequests();}catch(e){setStatus(safeError(e),'error');}finally{button.disabled=false;}}
async function openRequestChat(row, options = {}) {
  if (!row || !row.id) throw new Error('درخواست انتخاب‌شده معتبر نیست.');
  activeRequestId = row.id;
  $('messageHeading').textContent = 'گفت‌وگوی خصوصی · ' + (products.find(p => p.code === row.product_code)?.name_fa || row.product_code);
  $('messagePanel').classList.remove('hidden');
  if (options.persist !== false && Capacitor.isNativePlatform()) {
    try { await SecureStorage.set({ key: activeChatStorageKey, value: activeRequestId }); } catch (_) {}
  }
  await loadMessages();
  $('messagePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function loadMessages(options = {}) {
  if (!activeRequestId || !session || messagesLoading) return [];
  const requestedId = activeRequestId;
  messagesLoading = true;
  const refreshButton = $('refreshMessages');
  refreshButton.disabled = true;
  $('messageStatus').textContent = 'در حال دریافت پیام‌ها…';
  try {
    const rows = await request('/rest/v1/purchase_request_messages?select=id,sender_id,sender_role,message_type,body,quoted_amount_toman,card_holder,card_number,created_at&request_id=eq.' + encodeURIComponent(requestedId) + '&order=created_at.asc&limit=100', { token: session.access_token });
    if (requestedId !== activeRequestId) return [];
    const list = $('messageList');
    list.replaceChildren();
    if (!Array.isArray(rows) || rows.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'هنوز پیامی در این گفت‌وگو ثبت نشده است.';
      list.append(empty);
    } else {
      rows.forEach(row => {
        const bubble = document.createElement('article');
        bubble.className = 'message-bubble ' + (row.sender_id === user.id ? 'mine' : 'theirs');
        const who = document.createElement('small');
        who.textContent = row.sender_role === 'admin' ? 'مدیریت' : 'شما';
        const body = document.createElement('p');
        body.textContent = row.body;
        if (row.message_type === 'payment_details') {
          const details = document.createElement('p');
          details.textContent = 'مبلغ: ' + Number(row.quoted_amount_toman || 0).toLocaleString('fa-IR') + ' تومان · صاحب کارت: ' + (row.card_holder || '') + ' · شماره کارت: ' + (row.card_number || '');
          bubble.append(who, body, details);
        } else {
          bubble.append(who, body);
        }
        list.append(bubble);
      });
    }
    $('messageStatus').textContent = 'آخرین تازه‌سازی: ' + new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    if (options.scrollToBottom !== false) list.scrollTop = list.scrollHeight;
    return rows;
  } catch (error) {
    $('messageStatus').textContent = 'دریافت پیام‌ها ناموفق بود؛ دوباره تازه‌سازی کن.';
    throw error;
  } finally {
    messagesLoading = false;
    refreshButton.disabled = false;
  }
}
async function restoreActiveChat() {
  if (activeRequestId && purchaseRequests.some(row => row.id === activeRequestId)) {
    await loadMessages({ scrollToBottom: false });
    return;
  }
  if (activeRequestId && !purchaseRequests.some(row => row.id === activeRequestId)) activeRequestId = '';
  if (!Capacitor.isNativePlatform()) return;
  let saved = null;
  try { saved = await SecureStorage.get({ key: activeChatStorageKey }); } catch (_) {}
  if (!saved || !saved.value) return;
  const row = purchaseRequests.find(item => item.id === saved.value);
  if (row) await openRequestChat(row, { persist: false });
  else {
    try { await SecureStorage.remove({ key: activeChatStorageKey }); } catch (_) {}
  }
}
async function loadWorkspace() {
  $('accountEmail').textContent = user?.email || '—';
  $('accountEmailCopy').textContent = user?.email || '—';
  await loadSubscription();
  try {
    await Promise.all([loadFeatures(), loadProducts(), loadRequests()]);
    await restoreActiveChat();
  } catch (error) {
    setStatus('بخشی از اطلاعات فضای کاری بارگذاری نشد؛ اتصال را بررسی و تازه‌سازی کن.', 'error');
  }
}
async function submitPurchase(event){event.preventDefault();const code=$('productSelect').value;if(!code)return;const button=$('submitPurchase');button.disabled=true;try{await request('/rest/v1/purchase_requests',{method:'POST',token:session.access_token,body:{product_code:code,purchase_type:$('purchaseType').value,billing_interval:$('purchaseType').value==='one_time'?'month':$('billingInterval').value,customer_note:$('purchaseNote').value.trim()}});$('purchaseNote').value='';setStatus('درخواست خرید با موفقیت ثبت شد.','ok');await loadRequests();}catch(e){setStatus(safeError(e),'error');}finally{button.disabled=false;}}
async function sendMessage(event){event.preventDefault();if(!activeRequestId)return;const body=$('messageBody').value.trim();if(!body)return;const button=$('sendMessage');button.disabled=true;try{await request('/rest/v1/purchase_request_messages',{method:'POST',token:session.access_token,body:{request_id:activeRequestId,sender_id:user.id,sender_role:'customer',message_type:'text',body}});$('messageBody').value='';await loadMessages();}catch(e){setStatus(safeError(e),'error');}finally{button.disabled=false;}}
async function acceptTokens(tokens) {
  if (!tokens || !tokens.access_token || !tokens.refresh_token) throw new Error('invalid_link');
  const nextSession = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
  };
  await saveRefreshToken(nextSession.refresh_token);
  const nextUser = tokens.user || await loadUser(nextSession.access_token);
  session = nextSession;
  user = nextUser;
  await showAccount();
  setStatus('ورود به حساب MAZESTA ASTRAL با موفقیت انجام شد.', 'ok');
}
async function parseAuthLink(rawUrl) {
  const callback = parseAuthCallback(rawUrl);
  if (callback.kind === 'ignore') return false;
  if (callback.kind === 'error') throw new Error(callback.message || 'auth_failed');
  const tokens = callback.kind === 'token_hash'
    ? await request('/auth/v1/verify', {
        method: 'POST',
        body: { token_hash: callback.token_hash, type: callback.type }
      })
    : callback.tokens;
  await acceptTokens(tokens);
  return true;
}
async function handleLink(rawUrl) {
  if (!rawUrl || rawUrl === lastHandledCallback || rawUrl === processingCallback) return;
  let callback;
  try { callback = parseAuthCallback(rawUrl); }
  catch (error) {
    if (!String(rawUrl).startsWith('com.mazesta.astral://auth/callback')) return;
    lastHandledCallback = rawUrl;
    showAuthView();
    setStatus(safeError(error), 'error');
    return;
  }
  if (callback.kind === 'ignore') return;
  if (callback.kind === 'error') {
    lastHandledCallback = rawUrl;
    showAuthView();
    setStatus(safeError(new Error(callback.message || 'auth_failed')), 'error');
    return;
  }

  // Prevent duplicate launch/appUrlOpen delivery while a callback is being
  // exchanged. Mark it handled only after success so a transient network
  // failure does not permanently block retrying the same email link.
  processingCallback = rawUrl;
  try {
    await parseAuthLink(rawUrl);
    lastHandledCallback = rawUrl;
  } catch (error) {
    showAuthView();
    setStatus(safeError(error), 'error');
  } finally {
    if (processingCallback === rawUrl) processingCallback = '';
  }
}
function isInvalidRefreshToken(error) {
  const message = String(error && error.message || '');
  const code = String(error && error.code || '');
  return /refresh_token_not_found|invalid refresh token|refresh token not found|expired_session|invalid_session/i.test(message + ' ' + code);
}

async function restoreSession() {
  if (!Capacitor.isNativePlatform()) return;
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    let attemptedRefreshToken = '';
    try {
      const stored = await SecureStorage.get({ key: sessionKey });
      if (!stored || !stored.value) return;
      attemptedRefreshToken = stored.value;

      const tokens = await request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        body: { refresh_token: attemptedRefreshToken }
      });
      if (!tokens.access_token || !tokens.refresh_token) throw new Error('invalid_session');
      const nextSession = {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
      };
      await saveRefreshToken(nextSession.refresh_token);
      const nextUser = tokens.user || await loadUser(nextSession.access_token);
      session = nextSession;
      user = nextUser;
      await showAccount();
    } catch (error) {
      // Do not let a stale restore attempt erase a newer login completed
      // while the network request was still in flight.
      if (!session || session.refresh_token === attemptedRefreshToken) {
        session = null;
        user = null;
      }

      // Remove only the exact expired token this restore tried to use.
      // A newer callback may already have written another token to Keystore.
      if (attemptedRefreshToken && isInvalidRefreshToken(error)) {
        try {
          const latest = await SecureStorage.get({ key: sessionKey });
          if (latest && latest.value === attemptedRefreshToken) await removeRefreshToken();
        } catch (_) {}
      }
      setStatus(safeError(error), 'error');
    }
  })();

  try {
    return await restorePromise;
  } finally {
    restorePromise = null;
  }
}

async function refreshSession() {
  if (!session) throw new Error('missing_session');
  if (session.expires_at - Date.now() > 90000) return false;
  if (refreshPromise) return refreshPromise;

  const oldRefreshToken = session.refresh_token;
  refreshPromise = (async () => {
    const tokens = await request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: oldRefreshToken }
    });
    if (!tokens.access_token || !tokens.refresh_token) throw new Error('expired_session');
    const nextSession = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: Date.now() + Number(tokens.expires_in || 3600) * 1000
    };
    await saveRefreshToken(nextSession.refresh_token);
    session = nextSession;
    user = tokens.user || await loadUser(nextSession.access_token);
    return true;
  })();

  try {
    return await refreshPromise;
  } catch (error) {
    if (isInvalidRefreshToken(error)) {
      session = null;
      user = null;
      try { await removeRefreshToken(); } catch (_) {}
      showAuthView();
      setStatus('نشست ورود منقضی شده است؛ دوباره با ایمیل وارد شو.', 'error');
    }
    throw error;
  } finally {
    refreshPromise = null;
  }
}

async function onAppResume() {
  if (!Capacitor.isNativePlatform()) return;
  if (!session) return restoreSession();
  try {
    await refreshSession();
    if (!session) return;
    user = await loadUser(session.access_token);
    await showAccount();
  } catch (error) {
    if (session) setStatus(safeError(error), 'error');
  }
}

async function emailBucketKey(email) {
  const normalized = email.trim().toLowerCase();
  if (window.crypto?.subtle && window.TextEncoder) {
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
    return Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('');
  }
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

async function readEmailAttempts(email) {
  const key = await emailBucketKey(email);
  const storageKey = 'mazesta_astral_email_attempts_v1_' + key;
  try {
    const stored = await SecureStorage.get({ key: storageKey });
    const rows = stored?.value ? JSON.parse(stored.value) : [];
    return { key: storageKey, rows: Array.isArray(rows) ? rows : [] };
  } catch (_) {
    return { key: storageKey, rows: emailAttemptMemory.get(storageKey) || [] };
  }
}

async function saveEmailAttempts(key, rows) {
  emailAttemptMemory.set(key, rows);
  try {
    await SecureStorage.set({ key: key, value: JSON.stringify(rows) });
  } catch (_) {}
}

async function updateRetryEmailState() {
  const button = $('retryEmailButton');
  const hint = $('retryEmailHint');
  if (!lastEmail || $('sentView').classList.contains('hidden')) return;
  const { rows } = await readEmailAttempts(lastEmail);
  const state = getEmailLinkLimitState(rows);
  button.disabled = busy || !state.canSend;
  if (state.reason === 'cooldown') {
    button.textContent = 'ارسال دوباره پس از ' + formatEmailLinkWait(state.retryAt - Date.now());
    hint.textContent = 'برای جلوگیری از ارسال پشت‌سرهم، باید ۶۰ ثانیه از درخواست قبلی بگذرد.';
  } else {
    button.textContent = 'ارسال دوباره لینک';
    hint.textContent = 'فاصلهٔ امن بین ارسال‌ها ۶۰ ثانیه است؛ محدودیت‌های سمت سرویس هم همچنان فعال هستند.';
  }
}

function startRetryEmailTimer() {
  if (resendTimer) window.clearInterval(resendTimer);
  updateRetryEmailState().catch(() => {});
  resendTimer = window.setInterval(() => updateRetryEmailState().catch(() => {}), 1000);
}

async function sendEmailLink(email, isRetry = false) {
  if (busy) return;
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const displayName = $('displayName').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    setStatus('ایمیل را به شکل درست وارد کن.', 'error');
    return;
  }
  if (displayName.length > 80) {
    setStatus('نام نمایشی نباید بیشتر از ۸۰ نویسه باشد.', 'error');
    return;
  }

  let attemptKey = '';
  // Lock synchronously before the first await so rapid taps cannot send
  // concurrent requests using the same local rate-limit snapshot.
  busy = true;
  $('sendLink').disabled = true;
  $('retryEmailButton').disabled = true;

  try {
    const bucket = await readEmailAttempts(normalizedEmail);
    attemptKey = bucket.key;
    const state = getEmailLinkLimitState(bucket.rows);
    if (!state.canSend) {
      setStatus('برای جلوگیری از ارسال پشت‌سرهم، ' + formatEmailLinkWait(state.retryAt - Date.now()) + ' صبر کن.', 'error');
      return;
    }

    $('sendLink').textContent = 'در حال ارسال لینک امن…';
    if (isRetry) $('retryEmailButton').textContent = 'در حال ارسال…';
    clearStatus();

    try {
      await request('/auth/v1/otp?redirect_to=' + encodeURIComponent(redirectTo), {
        method: 'POST',
        body: {
          email: normalizedEmail,
          create_user: true,
          data: displayName ? { display_name: displayName } : {}
        }
      });
    } catch (error) {
      // A server-side 429 should also start the local 60-second cooldown.
      // Transient network failures do not consume the user's retry allowance.
      if (Number(error && error.status) === 429) {
        await saveEmailAttempts(attemptKey, recordEmailLinkAttempt(state.attempts));
      }
      throw error;
    }

    await saveEmailAttempts(attemptKey, recordEmailLinkAttempt(state.attempts));

    lastEmail = normalizedEmail;
    $('authView').classList.add('hidden');
    $('sentView').classList.remove('hidden');
    $('sentEmail').textContent = normalizedEmail;
    setStatus('لینک امن به ایمیلت ارسال شد. پوشهٔ Spam را هم بررسی کن.', 'ok');
    startRetryEmailTimer();
  } catch (error) {
    setStatus(safeError(error), 'error');
  } finally {
    busy = false;
    $('sendLink').disabled = false;
    $('sendLink').innerHTML = '<span>ارسال لینک امن ورود</span><b dir="ltr">CONTINUE →</b>';
    await updateRetryEmailState().catch(() => {});
  }
}

$('openStudentOverview').addEventListener('click',()=>void openStudentModule('overview'));
$('openStudentMistakes').addEventListener('click',()=>void openStudentModule('studentplus'));
$('openStudentAdaptive').addEventListener('click',()=>void openStudentModule('adaptive'));
$('openStudentHomework').addEventListener('click',()=>void openStudentModule('homework'));
$('openStudentExam').addEventListener('click',()=>void openStudentModule('examplans'));
$('openStudentMath').addEventListener('click',()=>void openStudentModule('mathlab'));
$('openStudentConceptMaps').addEventListener('click',()=>void openStudentModule('conceptmaps'));
$('openStudentRevision').addEventListener('click',()=>void openStudentModule('studentplus'));
$('openStudentFocus').addEventListener('click',()=>void openStudentModule('focus'));
$('openStudentFlashcards').addEventListener('click',()=>void openStudentModule('flashcards'));
$('openAgentFilesButton').addEventListener('click',()=>void openAgentFiles());

$('pcBridgeForm').addEventListener('submit', pairDesktopBridge);
$('pcOpenAstral').addEventListener('click', () => void openDesktopAstral());
$('pcForgetAddress').addEventListener('click', () => void forgetDesktopBridgeAddress());
$('emailForm').addEventListener('submit', event => {
  event.preventDefault();
  void sendEmailLink($('email').value);
});
$('retryEmailButton').addEventListener('click', () => void sendEmailLink(lastEmail, true));
$('editEmail').addEventListener('click', () => {
  if (resendTimer) window.clearInterval(resendTimer);
  resendTimer = null;
  $('sentView').classList.add('hidden');
  $('authView').classList.remove('hidden');
  $('email').value = lastEmail;
  $('email').focus();
  clearStatus();
});

document.querySelectorAll('.mobile-tabs [data-tab]').forEach(button=>button.addEventListener('click',()=>setTab(button.dataset.tab)));
$('purchaseForm').addEventListener('submit',submitPurchase);
$('loadRequests').addEventListener('click',()=>loadRequests().catch(e=>setStatus(safeError(e),'error')));
$('refreshMessages').addEventListener('click', () => loadMessages({ scrollToBottom: false }).catch(error => setStatus(safeError(error), 'error')));
$('closeMessages').addEventListener('click', async () => {
  $('messagePanel').classList.add('hidden');
  activeRequestId = '';
  if (Capacitor.isNativePlatform()) { try { await SecureStorage.remove({ key: activeChatStorageKey }); } catch (_) {} }
});
$('messageForm').addEventListener('submit',sendMessage);
$('refreshAccount').addEventListener('click', () => refreshWorkspaceData().catch(error => setStatus(safeError(error), 'error')));
async function refreshWorkspaceData() {
  await refreshSession();
  user = await loadUser(session.access_token);
  await loadWorkspace();
}
$('refresh').addEventListener('click', () => refreshWorkspaceData().catch(error => setStatus(safeError(error), 'error')));
$('logout').addEventListener('click', async () => {
  const token = session && session.access_token;
  session = null;
  user = null;
  activeRequestId = '';
  if (Capacitor.isNativePlatform()) { try { await SecureStorage.remove({ key: activeChatStorageKey }); } catch (_) {} }
  await removeRefreshToken();
  if (token) {
    try { await request('/auth/v1/logout', { method: 'POST', token: token, body: {} }); } catch (_) {}
  }
  $('accountView').classList.add('hidden');
  $('authView').classList.remove('hidden');
  setTab('home');
  setStatus('از حساب خارج شدی. برای ورود دوباره، ایمیلت را وارد کن.');
});

function normalizeDesktopBridgeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('آدرس اتصال رایانه را وارد کن.');
  let parsed;
  try { parsed = new URL(raw); } catch (_) { throw new Error('آدرس اتصال معتبر نیست.'); }
  if (parsed.protocol !== 'https:' || !parsed.hostname.toLowerCase().endsWith('.ts.net') ||
      parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.pathname && parsed.pathname !== '/')) {
    throw new Error('برای اتصال امن، آدرس HTTPS خصوصی Tailscale با دامنهٔ .ts.net را وارد کن.');
  }
  return parsed.origin;
}
async function restoreDesktopBridgeSettings() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const saved = await SecureStorage.get({ key: desktopBridgeStorageKey });
    desktopBridgeSettings = saved?.value ? JSON.parse(saved.value) : null;
  } catch (_) { desktopBridgeSettings = null; }
  if (desktopBridgeSettings && desktopBridgeSettings.baseUrl) {
    $('pcBridgeUrl').value = desktopBridgeSettings.baseUrl;
    $('pcDeviceName').value = desktopBridgeSettings.deviceName || 'MAZESTA Android';
    $('pcOpenAstral').disabled = false;
    $('pcConnectionStatus').textContent = 'آدرس رایانه ذخیره شده است. برای بازکردن ASTRAL کامل، دکمهٔ زیر را بزن.';
  }
}
async function pairDesktopBridge(event) {
  event.preventDefault();
  const button = $('pcPairButton');
  button.disabled = true;
  try {
    if (!Capacitor.isNativePlatform()) throw new Error('اتصال Device Bridge از نسخهٔ اندروید برنامه پشتیبانی می‌شود.');
    const baseUrl = normalizeDesktopBridgeUrl($('pcBridgeUrl').value);
    const code = String($('pcPairCode').value || '').trim();
    if (!/^\d{9}$/.test(code)) throw new Error('کد اتصال باید دقیقاً ۹ رقم باشد.');
    const deviceName = String($('pcDeviceName').value || 'MAZESTA Android').trim().slice(0, 64) || 'MAZESTA Android';
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    let response;
    try {
      response = await fetch(baseUrl + '/bridge/v1/health', {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: controller.signal
      });
    } finally { window.clearTimeout(timeout); }
    if (!response.ok) throw new Error('پل رایانه پاسخ معتبر نداد.');
    const health = await response.json();
    if (!health || health.bridge !== 'mazesta-device-bridge') throw new Error('این آدرس، پل رسمی MAZESTA ASTRAL نیست.');
    await SecureStorage.set({
      key: desktopBridgeStorageKey,
      value: JSON.stringify({ baseUrl, deviceName, savedAt: new Date().toISOString() })
    });
    desktopBridgeSettings = { baseUrl, deviceName };
    $('pcConnectionStatus').textContent = 'کد بررسی شد. در حال بازکردن فضای ASTRAL درون اپ…';
    await DesktopBridge.open({ url: baseUrl, pairingCode: code, deviceName });
    $('pcConnectionStatus').textContent = 'درخواست اتصال امن ثبت شد. پنجرهٔ ASTRAL رایانه باز شده است.';
  } catch (error) {
    const message = error && error.name === 'AbortError'
      ? 'پاسخی از رایانه دریافت نشد؛ اتصال Tailscale و روشن بودن ASTRAL را بررسی کن.'
      : (error && error.message) || safeError(error);
    $('pcConnectionStatus').textContent = message;
    setStatus(message, 'error');
    button.disabled = false;
  }
}
async function openDesktopAstral() {
  try {
    if (!desktopBridgeSettings || !desktopBridgeSettings.baseUrl) await restoreDesktopBridgeSettings();
    if (!desktopBridgeSettings || !desktopBridgeSettings.baseUrl) throw new Error('ابتدا گوشی را با کد یک‌بارمصرف رایانه متصل کن.');
    await DesktopBridge.open({ url: desktopBridgeSettings.baseUrl, deviceName: desktopBridgeSettings.deviceName || 'MAZESTA Android' });
  } catch (error) {
    setStatus((error && error.message) || safeError(error), 'error');
  }
}
async function forgetDesktopBridgeAddress() {
  try {
    if (Capacitor.isNativePlatform()) await SecureStorage.remove({ key: desktopBridgeStorageKey });
  } catch (_) {}
  desktopBridgeSettings = null;
  $('pcOpenAstral').disabled = true;
  $('pcConnectionStatus').textContent = 'آدرس ذخیره‌شده از این گوشی پاک شد. برای لغو مجوز قبلی، دستگاه را از رایانه با دستور --revoke حذف کن.';
}


const STUDY_TABS = [
  'overview','planner','flashcards','practice','notes','progress','focus','tutor',
  'library','exam','curriculum','adaptive','roadmap','homework','projects',
  'vocabulary','formulas','reading','labs','presentations','mathlab','conceptmaps',
  'examplans','habits','portfolio','studentplus','parents'
];
async function requireDesktopBridge() {
  if (!desktopBridgeSettings || !desktopBridgeSettings.baseUrl) await restoreDesktopBridgeSettings();
  if (!desktopBridgeSettings || !desktopBridgeSettings.baseUrl) {
    setTab('pc');
    setStatus('برای استفاده از ابزارهای آموزشی و فایل‌های ایجنت، ابتدا رایانه را در زبانهٔ «رایانه» متصل کن.','error');
    return false;
  }
  return true;
}
async function openStudentModule(tab) {
  try {
    if (!STUDY_TABS.includes(tab)) throw new Error('بخش آموزشی معتبر نیست.');
    if (!(await requireDesktopBridge())) return;
    await DesktopBridge.open({
      url: desktopBridgeSettings.baseUrl,
      deviceName: desktopBridgeSettings.deviceName || 'MAZESTA Android',
      view: 'study',
      studyTab: tab
    });
  } catch (error) {
    setStatus((error && error.message) || safeError(error),'error');
  }
}
async function openAgentFiles() {
  try {
    if (!(await requireDesktopBridge())) return;
    $('agentFilesStatus').textContent = 'در حال باز کردن فهرست فایل‌های مجاز ایجنت روی رایانه…';
    await DesktopBridge.open({
      url: desktopBridgeSettings.baseUrl,
      deviceName: desktopBridgeSettings.deviceName || 'MAZESTA Android',
      view: 'agent-files'
    });
    $('agentFilesStatus').textContent = 'فهرست فایل‌ها در پنجرهٔ ASTRAL باز شد. دانلودها در پوشهٔ Downloads گوشی ذخیره می‌شوند.';
  } catch (error) {
    $('agentFilesStatus').textContent = (error && error.message) || safeError(error);
    setStatus((error && error.message) || safeError(error),'error');
  }
}


const offlineMemoryStore = new Map();
const offlineStoragePrefix = 'mazesta_astral_offline_study_v1_';
let offlineStudyState = createOfflineStudyState();
let offlineStorageKey = '';
let offlineFocusInterval = null;
let offlineCurrentFlashcardId = '';
let offlineFlashcardRevealed = false;

function offlineId(prefix) {
  const random = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  return prefix + '-' + random;
}
function offlineDigits(value) {
  return new Intl.NumberFormat('fa-IR').format(Number(value) || 0);
}
async function initializeOfflineStudy() {
  if (offlineFocusInterval) window.clearInterval(offlineFocusInterval);
  offlineFocusInterval = null;
  offlineStudyState = createOfflineStudyState();
  const accountId = String(user?.id || '').trim();
  if (!accountId) { renderOfflineStudy(); return; }
  offlineStorageKey = offlineStoragePrefix + accountId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  let serialized = '';
  try {
    if (Capacitor.isNativePlatform()) {
      const stored = await SecureStorage.get({ key: offlineStorageKey });
      serialized = stored?.value || '';
    } else {
      serialized = offlineMemoryStore.get(offlineStorageKey) || '';
    }
  } catch (_) {
    serialized = '';
  }
  let raw = null;
  try { raw = serialized ? JSON.parse(serialized) : null; } catch (_) { raw = null; }
  const expiredRunningTimer = Boolean(raw?.timer?.running && Number(raw.timer.endsAt) > 0 && Number(raw.timer.endsAt) <= Date.now());
  offlineStudyState = normalizeOfflineStudyState(raw);
  if (expiredRunningTimer) {
    const minutes = Math.max(1, Math.round(Number(raw.timer.durationSeconds || 1500) / 60));
    offlineStudyState = recordOfflineFocusSession(offlineStudyState, minutes, localStudyDayKey());
    const duration = offlineStudyState.timer.durationSeconds;
    offlineStudyState.timer = { durationSeconds: duration, remainingSeconds: duration, running: false, endsAt: 0 };
    await persistOfflineStudy();
  }
  $('offlineDailyGoal').value = String(offlineStudyState.dailyGoalMinutes);
  $('offlineFocusPreset').value = String(offlineStudyState.timer.durationSeconds);
  renderOfflineStudy();
  if (offlineStudyState.timer.running) runOfflineFocusTicker();
}
async function persistOfflineStudy() {
  if (!offlineStorageKey) return;
  const serialized = JSON.stringify(offlineStudyState);
  offlineMemoryStore.set(offlineStorageKey, serialized);
  if (Capacitor.isNativePlatform()) {
    await SecureStorage.set({ key: offlineStorageKey, value: serialized });
  }
}
function renderOfflineStudy() {
  const today = localStudyDayKey();
  const stats = getDailyStudyStats(offlineStudyState, today);
  $('offlineTotalSessions').textContent = offlineDigits(offlineStudyState.focusSessions);
  $('offlineTotalMinutes').textContent = offlineDigits(offlineStudyState.focusMinutes);
  $('offlineStudyStreak').textContent = offlineDigits(getStudyStreak(offlineStudyState, today));
  $('offlineFocusToday').textContent = 'امروز: ' + offlineDigits(stats.minutes) + ' دقیقه از هدف ' + offlineDigits(offlineStudyState.dailyGoalMinutes) + ' دقیقه';
  $('offlineTaskProgress').textContent = offlineDigits(stats.taskPercent) + '٪';
  $('offlineFlashcardCount').textContent = offlineDigits(offlineStudyState.flashcards.length) + ' کارت';
  renderOfflineFocusTimer();
  renderOfflineTasks();
  renderOfflineFlashcard();
  renderOfflineExam();
  renderOfflineAchievements();
}
function renderOfflineFocusTimer() {
  const timer = offlineStudyState.timer;
  const remaining = timer.running
    ? Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000))
    : Math.max(0, timer.remainingSeconds);
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  $('offlineFocusClock').textContent = offlineDigits(minutes).padStart(2, '۰') + ':' + offlineDigits(seconds).padStart(2, '۰');
  const percent = timer.durationSeconds ? Math.min(100, Math.max(0, (1 - remaining / timer.durationSeconds) * 100)) : 0;
  $('offlineFocusProgress').style.width = percent + '%';
  $('offlineFocusStatus').textContent = timer.running
    ? 'در حال تمرکز؛ می‌توانی به بخش‌های دیگر بروی.'
    : remaining < timer.durationSeconds ? 'جلسه متوقف است؛ هر وقت آماده‌ای ادامه بده.' : 'یک بازه انتخاب کن و شروع کن.';
  $('offlineFocusStart').disabled = timer.running;
  $('offlineFocusPause').disabled = !timer.running;
}
function runOfflineFocusTicker() {
  if (offlineFocusInterval) window.clearInterval(offlineFocusInterval);
  offlineFocusInterval = window.setInterval(() => { void tickOfflineFocusTimer(); }, 500);
  void tickOfflineFocusTimer();
}
async function tickOfflineFocusTimer() {
  const timer = offlineStudyState.timer;
  if (!timer.running) { renderOfflineFocusTimer(); return; }
  if (timer.endsAt > Date.now()) { renderOfflineFocusTimer(); return; }
  const minutes = Math.max(1, Math.round(timer.durationSeconds / 60));
  const duration = timer.durationSeconds;
  if (offlineFocusInterval) window.clearInterval(offlineFocusInterval);
  offlineFocusInterval = null;
  offlineStudyState = recordOfflineFocusSession(offlineStudyState, minutes, localStudyDayKey());
  offlineStudyState.timer = { durationSeconds: duration, remainingSeconds: duration, running: false, endsAt: 0 };
  await persistOfflineStudy();
  renderOfflineStudy();
  setStatus('آفرین! یک جلسهٔ تمرکز ثبت شد. چند دقیقه استراحت کن.', 'ok');
}
async function startOfflineFocus() {
  const timer = offlineStudyState.timer;
  if (timer.running) return;
  if (timer.remainingSeconds <= 0) timer.remainingSeconds = timer.durationSeconds;
  timer.endsAt = Date.now() + timer.remainingSeconds * 1000;
  timer.running = true;
  await persistOfflineStudy();
  renderOfflineFocusTimer();
  runOfflineFocusTicker();
}
async function pauseOfflineFocus() {
  const timer = offlineStudyState.timer;
  if (!timer.running) return;
  timer.remainingSeconds = Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
  timer.running = false;
  timer.endsAt = 0;
  if (offlineFocusInterval) window.clearInterval(offlineFocusInterval);
  offlineFocusInterval = null;
  await persistOfflineStudy();
  renderOfflineFocusTimer();
}
async function resetOfflineFocus() {
  const timer = offlineStudyState.timer;
  if (offlineFocusInterval) window.clearInterval(offlineFocusInterval);
  offlineFocusInterval = null;
  timer.running = false;
  timer.endsAt = 0;
  timer.remainingSeconds = timer.durationSeconds;
  await persistOfflineStudy();
  renderOfflineFocusTimer();
}
function renderOfflineTasks() {
  const container = $('offlineTaskList');
  container.replaceChildren();
  const tasks = offlineStudyState.days[localStudyDayKey()]?.tasks || [];
  if (!tasks.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'هنوز مأموریتی ثبت نشده است؛ اولین کار امروزت را اضافه کن.';
    container.append(empty);
    return;
  }
  for (const task of tasks) {
    const row = document.createElement('div');
    row.className = 'offline-task' + (task.done ? ' done' : '');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = task.done;
    check.setAttribute('aria-label', 'تغییر وضعیت مأموریت');
    check.addEventListener('change', async () => {
      offlineStudyState = toggleStudyTask(offlineStudyState, task.id, localStudyDayKey());
      await persistOfflineStudy();
      renderOfflineStudy();
    });
    const main = document.createElement('div');
    main.className = 'offline-task-main';
    const title = document.createElement('b');
    title.textContent = task.title;
    const subject = document.createElement('small');
    subject.textContent = task.subject || 'عمومی';
    main.append(title, subject);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'offline-task-remove';
    remove.textContent = 'حذف';
    remove.setAttribute('aria-label', 'حذف مأموریت ' + task.title);
    remove.addEventListener('click', async () => {
      offlineStudyState = removeStudyTask(offlineStudyState, task.id, localStudyDayKey());
      await persistOfflineStudy();
      renderOfflineStudy();
    });
    row.append(check, main, remove);
    container.append(row);
  }
}
function renderOfflineFlashcard() {
  const card = getNextOfflineFlashcard(offlineStudyState, Date.now());
  const upcoming = card ? null : getUpcomingOfflineFlashcard(offlineStudyState, Date.now());
  offlineCurrentFlashcardId = card?.id || '';
  offlineFlashcardRevealed = false;
  $('offlineFlashcardFront').textContent = card
    ? card.question
    : upcoming ? 'کارت بعدی هنوز موعد مرورش نرسیده است.' : 'فعلاً کارتی برای مرور وجود ندارد. یک کارت جدید بساز.';
  $('offlineFlashcardAnswer').textContent = card ? card.answer : '';
  $('offlineFlashcardAnswer').classList.add('hidden');
  $('offlineFlashcardReveal').disabled = !card;
  $('offlineFlashcardKnown').disabled = !card;
  $('offlineFlashcardAgain').disabled = !card;
  $('offlineFlashcardReveal').textContent = 'نمایش پاسخ';
  $('offlineFlashcardHint').textContent = card
    ? 'این کارت آمادهٔ مرور است؛ پاسخ را ببین و میزان یادآوری را مشخص کن.'
    : upcoming ? 'کارت بعدی در ' + new Date(upcoming.dueAt).toLocaleDateString('fa-IR') + ' برای مرور آماده می‌شود.'
    : 'کارت‌ها در فاصله‌های ۱، ۳ و ۷ روزه برای مرور دوباره زمان‌بندی می‌شوند.';
}
function renderOfflineExam() {
  const days = getExamCountdown(offlineStudyState, new Date());
  const exam = offlineStudyState.exam;
  $('offlineExamCountdown').textContent = days === null
    ? 'هنوز تاریخ امتحانی ثبت نشده است.'
    : days === 0 ? 'امروز موعد «' + exam.title + '» است. با آرامش مرور نهایی را انجام بده.'
    : 'تا «' + exam.title + '» ' + offlineDigits(days) + ' روز باقی مانده است.';
  if (exam.title) $('offlineExamTitle').value = exam.title;
  if (exam.date) $('offlineExamDate').value = exam.date;
}
function renderOfflineAchievements() {
  const streak = getStudyStreak(offlineStudyState, localStudyDayKey());
  const items = [
    { label: 'شروع مسیر تمرکز', earned: offlineStudyState.focusSessions >= 1 },
    { label: '۵ جلسهٔ تمرکز', earned: offlineStudyState.focusSessions >= 5 },
    { label: '۳ روز استمرار', earned: streak >= 3 },
    { label: '۱۰ فلش‌کارت', earned: offlineStudyState.flashcards.length >= 10 }
  ];
  const container = $('offlineAchievements');
  container.replaceChildren();
  for (const item of items) {
    const badge = document.createElement('span');
    badge.className = 'offline-achievement' + (item.earned ? '' : ' locked');
    badge.textContent = (item.earned ? '✦ ' : '◇ ') + item.label;
    container.append(badge);
  }
}
async function addOfflineTaskFromForm(event) {
  event.preventDefault();
  const title = $('offlineTaskTitle').value.trim();
  if (!title) return;
  offlineStudyState = addStudyTask(offlineStudyState, {
    id: offlineId('task'), title, subject: $('offlineTaskSubject').value, day: localStudyDayKey()
  });
  $('offlineTaskTitle').value = '';
  await persistOfflineStudy();
  renderOfflineStudy();
}
async function addOfflineFlashcardFromForm(event) {
  event.preventDefault();
  const question = $('offlineFlashcardQuestion').value.trim();
  const answer = $('offlineFlashcardAnswerInput').value.trim();
  if (!question || !answer) return;
  const previousCount = offlineStudyState.flashcards.length;
  offlineStudyState = addOfflineFlashcard(offlineStudyState, { id: offlineId('card'), question, answer });
  if (offlineStudyState.flashcards.length === previousCount) {
    setStatus('ظرفیت فلش‌کارت‌ها پر شده یا متن کارت معتبر نیست.', 'error');
    return;
  }
  $('offlineFlashcardQuestion').value = '';
  $('offlineFlashcardAnswerInput').value = '';
  await persistOfflineStudy();
  renderOfflineStudy();
  setStatus('فلش‌کارت جدید ذخیره شد.', 'ok');
}
async function saveOfflineExam(event) {
  event.preventDefault();
  const title = $('offlineExamTitle').value.trim();
  const date = $('offlineExamDate').value;
  if (!title || !date) return;
  const today = localStudyDayKey();
  if (date < today) {
    setStatus('تاریخ هدف باید امروز یا در آینده باشد.', 'error');
    return;
  }
  offlineStudyState.exam = { title: title.slice(0, 120), date };
  await persistOfflineStudy();
  renderOfflineExam();
  setStatus('شمارش معکوس ذخیره شد.', 'ok');
}
async function markOfflineFlashcard(remembered) {
  if (!offlineCurrentFlashcardId) return;
  offlineStudyState = reviewOfflineFlashcard(offlineStudyState, offlineCurrentFlashcardId, remembered, Date.now());
  await persistOfflineStudy();
  renderOfflineStudy();
}
function attachOfflineStudyEvents() {
  $('offlineFocusStart').addEventListener('click', () => void startOfflineFocus().catch(error => setStatus(safeError(error), 'error')));
  $('offlineFocusPause').addEventListener('click', () => void pauseOfflineFocus().catch(error => setStatus(safeError(error), 'error')));
  $('offlineFocusReset').addEventListener('click', () => void resetOfflineFocus().catch(error => setStatus(safeError(error), 'error')));
  $('offlineFocusPreset').addEventListener('change', async () => {
    const seconds = Number($('offlineFocusPreset').value);
    if (![900, 1500, 2400, 3000].includes(seconds)) return;
    if (offlineStudyState.timer.running) await pauseOfflineFocus();
    offlineStudyState.timer = { durationSeconds: seconds, remainingSeconds: seconds, running: false, endsAt: 0 };
    await persistOfflineStudy();
    renderOfflineFocusTimer();
  });
  $('offlineDailyGoal').addEventListener('change', async () => {
    const goal = Number($('offlineDailyGoal').value);
    if (![30, 60, 90, 120, 180].includes(goal)) return;
    offlineStudyState.dailyGoalMinutes = goal;
    await persistOfflineStudy();
    renderOfflineStudy();
  });
  $('offlineTaskForm').addEventListener('submit', event => void addOfflineTaskFromForm(event).catch(error => setStatus(safeError(error), 'error')));
  $('offlineFlashcardForm').addEventListener('submit', event => void addOfflineFlashcardFromForm(event).catch(error => setStatus(safeError(error), 'error')));
  $('offlineExamForm').addEventListener('submit', event => void saveOfflineExam(event).catch(error => setStatus(safeError(error), 'error')));
  $('offlineFlashcardReveal').addEventListener('click', () => {
    if (!offlineCurrentFlashcardId) return;
    offlineFlashcardRevealed = !offlineFlashcardRevealed;
    $('offlineFlashcardAnswer').classList.toggle('hidden', !offlineFlashcardRevealed);
    $('offlineFlashcardReveal').textContent = offlineFlashcardRevealed ? 'پنهان‌کردن پاسخ' : 'نمایش پاسخ';
  });
  $('offlineFlashcardKnown').addEventListener('click', () => {
    if (!offlineFlashcardRevealed) { setStatus('اول پاسخ کارت را نمایش بده.', 'error'); return; }
    void markOfflineFlashcard(true).catch(error => setStatus(safeError(error), 'error'));
  });
  $('offlineFlashcardAgain').addEventListener('click', () => {
    if (!offlineFlashcardRevealed) { setStatus('اول پاسخ کارت را نمایش بده.', 'error'); return; }
    void markOfflineFlashcard(false).catch(error => setStatus(safeError(error), 'error'));
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && offlineStudyState.timer.running) void tickOfflineFocusTimer();
  });
}
attachOfflineStudyEvents();

async function boot() {
  try {
    await restoreDesktopBridgeSettings();
    if (Capacitor.isNativePlatform()) {
      await App.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack) window.history.back();
        else App.exitApp();
      });
      // Register listeners before reading the initial launch URL so a callback
      // arriving during startup cannot be missed.
      await App.addListener('appUrlOpen', event => { void handleLink(event.url); });
      await App.addListener('appStateChange', state => {
        if (state && state.isActive) void onAppResume();
      });
      const opened = await App.getLaunchUrl();
      if (opened && opened.url) await handleLink(opened.url);
    }
  } catch (error) {
    console.warn('MAZESTA Android app initialization:', error);
  }
  if ($('accountView').classList.contains('hidden')) await restoreSession();
}
boot().catch(() => setStatus('برنامه آماده نشد؛ آن را دوباره باز کن.', 'error'));