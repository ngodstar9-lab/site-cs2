import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const pages = [
  "mazesta/index.html","mazesta/admin.html","mazesta/account.html",
  "mazesta/desktop.html","mazesta/download.html","mazesta/verify.html",
  "mazesta/access-control.html","mazesta/device-login.html","mazesta/404.html"
];
const cssPath = path.join(root,"mazesta/site-aurora.css");
const workspaceCssPath = path.join(root,"mazesta/workspace-45.css");
const jsPath = path.join(root,"mazesta/site-aurora.js");
assert.ok(existsSync(cssPath),"Missing cosmic theme CSS");
assert.ok(existsSync(workspaceCssPath),"Missing MAZESTA 4.5 workspace CSS");
assert.ok(existsSync(jsPath),"Missing cosmic theme JavaScript");
const css = readFileSync(cssPath,"utf8");
const js = readFileSync(jsPath,"utf8");
const workspaceCss = readFileSync(workspaceCssPath,"utf8");

for (const page of pages) {
  const html = readFileSync(path.join(root,page),"utf8");
  assert.match(html,/site-aurora\.css\?v=20261222-elite-1/,page+" should load cosmic theme CSS");
  assert.match(html,/site-aurora\.js\?v=20261222-elite-1/,page+" should load shared interaction JavaScript");
  assert.match(html,/workspace-45\.css\?v=20261222-reference-45/,page+" should load the 4.5 reference theme");
  assert.match(html,/class="workspace-mode"/,page+" should opt into the workspace layout");
  if (page === "mazesta/index.html") assert.match(html,/id="mainNav"/,"Home page should expose workspace navigation");
  else assert.match(html,/class="workspace-side-nav"/,page+" should expose workspace navigation");
}
const home = readFileSync(path.join(root,"mazesta/index.html"),"utf8");
assert.match(home,/class="platform-dock"/,"Home page should include the platform quick-access dock");
assert.match(home,/class="platform-tile"/,"Home page should render platform cards");
assert.match(home,/class="mini-logo"><img/,"Hero card should use the MAZESTA emblem");
const logo = readFileSync(path.join(root,"mazesta/assets/mazesta-mark.svg"),"utf8");
assert.match(logo,/<text x="64" y="91"/,"Brand mark should use the MAZESTA 4.5 letterform");
assert.match(css,/prefers-reduced-motion/,"Theme must respect reduced-motion preference");
assert.match(css,/\.feature-card:hover/,"Theme should enhance feature-card hover states");
assert.match(css,/\.platform-tile:hover/,"Theme should enhance platform-card hover states");
assert.match(js,/history\.replaceState/,"Tracking-parameter cleanup should preserve the path/hash");
assert.match(js,/utm_/,"Tracking-parameter cleanup should cover UTM parameters");
assert.match(js,/IntersectionObserver/,"Reveal effects should use IntersectionObserver");
assert.match(js,/prefers-reduced-motion/,"JavaScript should respect reduced-motion preference");
assert.doesNotMatch(js,/\$\(["']#(?:mainNav|menuToggle|year)["']\)/,"Global script must not assume home-only IDs on every page");
console.log("MAZESTA Cosmic Aurora visual checks passed for "+pages.length+" pages.");


const unifiedSurfaces = [
  ".request-dialog",".auth-sent-panel",".admin-settings-panel",
  ".subscription-row",".account-panel",".access-card",
  ".download-card",".verify-panel",".device-panel",".desktop-status-card"
];
for (const selector of unifiedSurfaces) {
  assert.ok(css.includes(selector), "Unified surface styling should include "+selector);
}
assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length,
  "Cosmic theme CSS should have balanced rule braces");
console.log("MAZESTA unified surface coverage checks passed.");


assert.match(css,/--aurora-shadow-hover/, "Theme should define premium hover depth");
assert.match(css,/scrollbar-color/, "Theme should provide consistent scrollbar styling");
assert.match(css,/input:-webkit-autofill/, "Theme should style browser autofill fields");
assert.match(css,/@media\(prefers-reduced-motion:reduce\)/, "Theme should disable dialog and card motion when requested");
assert.match(css,/\.access-card/, "Theme should cover access-control cards");
assert.match(css,/\.device-panel/, "Theme should cover device authorization panels");


const polishChecks = [
  ".admin-panel", ".account-panel", ".verify-panel", ".device-panel",
  ".access-panel", ".desktop-status-card", ".download-card",
  ".private-chat-panel", ".admin-form", ".account-form"
];
for (const selector of polishChecks) {
  assert.ok(css.includes(selector), "Aurora Plus should polish "+selector);
}
assert.match(css,/--aurora-line-active/, "Interactive surfaces need a shared active edge token");
assert.match(css,/:disabled/, "Disabled controls need a visible state");
assert.match(css,/private-chat-message\.from-admin/, "Private admin messages need a distinct surface");
assert.match(css,/prefers-reduced-motion:reduce/, "Added transitions must respect reduced motion");


assert.match(css,/NEBULA REACTOR visual direction/,"Nebula Reactor visual layer should be present");
assert.match(css,/reactorNebulaDrift/,"Nebula background atmosphere should be animated");
assert.match(css,/reactorPrismFlow/,"Hero gradient typography should have prism motion");
assert.match(css,/\.plan-card\.featured/,"Featured plan should get premium prism treatment");
assert.match(css,/prefers-reduced-motion:reduce/,"Nebula Reactor motion must respect reduced motion");


assert.match(css,/ELITE HUD VISUAL SYSTEM/,"Elite HUD component layer must be present");
assert.match(css,/eliteHeaderSweep/,"Header should include a controlled spectral light sweep");
assert.match(css,/\.section-block:before/,"Sections should render the spatial stage treatment");
assert.match(css,/radial-gradient\(360px circle at var\(--mx,92%\)/,"Panels should include the pointer-tracked spotlight");
assert.match(css,/eliteFrameFlow/,"Main panels should use the animated prism perimeter");
assert.match(js,/\.account-hero-card,.account-overview-tile/,"Reveal effects should include account surfaces");
assert.match(js,/\.private-chat-panel,.delivery-package-panel/,"Pointer lighting should cover conversation and delivery panels");
assert.match(js,/\.plan-card,.desktop-status-tile/,"Tilt effects should include pricing and status tiles");

assert.match(css,/@media\(max-width:1000px\) and \(min-width:761px\)/,"Tablet section frames must stay within viewport width");


const workspaceChecks = [
  /body\.workspace-mode/,
  /\.workspace-mode \.site-header/,
  /\.workspace-side-nav/,
  /--w45-bg:/,
  /linear-gradient\(105deg,#aaa7ff 0%,#9297f3 48%,#83d8d0 100%\)/,
  /@media\(max-width:1020px\)/,
  /prefers-reduced-motion:reduce/
];
for (const pattern of workspaceChecks) {
  assert.match(workspaceCss,pattern,"MAZESTA 4.5 workspace reference theme is missing "+pattern);
}
assert.equal((workspaceCss.match(/\{/g)||[]).length,(workspaceCss.match(/\}/g)||[]).length,
  "MAZESTA 4.5 workspace CSS should have balanced rule braces");
console.log("MAZESTA 4.5 reference layout checks passed for "+pages.length+" pages.");


// Static interaction audit: every visible page button must have a real action.
// Submit buttons are covered through their owning form's submit handler; dialog
// close buttons use the browser's native method="dialog" behavior.
const buttonPageContracts = [
  { page:"mazesta/index.html", script:"mazesta/app.js" },
  { page:"mazesta/admin.html", script:"mazesta/admin.js" },
  { page:"mazesta/account.html", script:"mazesta/account.js" },
  { page:"mazesta/desktop.html", script:"mazesta/desktop.js" },
  { page:"mazesta/download.html", script:"mazesta/download.js" },
  { page:"mazesta/verify.html", script:"mazesta/verify.js" },
  { page:"mazesta/access-control.html", script:"mazesta/access-control.js" },
  { page:"mazesta/device-login.html", script:"mazesta/device-login.js" }
];

function buttonAuditAttr(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + "\\s*=\\s*(['\"])(.*?)\\1", "i"));
  return match?.[2] ?? null;
}

function hasLiteralEventBinding(source, id, eventName) {
  const candidates = [
    "$('#" + id + "').addEventListener('" + eventName + "'",
    '$("#' + id + '").addEventListener("' + eventName + '"',
    '$("' + id + '").addEventListener("' + eventName + '"',
    "$('" + id + "').addEventListener('" + eventName + "'",
    'document.getElementById("' + id + '").addEventListener("' + eventName + '"',
    "document.getElementById('" + id + "').addEventListener('" + eventName + "'"
  ];
  return candidates.some((binding) => source.includes(binding));
}

for (const contract of buttonPageContracts) {
  const html = readFileSync(path.join(root, contract.page), "utf8");
  const script = readFileSync(path.join(root, contract.script), "utf8");
  const forms = [...html.matchAll(/<form\b[^>]*>/gi)];

  for (const match of forms) {
    const tag = match[0];
    const method = (buttonAuditAttr(tag, "method") || "get").toLowerCase();
    if (method === "dialog") continue;
    const id = buttonAuditAttr(tag, "id");
    assert.ok(id, contract.page + ": actionable form is missing an id");
    assert.ok(
      hasLiteralEventBinding(script, id, "submit"),
      contract.page + ": form #" + id + " has no submit handler in " + contract.script
    );
  }

  for (const match of html.matchAll(/<button\b[^>]*>/gi)) {
    const tag = match[0];
    const id = buttonAuditAttr(tag, "id");
    const explicitType = (buttonAuditAttr(tag, "type") || "").toLowerCase();
    const formStart = html.lastIndexOf("<form", match.index);
    const formEnd = html.lastIndexOf("</form>", match.index);
    const insideForm = formStart > formEnd;
    const formTag = insideForm ? html.slice(formStart, html.indexOf(">", formStart) + 1) : "";
    const dialogForm = insideForm && (buttonAuditAttr(formTag, "method") || "").toLowerCase() === "dialog";
    if (dialogForm || explicitType === "submit" || (!explicitType && insideForm)) continue;
    assert.ok(id, contract.page + ": non-submit button is missing an id: " + tag);
    assert.ok(
      hasLiteralEventBinding(script, id, "click"),
      contract.page + ": button #" + id + " has no click handler in " + contract.script
    );
  }

  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const tag = match[0];
    if ((buttonAuditAttr(tag, "href") || "") === "#") {
      assert.ok(/\bhidden(?:\s|>|=)/i.test(tag), contract.page + ': href="#" placeholder must stay hidden');
    }
  }
}
console.log("MAZESTA button and form action audit passed for " + buttonPageContracts.length + " pages.");

// The desktop connection gate, user instructions, and shipped JS must agree.
const desktopHtml = readFileSync(path.join(root, "mazesta/desktop.html"), "utf8");
const desktopJs = readFileSync(path.join(root, "mazesta/desktop.js"), "utf8");
const downloadHtml = readFileSync(path.join(root, "mazesta/download.html"), "utf8");
const downloadJs = readFileSync(path.join(root, "mazesta/download.js"), "utf8");
assert.ok(desktopHtml.includes("۱۶.۱.۰"), "Desktop instructions must name the current bridge version");
assert.ok(!desktopHtml.includes("۱۵.۰.۶"), "Desktop instructions must not advertise an outdated bridge version");
assert.ok(desktopJs.includes("REQUIRED_VERSION = '16.1.0'"), "Desktop button must enforce the current bridge version");
assert.ok(desktopHtml.includes("desktop.js?v=20261222-button-audit-v1"), "Desktop page must bust stale cached interaction code");
assert.ok(downloadHtml.includes("download.js?v=20261222-button-audit-v1"), "Download page must bust stale cached interaction code");
assert.ok(downloadJs.includes("MAZESTA_ASTRAL_16_1_0_WINDOWS_INSTALL_BUNDLE.zip"), "Download action must look up the published 16.1.0 package");
