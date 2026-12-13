-- Restrict customer-facing purchase requests so authenticated customers can
-- only accept an offer by changing the status. Admin-only fields are changed
-- through the JWT-verified admin-purchase-requests Edge Function.
REVOKE UPDATE (admin_response, quoted_amount_toman, responded_at)
  ON TABLE public.purchase_requests FROM authenticated;

GRANT UPDATE (status)
  ON TABLE public.purchase_requests TO authenticated;
