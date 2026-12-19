-- Display plan-specific local video generation limits in the live membership catalog.
UPDATE public.store_products
SET
  tagline_fa = 'مرکز یادگیری پایه · ساخت ویدیو تا ۳ دقیقه',
  description_fa = description_fa || ' استودیوی ساخت ویدیو از متن نیز با سقف حداکثر ۳ دقیقه در این پلن فعال است.',
  features = coalesce(features, '[]'::jsonb) || jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۳ دقیقه')
WHERE code = 'plus'
  AND NOT coalesce(features, '[]'::jsonb) @> jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۳ دقیقه');

UPDATE public.store_products
SET
  tagline_fa = 'پلن ترکیبی پیشرفته · ساخت ویدیو تا ۱ دقیقه',
  description_fa = description_fa || ' استودیوی ساخت ویدیو از متن نیز با سقف حداکثر ۱ دقیقه در این پلن فعال است.',
  features = coalesce(features, '[]'::jsonb) || jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۱ دقیقه')
WHERE code = 'pro'
  AND NOT coalesce(features, '[]'::jsonb) @> jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۱ دقیقه');

UPDATE public.store_products
SET
  tagline_fa = 'دسترسی کامل به MAZESTA ASTRAL · ساخت ویدیو تا ۵ دقیقه',
  description_fa = description_fa || ' استودیوی ساخت ویدیو از متن با سقف حداکثر ۵ دقیقه نیز در این پلن فعال است.',
  features = coalesce(features, '[]'::jsonb) || jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۵ دقیقه')
WHERE code = 'max'
  AND NOT coalesce(features, '[]'::jsonb) @> jsonb_build_array('استودیوی ساخت ویدیو از متن تا ۵ دقیقه');
