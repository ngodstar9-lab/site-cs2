-- MAZESTA ASTRAL: four-tier catalog and server-side subscription code validation.
alter table public.subscriptions
  drop constraint if exists subscriptions_plan_code_check;
alter table public.subscriptions
  add constraint subscriptions_plan_code_check
  check (plan_code = any (array['starter','plus','pro','team']::text[]));

create or replace function public.mazesta_admin_grant_subscription(
  p_user_id uuid,
  p_plan_code text,
  p_days integer,
  p_admin_note text,
  p_actor_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = 'pg_catalog', 'public', 'auth'
as $function$
declare
  new_sub public.subscriptions;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'service_role_required';
  end if;
  if p_user_id is null or p_actor_id is null then
    raise exception 'required_subscription_identity_missing';
  end if;
  if p_plan_code is null or p_plan_code not in ('starter','plus','pro','team') then
    raise exception 'invalid_plan_code';
  end if;
  if p_days is null or p_days < 1 or p_days > 366 then
    raise exception 'invalid_subscription_days';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'target_user_not_found';
  end if;
  if not exists (select 1 from public.profiles where id = p_actor_id and role = 'admin') then
    raise exception 'admin_actor_required';
  end if;

  update public.subscriptions
     set status = 'cancelled', updated_at = now()
   where user_id = p_user_id and status = 'active';

  insert into public.subscriptions(user_id, plan_code, status, starts_at, expires_at, created_by, admin_note)
  values (p_user_id, p_plan_code, 'active', now(), now() + make_interval(days => p_days), p_actor_id, left(coalesce(p_admin_note,''),500))
  returning * into new_sub;

  insert into public.audit_events(actor_id, subject_user_id, action, details)
  values (p_actor_id, p_user_id, 'subscription_granted',
          jsonb_build_object('subscription_id', new_sub.id, 'plan_code', new_sub.plan_code, 'days', p_days));

  return jsonb_build_object(
    'id',new_sub.id,'user_id',new_sub.user_id,'plan_code',new_sub.plan_code,
    'status',new_sub.status,'starts_at',new_sub.starts_at,'expires_at',new_sub.expires_at
  );
end;
$function$;

insert into public.store_products
  (code,name_fa,tagline_fa,description_fa,features,billing_interval,price_minor,currency,is_active,checkout_enabled,sort_order)
values
 ('starter','MAZESTA Starter','اقتصادی و به‌صرفه برای شروع',
  'پلن پایه و اقتصادی برای استفاده شخصی از ASTRAL با مدل‌های محلی و ابزارهای اصلی توسعه. کمپین بلک‌فرایدی ۲۰۲۶ در ۲۷ نوامبر پایان یافت؛ قیمت یا تخفیف بعدی پس از اعلام رسمی مدیریت نمایش داده می‌شود.',
  '["دسترسی به اپ MAZESTA ASTRAL در مدت اشتراک فعال","دستیار گفتگو و استفاده از مدل‌های محلی نصب‌شده","استودیوی کدنویسی پایه و ابزارهای شروع پروژه","بررسی وضعیت اشتراک از حساب MAZESTA"]'::jsonb,
  'month',null,'EUR',true,false,10),
 ('plus','MAZESTA Plus','تعادل بهتر برای کار و توسعه',
  'برای کاربرانی که علاوه بر امکانات پایه، ابزارهای بیشتر مدیریت پروژه، فایل و دانش می‌خواهند.',
  '["همه امکانات Starter","مدیریت فایل و جست‌وجوی فضای کاری","کتابخانه پرامپت و ابزارهای متن و Regex","مدیریت قطعه‌کدها و دانش شخصی"]'::jsonb,
  'month',null,'EUR',true,false,20),
 ('pro','MAZESTA Pro','مجموعه پیشرفته برای کاربران حرفه‌ای',
  'برای استفاده گسترده‌تر از ابزارهای توسعه، بهره‌وری، ارائه و چندرسانه‌ای.',
  '["همه امکانات Plus","Power Suite و ابزارهای پیشرفته توسعه","ساخت ارائه‌های PowerPoint و خروجی‌های Office","Debug Lab و Model Advisor","ابزارهای صوت، رسانه و مدل‌آرنا"]'::jsonb,
  'month',null,'EUR',true,false,30),
 ('team','MAZESTA Team','بیشترین مجموعه ابزارهای ASTRAL',
  'برای استفاده سنگین‌تر از مجموعه ابزارهای MAZESTA و گردش‌کارهای پیشرفته. امکانات اتصال API هزینه جداگانه ارائه‌دهنده دارد.',
  '["همه امکانات Pro","هماهنگ‌کننده گردش‌کارها و عامل ویندوز","اتصال به ارائه‌دهندگان سازگار با OpenAI API","Obsidian Vault و ابزارهای مدیریت دانش","بازارچه افزونه‌ها و کنترل‌های پیشرفته"]'::jsonb,
  'month',null,'EUR',true,false,40)
on conflict (code) do update set
  name_fa=excluded.name_fa, tagline_fa=excluded.tagline_fa,
  description_fa=excluded.description_fa, features=excluded.features,
  billing_interval=excluded.billing_interval, price_minor=excluded.price_minor,
  currency=excluded.currency, is_active=true, checkout_enabled=false,
  sort_order=excluded.sort_order, updated_at=now();
