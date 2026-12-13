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
در Supabase Dashboard → Authentication → URL Configuration، این دو نشانی را دقیقاً به **Redirect URLs** اضافه کن (هرکدام یک خط):

```text
https://ngodstar9-lab.github.io/site-cs2/mazesta/
https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html
```

**Site URL پروژه را تغییر نده**؛ ممکن است سرویس‌های دیگر نیز از همین پروژه استفاده کنند.

### قالب‌های ایمیل Supabase

در Authentication → Email Templates، قالب **Confirm signup** را جداگانه تنظیم کن:

- Subject: `تأیید حساب MAZESTA`
- Body:

```html
<h2>تأیید حساب MAZESTA</h2>
<p>برای تأیید ایمیل و فعال‌سازی حساب، روی پیوند زیر بزن:</p>
<p><a href="https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html?token_hash={{ .TokenHash }}&amp;type=email">تأیید ایمیل</a></p>
<p>اگر این درخواست از طرف تو نبوده، این پیام را نادیده بگیر.</p>
```

قالب **Reset Password** را هم جداگانه تنظیم کن:

- Subject: `بازیابی گذرواژهٔ MAZESTA`
- Body:

```html
<h2>بازیابی گذرواژهٔ MAZESTA</h2>
<p>برای بازنشانی گذرواژه، پیوند زیر را باز کن و در صفحهٔ MAZESTA روی «تأیید و ادامه» بزن:</p>
<p><a href="https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html?token_hash={{ .TokenHash }}&amp;type=recovery">بازنشانی گذرواژه</a></p>
<p>اگر این درخواست از طرف تو نبوده، این پیام را نادیده بگیر.</p>
```

صفحهٔ `verify.html` قبل از کلیک روی دکمه، توکن یک‌بارمصرف را به Supabase نمی‌فرستد؛ بنابراین بازشدن خودکار لینک توسط پیش‌نمایشگر ایمیل نباید آن را مصرف کند.

### Cloudflare Turnstile (ضدربات)

1. در Cloudflare یک Turnstile Widget برای hostname زیر بساز و حالت **Managed** را انتخاب کن:
   `ngodstar9-lab.github.io`
2. Site Key عمومی را در `mazesta/config.js` در مقدار `turnstileSiteKey` قرار بده.
3. Secret Key محرمانه را فقط در Supabase → Authentication → Settings → Bot and Abuse Protection وارد کن؛ Enable CAPTCHA protection را روشن کن و Provider را روی **Cloudflare Turnstile** بگذار.
4. هرگز Secret Key را در GitHub، فایل JavaScript، پیام یا مرورگر قرار نده. اگر Site Key هنوز خالی باشد، ویجت عمداً مخفی می‌ماند و ضدربات هنوز فعال نیست.

حالت Managed برای بازدیدکننده‌های عادی کم‌مزاحمت است و فقط در صورت نیاز چالش نشان می‌دهد. برای آزمایش دستیِ challenge اجباری می‌توان از کلیدهای آزمایشی رسمی Cloudflare در محیط تست استفاده کرد؛ کلید آزمایشی نباید روی سایت عملیاتی قرار بگیرد.

برای تحویل پایدار ایمیل در محیط واقعی ممکن است لازم باشد SMTP اختصاصی معتبر تنظیم شود.

## حساب کاربری و نشست مشترک

