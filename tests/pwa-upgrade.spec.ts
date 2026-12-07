import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { expect, test } from "@playwright/test";

const BASELINE = "f94641dba28710a1c7f76a04f59392d3edf98644";
const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });

test("v12 shell starts with refreshed achievements before the new worker activates, then works offline", async ({ context, page }) => {
  execFileSync("git", ["cat-file", "-e", BASELINE + "^{commit}"]);
  const root = process.cwd();
  const oldAssets = new Map<string, Buffer>();
  let stage: "v12" | "mixed" | "current" = "v12";

  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url!, "http://localhost");
    const path = pathname.slice("/FitOne/".length) || "index.html";
    const absolute = resolve(root, path);
    if (!pathname.startsWith("/FitOne/") || !absolute.startsWith(root + sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      // Allow v12 to refresh the shared script while holding back the new shell and worker.
      const useOld = stage === "v12" || (stage === "mixed" && path !== "src/achievements.js");
      let body: Buffer;
      if (useOld) {
        if (!oldAssets.has(path)) {
          oldAssets.set(path, execFileSync("git", ["show", BASELINE + ":" + path], { stdio: ["ignore", "pipe", "ignore"] }));
        }
        body = oldAssets.get(path)!;
      } else {
        body = readFileSync(absolute);
      }
      response.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(path)] || "application/octet-stream",
        "Cache-Control": "no-store",
      }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const waitForCache = (version: string) => expect.poll(() => page.evaluate(async () => ({
    caches: (await caches.keys()).filter(name => name.startsWith("fitone-v")),
    worker: navigator.serviceWorker.controller?.state,
  })).catch(error => {
    // FitOne may reload the page when the new worker claims it.
    if (String(error).includes("Execution context was destroyed")) return null;
    throw error;
  })).toEqual({ caches: [version], worker: "activated" });

  try {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("ft_onboarding_complete", "1");
      localStorage.setItem("ft_onboarding_done", "1");
    });
    await page.goto(origin + "/FitOne/");
    await waitForCache("fitone-v12");
    await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");

    stage = "mixed";
    await page.reload();
    const currentAchievements = readFileSync(resolve(root, "src/achievements.js"), "utf8");
    await expect.poll(() => page.evaluate(async () => {
      const cache = await caches.open("fitone-v12");
      return (await cache.match("src/achievements.js"))?.text();
    })).toBe(currentAchievements);
    await page.reload();
    await waitForCache("fitone-v12");
    await expect(page.locator(".tab-btn svg")).toHaveCount(0);
    await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
    await page.getByRole("tab", { name: "Profile", exact: true }).click();
    await expect(page.locator("#achievementGallery")).toContainText("Achievements");
    expect(errors).toEqual([]);

    stage = "current";
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await waitForCache("fitone-v14");
    await context.setOffline(true);
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
    await expect(page.locator(".tab-btn svg")).toHaveCount(4);
    await expect.poll(() => page.locator(".tab-btn svg").evaluateAll(
      icons => icons.every(icon => (icon as SVGSVGElement).getBBox().width > 0),
    )).toBe(true);
    const tab = page.getByRole("tab", { name: "Stats", exact: true });
    await tab.press("Enter");
    await expect(tab).toHaveAttribute("aria-selected", "true");
    expect(errors).toEqual([]);
  } finally {
    await page.close();
    await new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});
