# وضعیت انتشار MAZESTA

- محل انتشار: `site-cs2/mazesta/`
- صفحه اصلی مخزن دست‌نخورده باقی می‌ماند.
- Supabase project: MAZESTA (eu-central-1)
- ورود/ثبت‌نام: کد فرانت‌اند متصل به Supabase Auth.
- ماندگاری نشست: persistSession + localStorage.
- کاتالوگ: سه پلن فعال Plus / Pro / Max در public.store_products؛ Starter و Team غیرفعال و صرفاً برای حفظ سابقه نگهداری می‌شوند.
- ورود دسکتاپ: لینک امن مرورگری با کد تأیید و مصرف یک‌باره؛ شروع درخواست از مسیر IPv4-first در برنامه، با حفظ اعتبارسنجی TLS.
- سفارش‌ها: public.store_orders با RLS.
- پرداخت: عمداً غیرفعال؛ بدون درگاه و بدون دریافت وجه.

پس از انتشار، نشانی همین صفحه را در Supabase → Authentication → URL Configuration → Redirect URLs اضافه کن.


## Entitlement synchronization repair — 2026-12-19

- Deployed canonical `subscription_plan_features` matrix for Plus/Pro/Max and isolated per-account `subscription_feature_overrides` from plugin entitlements.
- Deployed `subscription-status` Edge Function v8: returns server-authoritative `plan_features` and separate `feature_entitlements`; plugin entitlements no longer override plan features.
- Deployed `admin-subscriptions` Edge Function v9: feature-level admin overrides, current subscription diagnostics, effective feature matrix, and 30-event audit history.
- Updated subscription grant RPC: every fresh Plus/Pro/Max grant clears prior feature-level overrides atomically, then records the cleared count in the audit event. Explicit restrictions may be reapplied afterwards in Access Control.
- Website account page now renders the canonical feature matrix rather than marketing copy; Admin → Access Control separates plan feature overrides from plugin toggles, shows device and audit details, and supports direct per-user diagnostics from each subscription row.
- Desktop client now preserves and enforces the Supabase feature matrix, with a diagnostic endpoint separating plan entitlement, local toggle and installed-module state.
- Checkout remains disabled; subscription grants are administrative and do not enable online payments.