- صفحهٔ اختصاصی حساب مشتری: `/mazesta/account.html`
- همان نشست Supabase با کلید ثابت `sb-hikjvtvtexzdpkrstugx-auth-token` در `localStorage` بین صفحهٔ فروشگاه، ادمین، صفحهٔ حساب و تأیید ایمیل مشترک است.
- `persistSession` و `autoRefreshToken` فعال‌اند؛ خروج از حساب نشست را پاک می‌کند. پاک‌کردن داده‌های سایت یا استفاده از حالت Private مرورگر می‌تواند نشست محلی را حذف کند.
- مشتری می‌تواند نام نمایشی، ایمیل و گذرواژهٔ خودش را مدیریت کند و وضعیت اشتراک، سفارش‌ها و درخواست‌های خودش را ببیند.
- مدیر علاوه بر همین قابلیت‌ها، از بخش «تنظیمات حساب مدیر» در پنل می‌تواند نام نمایشی، ایمیل و گذرواژهٔ حساب خودش را عوض کند. تغییر ایمیل تا تأیید ایمیل انجام نمی‌شود.
- پنل ادمین شامل جست‌وجوی درخواست‌ها و خروجی CSV فیلترشده است. خروجی فقط پس از احراز نقش admin قابل استفاده است.
- دکمهٔ بازیابی رمز به گذرواژهٔ واردشده نیاز ندارد. بعد از ارسال، برای جلوگیری از محدودیت ایمیل Supabase، شمارش‌معکوس و محدودیت ارسال مجدد ذخیره می‌شود. در صورت خطای 429، ایمیل قبلی را بررسی کن و درخواست تازه را پشت‌سرهم نفرست.

## پرداخت
بخش پرداخت فقط نمایشی است. هیچ درگاهی متصل نیست و هیچ مبلغی دریافت نمی‌شود. پلن‌های فعلی قیمت ندارند و `checkout_enabled=false` دارند. قبل از فروش باید درگاه سازگار با کشور و حساب فروشنده، ارز، مالیات، کارمزد و webhook سمت سرور تنظیم و آزمایش شود.

## تست
- `node --check mazesta/app.js`
- `node --check mazesta/admin.js`
- `node --check mazesta/turnstile.js`
- `node --check mazesta/verify.js`
- `node --check mazesta/auth-client.js`
- `node --check mazesta/account.js`
- `node scripts/check-site.mjs` صفحات اصلی، پنل، تأیید و حساب، شناسه‌های DOM، منابع محلی و CSP را بررسی می‌کند.
- `node scripts/a11y-check.mjs` دسترس‌پذیری صفحات را با axe بررسی می‌کند.
- `node scripts/auth-flow-check.mjs` با Playwright ثبت‌نام، ورود، بازیابی با فیلد گذرواژهٔ خالی، لینک PKCE، تنظیمات حساب مدیر، جست‌وجو و CSV، صفحهٔ حساب و ماندگاری نشست را با APIهای mock آزمایش می‌کند؛ هیچ حساب یا گذرواژهٔ واقعی تغییر نمی‌کند.

نکته: کلید درج‌شده در `app.js` فقط Supabase publishable key عمومی است؛ هرگز service_role یا secret key را در کد مرورگر قرار نده.


## درخواست خرید و پنل مدیریت
پنل مدیریت: [باز کردن پنل درخواست‌ها](https://ngodstar9-lab.github.io/site-cs2/mazesta/admin.html). ورود فقط برای حساب‌هایی مجاز است که نقش `admin` در پروفایل Supabase دارند.


- خرید آنلاین و درگاه پرداخت در این نسخه فعال نیست.
- مشتری وارد حساب می‌شود، پلن و نوع درخواست (یک‌باره یا اشتراک ماهانه/سالانه) را انتخاب و درخواست ثبت می‌کند.
- درخواست در `public.purchase_requests` ذخیره می‌شود؛ هر مشتری فقط درخواست‌های خودش را می‌بیند.
- پنل مدیریت در `/mazesta/admin.html` فقط برای حساب‌هایی باز می‌شود که `public.profiles.role = 'admin'` دارند.
- مدیر می‌تواند درخواست را بررسی کند، پاسخ و مبلغ پیشنهادی (تومان) ثبت کند، پیشنهاد را ارسال یا رد کند.
- مشتری می‌تواند پیشنهاد ارسال‌شده را در حساب خود بپذیرد. پذیرش پیشنهاد به‌معنی پرداخت یا تکمیل خرید نیست.
- این جریان، فرم استعلام و مدیریت درخواست است؛ هیچ شماره کارت، رمز، CVV، درگاه یا اطلاعات پرداختی جمع‌آوری نمی‌شود.
