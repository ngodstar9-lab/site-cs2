create table if not exists public.subscription_plan_features (
  plan_code text not null check (plan_code in ('plus','pro','max')),
  feature_key text not null check (feature_key in (
    'astral_ai','learning_center','translation_tools','smart_tutor',
    'math_solver','exam_prep','homework_inbox','smart_planning'
  )),
  label_fa text not null,
  category text not null default 'general',
  description_fa text not null default '',
  sort_order integer not null default 0,
  included boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (plan_code, feature_key)
);
create table if not exists public.subscription_feature_overrides (
  user_id uuid not null references public.profiles(id) on delete cascade,
  feature_key text not null check (feature_key in (
    'astral_ai','learning_center','translation_tools','smart_tutor',
    'math_solver','exam_prep','homework_inbox','smart_planning'
  )),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (user_id, feature_key)
);
alter table public.subscription_plan_features enable row level security;
alter table public.subscription_feature_overrides enable row level security;
drop policy if exists subscription_plan_features_public_read on public.subscription_plan_features;
create policy subscription_plan_features_public_read on public.subscription_plan_features
  for select to anon, authenticated using (true);
drop policy if exists subscription_feature_overrides_read_self on public.subscription_feature_overrides;
create policy subscription_feature_overrides_read_self on public.subscription_feature_overrides
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.subscription_plan_features from public;
revoke all on public.subscription_feature_overrides from public;
revoke all on public.subscription_feature_overrides from anon;
grant select on public.subscription_plan_features to anon, authenticated;
grant select on public.subscription_feature_overrides to authenticated;
grant all on public.subscription_plan_features to service_role;
grant all on public.subscription_feature_overrides to service_role;
insert into public.subscription_plan_features
  (plan_code, feature_key, label_fa, category, description_fa, sort_order, included)
values
  ('plus','learning_center','مرکز یادگیری','learning','برنامه درسی، فلش‌کارت، بانک سؤال، دفترچه دانش و اتاق تمرکز',10,true),
  ('pro','astral_ai','هوش مصنوعی اصلی ASTRAL','ai','گفت‌وگوی اصلی و هسته هوش مصنوعی MAZESTA',10,true),
  ('pro','learning_center','مرکز یادگیری','learning','برنامه درسی، فلش‌کارت، بانک سؤال، دفترچه دانش و اتاق تمرکز',20,true),
  ('pro','smart_tutor','معلم هوشمند','learning','آموزش تعاملی و تمرین‌های آموزشی',30,true),
  ('pro','math_solver','حل‌یار ریاضی','learning','ابزار راهنمای حل مسائل ریاضی',40,true),
  ('pro','exam_prep','آمادگی امتحان','learning','برنامه و ابزارهای آمادگی امتحان',50,true),
  ('pro','homework_inbox','صندوق تکالیف','learning','ثبت و مدیریت تکالیف آموزشی',60,true),
  ('max','astral_ai','هوش مصنوعی اصلی ASTRAL','ai','گفت‌وگوی اصلی و هسته هوش مصنوعی MAZESTA',10,true),
  ('max','learning_center','مرکز یادگیری','learning','برنامه درسی، فلش‌کارت، بانک سؤال، دفترچه دانش و اتاق تمرکز',20,true),
  ('max','smart_tutor','معلم هوشمند','learning','آموزش تعاملی و تمرین‌های آموزشی',30,true),
  ('max','math_solver','حل‌یار ریاضی','learning','ابزار راهنمای حل مسائل ریاضی',40,true),
  ('max','exam_prep','آمادگی امتحان','learning','برنامه و ابزارهای آمادگی امتحان',50,true),
  ('max','homework_inbox','صندوق تکالیف','learning','ثبت و مدیریت تکالیف آموزشی',60,true),
  ('max','smart_planning','برنامه‌ریزی هوشمند','ai','برنامه‌ریزی پیشرفته و پیشنهاد مسیر کار',70,true),
  ('max','translation_tools','جعبه‌ابزار حرفه‌ای و تولید محتوا','professional','ابزارهای حرفه‌ای، Workbench، Power Suite، ساخت تصویر و PowerPoint',80,true)
on conflict (plan_code, feature_key) do update set label_fa=excluded.label_fa,
  category=excluded.category,description_fa=excluded.description_fa,sort_order=excluded.sort_order,
  included=excluded.included,updated_at=now();
insert into public.subscription_feature_overrides(user_id,feature_key,enabled,updated_at)
select user_id,plugin_id,enabled,updated_at from public.plugin_entitlements
where plugin_id in ('astral_ai','learning_center','translation_tools','smart_tutor','math_solver','exam_prep','homework_inbox','smart_planning')
on conflict (user_id,feature_key) do update set enabled=excluded.enabled,updated_at=excluded.updated_at;
delete from public.plugin_entitlements
where plugin_id in ('astral_ai','learning_center','translation_tools','smart_tutor','math_solver','exam_prep','homework_inbox','smart_planning');
comment on table public.subscription_plan_features is 'Canonical plan-to-feature matrix shared by MAZESTA website and desktop app.';
comment on table public.subscription_feature_overrides is 'Per-user feature overrides, separate from plugin_entitlements.';
