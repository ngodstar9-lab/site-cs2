import { supabase, MAZESTA_VERIFY_URL } from "./auth-client.js";
import { TurnstileGate } from "./turnstile.js";

const $ = (id) => document.getElementById(id);
const PENDING_DEVICE_AUTH_KEY = "mazesta.desktop-device-login.pending.v1";
const PENDING_DEVICE_AUTH_FLOW_KEY = "mazesta.desktop-device-login.flow.v1";
const params = new URLSearchParams(location.search);
const resumeRequested = params.get("resume") === "1";

function readPendingDeviceAuth() {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_DEVICE_AUTH_KEY) || "null");
    if (!value || typeof value !== "object") return null;
    const expiresAt = Date.parse(value.expires_at || "");
    const valid = /^[0-9a-f-]{36}$/i.test(String(value.request_id || "")) &&
      /^[A-Za-z0-9_-]{40,100}$/.test(String(value.request_key || "")) &&
      /^[A-HJ-NP-Z2-9]{8}$/.test(String(value.code || "").toUpperCase()) &&
      Number.isFinite(expiresAt) && expiresAt > Date.now();
    return valid ? { ...value, code: String(value.code).toUpperCase() } : null;
  } catch {
    return null;
  }
}

const savedDeviceAuth = resumeRequested ? readPendingDeviceAuth() : null;
let requestId = savedDeviceAuth?.request_id || params.get("request_id") || "";
let requestKey = savedDeviceAuth?.request_key || params.get("request_key") || "";
let code = String(savedDeviceAuth?.code || params.get("code") || "").toUpperCase();
let requestExpiresAt = savedDeviceAuth?.expires_at || "";
let requestValid = false;
let busy = false;
let magicLinkLastSentEmail = "";
let magicLinkResendUntil = 0;
let magicLinkCooldownTimer = null;
const loginCaptcha = new TurnstileGate({ container: $("loginTurnstile"), status: $("loginCaptchaStatus") });

function savePendingDeviceAuth(expiresAt) {
  const payload = {
    request_id: requestId,
    request_key: requestKey,
    code,
    expires_at: expiresAt
  };
  localStorage.setItem(PENDING_DEVICE_AUTH_KEY, JSON.stringify(payload));
}

function savePendingDeviceAuthFlow() {
  localStorage.setItem(PENDING_DEVICE_AUTH_FLOW_KEY, JSON.stringify({
    request_id: requestId,
    expires_at: requestExpiresAt
  }));
}

function clearPendingDeviceAuthFlow() {
  try { localStorage.removeItem(PENDING_DEVICE_AUTH_FLOW_KEY); } catch { /* storage may be unavailable */ }
}

function clearPendingDeviceAuth() {
  try {
    localStorage.removeItem(PENDING_DEVICE_AUTH_KEY);
    localStorage.removeItem(PENDING_DEVICE_AUTH_FLOW_KEY);
  } catch { /* storage may be unavailable */ }
}

function updateMagicLinkButton() {
  const button = $("magicLinkButton");
  if (!button) return;
  const remaining = Math.max(0, Math.ceil((magicLinkResendUntil - Date.now()) / 1000));
  button.disabled = busy || remaining > 0;
  button.textContent = remaining > 0
    ? "ارسال دوباره پس از " + remaining + " ثانیه"
    : (magicLinkLastSentEmail ? "ارسال دوباره لینک امن" : "ورود با لینک امن ایمیل");
  if (remaining <= 0 && magicLinkCooldownTimer) {
    clearInterval(magicLinkCooldownTimer);
    magicLinkCooldownTimer = null;
  }
}

function startMagicLinkCooldown() {
  magicLinkResendUntil = Date.now() + 60_000;
  updateMagicLinkButton();
  if (magicLinkCooldownTimer) clearInterval(magicLinkCooldownTimer);
  magicLinkCooldownTimer = setInterval(updateMagicLinkButton, 1000);
}

