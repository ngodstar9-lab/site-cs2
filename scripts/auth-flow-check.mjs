import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const root = process.cwd();
const moduleRoot = process.env.A11Y_NODE_MODULES;
if (!moduleRoot) throw new Error("A11Y_NODE_MODULES must point to the temporary Playwright dependencies.");

const require = createRequire(path.join(moduleRoot, "package.json"));
const { chromium } = require("playwright");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const relative = pathname === "/" ? "index.html" : pathname.slice(1);
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) && file !== path.join(root, "index.html")) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

await new Promise(resolve => server.listen(4174, "127.0.0.1", resolve));

const bridgeRequests = [];
let desktopBridgeAuthorization = "";
let bridgeMode = "current";

function createBridgeHandler(host, isLegacy = false) {
  return createServer((req, res) => {
    const origin = req.headers.origin || "";
    const pathname = new URL(req.url, `http://${host}`).pathname;
    bridgeRequests.push({
      host,
      method: req.method,
      path: pathname,
      origin,
      requestedHeaders: req.headers["access-control-request-headers"] || "",
      authorization: req.headers.authorization || "",
      privateNetwork: req.headers["access-control-request-private-network"] || ""
    });

    const cors = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "authorization",
      "access-control-allow-private-network": "true",
      "access-control-max-age": "600",
      "vary": "Origin"
    };
    if (origin !== "http://127.0.0.1:4174") {
      res.writeHead(403, { "content-type": "application/json", ...cors });
      res.end(JSON.stringify({ error: "Untrusted test origin" }));
      return;
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { ...cors, "content-length": "0" });
      res.end();
      return;
    }

    const enabled = isLegacy ? bridgeMode === "legacy" : bridgeMode === "current";
    if (!enabled) {
      res.writeHead(503, { "content-type": "application/json", ...cors });
      res.end(JSON.stringify({ error: "Bridge intentionally unavailable in this test mode" }));
      return;
    }

    if (req.method === "GET" && pathname === "/api/site-bridge/health") {
      const version = isLegacy ? "15.0.4" : "16.1.0";
      const payload = {
        ok: true,
        app_name: "MAZESTA ASTRAL",
        app_version: version,
        bridge: "mazesta-site-bridge-v1"
      };
      if (!isLegacy) {
        payload.bridge_host = "127.0.0.1";
        payload.bridge_port = 43821;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", ...cors });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.method === "GET" && pathname === "/api/site-bridge/status") {
      desktopBridgeAuthorization = req.headers.authorization || "";
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", ...cors });
      res.end(JSON.stringify({
        ok: true, app_name: "MAZESTA ASTRAL", app_version: "16.1.0",
        desktop_authenticated: true, account_matches: true,
        subscription_status: "active", has_active_subscription: true,
        plan_code: "pro", expires_at: "2027-01-27T00:00:00.000Z"
      }));
      return;
    }

    res.writeHead(404, { "content-type": "application/json", ...cors });
    res.end(JSON.stringify({ error: "Not found" }));
  });
}

const bridgeServer = createBridgeHandler("127.0.0.1", false);
const legacyBridgeServer = createBridgeHandler("127.0.1.1", true);
await new Promise(resolve => bridgeServer.listen(43821, "127.0.0.1", resolve));
await new Promise(resolve => legacyBridgeServer.listen(43821, "127.0.1.1", resolve));
const browser = await chromium.launch({ headless: true });
const apiCalls = [];
const signupResponses = [
  {
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      aud: "authenticated",
      role: "authenticated",
      email: "existing@example.test",
      identities: [],
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z"
    },
    session: null
  },
  {
    user: {
      id: "22222222-2222-4222-8222-222222222222",
      aud: "authenticated",
      role: "authenticated",
      email: "new@example.test",
      identities: [{ identity_id: "33333333-3333-4333-8333-333333333333", provider: "email" }],
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z"
    },
    session: null
  }
];
let signupIndex = 0;
let failNextOtp = false;
let verifyCount = 0;
let verifyRequests = [];

let testRequestStatus = "offer_sent";
const user = {
  id: "11111111-1111-4111-8111-111111111111",
  aud: "authenticated",
  role: "authenticated",
  email: "existing@example.test",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  identities: [],
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z"
};

