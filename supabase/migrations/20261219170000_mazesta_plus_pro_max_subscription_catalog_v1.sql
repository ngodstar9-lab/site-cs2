-- MAZESTA ASTRAL: retire Starter/Team and standardize the live catalog on Plus/Pro/Max.
-- Keep legacy product rows for foreign-key/history integrity; do not delete user requests.
ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_plan_code_check;

UPDATE public.subscriptions
SET plan_code = CASE plan_code
  WHEN 'starter' THEN 'pro'
  WHEN 'team' THEN 'max'
  ELSE plan_code
END
WHERE plan_code IN ('starter', 'team');

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_plan_code_check
  CHECK (plan_code = ANY (ARRAY['plus','pro','max']::text[]));

UPDATE public.store_products
SET name_fa = 'MAZESTA Starter (توقف فروش)',
    tagline_fa = 'پلن قدیمی و غیرفعال',
    description_fa = 'این پلن دیگر ارائه نمی‌شود. اشتراک‌های فعال قبلی برای حفظ دسترسی به Pro منتقل شده‌اند.',
    is_active = false,
    checkout_enabled = false,
    updated_at = now()
WHERE code = 'starter';

UPDATE public.store_products
SET name_fa = 'MAZESTA Team (توقف فروش)',
    tagline_fa = 'پلن قدیمی و غیرفعال؛ جایگزین‌شده با Max',
    description_fa = 'این پلن دیگر ارائه نمی‌شود. اشتراک‌های فعال قبلی برای حفظ دسترسی کامل به Max منتقل شده‌اند.',
    is_active = false,
    checkout_enabled = false,
    updated_at = now()
WHERE code = 'team';

INSERT INTO public.store_products
  (code,name_fa,tagline_fa,description_fa,features,billing_interval,price_minor,currency,is_active,checkout_enabled,sort_order)
VALUES
  ('plus','MAZESTA Plus','مرکز یادگیری پایه',
   'پلن آموزشی با دسترسی به بخش‌های پایهٔ مرکز یادگیری. معلم هوشمند، حل‌یار ریاضی، آمادگی امتحان، صندوق تکالیف و برنامه‌ریزی هوشمند در این پلن فعال نیستند. گفت‌وگوی عمومی ASTRAL و جعبه‌ابزار حرفه‌ای نیز در این پلن ارائه نمی‌شوند.',
   '["مرکز یادگیری MAZESTA","برنامه درسی، فلش‌کارت و بانک سؤال","دفترچه دانش، پیشرفت تحصیلی و اتاق تمرکز","کتابخانه منابع و تمرین تطبیقی","بدون معلم هوشمند، حل‌یار ریاضی، آمادگی امتحان و صندوق تکالیف","بدون برنامه‌ریزی هوشمند","بدون گفت‌وگوی عمومی ASTRAL و ابزارهای حرفه‌ای"]'::jsonb,
   'month',null,'EUR',true,false,10),
  ('pro','MAZESTA Pro','پلن اقتصادی ترکیبی برای یادگیری و ASTRAL',
   'پلن ترکیبی و اقتصادی با مرکز یادگیری پیشرفته و گفت‌وگوی اصلی MAZESTA ASTRAL. معلم هوشمند، حل‌یار ریاضی، آمادگی امتحان و صندوق تکالیف فعال‌اند؛ برنامه‌ریزی هوشمند و ابزارهای حرفه‌ای ویژهٔ Max هستند.',
   '["تمام امکانات پایهٔ مرکز یادگیری","گفت‌وگوی اصلی هوش مصنوعی MAZESTA ASTRAL","معلم هوشمند و تمرین‌های آموزشی","حل‌یار ریاضی","آمادگی امتحان","صندوق تکالیف","بدون برنامه‌ریزی هوشمند","بدون ساخت تصویر، PowerPoint و جعبه‌ابزار حرفه‌ای Max"]'::jsonb,
   'month',null,'EUR',true,false,20),
  ('max','MAZESTA Max','دسترسی کامل به MAZESTA ASTRAL',
   'کامل‌ترین پلن MAZESTA؛ همهٔ قابلیت‌های مرکز یادگیری، گفت‌وگوی اصلی ASTRAL، برنامه‌ریزی هوشمند، ابزارهای توسعه و بهره‌وری، ساخت تصویر و ساخت ارائه‌های PowerPoint را فعال می‌کند. بعضی قابلیت‌ها به نصب وابستگی محلی یا اتصال ارائه‌دهندهٔ مربوط نیاز دارند.',
   '["تمام امکانات Plus و Pro","برنامه‌ریزی هوشمند","تمام ابزارهای حرفه‌ای و Power Suite","Workbench و ابزارهای توسعه و Debug","ساخت تصویر با ابزارهای تصویرِ پیکربندی‌شده","ساخت PowerPoint و خروجی‌های Office","ابزارهای صوت، رسانه، ترجمه و مدیریت دانش","گردش‌کارها، چند ارائه‌دهنده و بازارچه افزونه‌ها"]'::jsonb,
   'month',null,'EUR',true,false,30)
ON CONFLICT (code) DO UPDATE SET
  name_fa = EXCLUDED.name_fa,
  tagline_fa = EXCLUDED.tagline_fa,
  description_fa = EXCLUDED.description_fa,
  features = EXCLUDED.features,
  billing_interval = EXCLUDED.billing_interval,
  price_minor = NULL,
  currency = EXCLUDED.currency,
  is_active = true,
  checkout_enabled = false,
  sort_order = EXCLUDED.sort_order,
  updated_at = now();

CREATE OR REPLACE FUNCTION public.mazesta_admin_grant_subscription(
  p_user_id uuid, p_plan_code text, p_days integer, p_admin_note text, p_actor_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  new_sub public.subscriptions;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_user_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'required_subscription_identity_missing';
  END IF;
  IF p_plan_code IS NULL OR p_plan_code NOT IN ('plus','pro','max') THEN
    RAISE EXCEPTION 'invalid_plan_code';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 366 THEN
    RAISE EXCEPTION 'invalid_subscription_days';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'target_user_not_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor_id AND role = 'admin') THEN
    RAISE EXCEPTION 'admin_actor_required';
  END IF;

  UPDATE public.subscriptions
     SET status = 'cancelled', updated_at = now()
   WHERE user_id = p_user_id AND status = 'active';

  INSERT INTO public.subscriptions(user_id, plan_code, status, starts_at, expires_at, created_by, admin_note)
  VALUES (p_user_id, p_plan_code, 'active', now(), now() + make_interval(days => p_days),
          p_actor_id, left(coalesce(p_admin_note,''),500))
  RETURNING * INTO new_sub;

  INSERT INTO public.audit_events(actor_id, subject_user_id, action, details)
  VALUES (p_actor_id, p_user_id, 'subscription_granted',
          jsonb_build_object('subscription_id', new_sub.id, 'plan_code', new_sub.plan_code, 'days', p_days));

  RETURN jsonb_build_object(
    'id',new_sub.id,'user_id',new_sub.user_id,'plan_code',new_sub.plan_code,
    'status',new_sub.status,'starts_at',new_sub.starts_at,'expires_at',new_sub.expires_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.mazesta_admin_grant_subscription(uuid,text,integer,text,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mazesta_admin_grant_subscription(uuid,text,integer,text,uuid)
  TO service_role;
