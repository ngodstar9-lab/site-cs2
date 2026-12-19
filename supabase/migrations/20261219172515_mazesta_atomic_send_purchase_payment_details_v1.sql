CREATE OR REPLACE FUNCTION public.mazesta_admin_send_payment_details(
 p_request_id uuid,p_amount_toman bigint,p_card_holder text,p_card_number text,p_body text,p_actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO 'pg_catalog','public','auth'
AS $function$
DECLARE
 v_request public.purchase_requests; v_message public.purchase_request_messages;
 v_holder text:=btrim(coalesce(p_card_holder,'')); v_number text:=regexp_replace(coalesce(p_card_number,''),'[[:space:]-]','','g');
 v_body text:=btrim(coalesce(p_body,'')); v_now timestamptz:=now();
BEGIN
 IF coalesce(auth.jwt()->>'role','')<>'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
 IF p_actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor_id AND role='admin') THEN RAISE EXCEPTION 'admin_actor_required'; END IF;
 IF p_amount_toman IS NULL OR p_amount_toman<1 THEN RAISE EXCEPTION 'invalid_payment_amount'; END IF;
 IF char_length(v_holder) NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'invalid_card_holder'; END IF;
 IF v_number !~ '^[0-9]{16}$' THEN RAISE EXCEPTION 'invalid_card_number'; END IF;
 IF v_body='' OR char_length(v_body)>2000 THEN RAISE EXCEPTION 'invalid_payment_message'; END IF;
 SELECT * INTO v_request FROM public.purchase_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'purchase_request_not_found'; END IF;
 IF v_request.status NOT IN ('new','reviewing','offer_sent','accepted_by_customer') THEN RAISE EXCEPTION 'purchase_request_not_open_for_payment'; END IF;
 IF v_request.product_code NOT IN ('plus','pro','max') THEN RAISE EXCEPTION 'invalid_subscription_plan'; END IF;
 UPDATE public.purchase_requests SET status='offer_sent',quoted_amount_toman=p_amount_toman,
  admin_response='مبلغ نهایی و اطلاعات واریز در گفت‌وگوی خصوصی ارسال شد.',responded_at=v_now,updated_at=v_now
  WHERE id=p_request_id;
 INSERT INTO public.purchase_request_messages(request_id,sender_id,sender_role,message_type,body,quoted_amount_toman,card_holder,card_number,created_at)
 VALUES(p_request_id,p_actor_id,'admin','payment_details',v_body,p_amount_toman,v_holder,v_number,v_now) RETURNING * INTO v_message;
 INSERT INTO public.audit_events(actor_id,subject_user_id,action,details)
 VALUES(p_actor_id,v_request.user_id,'purchase_payment_details_sent',
  jsonb_build_object('request_id',p_request_id,'plan_code',v_request.product_code,'amount_toman',p_amount_toman));
 RETURN jsonb_build_object('ok',true,'request_id',p_request_id,'status','offer_sent','amount_toman',p_amount_toman,
  'message_id',v_message.id,'created_at',v_message.created_at);
END;
$function$;
REVOKE ALL ON FUNCTION public.mazesta_admin_send_payment_details(uuid,bigint,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mazesta_admin_send_payment_details(uuid,bigint,text,text,text,uuid) TO service_role;