try {
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  page.on('requestfailed', request => failedRequests.push({ url: request.url(), error: request.failure()?.errorText || '' }));
  await page.addInitScript(() => {
    window.MAZESTA_CONFIG = { turnstileSiteKey: "1x00000000000000000000AA" };
    let nextId = 0;
    const widgets = new Map();
    function draw(widget) {
      widget.element.replaceChildren();
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.testid = "turnstile-pass";
      button.textContent = "Complete test challenge";
      button.addEventListener("click", () => widget.options.callback("cloudflare-e2e-token"));
      widget.element.append(button);
    }
    window.turnstile = {
      render(element, options) {
        const id = ++nextId;
        const widget = { element, options };
        widgets.set(id, widget);
        draw(widget);
        return id;
      },
      reset(id) {
        const widget = widgets.get(id);
        if (widget) {
          widget.options["expired-callback"]?.();
          draw(widget);
        }
      },
      remove(id) {
        const widget = widgets.get(id);
        if (widget) widget.element.replaceChildren();
        widgets.delete(id);
      }
    };
  });

  // Persist subscription mutations across separate mocked HTTP requests.
  let testSubscriptionPlan = "pro";
  let testSubscriptionStatus = "active";

  // The bridge is a real local HTTP server; Chromium performs actual CORS/preflight.
  await page.route("https://hikjvtvtexzdpkrstugx.supabase.co/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const bodyText = request.postData() || "";
    let body = {};
    try { body = bodyText ? JSON.parse(bodyText) : {}; } catch {}
    apiCalls.push({ method: request.method(), path: url.pathname, url: url.href, body });

    if (request.method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          "access-control-allow-headers": "apikey, authorization, content-type, x-client-info, accept-profile, content-profile, range",
          "access-control-max-age": "86400"
        },
        body: ""
      });
    }
    const corsHeaders = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "apikey, authorization, content-type, x-client-info, accept-profile, content-profile, range, prefer",
      "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    };
    const json = (payload, status = 200) => route.fulfill({
      status,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "apikey, authorization, content-type, x-client-info",
        "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS"
      },
      contentType: "application/json",
      body: JSON.stringify(payload)
    });

    if (url.pathname.endsWith("/functions/v1/desktop-device-auth")) {
      if (body.action === "details") {
        return json({
          ok: true,
          status: "pending",
          device_label: "MAZESTA Desktop E2E",
          user_code: "ABCDEFGH",
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
        });
      }
      if (body.action === "approve") return json({ ok: true, state: "approved" });
      return json({ error: "Unsupported device-auth test action" }, 400);
    }
    if (url.pathname.endsWith("/rest/v1/store_products")) return json([{
      code: "pro", name_fa: "پلن حرفه‌ای", tagline_fa: "پلن آزمایشی",
      description_fa: "Test", features: [], billing_interval: "month",
      price_minor: null, currency: "EUR", is_active: true,
      checkout_enabled: false, sort_order: 1
    }]);
    if (url.pathname.endsWith("/auth/v1/otp")) {
      if (failNextOtp) {
        failNextOtp = false;
        return json({ code: "unexpected_failure", message: "Simulated email provider failure", msg: "Simulated email provider failure" }, 500);
      }
      return json({});
    }
    if (url.pathname.endsWith("/auth/v1/signup")) {
      return json(signupResponses[Math.min(signupIndex++, signupResponses.length - 1)]);
    }
    if (url.pathname.endsWith("/auth/v1/token")) {
      if (url.searchParams.get("grant_type") === "pkce" || body.password === "TestOnly-Reset-Password-2026!") {
        return json({
          access_token: "mock-access-token",
          token_type: "bearer",
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: "mock-refresh-token",
          user
        });
      }
      return json({
        code: "invalid_credentials",
        error: "invalid_grant",
        error_description: "Invalid login credentials",
        msg: "Invalid login credentials"
      }, 400);
    }
    if (url.pathname.endsWith("/auth/v1/recover")) return json({});
    if (url.pathname.endsWith("/auth/v1/verify")) {
      verifyCount += 1;
      verifyRequests.push(body);
      const recovery = body.type === "recovery";
      const verifiedUser = { ...user, email_confirmed_at: "2026-01-01T00:00:00.000Z" };
      return json({
        access_token: "mock-access-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "mock-refresh-token",
        user: verifiedUser
      });
    }
    if (url.pathname.endsWith("/auth/v1/user") && request.method() === "PUT") {
      return json({ ...user, ...body, email_confirmed_at: "2026-01-01T00:00:00.000Z" });
    }
    if (url.pathname.endsWith("/auth/v1/user")) return json(user);
    if (url.pathname.endsWith("/auth/v1/logout")) return route.fulfill({ status: 204, headers: corsHeaders, body: "" });

    if (url.pathname.endsWith("/functions/v1/admin-subscriptions")) {
      const account = { id: "55555555-5555-4555-8555-555555555555", email: "subscription-user@example.test", display_name: "Subscription Test", created_at: "2026-12-01T10:00:00.000Z" };
      const subscription = { id: "66666666-6666-4666-8666-666666666666", user_id: account.id, plan_code: testSubscriptionPlan, status: testSubscriptionStatus, starts_at: "2026-12-13T00:00:00.000Z", expires_at: "2027-01-27T00:00:00.000Z", revoked_at: testSubscriptionStatus === "revoked" ? "2026-12-17T00:00:00.000Z" : null, created_at: "2026-12-13T00:00:00.000Z", admin_note: "E2E subscription integration", user: account };
      if (body.action === "find_users") return json({ ok: true, users: [account] });
      if (body.action === "list") return json({ ok: true, subscriptions: [subscription] });
      if (body.action === "grant") {
        testSubscriptionPlan = body.plan_code;
        testSubscriptionStatus = "active";
        const grantedFeatureCount = ({ plus: 1, pro: 6, max: 9 })[testSubscriptionPlan] || 0;
        return json({
          ok: true, user: account,
          subscription: { ...subscription, plan_code: testSubscriptionPlan, status: testSubscriptionStatus },
          granted_feature_count: grantedFeatureCount,
          granted_features: [],
          feature_overrides_reset: true
        });
      }
      if (body.action === "suspend" || body.action === "revoke") { testSubscriptionStatus = body.action === "suspend" ? "suspended" : "revoked"; return json({ ok: true, subscription: { ...subscription, status: testSubscriptionStatus } }); }
      return json({ error: "Unsupported action" }, 400);
    }
    if (url.pathname.endsWith("/functions/v1/admin-purchase-requests")) return json({ ok: true, request: { id: body.request_id, status: body.status } });
    if (url.pathname.endsWith("/storage/v1/object/list/mazesta-deliveries")) {
      return json([{
        name: "MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip",
        id: "delivery-package-test",
        metadata: { size: 842000, mimetype: "application/zip" }
      }]);
    }
    if (url.pathname.includes("/storage/v1/object/mazesta-deliveries/releases/") && request.method() === "POST") {
      return json({ Key: "mazesta-deliveries/releases/MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip" });
    }
    if (url.pathname.endsWith("/rest/v1/profiles")) {
      if (request.method() === "PATCH") return route.fulfill({ status: 204, headers: corsHeaders, body: "" });
      return json({ id: user.id, email: user.email, display_name: "Test Admin", role: "admin", created_at: "2026-01-01T00:00:00.000Z" });
    }
    if (url.pathname.endsWith("/rest/v1/purchase_requests")) {
      if (request.method() === "PATCH") {
        if (body.status) testRequestStatus = body.status;
        return route.fulfill({ status: 204, headers: corsHeaders, body: "" });
      }
      return json([{
        id: "44444444-4444-4444-8444-444444444444",
        user_id: user.id,
        customer_email: user.email,
        product_code: "pro",
        purchase_type: "subscription",
        billing_interval: "month",
        customer_note: "test request",
        status: "offer_sent",
        admin_response: "Test offer",
        quoted_amount_toman: 250000,
        created_at: "2026-12-10T10:00:00.000Z",
        updated_at: "2026-12-10T10:00:00.000Z",
        responded_at: "2026-12-10T11:00:00.000Z"
      }]);
    }
    if (url.pathname.endsWith("/rest/v1/subscription_plan_features")) return json([
      { plan_code: "pro", feature_key: "astral_ai", label_fa: "هوش مصنوعی اصلی ASTRAL", included: true, sort_order: 10 },
      { plan_code: "pro", feature_key: "learning_center", label_fa: "مرکز یادگیری", included: true, sort_order: 20 },
      { plan_code: "pro", feature_key: "smart_tutor", label_fa: "معلم هوشمند", included: true, sort_order: 30 },
      { plan_code: "pro", feature_key: "math_solver", label_fa: "حل‌یار ریاضی", included: true, sort_order: 40 },
      { plan_code: "pro", feature_key: "exam_prep", label_fa: "آمادگی امتحان", included: true, sort_order: 50 },
      { plan_code: "pro", feature_key: "homework_inbox", label_fa: "صندوق تکالیف", included: true, sort_order: 60 }
    ]);
    if (url.pathname.endsWith("/rest/v1/subscription_feature_overrides")) return json([]);
    if (url.pathname.endsWith("/rest/v1/store_orders")) return json([]);
    if (url.pathname.endsWith("/rest/v1/subscriptions")) return json({
      plan_code: "pro", status: "active",
      starts_at: "2026-01-01T00:00:00.000Z",
      expires_at: "2027-01-01T00:00:00.000Z", revoked_at: null
    });
    return json({});
  });

  // Passwordless sign-in and account creation both use the same one-time email link.
  await page.goto("http://127.0.0.1:4174/mazesta/index.html", { waitUntil: "domcontentloaded" });
  await page.locator("#openAuthTop").click();
  assert.equal(await page.locator("#authPassword").count(), 0);
  assert.equal(await page.locator(".auth-tab").count(), 0);
  await page.locator("#authTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#authEmail").fill("existing@example.test");
  await page.locator("#authDisplayName").fill("Existing User");
  await page.locator("#authSubmit").click();
  await page.locator("#authSentPanel").waitFor({ state: "visible" });
  assert.match(await page.locator("#authFeedback").textContent(), /لینک یک‌بارمصرف/);
  const firstOtp = apiCalls.filter(call => call.path.endsWith("/auth/v1/otp")).at(-1);
  assert.equal(firstOtp?.body?.email, "existing@example.test");
  assert.equal(firstOtp?.body?.create_user, true);
  assert.equal(firstOtp?.body?.data?.display_name, "Existing User");
  assert.equal(firstOtp?.body?.gotrue_meta_security?.captcha_token, "cloudflare-e2e-token");
  assert.equal(new URL(firstOtp?.url).searchParams.get("redirect_to"), "https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html");
  assert.equal(await page.locator("#authResendButton").isDisabled(), true);
  console.log("✓ existing users receive a one-time email login link with CAPTCHA and PKCE return URL");

  // A different email uses the same flow and creates the account automatically.
  await page.locator("#authChangeEmail").click();
  await page.locator("#authTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#authEmail").fill("new@example.test");
  await page.locator("#authDisplayName").fill("New User");
  // Deliver two submit events in the same turn to prove the busy lock is
  // acquired before asynchronous email hashing or localStorage access.
  await page.locator("#authForm").evaluate(form => {
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    submit();
    submit();
  });
  await page.locator("#authSentPanel").waitFor({ state: "visible" });
  const otpCalls = apiCalls.filter(call => call.path.endsWith("/auth/v1/otp"));
  assert.equal(otpCalls.length, 2, "double-submit must produce only one OTP request");
  assert.equal(otpCalls[1]?.body?.email, "new@example.test");
  assert.equal(otpCalls[1]?.body?.create_user, true);
  assert.equal(otpCalls[1]?.body?.data?.display_name, "New User");
  console.log("✓ rapid duplicate submits are locked and new accounts use the email-link flow");

  // Failed email requests must not consume the local retry allowance.
  await page.locator("#authChangeEmail").click();
  await page.locator("#authTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#authEmail").fill("retry@example.test");
  failNextOtp = true;
  await page.locator("#authSubmit").click();
  await page.locator("#authFeedback").filter({ hasText: "ارسال لینک انجام نشد" }).waitFor();
  const retryEmailKey = await page.evaluate(async () => {
    const bytes = new TextEncoder().encode("retry@example.test");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  });
  const attemptsAfterFailure = await page.evaluate(key => {
    const buckets = JSON.parse(localStorage.getItem("mazesta_email_link_attempts_v1") || "{}");
    return buckets[key] || [];
  }, retryEmailKey);
  assert.equal(attemptsAfterFailure.length, 0, "failed provider response must not consume a retry");
  await page.locator("#authTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#authSubmit").click();
  await page.locator("#authSentPanel").waitFor({ state: "visible" });
  const attemptsAfterSuccess = await page.evaluate(key => {
    const buckets = JSON.parse(localStorage.getItem("mazesta_email_link_attempts_v1") || "{}");
    return buckets[key] || [];
  }, retryEmailKey);
  assert.equal(attemptsAfterSuccess.length, 1, "accepted email request should consume exactly one retry");
  console.log("✓ failed email requests do not consume retries; accepted requests are counted once");

  // The PKCE callback exchange must produce a visible success state.
  await page.goto("http://127.0.0.1:4174/mazesta/verify.html?code=mock-email-pkce-code&type=email", { waitUntil: "domcontentloaded" });
  await page.locator("#verifyTitle").filter({ hasText: "ورود با موفقیت انجام شد" }).waitFor({ timeout: 15000 });
  assert.ok(apiCalls.some(call => call.path.endsWith("/auth/v1/token") && new URL(call.url).searchParams.get("grant_type") === "pkce"));
  assert.match(await page.locator("#verifyIntro").textContent(), /نشست ورود ذخیره شده است/);
  console.log("✓ magic-link PKCE callback completes sign-in and shows the branded success page");

  // End-to-end desktop authorization: request validation, passwordless email
  // send, PKCE callback, same-browser resume, and explicit device approval.
  await page.evaluate(() => {
    localStorage.removeItem("sb-hikjvtvtexzdpkrstugx-auth-token");
    localStorage.removeItem("mazesta.desktop-device-login.pending.v1");
    localStorage.removeItem("mazesta.desktop-device-login.flow.v1");
  });
  const deviceRequestId = "11111111-1111-4111-8111-111111111111";
  const deviceRequestKey = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdef";
  const deviceCode = "ABCDEFGH";
  await page.goto(
    "http://127.0.0.1:4174/mazesta/device-login.html" +
    "?request_id=" + deviceRequestId +
    "&request_key=" + deviceRequestKey +
    "&code=" + deviceCode,
    { waitUntil: "domcontentloaded" }
  );
  await page.locator("#loginTurnstile [data-testid='turnstile-pass']").waitFor();
  await page.locator("#loginTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#loginEmail").fill("existing@example.test");
  await page.locator("#magicLinkButton").click();
  await page.locator("#magicLinkSentPanel").waitFor({ state: "visible" });
  const deviceOtp = apiCalls.filter(call => call.path.endsWith("/auth/v1/otp")).at(-1);
  assert.equal(deviceOtp?.body?.email, "existing@example.test");
  assert.equal(deviceOtp?.body?.create_user, false, "desktop magic-link login must not create a second account");
  assert.equal(deviceOtp?.body?.gotrue_meta_security?.captcha_token, "cloudflare-e2e-token");
  const deviceRedirect = new URL(deviceOtp?.url || "https://invalid.test");
  assert.equal(deviceRedirect.searchParams.get("redirect_to"), "https://ngodstar9-lab.github.io/site-cs2/mazesta/verify.html");
  assert.equal(deviceRedirect.searchParams.has("request_key"), false);
  assert.equal(deviceRedirect.searchParams.has("code"), false);
  assert.equal(await page.evaluate(() => location.search), "?resume=1");
  const pendingDevice = await page.evaluate(() => JSON.parse(localStorage.getItem("mazesta.desktop-device-login.pending.v1")));
  const pendingFlow = await page.evaluate(() => JSON.parse(localStorage.getItem("mazesta.desktop-device-login.flow.v1")));
  assert.equal(pendingDevice.request_id, deviceRequestId);
  assert.equal(pendingDevice.request_key, deviceRequestKey);
  assert.equal(pendingDevice.code, deviceCode);
  assert.equal(pendingFlow.request_id, deviceRequestId);
  console.log("✓ desktop page sends a CAPTCHA-protected magic link without leaking the device key into its redirect URL");

  await page.goto("http://127.0.0.1:4174/mazesta/verify.html?code=mock-device-pkce-code&type=email", { waitUntil: "domcontentloaded" });
  await page.waitForURL("**/mazesta/device-login.html?resume=1", { timeout: 15000 });
  await page.locator("#accountPanel").waitFor({ state: "visible", timeout: 15000 });
  assert.equal(await page.locator("#accountEmail").textContent(), "existing@example.test");
  assert.equal(await page.locator("#deviceCode").textContent(), deviceCode);
  assert.equal(await page.locator("#loginPanel").isVisible(), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("mazesta.desktop-device-login.flow.v1")), null);
  console.log("✓ email PKCE callback resumes the same pending desktop request and restores its signed-in account");

  page.once("dialog", dialog => dialog.accept());
  await page.locator("#approveButton").click();
  await page.locator("#donePanel").waitFor({ state: "visible" });
  const deviceApproval = apiCalls.filter(call => call.path.endsWith("/functions/v1/desktop-device-auth") && call.body.action === "approve").at(-1);
  assert.equal(deviceApproval?.body?.request_id, deviceRequestId);
  assert.equal(deviceApproval?.body?.request_key, deviceRequestKey);
  assert.equal(deviceApproval?.body?.code, deviceCode);
  assert.equal(await page.evaluate(() => localStorage.getItem("mazesta.desktop-device-login.pending.v1")), null);
  assert.match(await page.locator("#deviceStatus").textContent(), /اتصال دستگاه تأیید شد/);
  console.log("✓ device authorization remains a separate explicit approval and clears its temporary browser state");

  // Keep the admin-login scenario isolated from the user session created above.
  await page.evaluate(() => {
    localStorage.removeItem("sb-hikjvtvtexzdpkrstugx-auth-token");
    localStorage.removeItem("mazesta.desktop-device-login.pending.v1");
    localStorage.removeItem("mazesta.desktop-device-login.flow.v1");
  });

