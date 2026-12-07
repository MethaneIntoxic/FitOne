import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function loadEntityRecords(): Promise<{ key: string; value: any[] }[]>;
declare function writeEntityRecord(key: string, rows: unknown[]): Promise<boolean>;
declare function openEntityDb(): Promise<IDBDatabase>;
declare function updateEntityRecords(db: IDBDatabase, keys: string[], update: (rows: Record<string, unknown[]>) => void): Promise<unknown>;
declare function createBackupSnapshot(options: { download: boolean; reason: string }): Promise<{ local: boolean; requested: boolean }>;

test.use({ viewport: { width: 320, height: 720 }, serviceWorkers: "block" });

async function ready(page: Page) {
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
}

async function studio(page: Page) {
  await page.getByRole("tab", { name: "Profile", exact: true }).press("Enter");
  await page.locator("#openDataStudioBtn").press("Enter");
  await expect(page.getByLabel("Dataset")).toBeVisible();
}

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await ready(page);
  await studio(page);
}

const rows = (page: Page, key: string) => page.evaluate(async alias =>
  (await loadEntityRecords()).find(record => record.key === KEYS[alias])?.value || [], key);

async function upload(page: Page, selector: string, filename: string, data: string) {
  await page.locator(selector).setInputFiles({ name: filename, mimeType: filename.endsWith(".json") ? "application/json" : "text/csv", buffer: Buffer.from(data) });
}

