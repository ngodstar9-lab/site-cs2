# وب‌سایت MAZESTA ASTRAL

نشانی انتشار در GitHub Pages:
`https://ngodstar9-lab.github.io/site-cs2/mazesta/`

این صفحه زیرشاخهٔ مستقل مخزن `ngodstar9-lab/site-cs2` است و صفحهٔ اصلی مخزن را تغییر نمی‌دهد.

## اتصال
- فرانت‌اند استاتیک HTML/CSS/JavaScript است.
- Supabase Auth برای ثبت‌نام و ورود ایمیل/گذرواژه استفاده می‌شود.
- نشست Supabase با `persistSession` در localStorage مرورگر ذخیره می‌شود تا پس از بستن و بازکردن مرورگر بازیابی شود.
- کاتالوگ پلن‌ها از `public.store_products` خوانده می‌شود.
- حساب کاربر فقط سفارش‌های متعلق به خودش را می‌خواند.

## تنظیم ضروری Supabase Auth
در Supabase Dashboard → Authentication → URL Configuration این نشانی را به Redirect URLs اضافه کن:

`https://ngodstar9-lab.github.io/site-cs2/mazesta/`

Site URL پروژه را تغییر نده مگر آنکه بخواهی سایت MAZESTA مقصد پیش‌فرض تمام ایمیل‌های Auth آن پروژه باشد؛ چون پروژه Supabase با برنامه‌های دیگر نیز استفاده می‌شود.

در Authentication → Email Templates، قالب تأیید ایمیل و بازیابی گذرواژه را بررسی کن. برای تحویل ایمیل قابل‌اعتماد، SMTP سفارشی معتبر تنظیم شود.

## پرداخت
بخش پرداخت فقط نمایشی است. هیچ درگاهی متصل نیست و هیچ مبلغی دریافت نمی‌شود. پلن‌های فعلی قیمت ندارند و `checkout_enabled=false` دارند. قبل از فروش باید درگاه سازگار با کشور و حساب فروشنده، ارز، مالیات، کارمزد و webhook سمت سرور تنظیم و آزمایش شود.

## تست
- `node --check app.js`
- فایل‌های محلی و مسیرهای منابع با اسکریپت بررسی مستقل کنترل شده‌اند.

نکته: کلید درج‌شده در `app.js` فقط Supabase publishable key عمومی است؛ هرگز service_role یا secret key را در کد مرورگر قرار نده.
