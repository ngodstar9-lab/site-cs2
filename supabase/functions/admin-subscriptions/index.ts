import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { effectiveAdminFeatureMap } from "../_shared/feature-policy.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const validUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const FEATURE_KEYS = [
  "astral_ai","learning_center","translation_tools","smart_tutor",
  "math_solver","exam_prep","homework_inbox","smart_planning","video_studio",
];
const FEATURE_LABELS: Record<string,string> = {
  astral_ai:"هوش مصنوعی اصلی ASTRAL", learning_center:"مرکز یادگیری",
  translation_tools:"جعبه‌ابزار حرفه‌ای و تولید محتوا", smart_tutor:"معلم هوشمند",
  math_solver:"حل‌یار ریاضی", exam_prep:"آمادگی امتحان",
  homework_inbox:"صندوق تکالیف", smart_planning:"برنامه‌ریزی هوشمند",
  video_studio:"استودیوی ساخت ویدیو",
};
const featureMatrix = (rows: Array<{feature_key:string;included:boolean}>, overrides: Record<string,boolean>, active:boolean) => {
  const included = new Set(rows.filter((row)=>row.included===true).map((row)=>row.feature_key));
  return Object.fromEntries(FEATURE_KEYS.map((key)=>[
    key, active && (Object.prototype.hasOwnProperty.call(overrides,key) ? overrides[key]===true : included.has(key)),
  ]));
};
const pluginIds = new Set([
  "file_manager","powershell_safe","ollama_tools",
  "powerpoint","openai_api","image_generation","plugin_marketplace","windows_agent","long_memory",
  "task_orchestrator","media_studio","office_studio","multi_provider","coding_studio","voice_assistant",
  "control_center","prompt_library","snippet_vault","knowledge_vault","model_arena","prompt_chains",
  "text_lab","data_lab","regex_lab","file_inspector","workspace_search","obsidian_vault","power_suite",
]);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 64_000) return json({ error: "Request too large" }, 413);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!url || !anonKey || !serviceKey || !authHeader?.startsWith("Bearer ")) return json({ error: "Missing server configuration or user session" }, 401);

  const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await authClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "Unauthorized" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const actorId = userData.user.id;
  const { data: profile, error: profileError } = await admin.from("profiles").select("role").eq("id", actorId).maybeSingle();
  if (profileError || profile?.role !== "admin") return json({ error: "Admin role required" }, 403);

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "JSON object required" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON body" }, 400); }

  const action = String(body.action ?? "");

  if (action === "find_users") {
    const query = String(body.query ?? "").trim().toLowerCase();
    if (query.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query)) return json({ error: "Enter a valid full email address" }, 400);
    const { data: users, error } = await admin.from("profiles").select("id,email,display_name,created_at")
      .eq("email", query).order("created_at", { ascending: false }).limit(20);
    if (error) return json({ error: "User lookup failed" }, 503);
    return json({ ok: true, users: users ?? [] });
  }

  if (action === "list") {
    const { data: rows, error } = await admin.from("subscriptions")
      .select("id,user_id,workspace_id,plan_code,status,starts_at,expires_at,revoked_at,created_at,admin_note")
      .order("created_at", { ascending: false }).limit(200);
    if (error) return json({ error: "Subscription lookup failed" }, 503);
    const ids = [...new Set((rows ?? []).map((r) => r.user_id))];
    const { data: profiles, error: usersError } = ids.length
      ? await admin.from("profiles").select("id,email,display_name").in("id", ids)
      : { data: [], error: null };
    if (usersError) return json({ error: "Account lookup failed" }, 503);
    const lookup = new Map((profiles ?? []).map((p) => [p.id, p]));
    return json({ ok: true, subscriptions: (rows ?? []).map((r) => ({ ...r, user: lookup.get(r.user_id) ?? null })) });
  }

  if (action === "grant") {
    const userId = String(body.user_id ?? "");
    const plan = String(body.plan_code ?? "starter");
    const days = Number(body.days ?? 30);
    const note = typeof body.admin_note === "string" ? body.admin_note.slice(0, 500) : "";
    if (!validUuid(userId)) return json({ error: "Invalid user_id UUID" }, 400);
    if (!Number.isInteger(days) || days < 1 || days > 366) return json({ error: "days must be between 1 and 366" }, 400);
    if (!["plus","pro","max"].includes(plan)) return json({ error: "Invalid plan_code" }, 400);
    const { data: target, error: targetError } = await admin.from("profiles").select("id,email").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target user not found" }, 404);
    const { data: sub, error } = await admin.rpc("mazesta_admin_grant_subscription", {
      p_user_id: userId, p_plan_code: plan, p_days: days, p_admin_note: note, p_actor_id: actorId,
    });
    if (error) return json({ error: "Subscription grant failed: " + error.message }, 503);
    const { data: grantedFeatures, error: grantedFeaturesError } = await admin.from("subscription_plan_features")
      .select("feature_key,label_fa,included").eq("plan_code", plan).eq("included", true).order("sort_order");
    if (grantedFeaturesError) {
      // The subscription RPC has already committed. Do not report the grant
      // itself as failed or invite a second grant; runtime access is still
      // derived from the canonical plan matrix.
      console.error("subscription granted, but feature summary lookup failed:", grantedFeaturesError.message);
    }
    return json({ ok: true, subscription: sub, user: target,
      granted_features: grantedFeaturesError ? [] : (grantedFeatures ?? []).map((row)=>({key:row.feature_key,label:row.label_fa})),
      granted_feature_count: grantedFeaturesError ? 0 : (grantedFeatures ?? []).length,
      feature_overrides_reset: true,
      feature_matrix_warning: Boolean(grantedFeaturesError) });
  }

  if (action === "suspend" || action === "revoke") {
    const subscriptionId = String(body.subscription_id ?? "");
    if (!validUuid(subscriptionId)) return json({ error: "Invalid subscription_id UUID" }, 400);
    const { data: sub, error } = await admin.rpc("mazesta_admin_subscription_action", {
      p_action: action, p_subscription_id: subscriptionId, p_actor_id: actorId,
    });
    if (error) return json({ error: error.message.includes("subscription_not_found") ? "Subscription not found" : "Subscription update failed" }, error.message.includes("subscription_not_found") ? 404 : 503);
    return json({ ok: true, subscription: sub });
  }

  if (action === "get_controls") {
    const userId = String(body.user_id ?? "");
    if (!validUuid(userId)) return json({ error: "Invalid user_id UUID" }, 400);
    const { data: target, error: targetError } = await admin.from("profiles")
      .select("id,email,display_name,role,created_at").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target account not found" }, 404);
    const [controlsResult, devicesResult, pluginsResult, overridesResult, subResult, auditResult] = await Promise.all([
      admin.from("account_controls").select("account_enabled,max_devices,internal_note,updated_at,updated_by").eq("user_id", userId).maybeSingle(),
      admin.from("account_devices").select("id,device_label,first_seen_at,last_seen_at,revoked_at").eq("user_id", userId).order("last_seen_at", { ascending: false }).limit(50),
      admin.from("plugin_entitlements").select("plugin_id,enabled,updated_at").eq("user_id", userId),
      admin.from("subscription_feature_overrides").select("feature_key,enabled,updated_at,updated_by").eq("user_id", userId),
      admin.from("subscriptions").select("id,plan_code,status,starts_at,expires_at,revoked_at,created_at,updated_at,admin_note").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      admin.from("audit_events").select("id,actor_id,action,details,created_at").eq("subject_user_id", userId).order("created_at", { ascending: false }).limit(30),
    ]);
    if (controlsResult.error || devicesResult.error || pluginsResult.error || overridesResult.error || subResult.error || auditResult.error) {
      return json({ error: "Account controls, plan or audit history could not be loaded" }, 503);
    }
    const controls = controlsResult.data ?? { account_enabled: true, max_devices: 3, internal_note: "" };
    const plugins: Record<string, boolean> = {};
    for (const row of pluginsResult.data ?? []) plugins[row.plugin_id] = row.enabled === true;
    const overrides: Record<string, boolean> = {};
    for (const row of overridesResult.data ?? []) {
      if (FEATURE_KEYS.includes(row.feature_key)) overrides[row.feature_key] = row.enabled === true;
    }
    const currentSubscription = subResult.data ?? null;
    const starts = currentSubscription?.starts_at ? Date.parse(currentSubscription.starts_at) : Number.NaN;
    const expires = currentSubscription?.expires_at ? Date.parse(currentSubscription.expires_at) : Number.NaN;
    const active = Boolean(currentSubscription && currentSubscription.status === "active" &&
      !currentSubscription.revoked_at && Number.isFinite(starts) && starts <= Date.now() &&
      Number.isFinite(expires) && expires > Date.now());
    const planCode = String(currentSubscription?.plan_code ?? "");
    const { data: featureRows, error: featureRowsError } = await admin.from("subscription_plan_features")
      .select("feature_key,label_fa,category,description_fa,sort_order,included").eq("plan_code", planCode).order("sort_order");
    if (featureRowsError) return json({ error: "Canonical plan features could not be loaded" }, 503);
    const rows = featureRows ?? [];
    const adminBlocked = target.role === "admin" && !!currentSubscription &&
      (["revoked", "suspended", "cancelled"].includes(String(currentSubscription.status)) || !!currentSubscription.revoked_at);
    const isPrivilegedAdmin = target.role === "admin" && !adminBlocked;
    const effective = isPrivilegedAdmin
      ? effectiveAdminFeatureMap(FEATURE_KEYS, overrides)
      : featureMatrix(rows, overrides, active);
    const featureAccess = FEATURE_KEYS.map((key)=>({
      key, label: FEATURE_LABELS[key],
      plan_included: isPrivilegedAdmin || rows.some((row)=>row.feature_key===key && row.included===true),
      override: Object.prototype.hasOwnProperty.call(overrides,key) ? overrides[key] : null,
      enabled: effective[key],
    }));
    return json({
      ok: true, user: target, controls, devices: devicesResult.data ?? [],
      plugin_entitlements: plugins, feature_entitlements: overrides,
      current_subscription: currentSubscription, subscription_active: active,
      plan_features: effective, feature_access: featureAccess,
      audit_events: auditResult.data ?? [],
    });
  }

  if (action === "set_controls") {
    const userId = String(body.user_id ?? "");
    const accountEnabled = body.account_enabled;
    const maxDevices = Number(body.max_devices);
    const note = typeof body.internal_note === "string" ? body.internal_note.trim() : "";
    if (!validUuid(userId)) return json({ error: "Invalid user_id UUID" }, 400);
    if (typeof accountEnabled !== "boolean") return json({ error: "account_enabled must be true or false" }, 400);
    if (!Number.isInteger(maxDevices) || maxDevices < 1 || maxDevices > 20) return json({ error: "max_devices must be between 1 and 20" }, 400);
    if (note.length > 1000) return json({ error: "internal_note is too long" }, 400);
    const { data: target, error: targetError } = await admin.from("profiles").select("id,role").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target account not found" }, 404);
    if (userId === actorId && target.role === "admin" && !accountEnabled) return json({ error: "You cannot disable your own administrator account" }, 400);
    const now = new Date().toISOString();
    const { data: controls, error } = await admin.from("account_controls").upsert({
      user_id: userId, account_enabled: accountEnabled, max_devices: maxDevices,
      internal_note: note, updated_at: now, updated_by: actorId,
    }, { onConflict: "user_id" }).select("account_enabled,max_devices,internal_note,updated_at").single();
    if (error) return json({ error: "Account controls could not be saved" }, 503);
    const { error: auditError } = await admin.from("audit_events").insert({
      actor_id: actorId, subject_user_id: userId, action: "account_controls_updated",
      details: { account_enabled: accountEnabled, max_devices: maxDevices },
    });
    if (auditError) console.error("account controls audit failed:", auditError.message);
    return json({ ok: true, controls });
  }

  if (action === "set_plugin") {
    const userId = String(body.user_id ?? "");
    const pluginId = String(body.plugin_id ?? "");
    const enabled = body.enabled;
    if (!validUuid(userId)) return json({ error: "Invalid user_id UUID" }, 400);
    if (!pluginIds.has(pluginId) || pluginId === "cloud_account") return json({ error: "Unknown or protected plugin" }, 400);
    const { data: target, error: targetError } = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target account not found" }, 404);
    if (enabled === null) {
      const { error } = await admin.from("plugin_entitlements").delete().eq("user_id", userId).eq("plugin_id", pluginId);
      if (error) return json({ error: "Feature override could not be removed" }, 503);
      await admin.from("audit_events").insert({ actor_id: actorId, subject_user_id: userId, action: "plugin_override_cleared", details: { plugin_id: pluginId } });
      return json({ ok: true, plugin_id: pluginId, enabled: null });
    }
    if (typeof enabled !== "boolean") return json({ error: "enabled must be true, false, or null" }, 400);
    const { error } = await admin.from("plugin_entitlements").upsert({
      user_id: userId, plugin_id: pluginId, enabled, updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,plugin_id" });
    if (error) return json({ error: "Feature access could not be saved" }, 503);
    await admin.from("audit_events").insert({ actor_id: actorId, subject_user_id: userId, action: "plugin_access_updated", details: { plugin_id: pluginId, enabled } });
    return json({ ok: true, plugin_id: pluginId, enabled });
  }

  if (action === "set_plugins") {
    const userId = String(body.user_id ?? "");
    const overrides = body.overrides;
    if (!validUuid(userId) || !overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
      return json({ error: "Invalid user or plugin override map" }, 400);
    }
    const entries = Object.entries(overrides as Record<string, unknown>);
    if (entries.length > 40) return json({ error: "Too many plugin overrides" }, 400);
    for (const [pluginId, enabled] of entries) {
      if (!pluginIds.has(pluginId) || pluginId === "cloud_account" || !(enabled === true || enabled === false || enabled === null)) {
        return json({ error: "Unknown plugin or invalid override value" }, 400);
      }
    }
    const { data: target, error: targetError } = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target account not found" }, 404);
    const now = new Date().toISOString();
    const upserts = entries.filter(([, value]) => value !== null).map(([plugin_id, enabled]) => ({
      user_id: userId, plugin_id, enabled, updated_at: now,
    }));
    const clears = entries.filter(([, value]) => value === null).map(([pluginId]) => pluginId);
    if (upserts.length) {
      const { error } = await admin.from("plugin_entitlements").upsert(upserts, { onConflict: "user_id,plugin_id" });
      if (error) return json({ error: "Plugin access could not be saved" }, 503);
    }
    if (clears.length) {
      const { error } = await admin.from("plugin_entitlements").delete().eq("user_id", userId).in("plugin_id", clears);
      if (error) return json({ error: "Plugin overrides could not be cleared" }, 503);
    }
    const { error: auditError } = await admin.from("audit_events").insert({
      actor_id: actorId, subject_user_id: userId, action: "plugin_access_batch_updated",
      details: { plugin_count: entries.length },
    });
    if (auditError) console.error("plugin access audit failed:", auditError.message);
    return json({ ok: true, updated: entries.length });
  }

  if (action === "set_features") {
    const userId = String(body.user_id ?? "");
    const overrides = body.overrides;
    if (!validUuid(userId) || !overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
      return json({ error: "Invalid user or feature override map" }, 400);
    }
    const entries = Object.entries(overrides as Record<string, unknown>);
    if (entries.length > FEATURE_KEYS.length) return json({ error: "Too many feature overrides" }, 400);
    for (const [featureKey, enabled] of entries) {
      if (!FEATURE_KEYS.includes(featureKey) || !(enabled === true || enabled === false || enabled === null)) {
        return json({ error: "Unknown feature or invalid override value" }, 400);
      }
    }
    const { data: target, error: targetError } = await admin.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (targetError || !target) return json({ error: "Target account not found" }, 404);
    const now = new Date().toISOString();
    const upserts = entries.filter(([, value]) => value !== null).map(([feature_key, enabled]) => ({
      user_id: userId, feature_key, enabled, updated_at: now, updated_by: actorId,
    }));
    const clears = entries.filter(([, value]) => value === null).map(([featureKey]) => featureKey);
    if (upserts.length) {
      const { error } = await admin.from("subscription_feature_overrides").upsert(upserts, { onConflict: "user_id,feature_key" });
      if (error) return json({ error: "Feature overrides could not be saved" }, 503);
    }
    if (clears.length) {
      const { error } = await admin.from("subscription_feature_overrides").delete().eq("user_id", userId).in("feature_key", clears);
      if (error) return json({ error: "Feature overrides could not be cleared" }, 503);
    }
    const { data: persisted, error: persistedError } = await admin.from("subscription_feature_overrides")
      .select("feature_key,enabled").eq("user_id", userId).in("feature_key", entries.map(([key]) => key));
    if (persistedError) return json({ error: "Saved feature overrides could not be verified" }, 503);
    const persistedMap = Object.fromEntries((persisted ?? []).map((row) => [row.feature_key, row.enabled === true]));
    const mismatch = entries.some(([key, enabled]) =>
      enabled === null
        ? Object.prototype.hasOwnProperty.call(persistedMap, key)
        : !Object.prototype.hasOwnProperty.call(persistedMap, key) || persistedMap[key] !== enabled
    );
    if (mismatch) return json({ error: "Feature settings did not persist correctly; refresh the panel and try again" }, 503);
    const { error: auditError } = await admin.from("audit_events").insert({
      actor_id: actorId, subject_user_id: userId, action: "plan_feature_overrides_updated",
      details: { feature_keys: entries.map(([key])=>key), override_count: entries.length },
    });
    if (auditError) console.error("feature override audit failed:", auditError.message);
    return json({ ok: true, updated: entries.length });
  }

  if (action === "revoke_device" || action === "restore_device") {
    const userId = String(body.user_id ?? "");
    const deviceRecordId = String(body.device_id ?? "");
    if (!validUuid(userId) || !validUuid(deviceRecordId)) return json({ error: "Invalid user or device ID" }, 400);
    const { data: device, error: lookupError } = await admin.from("account_devices")
      .select("id,user_id,device_label,revoked_at").eq("id", deviceRecordId).eq("user_id", userId).maybeSingle();
    if (lookupError || !device) return json({ error: "Device not found" }, 404);
    const revokedAt = action === "revoke_device" ? new Date().toISOString() : null;
    const { data: updated, error } = await admin.from("account_devices").update({
      revoked_at: revokedAt, updated_at: new Date().toISOString(),
    }).eq("id", deviceRecordId).select("id,device_label,revoked_at,last_seen_at").single();
    if (error) return json({ error: "Device access could not be updated" }, 503);
    await admin.from("audit_events").insert({ actor_id: actorId, subject_user_id: userId,
      action: action === "revoke_device" ? "desktop_device_revoked" : "desktop_device_restored",
      details: { device_id: deviceRecordId, device_label: device.device_label } });
    return json({ ok: true, device: updated });
  }

  return json({ error: "Unsupported action. Use find_users, list, grant, suspend, revoke, get_controls, set_controls, set_plugin, set_plugins, set_features, revoke_device or restore_device." }, 400);
});
