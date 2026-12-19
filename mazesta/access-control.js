import { supabase } from "./auth-client.js";

const $ = (id) => document.getElementById(id);
const featureCatalog = [
  ["astral_ai","هوش مصنوعی اصلی ASTRAL","گفت‌وگوی عمومی و هسته هوش مصنوعی"],
  ["learning_center","مرکز یادگیری","برنامه درسی، تمرین، منابع و پیشرفت"],
  ["smart_tutor","معلم هوشمند","آموزش تعاملی و تمرین"],
  ["math_solver","حل‌یار ریاضی","ابزارهای حل و توضیح مسائل ریاضی"],
  ["exam_prep","آمادگی امتحان","آمادگی و برنامه امتحانی"],
  ["homework_inbox","صندوق تکالیف","ثبت و مدیریت تکالیف"],
  ["smart_planning","برنامه‌ریزی هوشمند","ساخت مسیر و برنامه هوشمند"],
  ["translation_tools","جعبه‌ابزار حرفه‌ای و تولید محتوا","Power Suite، Workbench، تصویر، PowerPoint، رسانه و ترجمه"],
  ["video_studio","استودیوی ساخت ویدیو","تبدیل متن به ویدیو؛ Pro تا ۱ دقیقه، Plus تا ۳ دقیقه و Max تا ۵ دقیقه"],
];
const pluginCatalog = [
  ["file_manager","مدیریت فایل امن","مدیریت فایل‌های فضای کاری"],["powershell_safe","PowerShell ایمن","بررسی‌های امن ویندوز"],
  ["ollama_tools","مدیریت Ollama","مدل‌های هوش مصنوعی محلی"],["powerpoint","Microsoft PowerPoint","ساخت فایل‌های ارائه"],
  ["openai_api","اتصال OpenAI / GPT API","اتصال اختیاری API"],["image_generation","استودیوی ساخت تصویر محلی","تولید تصویر محلی"],
  ["plugin_marketplace","بازارچه افزونه‌ها","مدیریت افزونه‌های داخلی"],["windows_agent","عامل ویندوز","اتوماسیون تأییدشده"],
  ["long_memory","حافظه بلندمدت","یادداشت‌های ماندگار"],["task_orchestrator","هماهنگ‌کننده چندمرحله‌ای","مدیریت کارهای چندمرحله‌ای"],
  ["media_studio","استودیوی رسانه","ابزارهای تصویر و ویدئو"],["office_studio","استودیوی Office","ساخت DOCX/XLSX/PPTX"],
  ["multi_provider","مدیریت چند ارائه‌دهنده","مدیریت مدل‌ها و ارائه‌دهنده‌ها"],["coding_studio","استودیوی برنامه‌نویسی","فضای توسعه و کدنویسی"],
  ["voice_assistant","دستیار صوتی","ابزارهای صوتی"],["control_center","مرکز کنترل و عیب‌یابی","پایش وضعیت برنامه"],
  ["prompt_library","کتابخانه پرامپت","ذخیره و استفاده مجدد از پرامپت‌ها"],["snippet_vault","گاوصندوق کد و متن","نگهداری قطعه‌کدها"],
  ["knowledge_vault","پایگاه دانش محلی","یادداشت‌ها و منابع"],["model_arena","مقایسه‌گر مدل‌ها","مقایسه پاسخ مدل‌ها"],
  ["prompt_chains","زنجیره پرامپت","اجرای زنجیره چندمرحله‌ای"],["text_lab","آزمایشگاه متن","پاک‌سازی و تحلیل متن"],
  ["data_lab","آزمایشگاه داده","ابزارهای CSV و JSON"],["regex_lab","کارگاه عبارت منظم","آزمایش Regex"],
  ["file_inspector","بازرس فایل","مشخصات و SHA-256 فایل"],["workspace_search","جست‌وجوی فضای کاری","جست‌وجوی فایل‌های متنی"],
  ["obsidian_vault","اتصال Obsidian Vault","یادداشت‌های Markdown"],["power_suite","MAZESTA Power Suite","ابزارهای حرفه‌ای"],
];
const planLabels = {plus:"Plus · ویدیو تا ۳ دقیقه",pro:"Pro · ویدیو تا ۱ دقیقه",max:"Max · ویدیو تا ۵ دقیقه و تمام قابلیت‌ها"};
const statusLabels = {active:"فعال",suspended:"تعلیق‌شده",revoked:"لغوشده",cancelled:"لغوشده",expired:"منقضی‌شده"};
const auditLabels = {
  subscription_granted:"فعال‌سازی یا تمدید اشتراک",subscription_suspend:"تعلیق اشتراک",subscription_revoke:"لغو اشتراک",
  plan_feature_overrides_updated:"تغییر استثناهای قابلیت پلن",plugin_access_updated:"تغییر مجوز افزونه",
  plugin_access_batch_updated:"تغییر گروهی مجوز افزونه",plugin_override_cleared:"پاک‌کردن استثنای افزونه",
  desktop_device_revoked:"مسدودکردن دستگاه",desktop_device_restored:"بازگردانی دستگاه",
  account_controls_updated:"تغییر تنظیمات حساب",
};
let currentUser = null;
let currentPluginOverrides = {};
let currentFeatureOverrides = {};
let currentFeatureAccess = [];
let lastControlPayload = null;

