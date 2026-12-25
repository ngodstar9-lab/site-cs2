import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const pages = ["index.html", "admin.html", "download.html", "privacy.html", "offline.html", "mazesta/index.html", "mazesta/admin.html", "mazesta/verify.html", "mazesta/account.html", "mazesta/desktop.html", "mazesta/download.html", "mazesta/device-login.html", "mazesta/access-control.html", "mazesta/404.html"];

function attr(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + "\\s*=\\s*(['\"])(.*?)\\1", "i"));
  return match?.[2] ?? null;
}

function localPath(value, fromFile) {
  if (!value || value.startsWith("#") || value.startsWith("?")) return null;
  if (/^(?:[a-z]+:|\/\/)/i.test(value)) return null;
  const pathname = value.split(/[?#]/, 1)[0];
  if (!pathname) return null;
  const decoded = decodeURIComponent(pathname);
  return decoded.startsWith("/")
    ? path.resolve(root, decoded.slice(1))
    : path.resolve(root, path.dirname(fromFile), decoded);
}

for (const file of pages) {
  const fullPath = path.join(root, file);
  assert.ok(existsSync(fullPath), "Missing page: " + file);
  const html = readFileSync(fullPath, "utf8");

  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual([...new Set(duplicates)], [], file + ": duplicate HTML id");

  const idSet = new Set(ids);
  const domLookups = new Set([
    ...[...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((m) => m[1]),
    ...[...html.matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((m) => m[1])
  ]);
  const missing = [...domLookups].filter((id) => !idSet.has(id));
  assert.deepEqual(missing, [], file + ": DOM lookup points to missing id");

  const labels = new Set([...html.matchAll(/<label\b[^>]*\bfor=["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]));
  const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)];
  for (const match of controls) {
    const tag = match[0];
    if (attr(tag, "type")?.toLowerCase() === "hidden") continue;
    const id = attr(tag, "id");
    const accessibleName = attr(tag, "aria-label") || attr(tag, "aria-labelledby");
    const beforeControl = html.slice(0, match.index);
    const lastLabelOpen = beforeControl.lastIndexOf("<label");
    const lastLabelClose = beforeControl.lastIndexOf("</label>");
    const nestedLabel = lastLabelOpen > lastLabelClose && html.indexOf("</label>", match.index) !== -1;
    assert.ok(accessibleName || (id && labels.has(id)) || nestedLabel, file + ": form control has no explicit label: " + tag);
  }

  const blankLinks = [...html.matchAll(/<a\b[^>]*\btarget=["']_blank["'][^>]*>/gi)].map((m) => m[0]);
  for (const tag of blankLinks) {
    const rel = attr(tag, "rel") || "";
    assert.ok(/\bnoopener\b/i.test(rel) && /\bnoreferrer\b/i.test(rel), file + ": target=_blank needs noopener noreferrer");
  }

  for (const match of html.matchAll(/<(?:a|link|script|img|source)\b[^>]*>/gi)) {
    const tag = match[0];
    const value = attr(tag, "href") ?? attr(tag, "src");
    const target = localPath(value, file);
    if (target && path.extname(target)) {
      assert.ok(existsSync(target), file + ": missing local asset " + value);
    }
  }

  const referencedScripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)]
    .map((match) => localPath(match[1], file))
    .filter((target) => target && existsSync(target));
  for (const scriptPath of referencedScripts) {
    const source = readFileSync(scriptPath, "utf8");
    const selectors = [
      ...[...source.matchAll(/\$\(["']#([A-Za-z0-9_-]+)["']\)/g)].map((match) => match[1]),
      ...[...source.matchAll(/getElementById\(["']([A-Za-z0-9_-]+)["']\)/g)].map((match) => match[1])
    ];
    // These controls are intentionally rendered after authentication, not in static HTML.
    const dynamicIds = new Set(["accountLogin", "accountPageLink", "refreshAccount", "signOutButton"]);
    const missingSelectors = [...new Set(selectors)].filter((id) => !idSet.has(id) && !dynamicIds.has(id));
    assert.deepEqual(missingSelectors, [], file + ": script references missing DOM id(s) in " + path.relative(root, scriptPath));
  }

  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const jsonLdScripts = scriptTags
    .filter((m) => /\btype\s*=\s*(['"])application\/ld\+json\1/i.test(m[1]))
    .map((m) => m[2]);
  jsonLdScripts.forEach((source, index) => {
    try {
      const data = JSON.parse(source);
      assert.ok(data && typeof data === "object", file + ": JSON-LD must contain an object or array");
    } catch (error) {
      throw new Error(file + "#json-ld-" + (index + 1) + ": invalid structured data: " + error.message);
    }
  });

  const inlineScripts = scriptTags
    .filter((m) => !/\bsrc\s*=/i.test(m[1]))
    .filter((m) => !/\btype\s*=\s*(['"])application\/ld\+json\1/i.test(m[1]))
    .map((m) => m[2]);
  inlineScripts.forEach((source, index) => {
    new vm.Script(source, { filename: file + "#inline-script-" + (index + 1) });
  });

  console.log("✓ " + file + ": " + ids.length + " ids, " + inlineScripts.length + " inline scripts");
}

assert.equal(existsSync(path.join(root, "manifest.webmanifest")), false, "The public Quran site must not expose a PWA manifest.");

const indexHtml = readFileSync(path.join(root, "index.html"), "utf8");
// Browser-installable PWA UI is intentionally disabled on the public website.
assert.doesNotMatch(indexHtml, /rel=["']manifest["']/i, "No web-app manifest should be linked from the public Quran website.");
assert.doesNotMatch(indexHtml, /beforeinstallprompt|installAppBtn|installHelp/i, "The browser app-install prompt must remain removed.");
assert.match(indexHtml, /getRegistrations/);
assert.match(indexHtml, /unregister\(\)/);
assert.match(indexHtml, /Noor Quran old web-app cleanup/);

const sw = readFileSync(path.join(root, "sw.js"), "utf8");
new vm.Script(sw, { filename: "sw.js" });
assert.match(sw, /noor-quran-shell-v8/);
assert.ok(sw.includes("quran-offline.fa.json"));
const offline = JSON.parse(readFileSync(path.join(root, "quran-offline.fa.json"), "utf8"));
assert.equal(offline.schemaVersion, 1);
assert.equal(offline.chapters.length, 114);
assert.equal(offline.chapters.reduce((sum, chapter) => sum + offline.surahs[String(chapter.number)].length, 0), 6236);
assert.equal(offline.source.persian.version, "1.1.3");
assert.ok(offline.source.arabic.license.includes("CC BY 3.0"));
assert.match(indexHtml, /quran_user_backups/);

const sitemap = readFileSync(path.join(root, "sitemap.xml"), "utf8");
const robotsTxt = readFileSync(path.join(root, "robots.txt"), "utf8");
assert.ok(robotsTxt.includes("Sitemap: https://ngodstar9-lab.github.io/site-cs2/sitemap.xml"));
for (const publicPage of ["mazesta/index.html", "mazesta/download.html", "mazesta/desktop.html"]) {
  assert.ok(sitemap.includes("https://ngodstar9-lab.github.io/site-cs2/" + publicPage), "Missing public MAZESTA page from sitemap: " + publicPage);
}
for (const privatePage of ["mazesta/account.html", "mazesta/admin.html", "mazesta/verify.html", "mazesta/device-login.html", "mazesta/access-control.html"]) {
  assert.equal(sitemap.includes("https://ngodstar9-lab.github.io/site-cs2/" + privatePage), false, "Private MAZESTA page must not be listed in sitemap: " + privatePage);
  const privateHtml = readFileSync(path.join(root, privatePage), "utf8");
  assert.ok(privateHtml.includes('<meta name="robots" content="noindex, nofollow, noarchive">'), "Private MAZESTA page must stay out of search indexes: " + privatePage);
}
assert.ok(indexHtml.includes("quran-offline.fa.json"));
assert.doesNotMatch(sw, /manifest\.webmanifest/);

for (const file of ["index.html", "admin.html", "mazesta/index.html", "mazesta/admin.html", "mazesta/verify.html", "mazesta/account.html", "mazesta/desktop.html", "mazesta/download.html", "mazesta/device-login.html", "mazesta/access-control.html"]) {
  const html = readFileSync(path.join(root, file), "utf8");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /object-src\s+['"]none['"]/);
  assert.match(html, /base-uri\s+['"]self['"]/);
}

const publicClientFiles = ["index.html", "admin.html"].map((file) => readFileSync(path.join(root, file), "utf8")).join("\n");
assert.doesNotMatch(publicClientFiles, /sb_secret_[A-Za-z0-9_-]+|service_role/i, "A server-only Supabase key must never be shipped to the browser.");
for (const file of ["mazesta/config.js", "mazesta/turnstile.js", "mazesta/verify.js"]) {
  assert.ok(existsSync(path.join(root, file)), "Missing auth security module: " + file);
}
const turnstileHelper = readFileSync(path.join(root, "mazesta/turnstile.js"), "utf8");
assert.match(turnstileHelper, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
assert.match(turnstileHelper, /getToken\(\)/);
const publicApp = readFileSync(path.join(root, "mazesta/app.js"), "utf8");
const authClient = readFileSync(path.join(root, "mazesta/auth-client.js"), "utf8");
const adminApp = readFileSync(path.join(root, "mazesta/admin.js"), "utf8");
const desktopApp = readFileSync(path.join(root, "mazesta/desktop.js"), "utf8");
assert.match(desktopApp, /function showDesktopResult\(data\)/);
assert.match(desktopApp, /function checkDesktop\(\)/);
assert.match(desktopApp, /\$\('#desktopCheckButton'\)\.addEventListener\('click', checkDesktop\)/);
assert.doesNotMatch(desktopApp, /\$\('#deskasync function checkDesktop/);
assert.match(desktopApp, /bridgeProbePromise = discoverLocalBridge\(\)/);

assert.match(desktopApp, /api\/site-bridge\/status/);
assert.match(desktopApp, /credentials:\s*["']omit["']/);
assert.match(desktopApp, /127\.0\.0\.1:43821/);
assert.match(desktopApp, /127\.0\.1\.1:43821/);
assert.ok(desktopApp.includes("REQUIRED_VERSION = " + "'" + "16.1.0" + "'"));
const accountHtml = readFileSync(path.join(root, "mazesta/account.html"), "utf8");
const accountApp = readFileSync(path.join(root, "mazesta/account.js"), "utf8");
const downloadHtml = readFileSync(path.join(root, "mazesta/download.html"), "utf8");
const downloadApp = readFileSync(path.join(root, "mazesta/download.js"), "utf8");
assert.match(accountHtml, /id="accountCurrentEmail"/);
assert.match(accountHtml, /id="accountCurrentPassword"/);
assert.match(accountHtml, /id="accountPasswordRecovery"/);
assert.ok(accountApp.includes("current_password: currentPassword"));
assert.ok(accountApp.includes("resetPasswordForEmail(email"));
assert.match(downloadHtml, /id="downloadPackageLink"/);
assert.ok(downloadApp.includes("MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip"));
assert.ok(downloadApp.includes("getPublicUrl"));
assert.ok(downloadApp.includes("if (!file)"));
assert.match(downloadHtml, /Mobile Workspace 1\.2\.3/);
assert.ok(downloadHtml.includes("MAZESTA_ASTRAL_MOBILE_WORKSPACE_ANDROID.apk"));
assert.match(downloadHtml, /گفت.وگوی خصوصی با مدیریت/);
assert.match(downloadHtml, /امضای Debug/);
assert.match(desktopApp, /bridge_host/);
assert.match(desktopApp, /targetAddressSpace:\s*["']loopback["']/);
assert.match(desktopApp, /name:\s*["']loopback-network["']/);
const bridgeLaunchIndex = desktopApp.indexOf("bridgeProbePromise = discoverLocalBridge()");
const authAwaitIndex = desktopApp.indexOf("const sessionPromise = supabase.auth.getSession()");
assert.ok(bridgeLaunchIndex >= 0 && authAwaitIndex > bridgeLaunchIndex, "Loopback health fetch must start before async auth lookup to preserve browser user activation.");
assert.match(desktopApp, /permissionState\s*===\s*["']denied["']/);
assert.match(desktopApp, /permission\.addEventListener\(['"]change['"]/);
assert.match(desktopApp, /window\.isSecureContext/);
assert.match(readFileSync(path.join(root, "mazesta/desktop.html"), "utf8"), /http:\/\/127\.0\.1\.1:43821/);
assert.match(readFileSync(path.join(root, "mazesta/desktop.html"), "utf8"), /http:\/\/127\.0\.0\.1:43821/);
assert.match(readFileSync(path.join(root, "mazesta/desktop.html"), "utf8"), /تست مستقیم سرور MAZESTA/);
assert.match(readFileSync(path.join(root, "mazesta/desktop.html"), "utf8"), /http:\/\/127\.0\.0\.1:43821/);
assert.match(readFileSync(path.join(root, "mazesta/desktop.html"), "utf8"), /تست مستقیم سرور MAZESTA/);
assert.match(publicApp, /captchaToken/);
assert.match(adminApp, /captchaToken/);
assert.match(publicApp, /signInWithOtp/);
assert.match(publicApp, /shouldCreateUser:\s*true/);
assert.match(publicApp, /emailRedirectTo:\s*pageRedirectUrl\(\)/);
assert.match(publicApp, /recordEmailLinkAttempt/);
const websiteEmailFlowStart = publicApp.indexOf("async function sendEmailAccessLink(");
const websiteEmailFlowEnd = publicApp.indexOf("async function handleAuthSubmit(event)", websiteEmailFlowStart);
assert.ok(websiteEmailFlowStart >= 0 && websiteEmailFlowEnd > websiteEmailFlowStart, "Website email sign-in handler must exist.");
const websiteEmailFlow = publicApp.slice(websiteEmailFlowStart, websiteEmailFlowEnd);
assert.ok(
  websiteEmailFlow.indexOf("authBusy = true;") < websiteEmailFlow.indexOf("await readEmailLinkAttempts("),
  "Website email sign-in must lock before its first asynchronous operation."
);
assert.ok(
  websiteEmailFlow.indexOf("await supabase.auth.signInWithOtp(") < websiteEmailFlow.indexOf("await saveEmailLinkAttempts(attemptKey, recordEmailLinkAttempt(state.attempts))"),
  "Website email retries must only be recorded after Supabase accepts the request."
);
assert.doesNotMatch(publicApp, /saveEmailLinkAttempts\(attemptKey, reserved\)/);
assert.doesNotMatch(publicApp, /signInWithPassword/);
const adminSubscriptionsEdge = readFileSync(path.join(root, "supabase/functions/admin-subscriptions/index.ts"), "utf8");
assert.match(adminSubscriptionsEdge, /feature_matrix_warning: Boolean\(grantedFeaturesError\)/);
assert.doesNotMatch(adminSubscriptionsEdge, /if \(grantedFeaturesError\) return json\(\{ error: "Subscription was granted/);
assert.match(adminApp, /data\.feature_matrix_warning/);
assert.ok(readFileSync(path.join(root, "mazesta/admin.html"), "utf8").includes("admin.js?v=20261222-grant-report-fix-1"));
assert.ok(readFileSync(path.join(root, "mazesta/index.html"), "utf8").includes("app.js?v=20261222-email-retry-fix-1"));
const emailBackslash = String.fromCharCode(92);
assert.ok(
  publicApp.includes("[^" + emailBackslash + "s@]+@[^" + emailBackslash + "s@]+") &&
  publicApp.includes(emailBackslash + "."),
  "Website email validation must use whitespace and dot escapes correctly."
);
assert.match(authClient, /mazesta\/verify\.html/);
assert.match(adminApp, /verify\.html/);

// Desktop device authorization must offer both password and passwordless login.
// The email callback resumes the same short-lived request without putting its
// request key or one-time device code into the email redirect URL.
const deviceLoginHtml = readFileSync(path.join(root, "mazesta/device-login.html"), "utf8");
const deviceLoginApp = readFileSync(path.join(root, "mazesta/device-login.js"), "utf8");
const verificationApp = readFileSync(path.join(root, "mazesta/verify.js"), "utf8");
assert.match(deviceLoginHtml, /id="loginForm"/);
assert.match(deviceLoginHtml, /id="magicLinkButton"/);
assert.match(deviceLoginHtml, /id="magicLinkSentPanel"/);
assert.match(deviceLoginApp, /signInWithPassword/);
assert.match(deviceLoginApp, /signInWithOtp/);
assert.match(deviceLoginApp, /shouldCreateUser:\s*false/);
assert.match(deviceLoginApp, /emailRedirectTo:MAZESTA_VERIFY_URL/);
assert.match(deviceLoginApp, /mazesta\.desktop-device-login\.pending\.v1/);
assert.match(deviceLoginApp, /mazesta\.desktop-device-login\.flow\.v1/);
assert.match(deviceLoginApp, /details\.status!=="pending"/);
assert.match(deviceLoginApp, /invoke\("approve"\)/);
assert.match(verificationApp, /authFlow === 'device-login'/);
assert.match(verificationApp, /device-login\.html\?resume=1/);
assert.match(verificationApp, /hasPendingDeviceLogin\(\)/);
assert.match(verificationApp, /isPendingDeviceLoginFlow\(\)/);

console.log("All Noor Quran and MAZESTA static-site checks passed.");
