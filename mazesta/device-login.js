import { supabase } from "./auth-client.js";
import { TurnstileGate } from "./turnstile.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const requestId = params.get("request_id") || "";
const requestKey = params.get("request_key") || "";
const code = (params.get("code") || "").toUpperCase();
let requestValid = false;
let busy = false;
const loginCaptcha = new TurnstileGate({ container: $("loginTurnstile"), status: $("loginCaptchaStatus") });

function status(message,error=false){$("deviceStatus").textContent=String(message||"");$("deviceStatus").classList.toggle("error",!!error);}
async function invoke(action,extra={}){const result=await supabase.functions.invoke("desktop-device-auth",{body:{action,request_id:requestId,request_key:requestKey,code,...extra}});if(result.error)throw new Error(result.error.message||"ارتباط با سرویس ورود ناموفق بود.");if(result.data?.error)throw new Error(result.data.error);return result.data||{};}
function show(id){$(id).classList.remove("device-hidden");}
function hide(id){$(id).classList.add("device-hidden");}
async function refreshSession(){
 const result=await supabase.auth.getSession();
 const user=result.data.session?.user;
 if(user?.email){$("accountEmail").textContent=user.email;hide("loginPanel");show("accountPanel");return true;}
 hide("accountPanel");show("loginPanel");await loginCaptcha.mount();return false;
}
async function init(){
 if(!requestId||!requestKey||! /^[A-HJ-NP-Z2-9]{8}$/.test(code)){status("پیوند ورود کامل یا معتبر نیست. از داخل برنامه یک لینک تازه بساز.",true);return;}
 try{
  const details=await invoke("details");
  requestValid=true;
  $("deviceCode").textContent=details.user_code||code;
  $("deviceLabel").textContent=details.device_label||"MAZESTA Desktop";
  $("expiresAt").textContent=new Date(details.expires_at).toLocaleString("fa-IR");
  if(details.status!=="pending"){status("این درخواست دیگر در انتظار تأیید نیست. از برنامه یک لینک تازه بساز.",true);return;}
  await refreshSession();
  status("پیوند معتبر است. کد را با برنامه مقایسه کن و سپس اتصال را تأیید کن.");
 }catch(error){status(error.message||"پیوند ورود معتبر نیست یا منقضی شده است.",true);}
}
$("loginForm").addEventListener("submit",async(event)=>{
 event.preventDefault();if(busy||!requestValid)return;busy=true;$("loginButton").disabled=true;
 try{
  const captchaToken=loginCaptcha.getToken();
  const options=captchaToken?{captchaToken}:{};
  const result=await supabase.auth.signInWithPassword({email:$("loginEmail").value.trim().toLowerCase(),password:$("loginPassword").value,options});
  if(result.error)throw result.error;
  $("loginPassword").value="";await refreshSession();status("ورود سایت انجام شد. حالا کد برنامه را مقایسه و اتصال را تأیید کن.");
 }catch(error){status(error.message||"ورود به حساب انجام نشد.",true);}
 finally{loginCaptcha.reset();loginCaptcha.mount().catch(()=>{});busy=false;$("loginButton").disabled=false;}
});
$("approveButton").addEventListener("click",async()=>{
 if(busy||!requestValid)return;
 if(!window.confirm("آیا کد این صفحه دقیقاً با کد نمایش‌داده‌شده در برنامه یکسان است و می‌خواهی این دستگاه را به حساب فعلی متصل کنی؟"))return;
 busy=true;$("approveButton").disabled=true;status("در حال بررسی اشتراک و محدودیت دستگاه‌ها…");
 try{
  const result=await invoke("approve");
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
