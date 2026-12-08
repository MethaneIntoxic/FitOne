import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";
import { expect, test } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function today(): string;
declare function writeEntityRecord(key: string, rows: unknown[]): Promise<boolean>;

const baselines = [
  { version: "fitone-v37", commit: "81494343ce71a5cea83a0a60e55dfef57ceb6a61", asset: "styles/training-log.css", url: "styles/training-log.css?v=20261208j", tabs: 4 },
  { version: "fitone-v36", commit: "4709b3c26feb25eca6aa4f7ae2c9c943e7b680a0", asset: "styles/training-log.css", url: "styles/training-log.css?v=20261208i", tabs: 4 },
  { version: "fitone-v36", commit: "4709b3c26feb25eca6aa4f7ae2c9c943e7b680a0", asset: "src/views/settingsView.js", url: "src/views/settingsView.js?v=20261208e", tabs: 4 },
  { version: "fitone-v35", commit: "3220d7e13f3ba84b4993cf15f3f66fafdeffe7c4", asset: "styles/training-log.css", url: "styles/training-log.css?v=20261208h", tabs: 4 },
  { version: "fitone-v34", commit: "3f6cb30c716078b641b4f9233d3a5b5c5e6977be", asset: "styles/training-log.css", url: "styles/training-log.css?v=20261208g", tabs: 4 },
  { version: "fitone-v33", commit: "8df78c68f389c36ef33365673ccfb10a2faa5b8b", asset: "styles/training-log.css", url: "styles/training-log.css?v=20261208e", tabs: 4 },
  { version: "fitone-v32", commit: "e513c521321f85c326d5f45ccf8b9f358a2be74b", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261208e", tabs: 4 },
  { version: "fitone-v29", commit: "95ddbae23b6a54e8dc07dbedac25be4467345b21", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207n", tabs: 4 },
  { version: "fitone-v28", commit: "a57364b6a030aa25c0316e331f303a4c5ce4e64d", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207o", tabs: 4 },
  { version: "fitone-v27", commit: "415b00a56da5bbeefa3504248b115b9522f12038", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207n", tabs: 4 },
  { version: "fitone-v11", commit: "28d6f691b0ba141528907ff536dcbc1b5a76cc44", asset: "src/dataStore.js", url: "src/dataStore.js?v=20260410a", tabs: 0 },
  { version: "fitone-v26", commit: "ddcaf5280200e9761bd33faa7e01ff922057e31c", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207m", tabs: 4 },
  { version: "fitone-v25", commit: "26ea743f7091f7572f4b7a330e4f27d6f0d4d295", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207l", tabs: 4 },
  { version: "fitone-v24", commit: "7133dc895feac2eb4654133ff62b341fa7efe0a6", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207k", tabs: 4 },
  { version: "fitone-v24", commit: "7133dc895feac2eb4654133ff62b341fa7efe0a6", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207f", tabs: 4 },
  { version: "fitone-v23", commit: "3b47e167b1619e2ccf101c76b676d3f446fa514a", asset: "src/views/exportView.js", url: "src/views/exportView.js?v=20261207j", tabs: 4 },
  { version: "fitone-v23", commit: "3b47e167b1619e2ccf101c76b676d3f446fa514a", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207j", tabs: 4 },
  { version: "fitone-v22", commit: "2150c3987fa39662cebaf56107a8cf9a00ae4039", asset: "src/views/exportView.js", url: "src/views/exportView.js?v=20261207i", tabs: 4 },
  { version: "fitone-v22", commit: "2150c3987fa39662cebaf56107a8cf9a00ae4039", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207i", tabs: 4 },
  { version: "fitone-v21", commit: "17a1eccf827dd4b838ca7f11fcaf5128fbb1dee8", asset: "src/views/exportView.js", url: "src/views/exportView.js?v=20261207h", tabs: 4 },
  { version: "fitone-v21", commit: "17a1eccf827dd4b838ca7f11fcaf5128fbb1dee8", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207h", tabs: 4 },
  { version: "fitone-v20", commit: "eaac4adf654e07e58464baf779e6bbf10b856b59", asset: "src/views/exportView.js", url: "src/views/exportView.js?v=20261207e", tabs: 4 },
  { version: "fitone-v20", commit: "eaac4adf654e07e58464baf779e6bbf10b856b59", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207g", tabs: 4 },
  { version: "fitone-v12", commit: "f94641dba28710a1c7f76a04f59392d3edf98644", asset: "src/achievements.js", url: "src/achievements.js", tabs: 0 },
  { version: "fitone-v13", commit: "a280a2b4d6c210343621584a9d4ff2a22f659b6c", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207", tabs: 4 },
  { version: "fitone-v15", commit: "0514eee71f1c471e00c896c1915e07614510e5b5", asset: "src/dataStore.js", url: "src/dataStore.js?v=20261207b", tabs: 4 },
  { version: "fitone-v16", commit: "5e203f35b09544b3b2c9af196d155720cb1e5ca8", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207b", tabs: 4 },
  { version: "fitone-v17", commit: "e23887a7c0ae872d04e926f4164c6d9a56d00641", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207d", tabs: 4 },
  { version: "fitone-v18", commit: "dbd8626c9b9e4b2d2c13e4894ca396d7814bf1df", asset: "src/views/logView.js", url: "src/views/logView.js?v=20261207e", tabs: 4 },
  { version: "fitone-v19", commit: "76c753e6050a4428d311d7f15ac8745f0cceb9da", asset: "src/views/analyticsView.js", url: "src/views/analyticsView.js?v=20261207", tabs: 4 },
];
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

for (const baseline of baselines) {
  test(baseline.version + " shell starts with refreshed " + baseline.asset + " before the new worker activates, then works offline", async ({ context, page }) => {
    execFileSync("git", ["cat-file", "-e", baseline.commit + "^{commit}"]);
    const root = process.cwd();
    const oldAssets = new Map<string, Buffer>();
    let stage: "old" | "mixed" | "current" = "old";

    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url!, "http://localhost");
      const path = pathname.slice("/FitOne/".length) || "index.html";
      const absolute = resolve(root, path);
      if (!pathname.startsWith("/FitOne/") || !absolute.startsWith(root + sep)) {
        response.writeHead(404).end();
        return;
      }
      try {
        // Refresh one script while holding back the new shell and worker.
        const useOld = stage === "old" || (stage === "mixed" && path !== baseline.asset);
        let body: Buffer;
        if (useOld) {
          if (!oldAssets.has(path)) {
            oldAssets.set(path, execFileSync("git", ["show", baseline.commit + ":" + path], { stdio: ["ignore", "pipe", "ignore"] }));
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
      await waitForCache(baseline.version);
      await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");

      stage = "mixed";
      await page.reload();
      const currentAsset = readFileSync(resolve(root, baseline.asset), "utf8");
      await expect.poll(() => page.evaluate(async ({ version, url }) => {
        const cache = await caches.open(version);
        return (await cache.match(url))?.text();
      }, baseline)).toBe(currentAsset);
      await page.reload();
      await waitForCache(baseline.version);
      await expect(page.locator(".tab-btn svg")).toHaveCount(baseline.tabs);
      await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
      if (baseline.version !== "fitone-v11") {
        await page.getByRole("tab", { name: "Profile", exact: true }).click();
        await expect(page.locator("#achievementGallery")).toContainText("Achievements");
        if (baseline.version === "fitone-v36") {
          await expect(page.locator("#settingsDiagnosticsCard #runBackupNowBtn")).toBeVisible();
          await expect(page.locator("#runBackupNowBtn")).toHaveCount(1);
        }
      }
      if (baseline.version === "fitone-v19") {
        await page.getByRole("tab", { name: "Stats", exact: true }).click();
        await expect(page.locator("#chartTonnage")).toBeVisible();
        await page.evaluate(async () => {
          await entityStoreReady;
          await writeEntityRecord(KEYS.food, [{
            id: "offline-stats-food", name: "Offline sample", date: today(), meal: "lunch",
            timestamp: Date.now(), calories: 250, protein: 33,
          }]);
        });
      }
      if (["fitone-v22", "fitone-v23"].includes(baseline.version)) {
        await page.evaluate(() => document.getElementById("openDataStudioBtn")?.click());
        await page.locator("#deleteAllDataBtn").press("Enter");
        await expect(page.getByText("Delete All is available after the app update.")).toBeVisible();
        await expect(page.locator(".confirm-overlay")).toHaveCount(0);
      }
      expect(errors).toEqual([]);

      stage = "current";
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.update();
      });
      const release = readFileSync(resolve(root, "sw.js"), "utf8").match(/CACHE_NAME = '(fitone-v\d+)'/)![1];
      await expect.poll(() => page.evaluate(() => new Promise(resolve => {
        const worker = navigator.serviceWorker.controller;
        if (worker?.state !== "activated") return resolve(null);
        const channel = new MessageChannel();
        const timer = setTimeout(() => { channel.port1.close(); resolve(null); }, 350);
        channel.port1.onmessage = event => {
          clearTimeout(timer);
          channel.port1.close();
          resolve(event.data);
        };
        worker.postMessage({ type: "FITONE_RELEASE" }, [channel.port2]);
      })).catch(() => null)).toBe(release);
      await waitForCache(release);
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
      await expect(page.getByRole("region", { name: "This week vs last week" })).toBeVisible();
      if (["fitone-v36", "fitone-v37"].includes(baseline.version)) {
        await page.getByRole("tab", { name: "Log", exact: true }).click();
        await expect(page.locator(".training-log-title")).toBeVisible();
        await page.locator('[data-subtab="log-body"]').click();
        await expect(page.locator("#bodyDate")).toBeVisible();
        await page.getByRole("tab", { name: "Profile", exact: true }).click();
        await expect(page.locator("#profileBackupActions #runBackupNowBtn")).toBeVisible();
        await expect(page.locator("#runBackupNowBtn")).toHaveCount(1);
        await page.locator("#openDataStudioBtn").click();
        await expect(page.getByLabel("Dataset")).toBeVisible();
      }
      if (baseline.version === "fitone-v19") {
        await expect(page.locator("#weeklyStatsCurrentProtein")).toContainText("33 g");
      }
      if (["fitone-v20", "fitone-v21", "fitone-v22", "fitone-v23", "fitone-v24", "fitone-v25", "fitone-v26", "fitone-v27", "fitone-v28", "fitone-v11"].includes(baseline.version)) {
        await page.evaluate(() => document.getElementById("openDataStudioBtn")?.click());
        await expect(page.locator("#dataImportType")).toBeVisible();
        await page.setInputFiles("#importFile", {
          name: "workouts.csv", mimeType: "text/csv",
          buffer: Buffer.from("id,name,date\noffline-import,Offline sample,2026-01-06"),
        });
        await expect(page.locator("#importSummary")).toContainText("1 record to write");
        await page.locator("#commitImportBtn").click();
        await expect(page.locator("#importSummary")).toContainText("Imported 1");
      }
      expect(errors).toEqual([]);
    } finally {
      await page.close();
      await new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  });
}
