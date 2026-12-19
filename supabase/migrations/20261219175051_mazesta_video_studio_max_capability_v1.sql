-- Register the Max-only local AI Video Studio as a plan feature and an admin-overridable feature.
ALTER TABLE public.subscription_plan_features
  DROP CONSTRAINT IF EXISTS subscription_plan_features_feature_key_check;
ALTER TABLE public.subscription_plan_features
  ADD CONSTRAINT subscription_plan_features_feature_key_check
  CHECK (feature_key = ANY (ARRAY[
    'astral_ai','learning_center','translation_tools','smart_tutor',
    'math_solver','exam_prep','homework_inbox','smart_planning','video_studio'
  ]::text[]));

ALTER TABLE public.subscription_feature_overrides
  DROP CONSTRAINT IF EXISTS subscription_feature_overrides_feature_key_check;
ALTER TABLE public.subscription_feature_overrides
  ADD CONSTRAINT subscription_feature_overrides_feature_key_check
  CHECK (feature_key = ANY (ARRAY[
    'astral_ai','learning_center','translation_tools','smart_tutor',
    'math_solver','exam_prep','homework_inbox','smart_planning','video_studio'
  ]::text[]));

INSERT INTO public.subscription_plan_features(plan_code,feature_key,label_fa,included,sort_order)
VALUES ('max','video_studio','استودیوی ساخت ویدیو',true,90)
ON CONFLICT (plan_code,feature_key)
DO UPDATE SET label_fa=EXCLUDED.label_fa,included=EXCLUDED.included,sort_order=EXCLUDED.sort_order;
