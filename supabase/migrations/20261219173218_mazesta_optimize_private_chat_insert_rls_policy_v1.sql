-- Consolidate customer/admin chat inserts into one policy to avoid multiple permissive INSERT policies.
DROP POLICY IF EXISTS purchase_request_messages_admin_insert ON public.purchase_request_messages;
DROP POLICY IF EXISTS purchase_request_messages_customer_insert ON public.purchase_request_messages;

CREATE POLICY purchase_request_messages_insert_self_by_role
  ON public.purchase_request_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND (
      (
        sender_role = 'customer'
        AND message_type IN ('text','payment_reported')
        AND quoted_amount_toman IS NULL
        AND card_holder IS NULL
        AND card_number IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.purchase_requests pr
          WHERE pr.id = purchase_request_messages.request_id
            AND pr.user_id = (SELECT auth.uid())
        )
      )
      OR
      (
        sender_role = 'admin'
        AND message_type IN ('text','payment_details')
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = (SELECT auth.uid())
            AND p.role = 'admin'
        )
      )
    )
  );
