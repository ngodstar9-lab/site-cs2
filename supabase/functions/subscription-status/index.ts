import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { effectiveAdminFeatureMap } from "../_shared/feature-policy.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-mazesta-device-id, x-mazesta-device-token",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((v) => v.toString(16).padStart(2, "0")).join("");
};

const FEATURE_KEYS = [
  "astral_ai", "learning_center", "translation_tools", "smart_tutor",
  "math_solver", "exam_prep", "homework_inbox", "smart_planning", "video_studio",
];
const planFeaturesFor = (
  planRows: Array<{ feature_key: string; included: boolean }> = [],
  overrides: Record<string, boolean> = {},
  entitled = false,
  isAdmin = false,
) => {
  const included = new Set(planRows.filter((row) => row.included === true).map((row) => row.feature_key));
  return Object.fromEntries(FEATURE_KEYS.map((key) => [
    key,
    isAdmin || (entitled && (Object.prototype.hasOwnProperty.call(overrides, key)
      ? overrides[key] === true
      : included.has(key))),
  ]));
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!url || !anonKey || !serviceKey || !authHeader?.startsWith("Bearer ")) {
    return json({ error: "Missing authenticated Supabase context" }, 401);
  }

  const authClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "Unauthorized" }, 401);
  const userId = userData.user.id;

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("profiles")
    .select("role").eq("id", userId).maybeSingle();
  if (profileError || !profile) return json({ error: "Account role lookup failed" }, 503);

  const { data: controls, error: controlsError } = await admin.from("account_controls")
    .select("account_enabled,max_devices,updated_at").eq("user_id", userId).maybeSingle();
  if (controlsError) return json({ error: "Account access lookup failed" }, 503);
  const accountEnabled = controls?.account_enabled !== false;
  const maxDevices = Math.max(1, Math.min(20, Number(controls?.max_devices ?? 3)));
  if (!accountEnabled) {
    return json({ authenticated: true, active: false, is_admin: false,
      status: "account_disabled", subscription: null,
      account_controls: { account_enabled: false, max_devices: maxDevices },
      plugin_entitlements: {},
      plan_features: planFeaturesFor(), device: null });
  }

  const deviceId = req.headers.get("x-mazesta-device-id") ?? "";
  const deviceToken = req.headers.get("x-mazesta-device-token") ?? "";
  if (!/^[A-Za-z0-9_-]{32,96}$/.test(deviceId) || !/^[A-Za-z0-9_-]{40,100}$/.test(deviceToken)) {
    return json({ authenticated: true, active: false, is_admin: false,
      status: "device_not_registered", subscription: null,
      account_controls: { account_enabled: true, max_devices: maxDevices },
      plugin_entitlements: {},
      plan_features: planFeaturesFor(), device: null });
  }
  const { data: device, error: deviceError } = await admin.from("account_devices")
    .select("id,device_label,device_token_hash,revoked_at,first_seen_at,last_seen_at")
    .eq("user_id", userId).eq("device_id", deviceId).maybeSingle();
  if (deviceError) return json({ error: "Device authorization lookup failed" }, 503);
  if (!device || device.revoked_at || device.device_token_hash !== await sha256(deviceToken)) {
    return json({ authenticated: true, active: false, is_admin: false,
      status: device?.revoked_at ? "device_revoked" : "device_not_registered",
      subscription: null,
      account_controls: { account_enabled: true, max_devices: maxDevices },
      plugin_entitlements: {},
      plan_features: planFeaturesFor(),
      device: device ? { label: device.device_label, revoked: !!device.revoked_at } : null });
  }
  const { count: activeDeviceCount, error: activeDeviceCountError } = await admin.from("account_devices")
    .select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
  if (activeDeviceCountError) return json({ error: "Device limit could not be checked" }, 503);
  if ((activeDeviceCount ?? 0) > maxDevices) {
    return json({
      authenticated: true, active: false, is_admin: false,
      status: "device_limit", subscription: null,
      account_controls: { account_enabled: true, max_devices: maxDevices },
      plugin_entitlements: {},
      plan_features: planFeaturesFor(),
      device: { id: device.id, label: device.device_label, revoked: false },
      message: "تعداد دستگاه‌های مجاز این حساب از سقف تعیین‌شده بیشتر است؛ مدیر باید دستگاه‌های اضافی را مسدود کند.",
    });
  }

  const nowIso = new Date().toISOString();
  await admin.from("account_devices").update({ last_seen_at: nowIso, updated_at: nowIso }).eq("id", device.id);

  const FEATURE_KEY_SET = new Set(FEATURE_KEYS);
  const { data: entitlements, error: entitlementsError } = await admin.from("plugin_entitlements")
    .select("plugin_id,enabled,updated_at").eq("user_id", userId);
  if (entitlementsError) return json({ error: "Feature access lookup failed" }, 503);
  const pluginMap: Record<string, boolean> = {};
  for (const item of entitlements ?? []) {
    if (typeof item.plugin_id === "string" && item.plugin_id.length <= 100 && !FEATURE_KEY_SET.has(item.plugin_id)) pluginMap[item.plugin_id] = !!item.enabled;
  }

  // Read the latest subscription for every account, including administrators.
  // Admins do not need a paid plan, but an explicit revoke/suspend/cancel must
  // override that privilege so the desktop app can immediately stop AI access.
  const { data: sub, error: subError } = await admin.from("subscriptions")
    .select("id,plan_code,status,starts_at,expires_at,revoked_at,created_at,updated_at")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (subError) return json({ error: "Subscription lookup failed" }, 503);

  const adminSubscriptionBlocked = profile.role === "admin" && !!sub &&
    (["revoked", "suspended", "cancelled"].includes(String(sub.status)) || !!sub.revoked_at);

  // Fetch feature overrides for admins too. Previously the admin shortcut
  // returned every feature as enabled and discarded explicit self-denials.
  const { data: overrideRows, error: overrideError } = await admin.from("subscription_feature_overrides")
    .select("feature_key,enabled,updated_at").eq("user_id", userId);
  if (overrideError) return json({ error: "Feature overrides could not be loaded" }, 503);
  const featureEntitlements: Record<string, boolean> = {};
  for (const row of overrideRows ?? []) {
    if (FEATURE_KEY_SET.has(row.feature_key)) featureEntitlements[row.feature_key] = row.enabled === true;
  }

  const revisionCandidates = [
    controls?.updated_at,
    sub?.updated_at,
    ...((entitlements ?? []).map((row: { updated_at?: string }) => row.updated_at)),
    ...((overrideRows ?? []).map((row: { updated_at?: string }) => row.updated_at)),
  ].filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)));
  const accessRevision = revisionCandidates.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? nowIso;

  if (profile.role === "admin" && !adminSubscriptionBlocked) {
    const adminFeatures = effectiveAdminFeatureMap(FEATURE_KEYS, featureEntitlements);
    return json({
      authenticated: true, active: true, is_admin: true, status: "admin_access",
      subscription: sub ? {
        id: sub.id, plan_code: sub.plan_code, status: sub.status,
        starts_at: sub.starts_at, expires_at: sub.expires_at,
      } : null,
      account_controls: { account_enabled: true, max_devices: maxDevices },
      plugin_entitlements: pluginMap,
      plan_features: adminFeatures,
      feature_entitlements: featureEntitlements,
      access_revision: accessRevision,
      device: { id: device.id, label: device.device_label, last_seen_at: nowIso, revoked: false },
    });
  }
  if (adminSubscriptionBlocked) {
    return json({
      authenticated: true, active: false, is_admin: false,
      status: sub.revoked_at ? "revoked" : sub.status,
      subscription: {
        id: sub.id, plan_code: sub.plan_code, status: sub.status,
        starts_at: sub.starts_at, expires_at: sub.expires_at, revoked_at: sub.revoked_at,
      },
      account_controls: { account_enabled: true, max_devices: maxDevices },
      plugin_entitlements: pluginMap,
      plan_features: planFeaturesFor(),
      feature_entitlements: featureEntitlements,
      access_revision: accessRevision,
      device: { id: device.id, label: device.device_label, last_seen_at: nowIso, revoked: false },
      message: "دسترسی این اشتراک توسط مدیر لغو یا تعلیق شده است.",
    });
  }
  const now = Date.now();
  const startsAt = sub?.starts_at ? Date.parse(sub.starts_at) : Number.POSITIVE_INFINITY;
  const expiresAt = sub?.expires_at ? Date.parse(sub.expires_at) : 0;
  const active = !!sub && sub.status === "active" && !sub.revoked_at &&
    Number.isFinite(startsAt) && startsAt <= now &&
    Number.isFinite(expiresAt) && expiresAt > now;
  const derivedStatus = !sub ? "no_subscription"
    : sub.revoked_at ? "revoked"
    : Number.isFinite(expiresAt) && expiresAt <= now ? "expired"
    : sub.status;

  const planCode = String(sub?.plan_code ?? "");
  const { data: featureRows, error: featureRowsError } = await admin.from("subscription_plan_features")
    .select("feature_key,included").eq("plan_code", planCode);
  if (featureRowsError) {
    return json({ error: "Plan feature catalog could not be loaded" }, 503);
  }
  const planRows = featureRows ?? [];
  if (active && planRows.length === 0) {
    return json({ error: "The active subscription has no canonical feature catalog" }, 503);
  }
  const effectiveFeatures = planFeaturesFor(planRows, featureEntitlements, active);

  return json({
    authenticated: true, active, is_admin: false, status: derivedStatus,
    subscription: sub ? {
      id: sub.id, plan_code: sub.plan_code, starts_at: sub.starts_at,
      expires_at: sub.expires_at,
    } : null,
    account_controls: { account_enabled: true, max_devices: maxDevices },
    plugin_entitlements: pluginMap,
    plan_features: effectiveFeatures,
    feature_entitlements: featureEntitlements,
    access_revision: accessRevision,
    device: { id: device.id, label: device.device_label, last_seen_at: nowIso, revoked: false },
  });
});
