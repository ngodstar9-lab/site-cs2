import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const root = process.cwd();
const moduleRoot = process.env.A11Y_NODE_MODULES;
if (!moduleRoot) throw new Error("A11Y_NODE_MODULES must point to temporary test dependencies.");

const require = createRequire(path.join(moduleRoot, "package.json"));
const { chromium } = require("playwright");
const axeModule = require("@axe-core/playwright");
const AxeBuilder = axeModule.default || axeModule;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
    const filePath = path.resolve(root, relativePath);
    if (!filePath.startsWith(root + path.sep) && filePath !== path.join(root, "index.html")) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    const body = await readFile(filePath);
    res.writeHead(200, { "Content-Type": mime[path.extname(filePath)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));
const browser = await chromium.launch({ headless: true });
let failed = false;

const visualSurfaceByRoute = {
  "/mazesta/index.html": ".feature-card",
  "/mazesta/admin.html": ".admin-panel",
  "/mazesta/verify.html": ".verify-panel",
  "/mazesta/account.html": ".account-hero-card",
  "/mazesta/desktop.html": ".desktop-status-card",
  "/mazesta/download.html": ".download-card",
  "/mazesta/device-login.html": ".device-panel",
  "/mazesta/access-control.html": ".access-panel"
};
try {
  for (const route of ["/index.html", "/privacy.html", "/download.html", "/admin.html", "/mazesta/index.html", "/mazesta/admin.html", "/mazesta/verify.html", "/mazesta/account.html", "/mazesta/desktop.html", "/mazesta/device-login.html", "/mazesta/access-control.html", "/mazesta/download.html", "/mazesta/404.html"]) {
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:4173" + route, { waitUntil: "domcontentloaded", timeout: 30000 });

    if (route === "/index.html") {
      const enterButton = page.locator("#welcomeEnterBtn");
      if (await enterButton.isVisible().catch(() => false)) await enterButton.click();
    }

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();

    console.log(route + ": " + results.violations.length + " axe violation(s)");
    for (const violation of results.violations) {
      failed = true;
      console.error("- " + violation.id + " [" + violation.impact + "]: " + violation.help);
      for (const node of violation.nodes.slice(0, 5)) {
        console.error("  " + node.target.join(", ") + " — " + String(node.failureSummary || "").split("\n").join(" ").slice(0, 220));
      }
    }
    if (route.startsWith("/mazesta/")) {
      const theme = await page.evaluate(() => {
        const sheet = [...document.styleSheets].find(item => item.href && item.href.includes("workspace-45.css"));
        if (!sheet) return null;
        try {
          const header = document.querySelector(".site-header");
          const bodyStyle = getComputedStyle(document.body);
          const headerStyle = header ? getComputedStyle(header) : null;
          const rail = document.querySelector(".workspace-side-nav,.main-nav");
          return {
            rules: sheet.cssRules.length,
            background: bodyStyle.backgroundImage,
            workspaceMode: document.body.classList.contains("workspace-mode"),
            bodyPaddingRight: parseFloat(bodyStyle.paddingRight) || 0,
            headerPosition: headerStyle?.position || "",
            headerWidth: header?.getBoundingClientRect().width || 0,
            railLinks: rail?.querySelectorAll("a").length || 0
          };
        } catch (error) {
          return { rules: -1, error: String(error) };
        }
      });
      if (!theme || theme.rules < 1 || !theme.background || theme.background === "none" ||
          !theme.workspaceMode || theme.headerPosition !== "fixed" || theme.headerWidth < 210 ||
          theme.bodyPaddingRight < 250 || theme.railLinks < 5) {
        failed = true;
        console.error(route + ": MAZESTA 4.5 workspace rail/theme did not load or apply: " + JSON.stringify(theme));
      } else {
        console.log(route + ": MAZESTA 4.5 workspace rail applied.");
      }

      const visualSelector = visualSurfaceByRoute[route];
      if (visualSelector) {
        const surfaceCount = await page.locator(visualSelector).count();
        if (!surfaceCount) {
          failed = true;
          console.error(route + ": expected visual surface missing: " + visualSelector);
        } else {
          const surface = await page.locator(visualSelector).first().evaluate(element => {
            const style = getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return {
              radius: parseFloat(style.borderTopLeftRadius) || 0,
              border: style.borderTopStyle !== "none" && style.borderTopWidth !== "0px",
              shadow: style.boxShadow !== "none",
              display: style.display,
              background: style.backgroundImage + " " + style.backgroundColor
            };
          });
          if (surface.radius < 8 || !surface.border || !surface.shadow) {
            failed = true;
            console.error(route + ": component visual regression: " + JSON.stringify({selector:visualSelector,...surface}));
          } else {
            console.log(route + ": premium surface styles applied (" + visualSelector + ")");
          }
        }
      }

      for (const viewport of [
        { name: "mobile", width: 390, height: 844 },
        { name: "tablet", width: 768, height: 1024 }
      ]) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.waitForTimeout(60);
        const metrics = await page.evaluate(() => {
          const width = window.innerWidth;
          const overflow = [...document.body.querySelectorAll("*")]
            .map(element => {
              const rect = element.getBoundingClientRect();
              const style = getComputedStyle(element);
              return {
                tag: element.tagName.toLowerCase(),
                id: element.id || "",
                className: typeof element.className === "string" ? element.className.slice(0, 90) : "",
                left: Math.round(rect.left * 10) / 10,
                right: Math.round(rect.right * 10) / 10,
                width: Math.round(rect.width * 10) / 10,
                position: style.position
              };
            })
            .filter(item => item.width > 0 && (item.right > width + .5 || item.left < -.5) && item.position !== "fixed")
            .slice(0, 8);
          const scrollingElement = document.scrollingElement || document.documentElement;
          const oldBehavior = scrollingElement.style.scrollBehavior;
          scrollingElement.style.scrollBehavior = "auto";
          window.scrollTo(10000, window.scrollY);
          const scrollRight = window.scrollX;
          window.scrollTo(-10000, window.scrollY);
          const scrollLeft = window.scrollX;
          window.scrollTo(0, window.scrollY);
          scrollingElement.style.scrollBehavior = oldBehavior;
          return {
            viewport: width,
            documentWidth: document.documentElement.scrollWidth,
            bodyWidth: document.body.scrollWidth,
            horizontalScrollReachable: Math.abs(scrollRight) > 0.5 || Math.abs(scrollLeft) > 0.5,
            overflow
          };
        });
        if (metrics.horizontalScrollReachable || metrics.overflow.length) {
          failed = true;
          console.error(route + " " + viewport.name + " horizontal scrolling is reachable: " + JSON.stringify(metrics));
        } else {
          console.log(route + " " + viewport.name + ": no visible overflow and no horizontal scroll");
        }
      }
    }

    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}

if (failed) process.exitCode = 1;
else console.log("All axe WCAG 2.0/2.1/2.2 A/AA checks passed.");
