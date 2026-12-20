# MAZESTA ASTRAL Android 20.1.0

این نسخهٔ اندروید یک برنامهٔ بومی Capacitor است و رابط موبایل خود را از فایل‌های داخل APK اجرا می‌کند.

## امکانات
- ورود و ساخت حساب با لینک یک‌بارمصرف ایمیل؛ بدون فیلد گذرواژه.
- بازشدن خودکار برنامه بعد از انتخاب لینک ایمیل.
- پیام موفقیت ورود با هویت دوزبانهٔ انگلیسی و فارسی.
- نمایش ایمیل حساب، پلن و وضعیت اشتراک.
- نگهداری Refresh Token در Android Keystore با AES-GCM؛ بدون ذخیره در Local Storage.
- خروج از حساب و حذف نشست امن.

## محدودیت این نسخه
این نسخه همراه موبایل برای حساب و امکانات ابری است. ابزارهای محلی دسکتاپ مانند مدل‌های محلی و دسترسی به فایل‌های رایانه در گوشی اجرا نمی‌شوند.

## ساخت محلی APK
نیازمند Node.js 20 یا جدیدتر، JDK 21 و Android SDK است. در پوشهٔ mobile اجرا کن:
1. npm install
2. npm test
3. npm run build:web
4. npm run verify
5. npx cap add android
6. node scripts/configure-android.mjs
7. npx cap sync android
8. در پوشهٔ android دستور ./gradlew --no-daemon assembleDebug را اجرا کن.

خروجی: android/app/build/outputs/apk/debug/app-debug.apk

این خروجی با امضای Debug ساخته می‌شود و برای نصب و آزمون است؛ انتشار فروشگاهی به کلید امضای Release اختصاصی نیاز دارد.

## تنظیم لینک ایمیل
این URL را در فهرست Redirect URLهای مجاز تنظیمات ورود اضافه کن:
com.mazesta.astral://auth/callback

قالب‌های ایمیل در پوشهٔ email-templates آماده‌اند. قالب Magic Link و Confirm Signup را در تنظیمات ایمیل جایگزین کن. برای اینکه نام فرستنده در Inbox برابر MAZESTA ASTRAL باشد، SMTP اختصاصی با نام فرستندهٔ MAZESTA ASTRAL لازم است. رمز SMTP را داخل APK یا مخزن قرار نده.

## امنیت
کلید قرارگرفته در www/config.js فقط کلید عمومی سمت کاربر است. کلید مدیریتی یا Service Role در برنامه وجود ندارد. نشست از طریق Android Keystore ذخیره می‌شود.