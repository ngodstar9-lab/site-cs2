import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

const validUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const allowedStatuses = new Set([
  "new", "reviewing", "offer_sent", "accepted_by_customer", "rejected", "completed", "cancelled",
]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 16_000) return json({ error: "Request too large" }, 413);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!url || !anonKey || !serviceKey || !authHeader?.startsWith("Bearer ")) {
    return json({ error: "Missing server configuration or user session" }, 401);
  }

  const authClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "Unauthorized" }, 401);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", userData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return json({ error: "Admin role required" }, 403);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "JSON object required" }, 400);
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (body.action === "send_payment_details") {
    const requestId = typeof body.request_id === "string" ? body.request_id : "";
    const amount = Number(body.amount_toman);
    const cardHolder = typeof body.card_holder === "string" ? body.card_holder.trim() : "";
    const cardNumber = typeof body.card_number === "string" ? body.card_number.replace(/[\s-]/g, "") : "";
    const message = typeof body.body === "string" ? body.body.trim() : "";
    if (!validUuid(requestId)) return json({ error: "شناسه درخواست معتبر نیست." }, 400);
    if (!Number.isSafeInteger(amount) || amount < 1) return json({ error: "مبلغ باید عدد صحیح و مثبت باشد." }, 400);
    if (cardHolder.length < 3 || cardHolder.length > 120) return json({ error: "نام صاحب کارت معتبر نیست." }, 400);
    if (!/^[0-9]{16}$/.test(cardNumber)) return json({ error: "شماره کارت باید ۱۶ رقم باشد." }, 400);
    if (!message || message.length > 2000) return json({ error: "متن پیام پرداخت معتبر نیست." }, 400);
    const { data: sent, error } = await admin.rpc("mazesta_admin_send_payment_details", {
      p_request_id: requestId,
      p_amount_toman: amount,
      p_card_holder: cardHolder,
      p_card_number: cardNumber,
      p_body: message,
      p_actor_id: userData.user.id,
    });
    if (error) {
      const knownErrors: Record<string,string> = {
        purchase_request_not_found: "درخواست خرید پیدا نشد.",
        purchase_request_not_open_for_payment: "این درخواست بسته شده و امکان ارسال اطلاعات واریز ندارد.",
        invalid_subscription_plan: "پلن درخواست معتبر نیست.",
        invalid_payment_amount: "مبلغ پرداخت معتبر نیست.",
        invalid_card_holder: "نام صاحب کارت معتبر نیست.",
        invalid_card_number: "شماره کارت مقصد معتبر نیست.",
      };
      const publicMessage = Object.entries(knownErrors).find(([key]) => error.message.includes(key))?.[1]
        ?? "ثبت اطلاعات واریز انجام نشد.";
      console.error("admin payment details failed:", error.message);
      return json({ error: publicMessage }, 409);
    }
    return json({ ok: true, payment_details: sent });
  }

  if (body.action === "complete_payment") {
    const requestId = typeof body.request_id === "string" ? body.request_id : "";
    const days = Number(body.days ?? 30);
    const note = typeof body.admin_note === "string" ? body.admin_note.slice(0, 500) : "";
    if (!validUuid(requestId)) return json({ error: "شناسه درخواست معتبر نیست." }, 400);
    if (!Number.isInteger(days) || days < 1 || days > 366) return json({ error: "مدت اشتراک باید بین ۱ تا ۳۶۶ روز باشد." }, 400);
    const { data: completion, error } = await admin.rpc("mazesta_admin_complete_purchase_request", {
      p_request_id: requestId,
      p_days: days,
      p_admin_note: note,
      p_actor_id: userData.user.id,
    });
    if (error) {
      const knownErrors: Record<string,string> = {
        purchase_request_not_found: "درخواست خرید پیدا نشد.",
        purchase_request_already_completed: "این درخواست قبلاً تکمیل شده است.",
        purchase_offer_must_be_accepted_first: "مشتری باید ابتدا پیشنهاد را بپذیرد.",
        invalid_subscription_plan: "پلن درخواست معتبر نیست.",
        invalid_subscription_days: "مدت اشتراک معتبر نیست.",
        customer_payment_report_missing_after_latest_payment_details: "بعد از آخرین اطلاعات واریز، اعلام پرداخت مشتری ثبت نشده است.",
        admin_actor_required: "دسترسی مدیر تأیید نشد.",
        service_role_required: "ارتباط امن سرویس برقرار نشد.",
      };
      const publicMessage = Object.entries(knownErrors).find(([key]) => error.message.includes(key))?.[1]
        ?? "تأیید پرداخت و فعال‌سازی اشتراک انجام نشد.";
      console.error("purchase payment completion failed:", error.message);
      return json({ error: publicMessage }, 409);
    }
    return json({ ok: true, completion });
  }

  if (body.action !== "update") return json({ error: "Unsupported action." }, 400);
  const requestId = typeof body.request_id === "string" ? body.request_id : "";
  const status = typeof body.status === "string" ? body.status : "";
  const response = typeof body.admin_response === "string" ? body.admin_response.trim() : null;
  const quote = body.quoted_amount_toman;

  if (!validUuid(requestId)) return json({ error: "Invalid request_id UUID" }, 400);
  if (!allowedStatuses.has(status)) return json({ error: "Invalid request status" }, 400);
  if (status === "completed") return json({ error: "برای تکمیل خرید فقط از مرحلهٔ تأیید پرداخت استفاده کن." }, 400);
  if (response === null || response.length > 1200) return json({ error: "Invalid admin_response" }, 400);
  if (quote !== null && (!Number.isSafeInteger(quote) || (quote as number) < 0)) {
    return json({ error: "quoted_amount_toman must be null or a non-negative safe integer" }, 400);
  }
  if (status === "offer_sent" && (!(quote as number) || (quote as number) < 1 || !response)) {
    return json({ error: "A positive quote and customer response are required before sending an offer" }, 400);
  }

  const now = new Date().toISOString();
  const update = {
    status,
    admin_response: response,
    quoted_amount_toman: quote,
    responded_at: ["offer_sent", "rejected", "completed"].includes(status) ? now : null,
    updated_at: now,
  };
  const { data: updated, error: updateError } = await admin.from("purchase_requests")
    .update(update)
    .eq("id", requestId)
    .select("id,user_id,status,admin_response,quoted_amount_toman,responded_at,updated_at")
    .maybeSingle();

  if (updateError) {
    console.error("admin-purchase-requests update failed:", updateError.message);
    return json({ error: "Purchase request update failed" }, 503);
  }
  if (!updated) return json({ error: "Purchase request not found" }, 404);

  const { error: auditError } = await admin.from("audit_events").insert({
    actor_id: userData.user.id,
    subject_user_id: updated.user_id,
    action: "purchase_request_updated",
    details: {
      request_id: updated.id,
      status: updated.status,
      quoted_amount_toman: updated.quoted_amount_toman,
    },
  });
  if (auditError) console.error("purchase request audit write failed:", auditError.message);

  return json({ ok: true, request: {
    id: updated.id,
    status: updated.status,
    admin_response: updated.admin_response,
    quoted_amount_toman: updated.quoted_amount_toman,
    responded_at: updated.responded_at,
    updated_at: updated.updated_at,
  } });
});