// Admin login is also protected and retains the password after rejection.
  await page.goto("http://127.0.0.1:4174/mazesta/admin.html", { waitUntil: "domcontentloaded" });
  await page.locator("#adminLoginForm").waitFor({ state: "visible" });
  try {
    await page.waitForFunction(() => Boolean(window.turnstile) &&
      Boolean(document.querySelector("#adminTurnstile [data-testid='turnstile-pass']")), null, { timeout: 10000 });
  } catch {
    const diagnostic = await page.evaluate(() => ({
      hasTurnstile: Boolean(window.turnstile),
      config: window.MAZESTA_CONFIG,
      slotHidden: document.querySelector("#adminTurnstile")?.hidden,
      slotHtml: document.querySelector("#adminTurnstile")?.innerHTML,
      captchaStatus: document.querySelector("#adminCaptchaStatus")?.textContent,
      loginNotice: document.querySelector("#adminLoginNotice")?.textContent,
      scripts: [...document.scripts].map(script => script.src).filter(Boolean),
      moduleEntries: performance.getEntriesByType("resource").filter(entry => entry.name.includes("admin.js") || entry.name.includes("turnstile.js") || entry.name.includes("auth-client.js")).map(entry => entry.name)
    }));
    throw new Error("Admin Turnstile did not mount: " + JSON.stringify({diagnostic,pageErrors,failedRequests}));
  }
  await page.locator("#adminTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#adminEmail").fill("existing@example.test");
  await page.locator("#adminPassword").fill("WrongButTestOnly-12345");
  await page.locator("#adminLoginButton").click();
  await page.locator("#adminLoginNotice").filter({ hasText: "با حساب مطابقت ندارد" }).waitFor();
  assert.equal(await page.locator("#adminPassword").inputValue(), "WrongButTestOnly-12345");
  const adminLoginCall = apiCalls.filter(call => call.path.endsWith("/auth/v1/token")).at(-1);
  assert.equal(adminLoginCall?.body?.gotrue_meta_security?.captcha_token, "cloudflare-e2e-token");
  console.log("✓ admin login uses Turnstile and retains the password after rejection");

  // Password reset must work without filling the password field.
  await page.locator("#adminPassword").fill("");
  await page.locator("#adminTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#adminForgotPassword").click();
  await page.locator("#adminLoginNotice").filter({ hasText: "درخواست بازیابی ارسال شد" }).waitFor();
  assert.equal(await page.locator("#adminPassword").inputValue(), "");
  assert.equal(await page.locator("#adminForgotPassword").isDisabled(), true);
  const adminRecoveryCall = apiCalls.filter(call => call.path.endsWith("/auth/v1/recover")).at(-1);
  assert.equal(adminRecoveryCall?.body?.email, "existing@example.test");
  assert.equal(adminRecoveryCall?.body?.gotrue_meta_security?.captcha_token, "cloudflare-e2e-token");
  assert.match(adminRecoveryCall?.url || "", /verify\.html/);
  console.log("✓ forgot-password works with an empty password and starts a resend cooldown");

  // A normal Supabase PKCE redirect (code + type=recovery) must open the reset form.
  await page.goto("http://127.0.0.1:4174/mazesta/verify.html?code=mock-pkce-code&type=recovery", { waitUntil: "domcontentloaded" });
  await page.locator("#verifyPasswordForm").waitFor({ state: "visible", timeout: 15000 });
  assert.ok(apiCalls.some(call => call.path.endsWith("/auth/v1/token") && new URL(call.url).searchParams.get("grant_type") === "pkce"));
  await page.locator("#verifyNewPassword").fill("TestOnly-Reset-Password-2026!");
  await page.locator("#verifyNewPasswordAgain").fill("TestOnly-Reset-Password-2026!");
  await page.locator("#verifyPasswordButton").click();
  await page.locator("#verifyTitle").filter({ hasText: "گذرواژه تغییر کرد" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "PUT" && call.path.endsWith("/auth/v1/user") && call.body.password === "TestOnly-Reset-Password-2026!"));
  console.log("✓ PKCE recovery link opens reset form and updates the password");

  // The recovered session is shared by the admin page without another login.
  await page.goto("http://127.0.0.1:4174/mazesta/admin.html", { waitUntil: "domcontentloaded" });
  await page.locator("#adminDashboard").waitFor({ state: "visible" });
  assert.equal(await page.locator("#adminCurrentEmail").textContent(), "existing@example.test");
  assert.equal(await page.evaluate(() => localStorage.getItem("sb-hikjvtvtexzdpkrstugx-auth-token") !== null), true);
  console.log("✓ admin session is restored from the shared persistent auth store");

  // Sign out and confirm that the new password is accepted by the login form.
  await page.locator("#adminSignOut").click();
  await page.locator("#adminLoginPanel").waitFor({ state: "visible" });
  await page.locator("#adminEmail").fill("existing@example.test");
  await page.locator("#adminPassword").fill("TestOnly-Reset-Password-2026!");
  await page.locator("#adminTurnstile [data-testid='turnstile-pass']").click();
  await page.locator("#adminLoginButton").click();
  await page.locator("#adminDashboard").waitFor({ state: "visible" });
  console.log("✓ admin can sign in using the password just reset");

  // Admin can update their own display name, email and password.
  await page.locator("#adminDisplayName").fill("مدیر تست‌شده");
  await page.locator("#adminDisplayNameButton").click();
  await page.locator("#adminSettingsNotice").filter({ hasText: "نام نمایشی ذخیره شد" }).waitFor();

  await page.locator("#adminNewEmail").fill("admin-updated@example.test");
  await page.locator("#adminEmailUpdateButton").click();
  await page.locator("#adminSettingsNotice").filter({ hasText: "درخواست تغییر ایمیل ثبت شد" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "PUT" && call.path.endsWith("/auth/v1/user") && call.body.email === "admin-updated@example.test"));

  await page.locator("#adminNewPassword").fill("TestOnly-Admin-New-Password-2026!");
  await page.locator("#adminNewPasswordAgain").fill("TestOnly-Admin-New-Password-2026!");
  await page.locator("#adminPasswordUpdateButton").click();
  await page.locator("#adminSettingsNotice").filter({ hasText: "گذرواژهٔ حساب مدیر با موفقیت تغییر کرد" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "PUT" && call.path.endsWith("/auth/v1/user") && call.body.password === "TestOnly-Admin-New-Password-2026!"));
  console.log("✓ admin account settings update the current admin's name, email and password");

  // Admin search and CSV export work with the selected filters.
  await page.locator("#requestSearch").fill("test request");
  await page.locator("#requestsList .request-card").first().waitFor();
  const csvDownload = page.waitForEvent("download");
  await page.locator("#exportRequests").click();
  const downloadedCsv = await csvDownload;
  assert.match(downloadedCsv.suggestedFilename(), /mazesta-requests-.*\.csv/);
  console.log("✓ admin request search and CSV export work");
  const firstRequest = page.locator("#requestsList .request-card").first();
  await firstRequest.locator('textarea[aria-label="پاسخ قابل مشاهده برای مشتری"]').fill("E2E secure admin response");
  await firstRequest.locator('input[aria-label="مبلغ پیشنهادی به تومان"]').fill("275000");
  await firstRequest.locator("button", { hasText: "ذخیره وضعیت و پاسخ" }).click();
  await page.locator("#adminDashboardNotice").filter({ hasText: "درخواست با موفقیت به‌روزرسانی شد" }).waitFor();
  const purchaseUpdateCall = apiCalls.filter(call => call.path.endsWith("/functions/v1/admin-purchase-requests")).at(-1);
  assert.equal(purchaseUpdateCall?.body?.action, "update");
  assert.equal(purchaseUpdateCall?.body?.request_id, "44444444-4444-4444-8444-444444444444");
  assert.equal(purchaseUpdateCall?.body?.admin_response, "E2E secure admin response");
  assert.equal(purchaseUpdateCall?.body?.quoted_amount_toman, 275000);
  assert.equal(apiCalls.some(call => call.method === "PATCH" && call.path.endsWith("/rest/v1/purchase_requests") && call.body.admin_response), false);
  console.log("✓ admin purchase request updates use the protected server function");

  // Customer delivery buttons must visibly open a populated guide, not only write to clipboard.
  await firstRequest.locator("button", { hasText: "نمایش راهنمای نصب برای مشتری" }).click();
  await page.locator("#deliveryGuideDialog[open]").waitFor();
  assert.equal(await page.locator("#deliveryGuideRecipient").textContent(), "existing@example.test");
  assert.match(await page.locator("#deliveryGuideSubject").inputValue(), /نصب اولیه/);
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /SETUP_MAZESTA_ASTRAL\.bat/);
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /VERIFY_MAZESTA_1610\.bat/);
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE\.zip/);
  await page.locator("#deliveryGuideDownload").waitFor({ state: "visible" });
  assert.match(await page.locator("#deliveryGuideDownload").getAttribute("href"), /storage\/v1\/object\/public\/mazesta-deliveries\/releases\//);
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /لینک دریافت بستهٔ برنامه/);
  await page.locator("#deliveryPackageFile").setInputFiles({
    name: "MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip",
    mimeType: "application/zip",
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01])
  });
  await page.locator("#deliveryPackageUploadButton").click();
  await page.locator("#deliveryPackageStatus").filter({ hasText: "بستهٔ برنامه بارگذاری شد" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "POST" && call.path.includes("/storage/v1/object/mazesta-deliveries/releases/")));
  assert.ok(apiCalls.some(call => call.path.endsWith("/rest/v1/subscriptions") && call.url.includes("user_id=eq." + user.id)));
  await page.locator("#deliveryGuideClose").click();
  await firstRequest.locator("button", { hasText: "نمایش راهنمای به‌روزرسانی" }).click();
  await page.locator("#deliveryGuideDialog[open]").waitFor();
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /UPDATE_ONLY\.bat/);
  await page.locator("#deliveryGuideCloseBottom").click();
  console.log("✓ request delivery buttons verify active subscription and display install/update email guides in a visible dialog");

  // Exercise subscription lookup, grant and suspension through the protected admin Edge Function.
  await page.locator("#subscriptionUserEmail").fill("subscription-user@example.test");
  await page.locator("#subscriptionUserSearchButton").click();
  await page.locator("#subscriptionUserResult").filter({ hasText: "subscription-user@example.test" }).waitFor();
  await page.locator("#subscriptionUserResult button").click();
  await page.locator("#subscriptionPlan").selectOption("max");
  await page.locator("#subscriptionDays").fill("45");
  await page.locator("#subscriptionAdminNote").fill("E2E subscription integration");
  await page.locator("#subscriptionGrantButton").click();
  await page.locator("#subscriptionAdminNotice").filter({ hasText: "به مدت 45 روز فعال شد" }).waitFor();
  await page.locator("#subscriptionAdminNotice").filter({ hasText: "9 قابلیت" }).waitFor();
  const grantCall = apiCalls.filter(call => call.path.endsWith("/functions/v1/admin-subscriptions") && call.body.action === "grant").at(-1);
  assert.equal(grantCall?.body?.user_id, "55555555-5555-4555-8555-555555555555");
  assert.equal(grantCall?.body?.plan_code, "max");
  assert.equal(grantCall?.body?.days, 45);
  assert.equal(grantCall?.body?.admin_note, "E2E subscription integration");

  const subscriptionRow = page.locator("#subscriptionsList .subscription-row").filter({ hasText: "subscription-user@example.test" });
  await subscriptionRow.locator("button", { hasText: "نمایش راهنمای نصب اولیه" }).click();
  await page.locator("#deliveryGuideDialog[open]").waitFor();
  assert.equal(await page.locator("#deliveryGuideRecipient").textContent(), "subscription-user@example.test");
  assert.match(await page.locator("#deliveryGuidePlan").textContent(), /Max/);
  assert.match(await page.locator("#deliveryGuideBody").inputValue(), /اعتبار تا/);
  await page.locator("#deliveryGuideClose").click();
  page.on("dialog", dialog => dialog.accept());
  await page.locator("#subscriptionsList .subscription-row").filter({ hasText: "subscription-user@example.test" }).locator("button", { hasText: "تعلیق دسترسی" }).click();
  await page.locator("#subscriptionAdminNotice").filter({ hasText: "عملیات تعلیق موقت" }).waitFor();
  const suspendCall = apiCalls.filter(call => call.path.endsWith("/functions/v1/admin-subscriptions") && call.body.action === "suspend").at(-1);
  assert.equal(suspendCall?.body?.subscription_id, "66666666-6666-4666-8666-666666666666");
  console.log("✓ website admin searches a customer, grants a plan, and suspends the same subscription via the protected Edge Function");

  // The customer account page restores the same session and lets the owner accept an offer.
  await page.goto("http://127.0.0.1:4174/mazesta/account.html", { waitUntil: "domcontentloaded" });
  await page.locator("#accountContent").waitFor({ state: "visible" });
  await page.locator("#accountPageNotice").filter({ hasText: "اطلاعات حساب به‌روز است" }).waitFor();
  assert.equal(await page.locator("#accountCurrentEmail").inputValue(), "existing@example.test");
  const actualPlanFeatures = await page.locator("#accountPlanFeatures").innerText();
  assert.match(actualPlanFeatures, /معلم هوشمند — فعال/);
  assert.match(actualPlanFeatures, /جعبه‌ابزار حرفه‌ای و تولید محتوا — در این پلن نیست/);
  console.log("✓ customer account renders the canonical Pro feature matrix");
  await page.locator("#accountCurrentPassword").fill("TestOnly-Current-Password-2026!");
  await page.locator("#accountNewPassword").fill("TestOnly-Account-New-Password-2026!");
  await page.locator("#accountNewPasswordAgain").fill("TestOnly-Account-New-Password-2026!");
  await page.locator("#accountPasswordSave").click();
  await page.locator("#accountPasswordFeedback").filter({ hasText: "گذرواژه با موفقیت تغییر کرد" }).waitFor();
  const customerPasswordCall = apiCalls.filter(call => call.method === "PUT" && call.path.endsWith("/auth/v1/user")).at(-1);
  assert.equal(customerPasswordCall?.body?.current_password, "TestOnly-Current-Password-2026!");
  assert.equal(customerPasswordCall?.body?.password, "TestOnly-Account-New-Password-2026!");
  await page.locator("#accountPasswordRecovery").click();
  await page.locator("#accountSecurityFeedback").filter({ hasText: "لینک بازیابی به ایمیل فعلی حساب ارسال شد" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "POST" && call.path.endsWith("/auth/v1/recover") && call.body.email === "existing@example.test"));
  console.log("✓ customer account displays its email, changes password with the current password, and sends a secure recovery link");
  await page.locator("#accountRequests .account-list-card button").filter({ hasText: "پذیرفتن پیشنهاد" }).click();
  await page.locator("#accountPageNotice").filter({ hasText: "اطلاعات حساب به‌روز است" }).waitFor();
  assert.ok(apiCalls.some(call => call.method === "PATCH" && call.path.endsWith("/rest/v1/purchase_requests") && call.body.status === "accepted_by_customer"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#accountContent").waitFor({ state: "visible" });
  // Supabase keeps the previous email active until the new address confirms the change.
  assert.equal(await page.locator("#accountEmail").textContent(), "existing@example.test");
  const secondTab = await context.newPage();
  await secondTab.goto("http://127.0.0.1:4174/mazesta/account.html", { waitUntil: "domcontentloaded" });
  await secondTab.locator("#accountContent").waitFor({ state: "visible" });
  assert.equal(await secondTab.locator("#accountEmail").textContent(), "existing@example.test");
  console.log("✓ customer account page shows owned data and keeps the login after reload and new tab");

  // Returning to the storefront must use the exact same persisted auth key.
  await page.goto("http://127.0.0.1:4174/mazesta/index.html", { waitUntil: "domcontentloaded" });
  await page.locator("#accountTitle").filter({ hasText: "حساب تو فعال است" }).waitFor();
  await page.locator("#accountPageLink").waitFor();
  console.log("✓ storefront restores the same session and links to the full account page");

  // The desktop connection page must exercise real browser CORS requests to local servers.
  await page.goto("http://127.0.0.1:4174/mazesta/desktop.html", { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    let permissionState = "denied";
    Object.defineProperty(navigator.permissions, "query", {
      configurable: true,
      value: async ({ name } = {}) => {
        if (name === "loopback-network") return { state: permissionState };
        throw new TypeError("Unsupported permission name");
      }
    });
    window.__setMazestaLoopbackPermissionState = value => { permissionState = value; };
    window.__mazestaTargetAddressSpace = new Request("http://127.0.0.1:43821/probe", {
      targetAddressSpace: "loopback"
    }).targetAddressSpace;
  });

  // Denied permission: the health fetch is started synchronously from the
  // click so Chrome can attach its Local Network Access prompt to the user gesture.
  // The permission state then prevents any authenticated status request.
  const beforeDeniedBridgeRequests = bridgeRequests.length;
  await page.locator("#desktopCheckButton").click();
  await page.locator("#desktopStatusMessage").filter({ hasText: "Loopback network" }).waitFor();
  const deniedBridgeCalls = bridgeRequests.slice(beforeDeniedBridgeRequests);
  assert.ok(deniedBridgeCalls.some(call => call.method === "GET" && call.path === "/api/site-bridge/health"));
  assert.equal(deniedBridgeCalls.some(call => call.path === "/api/site-bridge/status"), false);
  assert.equal(await page.evaluate(() => window.__mazestaTargetAddressSpace), "loopback");

  // Granted permission: Chromium must read the local server response through CORS.
  await page.evaluate(() => window.__setMazestaLoopbackPermissionState("granted"));
  const currentBridgeStart = bridgeRequests.length;
  await page.locator("#desktopCheckButton").click();
  await page.locator("#desktopStatusMessage").filter({ hasText: "حساب وب و برنامه یکسان است" }).waitFor();
  assert.match(await page.locator("#desktopPlanValue").textContent(), /PRO/);
  const currentBridgeCalls = bridgeRequests.slice(currentBridgeStart);
  assert.ok(currentBridgeCalls.some(call => call.host === "127.0.0.1" && call.method === "GET" && call.path === "/api/site-bridge/health"));
  const currentStatusCall = currentBridgeCalls.find(call => call.host === "127.0.0.1" && call.method === "GET" && call.path === "/api/site-bridge/status");
  assert.ok(currentStatusCall, JSON.stringify({ currentBridgeCalls, desktopBridgeAuthorization }));
  assert.equal(currentStatusCall.origin, "http://127.0.0.1:4174");
  assert.match(currentStatusCall.authorization, /^Bearer\s+mock-access-token$/);
  assert.match(desktopBridgeAuthorization, /^Bearer\s+mock-access-token$/);
  console.log("✓ desktop connection performs real Chromium cross-origin requests to a loopback HTTP server");

  // Compatibility: a 15.0.4 installation on the former 127.0.1.1 address is
  // detected explicitly and shown as outdated instead of "not found".
  bridgeMode = "legacy";
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    let permissionState = "granted";
    Object.defineProperty(navigator.permissions, "query", {
      configurable: true,
      value: async ({ name } = {}) => {
        if (name === "loopback-network") return { state: permissionState };
        throw new TypeError("Unsupported permission name");
      }
    });
  });
  const legacyBridgeStart = bridgeRequests.length;
  await page.locator("#desktopCheckButton").click();
  await page.locator("#desktopStatusMessage").filter({ hasText: "نسخهٔ فعلی 15.0.4" }).waitFor();
  const legacyBridgeCalls = bridgeRequests.slice(legacyBridgeStart);
  assert.ok(legacyBridgeCalls.some(call => call.host === "127.0.1.1" && call.method === "GET" && call.path === "/api/site-bridge/health"));
  assert.equal(legacyBridgeCalls.some(call => call.host === "127.0.1.1" && call.path === "/api/site-bridge/status"), false);
  console.log("✓ desktop connection detects legacy 15.0.4 and asks for update without exposing account status");

  // Opening a verification email URL must not consume its one-time token before user action.
  await page.goto("http://127.0.0.1:4174/mazesta/verify.html?token_hash=email-token-test&type=email", { waitUntil: "domcontentloaded" });
  assert.equal(verifyCount, 0);
  await page.locator("#verifyEmailButton").click();
  await page.locator("#verifyTitle").filter({ hasText: "ایمیل تأیید شد" }).waitFor();
  assert.equal(verifyCount, 1);
  assert.equal(verifyRequests[0]?.token_hash, "email-token-test");
  console.log("✓ email confirmation token is exchanged only after the visitor clicks");

  // Recovery token is also explicit; the new password is sent only after the second form is submitted.
  await page.goto("http://127.0.0.1:4174/mazesta/verify.html?token_hash=recovery-token-test&type=recovery", { waitUntil: "domcontentloaded" });
  await page.locator("#verifyEmailButton").click();
  await page.locator("#verifyPasswordForm").waitFor({ state: "visible" });
  await page.locator("#verifyNewPassword").fill("TestOnly-LongPassword-2026");
  await page.locator("#verifyNewPasswordAgain").fill("TestOnly-LongPassword-2026");
  await page.locator("#verifyPasswordButton").click();
  try {
    await page.locator("#verifyTitle").filter({ hasText: "گذرواژه تغییر کرد" }).waitFor({ timeout: 10000 });
  } catch {
    const diagnostic = {
      title: await page.locator("#verifyTitle").textContent(),
      feedback: await page.locator("#verifyFeedback").textContent(),
      recoveryFormVisible: await page.locator("#verifyPasswordForm").isVisible(),
      passwordLength: (await page.locator("#verifyNewPassword").inputValue()).length,
      recentCalls: apiCalls.slice(-8).map(call => ({ method: call.method, path: call.path, body: call.body }))
    };
    throw new Error("Recovery flow did not finish: " + JSON.stringify(diagnostic));
  }
  const updateCall = apiCalls.filter(call => call.method === "PUT" && call.path.endsWith("/auth/v1/user")).at(-1);
  assert.equal(updateCall?.body?.password, "TestOnly-LongPassword-2026");
  console.log("✓ recovery flow verifies first and updates the password only after explicit submit");
} finally {
  await browser.close();
  await Promise.all([
    new Promise(resolve => server.close(resolve)),
    new Promise(resolve => bridgeServer.close(resolve)),
    new Promise(resolve => legacyBridgeServer.close(resolve))
  ]);
}