function notice(target,message,error=false){$(target).textContent=String(message||"");$(target).style.color=error?"#ff9caa":"var(--accent)";}
function faDate(value){if(!value)return "—";const d=new Date(value);return Number.isNaN(d.getTime())?"—":d.toLocaleString("fa-IR");}
function addText(parent,tag,className,value){const node=document.createElement(tag);if(className)node.className=className;node.textContent=String(value??"");parent.append(node);return node;}
async function api(payload){const result=await supabase.functions.invoke("admin-subscriptions",{body:payload});if(result.error)throw new Error(result.error.message||"ارتباط با سرویس مدیریت ناموفق بود.");if(result.data?.error)throw new Error(result.data.error);return result.data||{};}
function renderUsers(users){
 const host=$("userResults");host.replaceChildren();
 if(!users.length){addText(host,"p","access-muted","حسابی با این ایمیل پیدا نشد.");return;}
 for(const user of users){const row=document.createElement("div");row.className="access-user";const details=document.createElement("div");addText(details,"strong","",user.email||"بدون ایمیل");addText(details,"small","",String(user.display_name||"بدون نام")+" · عضویت: "+faDate(user.created_at));const button=document.createElement("button");button.type="button";button.className="btn btn-primary btn-small";button.textContent="مدیریت این حساب";button.addEventListener("click",()=>selectUser(user));row.append(details,button);host.append(row);}
}
async function selectUser(user){currentUser=user;$("controlsPanel").classList.remove("access-hidden");$("selectedUserTitle").textContent=user.email||"حساب کاربر";$("selectedUserMeta").textContent="شناسه: "+user.id;await loadControls();}
function renderSubscription(data){
 const host=$("subscriptionSummary");host.replaceChildren();
 const sub=data.current_subscription||null;
 const details=[
  ["پلن",sub? (planLabels[sub.plan_code]||sub.plan_code.toUpperCase()):"بدون اشتراک"],
  ["وضعیت",sub?(statusLabels[sub.status]||sub.status):"بدون اشتراک"],
  ["شروع",sub?faDate(sub.starts_at):"—"],
  ["پایان",sub?faDate(sub.expires_at):"—"],
 ];
 details.forEach(([label,value])=>{const box=document.createElement("div");box.className="access-stat";addText(box,"span","",label);addText(box,"strong","",value);host.append(box);});
 if(sub?.admin_note){const note=document.createElement("div");note.className="access-stat";addText(note,"span","","یادداشت مدیر");addText(note,"strong","",sub.admin_note);host.append(note);}
}
function renderFeatures(rows){
 const host=$("featureMatrix");host.replaceChildren();
 for(const item of rows){
  const row=document.createElement("div");row.className="access-feature";
  const details=document.createElement("span");addText(details,"strong","",item.label);
  const planState=item.plan_included?"داخل پلن فعلی است":"داخل پلن فعلی نیست";
  const overrideState=item.override===null?"بدون استثنای شخصی":item.override?"استثنای شخصی: فعال":"استثنای شخصی: مسدود";
  addText(details,"small","",planState+" · "+overrideState);
  const status=addText(details,"span","access-feature-status "+(item.enabled?"allowed":"blocked"),item.enabled?"دسترسی مؤثر: فعال":"دسترسی مؤثر: غیرفعال");
  const select=document.createElement("select");select.dataset.featureId=item.key;
  for(const [value,label] of [["inherit","مطابق پلن"],["true","اجازهٔ ویژه"],["false","مسدودسازی ویژه"]]){const opt=document.createElement("option");opt.value=value;opt.textContent=label;select.append(opt);}
  select.value=item.override===null?"inherit":item.override?"true":"false";
  row.append(details,select);host.append(row);
 }
}
function renderPlugins(){
 const host=$("pluginList");host.replaceChildren();
 for(const [id,name,description] of pluginCatalog){
  const row=document.createElement("label");row.className="access-plugin";const details=document.createElement("span");
  addText(details,"strong","",name);addText(details,"small","",description+" · "+id);
  const select=document.createElement("select");select.dataset.pluginId=id;
  for(const [value,label] of [["inherit","مطابق تنظیمات پلن"],["true","اجازه برای این حساب"],["false","مسدود برای این حساب"]]){const opt=document.createElement("option");opt.value=value;opt.textContent=label;select.append(opt);}
  const current=Object.prototype.hasOwnProperty.call(currentPluginOverrides,id)?currentPluginOverrides[id]:null;
  select.value=current===null?"inherit":current?"true":"false";row.append(details,select);host.append(row);
 }
}
function renderDevices(devices){
 const host=$("deviceList");host.replaceChildren();
 if(!devices.length){addText(host,"p","access-muted","هنوز دستگاهی برای این حساب ثبت نشده است.");return;}
 for(const device of devices){
  const row=document.createElement("div");row.className="access-device";const details=document.createElement("div");
  addText(details,"strong","",device.device_label||"MAZESTA Desktop");
  addText(details,"small","","آخرین فعالیت: "+faDate(device.last_seen_at)+" · اولین اتصال: "+faDate(device.first_seen_at));
  addText(details,"small","",device.revoked_at?"وضعیت: مسدود":"وضعیت: مجاز");
  const button=document.createElement("button");button.type="button";button.className="btn btn-ghost btn-small";
  button.textContent=device.revoked_at?"اجازهٔ دوباره":"مسدودکردن دستگاه";
  button.addEventListener("click",async()=>{button.disabled=true;try{await api({action:device.revoked_at?"restore_device":"revoke_device",user_id:currentUser.id,device_id:device.id});notice("controlsNotice",device.revoked_at?"دستگاه دوباره مجاز شد.":"دسترسی دستگاه لغو شد.");await loadControls();}catch(error){notice("controlsNotice","تغییر وضعیت دستگاه انجام نشد: "+error.message,true);button.disabled=false;}});
  row.append(details,button);host.append(row);
 }
}
function renderAudit(events){
 const host=$("auditList");host.replaceChildren();
 if(!events.length){addText(host,"p","access-muted","هنوز رویدادی برای این حساب ثبت نشده است.");return;}
 for(const event of events){
  const row=document.createElement("div");row.className="access-audit-row";const detail=document.createElement("div");
  addText(detail,"strong","",auditLabels[event.action]||event.action||"رویداد حساب");
  const extra=event.details&&typeof event.details==="object"?JSON.stringify(event.details):"";
  addText(detail,"small","",extra.slice(0,500));
  const when=document.createElement("time");when.textContent=faDate(event.created_at);row.append(detail,when);host.append(row);
 }
}
async function loadControls(){
 if(!currentUser)return;notice("controlsNotice","در حال دریافت پلن، قابلیت‌ها، افزونه‌ها، دستگاه‌ها و سابقه…");
 try{
  const data=await api({action:"get_controls",user_id:currentUser.id});lastControlPayload=data;
  $("accountEnabled").checked=data.controls?.account_enabled!==false;
  $("maxDevices").value=String(data.controls?.max_devices??3);
  $("internalNote").value=data.controls?.internal_note??"";
  currentPluginOverrides=data.plugin_entitlements&&typeof data.plugin_entitlements==="object"?data.plugin_entitlements:{};
  currentFeatureOverrides=data.feature_entitlements&&typeof data.feature_entitlements==="object"?data.feature_entitlements:{};
  currentFeatureAccess=Array.isArray(data.feature_access)?data.feature_access:[];
  renderSubscription(data);renderFeatures(currentFeatureAccess);renderPlugins();
  renderDevices(Array.isArray(data.devices)?data.devices:[]);renderAudit(Array.isArray(data.audit_events)?data.audit_events:[]);
  notice("controlsNotice","اطلاعات از سرور دریافت شد؛ وضعیت قابلیت‌ها بر اساس پلن و استثناهای اختصاصی محاسبه شده است.");
 }catch(error){notice("controlsNotice","بارگذاری ناموفق بود: "+error.message,true);}
}
async function checkAdmin(){
 try{
  const sessionResult=await supabase.auth.getSession();
  if(!sessionResult.data.session?.user){notice("adminCheckMessage","ابتدا از صفحهٔ پنل مدیریت وارد حساب مدیر شو. در حال انتقال…",true);setTimeout(()=>location.replace("admin.html"),900);return;}
  const profileResult=await supabase.from("profiles").select("role").eq("id",sessionResult.data.session.user.id).maybeSingle();
  if(profileResult.error||profileResult.data?.role!=="admin"){notice("adminCheckMessage","این صفحه فقط برای مدیر MAZESTA در دسترس است.",true);return;}
  $("adminCheckPanel").classList.add("access-hidden");$("searchPanel").classList.remove("access-hidden");
  const presetEmail = new URLSearchParams(window.location.search).get("email");
  if (presetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(presetEmail)) {
    $("userEmail").value = presetEmail;
    $("userSearchForm").requestSubmit();
  }
 }catch(error){notice("adminCheckMessage","بررسی دسترسی مدیر ناموفق بود: "+error.message,true);}
}
$("userSearchForm").addEventListener("submit",async(event)=>{
 event.preventDefault();const email=$("userEmail").value.trim().toLowerCase();$("searchButton").disabled=true;
 notice("searchNotice","در حال جست‌وجوی حساب…");
 try{const data=await api({action:"find_users",query:email});renderUsers(Array.isArray(data.users)?data.users:[]);notice("searchNotice",data.users?.length?String(data.users.length)+" حساب پیدا شد.":"حسابی پیدا نشد.",!data.users?.length);}
 catch(error){notice("searchNotice","جست‌وجو ناموفق بود: "+error.message,true);}finally{$("searchButton").disabled=false;}
});
$("accountControlsForm").addEventListener("submit",async(event)=>{
 event.preventDefault();if(!currentUser)return;const maxDevices=Number($("maxDevices").value);
 if(!Number.isInteger(maxDevices)||maxDevices<1||maxDevices>20){notice("controlsNotice","حداکثر دستگاه باید عددی بین ۱ تا ۲۰ باشد.",true);return;}
 $("saveAccountControls").disabled=true;
 try{await api({action:"set_controls",user_id:currentUser.id,account_enabled:$("accountEnabled").checked,max_devices:maxDevices,internal_note:$("internalNote").value});notice("controlsNotice","محدودیت‌های حساب ذخیره شد؛ برنامه در بررسی بعدی تغییر را اعمال می‌کند.");await loadControls();}
 catch(error){notice("controlsNotice","ذخیره انجام نشد: "+error.message,true);}finally{$("saveAccountControls").disabled=false;}
});
$("saveFeatureControls").addEventListener("click",async()=>{
 if(!currentUser)return;const overrides={};
 for(const select of document.querySelectorAll("[data-feature-id]"))overrides[select.dataset.featureId]=select.value==="inherit"?null:select.value==="true";
 $("saveFeatureControls").disabled=true;
 try{await api({action:"set_features",user_id:currentUser.id,overrides});notice("controlsNotice","استثناهای قابلیت پلن ذخیره شد و در بررسی دسترسی بعدی اعمال می‌شود.");await loadControls();}
 catch(error){notice("controlsNotice","ذخیرهٔ استثناهای قابلیت ناموفق بود: "+error.message,true);}finally{$("saveFeatureControls").disabled=false;}
});
$("savePluginControls").addEventListener("click",async()=>{
 if(!currentUser)return;const overrides={};
 for(const select of document.querySelectorAll("[data-plugin-id]"))overrides[select.dataset.pluginId]=select.value==="inherit"?null:select.value==="true";
 $("savePluginControls").disabled=true;
 try{await api({action:"set_plugins",user_id:currentUser.id,overrides});notice("controlsNotice","مجوزهای افزونه ذخیره شد. وضعیت ماژول نصب‌شده در برنامه نیز به تنظیمات محلی وابسته است.");await loadControls();}
 catch(error){notice("controlsNotice","ذخیرهٔ مجوز افزونه‌ها ناموفق بود: "+error.message,true);}finally{$("savePluginControls").disabled=false;}
});
$("reloadControls").addEventListener("click",loadControls);
checkAdmin();
