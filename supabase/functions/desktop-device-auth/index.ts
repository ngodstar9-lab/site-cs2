import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const SITE_ORIGIN = "https://ngodstar9-lab.github.io";
const DEVICE_PAGE = SITE_ORIGIN + "/site-cs2/mazesta/device-login.html";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((v) => v.toString(16).padStart(2, "0")).join("");
};
const randomToken = (length = 32) => {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
const makeCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
};
const validUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const safeDeviceId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{32,96}$/.test(v);
const safeToken = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(v);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > 16_000) return json({ error: "Request too large" }, 413);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json({ error: "Server configuration unavailable" }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = authHeader.startsWith("Bearer ")
    ? createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } })
    : null;

  let body: Record<string, unknown>;
  try {
    const value = await req.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return json({ error: "JSON object required" }, 400);
    body = value as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON body" }, 400); }

  const action = String(body.action ?? "");

  if (action === "start") {
    const deviceId = body.device_id;
    const label = typeof body.device_label === "string" ? body.device_label.trim().slice(0, 120) : "MAZESTA Desktop";
    if (!safeDeviceId(deviceId)) return json({ error: "Invalid device identity" }, 400);
    // Keep at most a small number of unexpired requests for this device.
    await admin.from("desktop_login_requests").update({ status: "cancelled" })
      .eq("device_id", deviceId).eq("status", "pending").gt("expires_at", new Date().toISOString());
    const requestKey = randomToken(32);
    const pollToken = randomToken(32);
    const code = makeCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const { data: row, error } = await admin.from("desktop_login_requests").insert({
      request_key_hash: await sha256(requestKey),
      poll_token_hash: await sha256(pollToken),
      code_hash: await sha256(code),
      device_id: deviceId,
      device_label: label || "MAZESTA Desktop",
      expires_at: expiresAt,
    }).select("id").single();
    if (error || !row) {
      console.error("desktop login request creation failed:", error?.message ?? "missing row");
      return json({ error: "Could not create a desktop login request" }, 503);
    }
    const query = new URLSearchParams({ request_id: row.id, request_key: requestKey, code });
    return json({
      ok: true, request_id: row.id, request_key: requestKey, poll_token: pollToken,
      user_code: code, expires_at: expiresAt, verification_url: DEVICE_PAGE + "?" + query.toString(),
    });
  }

  if (action === "details" || action === "approve" || action === "deny") {
    const requestId = String(body.request_id ?? "");
    const requestKey = String(body.request_key ?? "");
    const code = String(body.code ?? "").toUpperCase();
    if (!validUuid(requestId) || !safeToken(requestKey) || !/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
      return json({ error: "Invalid or incomplete authorization link" }, 400);
    }
    const requestKeyHash = await sha256(requestKey);
    const codeHash = await sha256(code);
    const { data: row, error } = await admin.from("desktop_login_requests")
      .select("id,device_label,status,expires_at,request_key_hash,code_hash")
      .eq("id", requestId).eq("request_key_hash", requestKeyHash).eq("code_hash", codeHash).maybeSingle();
    if (error || !row) return json({ error: "This desktop link is invalid or has expired" }, 404);
    if (Date.parse(row.expires_at) <= Date.now() && row.status === "pending") {
      await admin.from("desktop_login_requests").update({ status: "expired" }).eq("id", requestId).eq("status", "pending");
      return json({ error: "The login request has expired. Start again in the desktop app." }, 410);
    }
    if (action === "details") {
      return json({ ok: true, device_label: row.device_label, user_code: code, status: row.status, expires_at: row.expires_at });
    }
    if (!userClient) return json({ error: "Sign in to your MAZESTA account before approving this device" }, 401);
    const { data: authData, error: authError } = await userClient.auth.getUser();
    const user = authData.user;
    if (authError || !user?.id || !user.email) return json({ error: "Unauthorized" }, 401);
    if (row.status !== "pending") return json({ error: "This login request is no longer pending" }, 409);

    if (action === "deny") {
      const { error: denyError } = await admin.from("desktop_login_requests")
        .update({ status: "denied", user_id: user.id }).eq("id", requestId).eq("status", "pending");
      if (denyError) return json({ error: "Could not deny this request" }, 503);
      return json({ ok: true, state: "denied" });
    }

    const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (profileError || !profile) return json({ error: "Account profile not found" }, 403);
    const { data: controls, error: controlsError } = await admin.from("account_controls")
      .select("account_enabled,max_devices").eq("user_id", user.id).maybeSingle();
    if (controlsError) return json({ error: "Account access could not be checked" }, 503);
    if (controls?.account_enabled === false) return json({ error: "This MAZESTA account has been disabled by the administrator" }, 403);

    const isAdmin = profile.role === "admin";
    let subscription = null;
    if (!isAdmin) {
      const { data: sub, error: subError } = await admin.from("subscriptions")
        .select("id,plan_code,status,starts_at,expires_at,revoked_at")
        .eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (subError) return json({ error: "Subscription could not be checked" }, 503);
      const now = Date.now();
      const starts = sub?.starts_at ? Date.parse(sub.starts_at) : Number.POSITIVE_INFINITY;
      const expires = sub?.expires_at ? Date.parse(sub.expires_at) : 0;
      const active = !!sub && sub.status === "active" && !sub.revoked_at &&
        Number.isFinite(starts) && starts <= now && Number.isFinite(expires) && expires > now;
      if (!active) {
        const status = !sub ? "no_subscription" : sub.revoked_at ? "revoked" :
          Number.isFinite(expires) && expires <= now ? "expired" : sub.status;
        return json({ error: status === "expired" ? "اشتراک شما به پایان رسیده است." : "این حساب اشتراک فعال MAZESTA ASTRAL ندارد.", status }, 403);
      }
      subscription = sub;
    }

    const deviceId = String((await admin.from("desktop_login_requests").select("device_id").eq("id", requestId).single()).data?.device_id ?? "");
    if (!safeDeviceId(deviceId)) return json({ error: "Device identity is invalid" }, 400);
    const { data: knownDevice, error: deviceError } = await admin.from("account_devices")
      .select("id,revoked_at").eq("user_id", user.id).eq("device_id", deviceId).maybeSingle();
    if (deviceError) return json({ error: "Device registration could not be checked" }, 503);
    if (knownDevice?.revoked_at) return json({ error: "This device was revoked by the administrator. Ask the administrator to restore it." }, 403);
    if (!knownDevice) {
      const { count, error: countError } = await admin.from("account_devices")
        .select("id", { count: "exact", head: true }).eq("user_id", user.id).is("revoked_at", null);
      if (countError) return json({ error: "Device limit could not be checked" }, 503);
      const maxDevices = Math.max(1, Math.min(20, Number(controls?.max_devices ?? 3)));
      if ((count ?? 0) >= maxDevices) return json({ error: "تعداد دستگاه‌های مجاز این حساب تکمیل شده است.", status: "device_limit" }, 403);
    }

    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink", email: user.email,
    });
    const tokenHash = generated?.properties?.hashed_token;
    if (linkError || typeof tokenHash !== "string" || !tokenHash) {
      console.error("device magic-link generation failed:", linkError?.message ?? "missing hashed_token");
      return json({ error: "Could not create the one-time desktop session" }, 503);
    }
    if (generated.user?.id && generated.user.id !== user.id) {
      return json({ error: "Generated session identity does not match the approved account" }, 500);
    }

    const deviceToken = randomToken(40);
    if (knownDevice) {
      const { error: updateDeviceError } = await admin.from("account_devices").update({
        device_label: String((await admin.from("desktop_login_requests").select("device_label").eq("id", requestId).single()).data?.device_label ?? "MAZESTA Desktop"),
        device_token_hash: await sha256(deviceToken), last_seen_at: new Date().toISOString(),
        updated_at: new Date().toISOString(), revoked_at: null,
      }).eq("id", knownDevice.id);
      if (updateDeviceError) return json({ error: "Device could not be registered" }, 503);
    } else {
      const { error: insertDeviceError } = await admin.from("account_devices").insert({
        user_id: user.id, device_id: deviceId,
        device_label: String((await admin.from("desktop_login_requests").select("device_label").eq("id", requestId).single()).data?.device_label ?? "MAZESTA Desktop"),
        device_token_hash: await sha256(deviceToken),
      });
      if (insertDeviceError) return json({ error: "Device could not be registered" }, 503);
    }

    const { data: approved, error: approveError } = await admin.from("desktop_login_requests").update({
      status: "approved", user_id: user.id, magiclink_hash: tokenHash, device_token: deviceToken,
      approved_at: new Date().toISOString(),
    }).eq("id", requestId).eq("status", "pending").select("id").maybeSingle();
    if (approveError || !approved) return json({ error: "This login request was already processed" }, 409);
    return json({ ok: true, state: "approved", email: user.email, subscription_plan: subscription?.plan_code ?? "admin" });
  }

  if (action === "poll") {
    const requestId = String(body.request_id ?? "");
    const pollToken = String(body.poll_token ?? "");
    if (!validUuid(requestId) || !safeToken(pollToken)) return json({ error: "Invalid poll credentials" }, 400);
    const { data: row, error } = await admin.from("desktop_login_requests")
      .select("id,status,expires_at,user_id,magiclink_hash,device_token")
      .eq("id", requestId).eq("poll_token_hash", await sha256(pollToken)).maybeSingle();
    if (error || !row) return json({ error: "Login request was not found" }, 404);
    if (Date.parse(row.expires_at) <= Date.now() && row.status === "pending") {
      await admin.from("desktop_login_requests").update({ status: "expired" }).eq("id", requestId).eq("status", "pending");
      return json({ state: "expired", message: "زمان تأیید ورود تمام شد؛ دوباره شروع کن." });
    }
    if (row.status === "pending") {
      await admin.from("desktop_login_requests").update({ last_polled_at: new Date().toISOString() }).eq("id", requestId);
      return json({ state: "pending", message: "در انتظار تأیید ورود در مرورگر…" });
    }
    if (row.status === "approved" && row.magiclink_hash && row.device_token && row.user_id) {
      await admin.from("desktop_login_requests").update({ delivered_at: new Date().toISOString() }).eq("id", requestId);
      const { data: profile } = await admin.from("profiles").select("email").eq("id", row.user_id).maybeSingle();
      return json({
        state: "approved", token_hash: row.magiclink_hash, device_token: row.device_token,
        user_id: row.user_id, email: profile?.email ?? "",
      });
    }
    const state = row.status === "consumed" ? "consumed" : row.status;
    if (state === "consumed") {
      // The private poll token is required to reach this row; returning the
      // account id lets the desktop recover only its own already-saved session.
      return json({ state, user_id: row.user_id, message: "این درخواست ورود قبلاً کامل شده است." });
    }
    return json({ state, message: state === "denied" ? "درخواست ورود در مرورگر رد شد." : "درخواست ورود دیگر معتبر نیست." });
  }

  if (action === "complete") {
    const requestId = String(body.request_id ?? "");
    const pollToken = String(body.poll_token ?? "");
    const accessToken = typeof body.access_token === "string" ? body.access_token : "";
    if (!validUuid(requestId) || !safeToken(pollToken) || accessToken.length < 20 || accessToken.length > 12_000) {
      return json({ error: "Invalid completion request" }, 400);
    }
    const { data: row, error } = await admin.from("desktop_login_requests")
      .select("id,status,user_id").eq("id", requestId)
      .eq("poll_token_hash", await sha256(pollToken)).maybeSingle();
    if (error || !row) return json({ error: "Login request phase was not found" }, 404);

    const verifier = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: userData, error: userError } = await verifier.auth.getUser(accessToken);
    if (userError || !userData.user || userData.user.id !== row.user_id) {
      return json({ error: "Session identity mismatch" }, 401);
    }

    // Idempotent completion: the desktop client may poll or retry after the
    // browser approval has already been consumed. Keep poll_token_hash intact
    // until expiry so the follow-up poll can read the terminal "consumed" state.
    if (row.status === "consumed") {
      return json({ ok: true, state: "consumed", already_completed: true });
    }
    if (row.status !== "approved") {
      return json({ error: "Request is not awaiting completion", state: row.status }, 409);
    }

    const { data: completed, error: doneError } = await admin.from("desktop_login_requests").update({
      status: "consumed", consumed_at: new Date().toISOString(), magiclink_hash: null, device_token: null,
    }).eq("id", requestId).eq("status", "approved").select("id").maybeSingle();
    if (doneError) return json({ error: "Could not complete authorization" }, 503);
    if (!completed) {
      const { data: latest, error: latestError } = await admin.from("desktop_login_requests")
        .select("status").eq("id", requestId).eq("poll_token_hash", await sha256(pollToken)).maybeSingle();
      if (latestError || latest?.status !== "consumed") {
        return json({ error: "Request is not awaiting completion" }, 409);
      }
    }
    return json({ ok: true, state: "consumed" });
  }

  return json({ error: "Unsupported action" }, 400);
});
