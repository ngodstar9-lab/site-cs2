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