test("merge previews exact typed records, malformed rows and stable reimports", async ({ page }) => {
  await start(page);
  await page.getByLabel("Dataset").selectOption("measurements");
  await expect(page.getByRole("button", { name: "Return to setup" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review Restore" })).toHaveCount(0);
  const file = JSON.stringify({ entities: { measurements: [
    { id: 0, date: "2025-02-18", weight: 174, weightUnit: "lbs", notes: "Sample 🌱" },
    { id: "0", date: "2025-02-18", weight: 80, weight_unit: "kg" },
    { date: "2025-02-19", weight: 175, weight_unit: "lbs" },
    { id: 0, date: "2025-02-18", weight: 90 },
    { date: "2025-02-30", weight: 100 },
  ] } });
  await upload(page, "#importFile", "body.json", file);
  await expect(page.locator("#importSummary")).toContainText("3 records to write · 1 duplicate · 1 invalid");
  await expect(page.locator("#importSummary")).toContainText("Row 5 · Invalid date");
  expect(await rows(page, "body")).toEqual([]);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 3");
  const saved = await rows(page, "body");
  expect(saved).toEqual([
    expect.objectContaining({ id: 0, weight: 174, weightUnit: "lbs", notes: "Sample 🌱" }),
    expect.objectContaining({ id: "0", weight: 80, weightUnit: "kg" }),
    expect.objectContaining({ id: expect.stringMatching(/^import-measurements-/), date: "2025-02-19", weightUnit: "lbs" }),
  ]);
  await page.goto("/");
  await ready(page);
  await studio(page);
  await page.getByLabel("Dataset").selectOption("measurements");
  await upload(page, "#importFile", "body.json", file);
  await expect(page.locator("#importSummary")).toContainText("0 records to write · 4 duplicate · 1 invalid");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  expect(await rows(page, "body")).toEqual(saved);
});

test("Replace is stale-safe and restores exact raw workouts and linked rows after reload", async ({ page }) => {
  await start(page);
  const seed = await page.evaluate(async () => {
    const workouts = [
      { id: 0, name: "Keep only if restored", date: "2025-02-18", timestamp: 8, exercises: [{ name: "Squat", weight: 100, reps: 4, unit: "lbs", notes: "Raw fields", previousWeight: undefined, created: new Date("2025-02-17T10:00:00Z") }] },
      { id: "0", name: "Update me", date: "2025-02-18", notes: "Original" },
    ];
    const strength = [{ id: "removed", workout_id: 0 }, { id: "retained", workout_id: "0" }, { id: "orphan", workout_id: "older" }];
    const cardios = [{ id: "linked", workout_id: 0 }, { id: "standalone", date: "2025-02-18" }];
    // Seed the IndexedDB representation directly, bypassing the legacy JSON normalization.
    await updateEntityRecords(await openEntityDb(), [KEYS.workouts], current => { current[KEYS.workouts] = workouts; });
    await writeEntityRecord(KEYS.strengthSets, strength);
    await writeEntityRecord(KEYS.cardios, cardios);
    await writeEntityRecord(KEYS.food, [{ id: "unrelated" }]);
    return { workouts, strength, cardios };
  });
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "workouts.json", JSON.stringify([{ id: "0", date: "2025-02-19", name: "Updated workout" }]));
  await expect(page.locator("#importSummary")).toContainText("1 workouts, 1 strength sets, 1 cardio details");
  await expect(page.locator("#importSummary")).toContainText("Overwrite 1 existing records. Add 0 new records.");
  await page.evaluate(() => writeEntityRecord(KEYS.strengthSets, [{ id: "removed", workout_id: 0 }, { id: "retained", workout_id: "0" }, { id: "orphan", workout_id: "older" }, { id: "newer", workout_id: "another" }]));
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Records changed");
  expect(await rows(page, "workouts")).toEqual(seed.workouts);
  expect(await rows(page, "importRecovery")).toEqual([]);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  expect((await rows(page, "strengthSets")).map(row => row.id)).toEqual(["retained", "orphan", "newer"]);
  expect((await rows(page, "cardios")).map(row => row.id)).toEqual(["standalone"]);

  await page.goto("/");
  await ready(page);
  await studio(page);
  await page.getByRole("button", { name: "Review Restore" }).click();
  await expect(page.locator("#importRecoveryMessage")).toContainText("Restore the previous 2 workouts");
  await page.getByRole("button", { name: "Confirm Restore" }).click();
  await expect(page.locator("#importRecoveryMessage")).toContainText("Restored records");
  await expect(page.getByRole("button", { name: "Confirm Restore" })).toHaveCount(0);
  expect(await rows(page, "workouts")).toStrictEqual(seed.workouts);
  expect(await rows(page, "strengthSets")).toEqual([...seed.strength, { id: "newer", workout_id: "another" }]);
  expect(await rows(page, "cardios")).toEqual(seed.cardios);
  expect(await rows(page, "food")).toEqual([{ id: "unrelated" }]);
  expect(await rows(page, "importRecovery")).toEqual([]);
});

test("abort of snapshot write rolls Replace back and later edits block restore", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      if (row.key === "ft_import_recovery" && sessionStorage.getItem("abort-recovery")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await start(page);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.food, [{ id: "before", name: "Before", date: "2025-02-18" }]);
    sessionStorage.setItem("abort-recovery", "1");
  });
  await page.getByLabel("Dataset").selectOption("food_logs");
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "food.csv", "id,date,food_name,protein\nafter,2025-02-18,After,22");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Import was not saved");
  expect((await rows(page, "food")).map(row => row.id)).toEqual(["before"]);
  expect(await rows(page, "importRecovery")).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem("abort-recovery"));
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  await page.evaluate(() => writeEntityRecord(KEYS.food, [{ id: "after", name: "Later edit", date: "2025-02-18" }]));
  await page.getByRole("button", { name: "Review Restore" }).click();
  await page.getByRole("button", { name: "Confirm Restore" }).click();
  await expect(page.locator("#importRecoveryMessage")).toContainText("Restore was stopped");
  expect(await rows(page, "food")).toEqual([{ id: "after", name: "Later edit", date: "2025-02-18" }]);
  expect(await rows(page, "importRecovery")).toHaveLength(1);
});

test("activity and program previews append only, reject Hevy, and reflow at large text", async ({ page }) => {
  await start(page);
  await page.getByLabel("Import mode").selectOption("replace");
  const hevy = '"title","start_time","exercise_title","set_index","weight_kg","reps"\n"Morning workout","22 Dec 2025, 08:00","Pull Up (Assisted)",0,21,10';
  await upload(page, "#importFile", "hevy.csv", hevy);
  await expect(page.locator("#importSummary")).toContainText("Hevy set-by-set exports are unsupported");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);

  const activity = 'Activity ID,Activity Date,Activity Name,Moving Time,Distance (m),Calories\n1,2025-02-18,"Canal, morning",1800,5000,125\n2,no-date,Invalid,1800,5000,125';
  await upload(page, "#activityImportFile", "strava.csv", activity);
  await expect(page.locator("#importSummary")).toContainText("Merge preview · 1 activity to write · 0 duplicate · 1 invalid");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1 activity");
  const [workout] = await rows(page, "workouts");
  expect(workout).toMatchObject({ duration: 30, name: "Canal, morning" });
  expect(await rows(page, "cardios")).toEqual([expect.objectContaining({ workout_id: workout.id, distance_km: 5 })]);
  await upload(page, "#activityImportFile", "strava.csv", activity);
  await expect(page.locator("#importSummary")).toContainText("1 duplicate");

  const program = "ProgramName,Week,Day,Exercise,Set,Reps,RPE,Weight\nBase,1,2,Squat,1,10,7,35\nBase,1,2,Squat,2,9,8,40\nBase,1,2,Bench,1,broken,7,35";
  await upload(page, "#programImportFile", "program.csv", program);
  await expect(page.locator("#programImportResult")).toContainText("Merge preview · 1 routine to write · 0 duplicate · 1 invalid");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(page.locator("#commitProgramImportBtn")).toBeVisible();
  expect(await page.locator("#programImportResult").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.locator("#programImportPreview").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.locator("#commitProgramImportBtn").click();
  await expect.poll(() => rows(page, "protocols")).toEqual([
    expect.objectContaining({ name: "Base - W1D2", plannedSets: [expect.objectContaining({ targetWeight: 35 }), expect.objectContaining({ targetReps: 9 })] }),
  ]);
  await studio(page);
  await upload(page, "#programImportFile", "program.csv", program);
  await expect(page.locator("#programImportResult")).toContainText("1 duplicate");
  expect(await rows(page, "importRecovery")).toEqual([]);
});

