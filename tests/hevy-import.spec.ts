import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const file = readFileSync("tests/fixtures/hevy-public-example.csv");

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function loadEntityRecords(): Promise<{ key: string; value: Record<string, unknown>[] }[]>;
declare function loadData(key: string): Record<string, unknown>[];
declare function buildBackupSnapshot(reason: string): unknown;
declare function writeEntityRecord(key: string, value: unknown): Promise<boolean>;

test.use({ viewport: { width: 320, height: 720 }, serviceWorkers: "allow" });

async function studio(page: Page) {
  await page.getByRole("tab", { name: "Profile", exact: true }).press("Enter");
  await page.locator("#openDataStudioBtn").press("Enter");
  await expect(page.locator("#hevyImport")).toBeVisible();
}

async function setup(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
  await studio(page);
}

const workouts = (page: Page) => page.evaluate(async () => (await loadEntityRecords()).find(row => row.key === KEYS.workouts)?.value || []);

async function preview(page: Page, buffer = file) {
  await page.locator("#hevyImportFile").setInputFiles({ name: "workout_data.csv", mimeType: "text/csv", buffer });
  await page.locator("#hevyImportZone").fill("UTC");
  await page.locator("#hevyImportPreview").press("Enter");
}

test("imports the public four-set sample once, reads exact history, restores Workouts JSON", async ({ page }) => {
  await setup(page);
  await preview(page);
  await expect(page.locator("#hevyImportSummary")).toContainText("1 workouts and 4 sets to import");
  expect(await workouts(page)).toEqual([]);
  await page.locator("#hevyImportConfirm").press("Enter");
  await expect(page.locator("#hevyImportSummary")).toContainText("Imported 1 workouts");
  const original = await workouts(page);
  expect(original).toHaveLength(1);
  expect(await page.evaluate(() => loadData(KEYS.strengthSets))).toEqual([]);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.locator("#igniteSessionBtn").press("Enter");
  await page.locator("#recentWorkouts .workout-history-open").first().press("Enter");
  const detail = page.locator("#workoutDetailOverlay");
  await expect(detail).toContainText("21 kg assistance");
  await expect(detail.locator("tbody tr")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await page.locator("[data-action=workoutBack]").press("Enter");
  await studio(page);
  await preview(page);
  await expect(page.locator("#hevyImportSummary")).toContainText("1 exact duplicates");
  await expect(page.locator("#hevyImportConfirm")).toBeDisabled();
  const backup = await page.evaluate(() => buildBackupSnapshot("test"));
  await page.evaluate(() => writeEntityRecord(KEYS.workouts, []));
  await page.getByLabel("Dataset").selectOption("workouts");
  await page.locator("#importFile").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator("#importSummary")).toContainText("1 record to write");
  await page.locator("#commitImportBtn").press("Enter");
  await expect(page.locator("#importSummary")).toContainText("Imported 1 record");
  expect(await workouts(page)).toEqual(original);
  await preview(page);
  await expect(page.locator("#hevyImportSummary")).toContainText("1 exact duplicates");
  await expect(page.locator("#hevyImportConfirm")).toBeDisabled();
});

test("Hevy confirm stops on intervening records and preview cancellation does not write", async ({ page }) => {
  await setup(page);
  await preview(page);
  await expect(page.locator("#hevyImportConfirm")).toBeEnabled();
  await page.evaluate(() => writeEntityRecord(KEYS.workouts, [{ id: 0, name: "Existing numeric ID" }, { id: "0", name: "Existing string ID" }]));
  await page.locator("#hevyImportConfirm").press("Enter");
  await expect(page.locator("#hevyImportSummary")).toContainText("Workouts changed");
  expect((await workouts(page)).map(item => item.id)).toEqual([0, "0"]);
  await preview(page);
  await expect(page.locator("#hevyImportConfirm")).toBeEnabled();
  await page.locator("#hevyImportCancel").press("Enter");
  await expect(page.locator("#hevyImportConfirm")).toBeDisabled();
  expect((await workouts(page)).map(item => item.id)).toEqual([0, "0"]);
});

test("Hevy spreadsheet reports omit formula-like text that Workouts JSON preserves", async ({ page }) => {
  await setup(page);
  const source = file.toString().replaceAll("Morning workout", "=Sample title")
    .replaceAll('08:37","",', '08:37","+Sample notes",')
    .replace("Pull Up (Assisted)", "@Sample exercise");
  await preview(page, Buffer.from(source));
  await page.locator("#hevyImportConfirm").press("Enter");
  await expect(page.locator("#hevyImportSummary")).toContainText("Imported 1 workouts");
  await page.evaluate(() => {
    const blobs: Promise<string>[] = [];
    Object.assign(window, { reportBlobs: blobs });
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob instanceof Blob && blob.type.startsWith("text/csv")) blobs.push(blob.text());
      return createObjectURL(blob);
    };
  });
  await page.locator("#exportGlobalCsvBtn").press("Enter");
  const reports = (await page.evaluate(() => Promise.all((window as Window & { reportBlobs?: Promise<string>[] }).reportBlobs || []))).join("\n");
  expect(reports).toContain("Leg Press (Machine)");
  expect(reports).not.toMatch(/[=+@]Sample/);
  const backup = JSON.stringify(await page.evaluate(() => buildBackupSnapshot("test")));
  expect(backup).toContain("=Sample title");
  expect(backup).toContain("+Sample notes");
  expect(backup).toContain("@Sample exercise");
});
