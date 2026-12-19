-- Per-request private messages, RLS, atomic manual confirmation, plus customer INSERT permissions.
GRANT INSERT (product_code, purchase_type, billing_interval, customer_note) ON TABLE public.purchase_requests TO authenticated;
GRANT UPDATE (status) ON TABLE public.purchase_requests TO authenticated;

CREATE TABLE IF NOT EXISTS public.purchase_request_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.purchase_requests(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('customer','admin')),
  message_type text NOT NULL CHECK (message_type IN ('text','payment_details','payment_reported')),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  quoted_amount_toman bigint,
  card_holder text,
  card_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_request_messages_payment_shape CHECK (
    (message_type='payment_details' AND sender_role='admin' AND quoted_amount_toman>0
     AND card_holder IS NOT NULL AND char_length(btrim(card_holder)) BETWEEN 3 AND 120
     AND card_number IS NOT NULL AND card_number ~ '^[0-9]{16}$')
    OR
    (message_type<>'payment_details' AND quoted_amount_toman IS NULL AND card_holder IS NULL AND card_number IS NULL)
  ),
  CONSTRAINT purchase_request_messages_report_shape CHECK (message_type<>'payment_reported' OR sender_role='customer')
);

COMMENT ON TABLE public.purchase_request_messages IS
  'Private customer/admin messages scoped to a single purchase request. RLS limits reads and writes to the request owner and administrators.';
COMMENT ON COLUMN public.purchase_request_messages.card_number IS
  'Destination card number in a private admin-authored payment_details message. Never store CVV, PIN, expiry, or OTP.';
COMMENT ON COLUMN public.store_products.price_minor IS
  'With currency IRR, stores whole rials; storefront converts 10 rials to 1 toman.';

CREATE INDEX IF NOT EXISTS purchase_request_messages_request_created_idx ON public.purchase_request_messages(request_id,created_at,id);
ALTER TABLE public.purchase_request_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.purchase_request_messages FROM anon,authenticated;
GRANT SELECT,INSERT ON TABLE public.purchase_request_messages TO authenticated;

CREATE POLICY purchase_request_messages_read_own_or_admin ON public.purchase_request_messages
  FOR SELECT TO authenticated USING (
    EXISTS(SELECT 1 FROM public.purchase_requests pr WHERE pr.id=purchase_request_messages.request_id
      AND (pr.user_id=(SELECT auth.uid()) OR EXISTS(
        SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role='admin')))
  );
CREATE POLICY purchase_request_messages_customer_insert ON public.purchase_request_messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id=(SELECT auth.uid()) AND sender_role='customer'
    AND message_type IN ('text','payment_reported')
    AND quoted_amount_toman IS NULL AND card_holder IS NULL AND card_number IS NULL
    AND EXISTS(SELECT 1 FROM public.purchase_requests pr
      WHERE pr.id=purchase_request_messages.request_id AND pr.user_id=(SELECT auth.uid()))
  );
CREATE POLICY purchase_request_messages_admin_insert ON public.purchase_request_messages
  FOR INSERT TO authenticated WITH CHECK (
    sender_id=(SELECT auth.uid()) AND sender_role='admin'
    AND message_type IN ('text','payment_details')
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role='admin')
  );

DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')
 AND NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime'
   AND schemaname='public' AND tablename='purchase_request_messages') THEN
   ALTER PUBLICATION supabase_realtime ADD TABLE public.purchase_request_messages;
 END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mazesta_admin_complete_purchase_request(
  p_request_id uuid,p_days integer,p_admin_note text,p_actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','auth'
AS $function$
DECLARE
 v_request public.purchase_requests; v_subscription jsonb;
 v_last_details timestamptz; v_last_report timestamptz;
 v_now timestamptz:=now(); v_note text:=left(coalesce(p_admin_note,''),500);
BEGIN
 IF coalesce(auth.jwt()->>'role','')<>'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF p_actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin') THEN RAISE EXCEPTION 'admin_actor_required'; END IF;
 IF p_days IS NULL OR p_days<1 OR p_days>366 THEN RAISE EXCEPTION 'invalid_subscription_days'; END IF;
 SELECT * INTO v_request FROM public.purchase_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'purchase_request_not_found'; END IF;
 IF v_request.status='completed' THEN RAISE EXCEPTION 'purchase_request_already_completed'; END IF;
 IF v_request.status<>'accepted_by_customer' THEN RAISE EXCEPTION 'purchase_offer_must_be_accepted_first'; END IF;
 IF v_request.product_code NOT IN ('plus','pro','max') THEN RAISE EXCEPTION 'invalid_subscription_plan'; END IF;
 SELECT max(created_at) INTO v_last_details FROM public.purchase_request_messages
  WHERE request_id=p_request_id AND message_type='payment_details' AND sender_role='admin';
 SELECT max(created_at) INTO v_last_report FROM public.purchase_request_messages
  WHERE request_id=p_request_id AND message_type='payment_reported'
  AND sender_role='customer' AND sender_id=v_request.user_id;
 IF v_last_details IS NULL OR v_last_report IS NULL OR v_last_report<=v_last_details THEN
  RAISE EXCEPTION 'customer_payment_report_missing_after_latest_payment_details';
 END IF;
 v_subscription:=public.mazesta_admin_grant_subscription(v_request.user_id,v_request.product_code,p_days,
  coalesce(nullif(v_note,''),'پرداخت پس از بررسی مدیریت تأیید شد.'),p_actor_id);
 UPDATE public.purchase_requests SET status='completed',
  admin_response='پرداخت پس از بررسی مدیریت تأیید شد و اشتراک فعال شد.',
  responded_at=v_now,updated_at=v_now WHERE id=p_request_id;
 INSERT INTO public.purchase_request_messages(request_id,sender_id,sender_role,message_type,body)
 VALUES(p_request_id,p_actor_id,'admin','text','پرداخت توسط مدیریت بررسی و تأیید شد. اشتراک '||
  upper(v_request.product_code)||' برای '||p_days::text||' روز فعال شد.');
 INSERT INTO public.audit_events(actor_id,subject_user_id,action,details)
 VALUES(p_actor_id,v_request.user_id,'purchase_payment_confirmed',
  jsonb_build_object('request_id',p_request_id,'plan_code',v_request.product_code,'days',p_days,
   'quoted_amount_toman',v_request.quoted_amount_toman,'subscription_id',v_subscription->>'id'));
 RETURN jsonb_build_object('ok',true,'request_id',p_request_id,'status','completed','subscription',v_subscription);
END;
$function$;
REVOKE ALL ON FUNCTION public.mazesta_admin_complete_purchase_request(uuid,integer,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mazesta_admin_complete_purchase_request(uuid,integer,text,uuid) TO service_role;