test("scheduled browser snapshots and explicit backup requests have separate status", async ({ page }) => {
  await start(page);
  expect(await page.evaluate(() => createBackupSnapshot({ download: false, reason: "auto" }))).toMatchObject({ local: true, requested: false });
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(page.locator("#backupLocalStatus")).not.toContainText("None");
  await expect(page.locator("#backupDownloadStatus")).toContainText("None");
  await page.locator("#runBackupNowBtn").click();
  await expect(page.locator("#backupDownloadStatus")).not.toContainText("None");
  await expect.poll(async () => (await rows(page, "backupSnapshots")).map(row => row.reason)).toEqual(["auto", "manual"]);
  expect(await page.evaluate(() => (window as Window & { fitOneExportHistory?: { filename: string }[] }).fitOneExportHistory
    ?.filter(item => item.filename.startsWith("fitone-backup-")).length)).toBe(1);
  await page.goto("/");
  await ready(page);
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(page.locator("#backupDownloadStatus")).not.toContainText("None");
  await expect(page.locator("#backupLocalStatus")).not.toContainText("None");
});

test("unavailable IndexedDB cannot offer a misleading Replace preview", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await start(page);
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "workouts.csv", "id,name,date\na,Sample,2025-02-18");
  await expect(page.locator("#importSummary")).toContainText("Import storage is unavailable");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
});

test("changing a mapping invalidates its preview and Replace protects scheduled routines", async ({ page }) => {
  await start(page);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.protocols, [{ id: "scheduled", name: "Scheduled routine", exercises: [] }]);
    await writeEntityRecord(KEYS.dayPlans, [{ id: "schedule", protocolId: "scheduled" }]);
  });
  await page.getByLabel("Dataset").selectOption("protocols");
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "routines.csv", "id,name,alternate\nnew,Routine name,Remapped name");
  await expect(page.locator("#importSummary")).toContainText("Replace would remove routines used by workouts or plans");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  await page.getByLabel("Import mode").selectOption("merge");
  await expect(page.locator("#importSummary")).toContainText("Preview includes Routine name");
  await page.locator('[data-map-target="name"]').selectOption("");
  await expect(page.locator("#importSummary")).toContainText("Missing name");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  await page.locator('[data-map-target="name"]').selectOption("alternate");
  await expect(page.locator("#importSummary")).toContainText("Preview includes Remapped name");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  expect(await rows(page, "protocols")).toEqual([
    expect.objectContaining({ id: "scheduled", name: "Scheduled routine" }),
    expect.objectContaining({ id: "new", name: "Remapped name" }),
  ]);
  expect(await rows(page, "dayPlans")).toEqual([{ id: "schedule", protocolId: "scheduled" }]);
});

test("welcome import opens Data Studio before selecting a file and can return to setup", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  await page.getByRole("button", { name: "Import existing data" }).press("Enter");
  await expect(page.getByLabel("Dataset")).toBeFocused();
  await page.getByLabel("Dataset").selectOption("food_logs");
  await upload(page, "#importFile", "food.csv", "id,date,food_name,protein\nwelcome-food,2025-02-18,Sample,22");
  await expect(page.locator("#importSummary")).toContainText("1 record to write");
  await page.locator("#commitImportBtn").press("Enter");
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  await page.getByRole("button", { name: "Return to setup" }).press("Enter");
  await expect(page.getByRole("button", { name: "Set up my log" })).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("ft_onboarding_complete"))).toBeNull();
});