function status(message,error=false){$("deviceStatus").textContent=String(message||"");$("deviceStatus").classList.toggle("error",!!error);}
async function invoke(action,extra={}){const result=await supabase.functions.invoke("desktop-device-auth",{body:{action,request_id:requestId,request_key:requestKey,code,...extra}});if(result.error)throw new Error(result.error.message||"ارتباط با سرویس ورود ناموفق بود.");if(result.data?.error)throw new Error(result.data.error);return result.data||{};}
function show(id){$(id).classList.remove("device-hidden");}
function hide(id){$(id).classList.add("device-hidden");}
async function refreshSession(){
 const result=await supabase.auth.getSession();
 const user=result.data.session?.user;
 if(user?.email){
  $("accountEmail").textContent=user.email;hide("loginPanel");show("accountPanel");
  if(magicLinkCooldownTimer){clearInterval(magicLinkCooldownTimer);magicLinkCooldownTimer=null;}
  return true;
 }
 hide("accountPanel");show("loginPanel");await loginCaptcha.mount();updateMagicLinkButton();return false;
}
async function init(){
 if(!requestId||!requestKey||! /^[A-HJ-NP-Z2-9]{8}$/.test(code)){
  if(resumeRequested) clearPendingDeviceAuth();
  status("پیوند ورود کامل یا معتبر نیست. از داخل برنامه یک لینک تازه بساز.",true);return;
 }
 try{
  const details=await invoke("details");
  $("deviceCode").textContent=details.user_code||code;
  $("deviceLabel").textContent=details.device_label||"MAZESTA Desktop";
  $("expiresAt").textContent=new Date(details.expires_at).toLocaleString("fa-IR");
  if(details.status!=="pending"){
   clearPendingDeviceAuth();
   status("این درخواست دیگر در انتظار تأیید نیست. از برنامه یک لینک تازه بساز.",true);return;
  }
  requestValid=true;
  requestExpiresAt=details.expires_at;
  // Keep the short-lived device credentials in same-origin storage, not in the
  // email redirect URL. This lets the verified browser resume the exact request.
  savePendingDeviceAuth(requestExpiresAt);
  const cleanUrl=new URL(location.href);cleanUrl.search="?resume=1";cleanUrl.hash="";
  history.replaceState({},document.title,cleanUrl.pathname+cleanUrl.search);
  const signedIn = await refreshSession();
  if (signedIn) clearPendingDeviceAuthFlow();
  status("پیوند معتبر است. کد را با برنامه مقایسه کن و سپس اتصال را تأیید کن.");
 }catch(error){status(error.message||"پیوند ورود معتبر نیست یا منقضی شده است.",true);}
}
$("loginForm").addEventListener("submit",async(event)=>{
 event.preventDefault();if(busy||!requestValid)return;busy=true;$("loginButton").disabled=true;updateMagicLinkButton();
 try{
  const captchaToken=loginCaptcha.getToken();
  const options=captchaToken?{captchaToken}:{};
  const result=await supabase.auth.signInWithPassword({email:$("loginEmail").value.trim().toLowerCase(),password:$("loginPassword").value,options});
  if(result.error)throw result.error;
  $("loginPassword").value="";await refreshSession();clearPendingDeviceAuthFlow();status("ورود سایت انجام شد. حالا کد برنامه را مقایسه و اتصال را تأیید کن.");
 }catch(error){status(error.message||"ورود به حساب انجام نشد.",true);}
 finally{loginCaptcha.reset();loginCaptcha.mount().catch(()=>{});busy=false;$("loginButton").disabled=false;updateMagicLinkButton();}
});

async function sendMagicLinkLogin(){
 if(busy||!requestValid)return;
 const email=$("loginEmail").value.trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
  status("برای ورود با لینک امن، ابتدا ایمیل معتبر حساب MAZESTA را وارد کن.",true);$("loginEmail").focus();return;
 }
 if(Date.now()<magicLinkResendUntil){updateMagicLinkButton();return;}
 busy=true;$("magicLinkButton").disabled=true;$("loginButton").disabled=true;
 try{
  const captchaToken=loginCaptcha.getToken();
  // Use the exact already-approved callback URL. The pending device flow
  // is tracked in same-origin storage rather than adding an unapproved query URL.
  savePendingDeviceAuthFlow();
  const {error}=await supabase.auth.signInWithOtp({
   email,
   options:{
    emailRedirectTo:MAZESTA_VERIFY_URL,
    shouldCreateUser:false,
    ...(captchaToken?{captchaToken}:{})
   }
  });
  if(error)throw error;
  magicLinkLastSentEmail=email;
  $("magicLinkSentEmail").textContent=email;
  show("magicLinkSentPanel");
  status("لینک امن ورود ارسال شد. صندوق ورودی و Spam را بررسی کن؛ لینک را در همین مرورگر باز کن.");
  startMagicLinkCooldown();
 }catch(error){
  clearPendingDeviceAuthFlow();
  status(error.message||"ارسال لینک امن ورود ناموفق بود. ایمیل و اتصال را بررسی کن.",true);
 }finally{
  loginCaptcha.reset();loginCaptcha.mount().catch(()=>{});
  busy=false;$("loginButton").disabled=false;updateMagicLinkButton();
 }
}

$("magicLinkButton").addEventListener("click",sendMagicLinkLogin);
$("approveButton").addEventListener("click",async()=>{
 if(busy||!requestValid)return;
 if(!window.confirm("آیا کد این صفحه دقیقاً با کد نمایش‌داده‌شده در برنامه یکسان است و می‌خواهی این دستگاه را به حساب فعلی متصل کنی؟"))return;
 busy=true;$("approveButton").disabled=true;status("در حال بررسی اشتراک و محدودیت دستگاه‌ها…");
 try{
  const result=await invoke("approve");
  clearPendingDeviceAuth();
  hide("accountPanel");show("donePanel");
  status("اتصال دستگاه تأیید شد. به برنامه برگرد؛ ورود به‌صورت خودکار کامل می‌شود.");
 }catch(error){status(error.message||"تأیید دستگاه انجام نشد.",true);$("approveButton").disabled=false;}
 finally{busy=false;}
});
$("switchAccountButton").addEventListener("click",async()=>{
 try{await supabase.auth.signOut();await refreshSession();status("از حساب سایت خارج شدی. با حساب موردنظر وارد شو.");}catch(error){status(error.message,true);}
});
supabase.auth.onAuthStateChange((event,session)=>{if(event==="SIGNED_IN"&&session?.user?.email){queueMicrotask(()=>{refreshSession().catch(()=>{});});}});
init();
