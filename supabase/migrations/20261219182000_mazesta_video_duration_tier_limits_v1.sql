-- Enable local video generation for all three paid tiers with per-plan duration caps.
INSERT INTO public.subscription_plan_features
  (plan_code, feature_key, label_fa, included, sort_order)
VALUES
  ('pro',  'video_studio', 'استودیوی ساخت ویدیو · حداکثر ۱ دقیقه', true, 90),
  ('plus', 'video_studio', 'استودیوی ساخت ویدیو · حداکثر ۳ دقیقه', true, 90),
  ('max',  'video_studio', 'استودیوی ساخت ویدیو · حداکثر ۵ دقیقه', true, 90)
ON CONFLICT (plan_code, feature_key)
DO UPDATE SET
  label_fa = EXCLUDED.label_fa,
  included = EXCLUDED.included,
  sort_order = EXCLUDED.sort_order;
