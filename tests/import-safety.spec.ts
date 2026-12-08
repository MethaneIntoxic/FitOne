import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { expect, test, type Page, type BrowserContext } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function loadEntityRecords(): Promise<{ key: string; value: any[] }[]>;
declare function writeEntityRecord(key: string, value: unknown): Promise<boolean>;
declare function openEntityDb(): Promise<IDBDatabase>;
declare function updateEntityRecords(db: IDBDatabase, keys: string[], update: (rows: Record<string, unknown[]>) => void, options?: { invalidate?: string[] }): Promise<unknown>;
declare function buildBackupSnapshot(reason: string): unknown;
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

declare function toCsv(rows: unknown[], headers: string[]): string;
declare const DATA_SCHEMAS: Record<string, string[]>;
declare function changeManagedEntries(key: string, update: (rows: any[]) => any[]): Promise<any[]>;
declare function saveData(key: string, rows: unknown[]): Promise<unknown>;
declare function saveProtocol(): Promise<void>;
declare function showProtocolModal(): void;
declare function changeWorkoutRecord(id: string, restore?: any): Promise<any>;

test("FitOne CSV keeps typed IDs and links, and legacy ambiguous Replace is blocked", async ({ page }) => {
  await start(page);
  const exports = await page.evaluate(async () => {
    const workouts = [0, "0"].map((id, i) => ({ id, name: "Sample " + i, date: "2025-02-18", timestamp: 50, exercises: [] }));
    await writeEntityRecord(KEYS.workouts, workouts);
    await writeEntityRecord(KEYS.cardios, [0, "0"].map((workout_id, i) => ({
      id: "child" + i, workout_id, date: "2025-02-18", timestamp: 50, distance_km: 4,
    })));
    return {
      workouts: toCsv(workouts, DATA_SCHEMAS.workouts),
      cardios: toCsv((await loadEntityRecords()).find(row => row.key === KEYS.cardios)!.value, DATA_SCHEMAS.cardios),
    };
  });
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "legacy.csv", "id,name,date\n0,Ambiguous,2025-02-18");
  await expect(page.locator("#importSummary")).toContainText("Ambiguous CSV ID");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  await upload(page, "#importFile", "workouts.csv", exports.workouts);
  await expect(page.locator("#importSummary")).toContainText("Overwrite 2 existing records");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 2");
  expect((await rows(page, "workouts")).map(row => row.id)).toEqual([0, "0"]);
  expect((await rows(page, "cardios")).map(row => row.workout_id)).toEqual([0, "0"]);
  await page.getByLabel("Dataset").selectOption("cardios");
  await upload(page, "#importFile", "cardios.csv", exports.cardios);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 2");
  expect((await rows(page, "cardios")).map(row => row.workout_id)).toEqual([0, "0"]);
  await upload(page, "#importFile", "third-party.csv", "id,date,distance_km\nrepeat,2025-02-18,15\nrepeat,2025-02-18,20");
  await expect(page.locator("#importSummary")).toContainText("This ID belongs to different records");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
});

test("generic outage journals replay additions and deletions with abort and preserve ambiguous legacy copies", async ({ page, context }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("no-managed-db")) Object.defineProperty(window, "indexedDB", { value: undefined });
    const original = typeof indexedDB === "undefined" ? undefined : IDBObjectStore.prototype.put;
    if (original) IDBObjectStore.prototype.put = function (row, ...args) {
      const request = original.call(this, row, ...args);
      if (row.key === "ft_protocols" && sessionStorage.getItem("abort-managed")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await start(page);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await mirror.evaluate(() => writeEntityRecord(KEYS.protocols, [{
    id: "delete-later", name: "Delete later", createdAt: 50, plannedSets: [], baseRoutineId: null, version: 1,
  }]));
  await page.reload();
  await ready(page);
  await page.evaluate(async () => {
    sessionStorage.setItem("no-managed-db", "1");
    Object.defineProperty(window, "indexedDB", { value: undefined });
    await changeManagedEntries(KEYS.protocols, rows => rows.concat({ id: "outage", name: "Outage routine" }));
    await changeManagedEntries(KEYS.protocols, rows => rows.filter(row => row.id !== "delete-later"));
  });
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ft_storage_v2:ft_protocols_changes_v1")!).map((entry: any[]) => entry[0]))).toEqual(["outage", "delete-later"]);
  await mirror.evaluate(async () => {
    const stored = (await loadEntityRecords()).find(row => row.key === KEYS.protocols)!.value;
    await writeEntityRecord(KEYS.protocols, [{ id: "concurrent", name: "Concurrent" }, ...stored]);
  });
  await page.evaluate(() => {
    sessionStorage.removeItem("no-managed-db");
    sessionStorage.setItem("abort-managed", "1");
  });
  await page.reload();
  await ready(page);
  expect((await rows(page, "protocols")).map(row => row.id)).toEqual(["concurrent", "delete-later"]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_protocols_changes_v1"))).not.toBeNull();
  await page.evaluate(() => sessionStorage.removeItem("abort-managed"));
  await page.reload();
  await ready(page);
  expect((await rows(page, "protocols")).map(row => row.id)).toEqual(["concurrent", "outage"]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_protocols_changes_v1"))).toBeNull();
  await page.evaluate(() => localStorage.setItem("ft_storage_v2:" + KEYS.protocols, JSON.stringify([{ id: "only-copy", name: "Legacy" }])));
  await page.reload();
  await ready(page);
  await studio(page);
  await upload(page, "#programImportFile", "program.csv", "ProgramName,Exercise,Reps\nRoutine,Squat,10");
  await expect(page.locator("#programImportResult")).toContainText("Both copies are retained");
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:" + KEYS.protocols))).toContain("only-copy");
  expect((await rows(page, "protocols")).map(row => row.id)).toEqual(["concurrent", "outage"]);
});

test("program imports compose with ordinary routine saves from a stale tab", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await upload(page, "#programImportFile", "program.csv", "ProgramName,Exercise,Reps\nImported,Squat,10");
  await page.locator("#commitProgramImportBtn").click();
  await expect.poll(async () => (await rows(page, "protocols")).map(row => row.name)).toEqual(["Imported - W1D1"]);
  await mirror.evaluate(() => showProtocolModal());
  await mirror.locator("#protoName").fill("Routine from the existing tab");
  await mirror.evaluate(() => saveProtocol());
  expect((await rows(page, "protocols")).map(row => row.name)).toEqual(["Imported - W1D1", "Routine from the existing tab"]);
});

test("photo Delete and Undo target the numeric ID through reload", async ({ page }) => {
  await start(page);
  const uri = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  await page.getByLabel("Dataset").selectOption("photos");
  await upload(page, "#importFile", "photos.json", JSON.stringify([0, "0"].map((id, i) =>
    ({ id, date: "2025-02-18", uri, label: "Sample " + i }))));
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 2");
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Log", exact: true }).press("Enter");
  await page.locator('[data-subtab="log-body"]').press("Enter");
  await page.getByAltText("Sample 0").dispatchEvent("contextmenu");
  await page.locator("#confirmOk").click();
  await expect.poll(async () => (await rows(page, "photos")).map(row => row.id)).toEqual(["0"]);
  await page.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await rows(page, "photos")).map(row => row.id)).toEqual([0, "0"]);
});

test("activity dates and duration validate, atomic Delete supports Undo and deliberate reimport", async ({ page }) => {
  await start(page);
  const heading = "Activity ID,Activity Date,Activity Name,Elapsed Time,Distance (km),Calories\n";
  const valid = '3,"Feb 18, 2025, 10:30:00 AM",Ride,2700,10,60';
  await upload(page, "#activityImportFile", "strava.csv", heading +
    "1,2025-02-30T10:00:00,Impossible date,600,4,55\n2,2025-02-18,Bad duration,junk,4,55\n" + valid);
  await expect(page.locator("#importSummary")).toContainText("1 activity to write · 0 duplicate · 2 invalid");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1 activity");
  const id = (await rows(page, "workouts"))[0].id;
  const [child] = await rows(page, "cardios");
  expect(child).toMatchObject({ workout_id: id, duration_min: 45, date: "2025-02-18" });
  await page.evaluate(async ({ child }) => {
    await writeEntityRecord(KEYS.cardios, [child, { id: "independent" }]);
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_cardios" && sessionStorage.getItem("abort-activity")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
    sessionStorage.setItem("abort-activity", "1");
  }, { child });
  await expect(page.evaluate(id => changeWorkoutRecord(id), id)).rejects.toThrow();
  expect((await rows(page, "workouts"))[0].id).toBe(id);
  expect(await rows(page, "cardios")).toHaveLength(2);
  await page.evaluate(async id => {
    sessionStorage.removeItem("abort-activity");
    const removed = await changeWorkoutRecord(id);
    await changeWorkoutRecord(id, removed);
  }, id);
  expect((await rows(page, "cardios")).map(row => row.id)).toEqual(["independent", child.id]);
  await page.evaluate(id => changeWorkoutRecord(id), id);
  expect((await rows(page, "cardios")).map(row => row.id)).toEqual(["independent"]);
  await upload(page, "#activityImportFile", "strava.csv", heading + valid);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1 activity");
  expect((await rows(page, "cardios")).map(row => row.id)).toEqual(["independent", child.id]);
  // Older Delete removed the workout and left the imported cardio row behind.
  await page.evaluate(() => writeEntityRecord(KEYS.workouts, []));
  await upload(page, "#activityImportFile", "strava.csv", heading + valid);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1 activity");
  expect((await rows(page, "workouts")).map(row => row.id)).toEqual([id]);
  expect((await rows(page, "cardios")).map(row => row.id)).toEqual(["independent", child.id]);
});

test("a conflicting offline deletion preserves the newer durable row and its pending intent", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await page.evaluate(() => changeManagedEntries(KEYS.foodItems, () => [{ id: "shared", name: "Previous recipe" }]));
  await mirror.evaluate(() => changeManagedEntries(KEYS.foodItems, rows => rows.map(row => ({ ...row, name: "Newer recipe" }))));
  await page.evaluate(async () => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    await saveData(KEYS.foodItems, []);
  });
  await page.reload();
  await ready(page);
  await studio(page);
  await page.getByLabel("Dataset").selectOption("food_items");
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "foods.csv", "id,name\nsample,Sample");
  await expect(page.locator("#importSummary")).toContainText("Pending changes are retained");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  expect(await rows(page, "foodItems")).toEqual([{ id: "shared", name: "Newer recipe" }]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ft_storage_v2:ft_food_items_changes_v1")!).map((entry: unknown[]) => entry.slice(0, 3)))).toEqual([
    ["shared", { id: "shared", name: "Previous recipe" }, null],
  ]);
});

test("legacy linkage considers all typed workouts and preserves the stored relationship", async ({ page }) => {
  await start(page);
  const date = "2025-02-18";
  const child = { id: "cardio", workout_id: 0, distance_km: 4, date };
  const workouts = [0, "0"].map(id => ({ id, name: typeof id, date }));
  await page.evaluate(async ({ workouts, child }) => {
    await writeEntityRecord(KEYS.workouts, workouts);
    await writeEntityRecord(KEYS.cardios, [child]);
  }, { workouts, child });
  await page.getByLabel("Dataset").selectOption("cardios");
  await page.getByLabel("Import mode").selectOption("replace");
  const legacy = "id,workout_id,date,distance_km\ncardio,0," + date + ",5";
  await upload(page, "#importFile", "old.csv", legacy);
  await expect(page.locator("#importSummary")).toContainText("Ambiguous linked workout ID");
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  expect(await rows(page, "workouts")).toEqual(workouts);
  expect(await rows(page, "cardios")).toEqual([child]);
  const typed = await page.evaluate(child => toCsv([{ ...child, distance_km: 6 }], DATA_SCHEMAS.cardios), child);
  await upload(page, "#importFile", "cardios.csv", typed);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  expect(await rows(page, "cardios")).toEqual([expect.objectContaining({ workout_id: 0, distance_km: 6 })]);
  expect(await rows(page, "workouts")).toEqual(workouts);
  await page.evaluate(workout => writeEntityRecord(KEYS.workouts, [workout]), workouts[0]);
  await upload(page, "#importFile", "old.csv", legacy);
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
  expect(await rows(page, "cardios")).toEqual([expect.objectContaining({ workout_id: 0, distance_km: 5 })]);
});

test.describe("local date interpretation", () => {
  test.use({ timezoneId: "America/New_York" });

  test("legacy date formats retain local interpretation and validate leap days and timezone offsets", async ({ page }) => {
    await start(page);
    const heading = "Activity ID,Date,Title,Time,Distance,Calories\n";
    const input = [
      "1,2/8/25,US short,00:20:00,3,50",
      "2,2025/2/9,Year first,00:20:00,3,50",
      "3,2/29/24,Leap day,00:20:00,3,50",
      "4,2/29/25,Invalid leap day,00:20:00,3,50",
      "5,2025/02/30,Impossible,00:20:00,3,50",
      "6,2025-02-18T23:30:00-02:00,Offset,00:20:00,3,50",
      "7,2025/2/9,Malformed duration,00:75:00,3,50",
    ];
    await upload(page, "#activityImportFile", "garmin.csv", heading + input.join("\n"));
    await expect(page.locator("#importSummary")).toContainText("4 activities to write · 0 duplicate · 3 invalid");
    await page.locator("#commitImportBtn").click();
    await expect(page.locator("#importSummary")).toContainText("Imported 4");
    const saved = await rows(page, "cardios");
    expect(saved.map(row => row.date)).toEqual(["2025-02-08", "2025-02-09", "2024-02-29", "2025-02-18"]);
    expect(saved[3].timestamp).toBe(Date.parse("2025-02-19T01:30:00Z"));
  });
});

async function confirmDeleteAll(page: Page) {
  await page.locator("#deleteAllDataBtn").press("Enter");
  await page.locator("#confirmOk").click();
  await expect(page.locator(".confirm-overlay")).toHaveCount(0);
}

test("Delete All blocks retained legacy conflicts, offline journals and unreadable browser copies", async ({ page }) => {
  await start(page);
  const durable = [{ id: "stored", name: "Stored routine" }];
  await page.evaluate(data => writeEntityRecord(KEYS.protocols, data), durable);
  for (const [key, raw] of [
    ["ft_storage_v2:ft_protocols", JSON.stringify([{ id: "legacy", name: "Only legacy copy" }])],
    ["ft_storage_v2:ft_protocols_changes_v1", JSON.stringify([["stored", { id: "stored", name: "Old" }, { id: "stored", name: "Offline edit" }]])],
    ["ft_storage_v2:ft_photos", "{ unreadable"],
  ]) {
    await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [key, raw]);
    await confirmDeleteAll(page);
    await expect(page.getByText(/Delete All stopped.*pending browser records/).first()).toBeVisible();
    await expect(page.locator(".confirm-overlay")).toHaveCount(0);
    await expect(page.locator(".toast-undo")).toHaveCount(0);
    expect(await rows(page, "protocols")).toEqual(durable);
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
    await page.evaluate(key => localStorage.removeItem(key), key);
  }
  await page.evaluate(() => writeEntityRecord("unknown-store-record", [{ id: "untouched" }]));
  await confirmDeleteAll(page);
  await expect(page.getByText(/Unrecognized storage records/)).toBeVisible();
  expect(await page.evaluate(async () => (await loadEntityRecords()).find(row => row.key === "unknown-store-record")?.value))
    .toEqual([{ id: "untouched" }]);
  expect(await rows(page, "protocols")).toEqual(durable);
});

test("Delete All and Undo roll back failed transactions and preserve later writes", async ({ page }) => {
  await page.addInitScript(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function () {
      const request = clear.call(this);
      if (sessionStorage.getItem("abort-clear")) request.addEventListener("success", () => this.transaction.abort(), { once: true });
      return request;
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      if (row.key === "ft_food" && sessionStorage.getItem("abort-undo")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await start(page);
  const sample = [{ id: "sample", date: "2025-02-18", name: "Sample food" }];
  const reset = () => page.evaluate(async sample => {
    await writeEntityRecord(KEYS.food, sample);
    localStorage.setItem(KEYS.settings, JSON.stringify({ displayName: "Sample name" }));
  }, sample);
  const undo = () => page.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  const settingsRaw = () => page.evaluate(() => localStorage.getItem(KEYS.settings));
  await reset();
  await page.evaluate(() => sessionStorage.setItem("abort-clear", "1"));
  await confirmDeleteAll(page);
  await expect(page.getByText(/Delete All stopped.*aborted/)).toBeVisible();
  expect(await rows(page, "food")).toEqual(sample);
  expect(await settingsRaw()).toContain("Sample name");
  await expect(page.locator(".toast-undo")).toHaveCount(0);
  await expect(page.locator(".confirm-overlay")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("abort-clear"));
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("All data deleted");
  await undo();
  await expect(page.getByText("Data restored", { exact: true })).toBeVisible();
  expect(await rows(page, "food")).toEqual(sample);
  expect(await settingsRaw()).toContain("Sample name");
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("All data deleted");
  await page.evaluate(() => sessionStorage.setItem("abort-undo", "1"));
  await undo();
  await expect(page.getByText(/Undo stopped.*aborted/)).toBeVisible();
  expect(await rows(page, "food")).toEqual([]);
  expect(await settingsRaw()).toBeNull();
  await page.evaluate(() => sessionStorage.removeItem("abort-undo"));
  await reset();
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      set.call(this, key, value);
      if (key === "ft_clear_preferences_recovery_v1" && sessionStorage.getItem("edit-during-clear")) {
        set.call(this, KEYS.settings, JSON.stringify({ displayName: "Concurrent preference" }));
      }
    };
    sessionStorage.setItem("edit-during-clear", "1");
  });
  await confirmDeleteAll(page);
  await expect(page.getByText(/Delete All stopped.*preferences or the workout draft changed/)).toBeVisible();
  expect(await rows(page, "food")).toEqual(sample);
  expect(await settingsRaw()).toContain("Concurrent preference");
  await page.evaluate(() => sessionStorage.removeItem("edit-during-clear"));
  await reset();
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("All data deleted");
  const newer = [{ id: "newer", date: "2025-02-18", name: "Later entry" }];
  await page.evaluate(async newer => {
    await writeEntityRecord(KEYS.food, newer);
    await writeEntityRecord(KEYS.challenges, [{ id: "later-challenge", title: "Later challenge" }]);
  }, newer);
  await undo();
  await expect(page.getByText(/Newer data was saved after Delete All/)).toBeVisible();
  expect(await rows(page, "food")).toEqual(newer);
  expect(await rows(page, "challenges")).toEqual([{ id: "later-challenge", title: "Later challenge" }]);
});


test("startup rolls back interrupted preference changes without overwriting a newer value", async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const profile = JSON.stringify({ displayName: "Earlier name" });
    const before = {
      ft_settings: profile, ft_onboarding_complete: "1",
      ft_last_backup_download_request: "2026-02-02T10:00:00Z", ft_workout_draft_v1: null,
    };
    const after = Object.fromEntries(Object.keys(before).map(key => [key, null]));
    localStorage.setItem("ft_clear_preferences_recovery_v1", JSON.stringify({ id: "interrupted", before, after }));
    localStorage.removeItem("ft_last_backup_download_request");
    localStorage.setItem(KEYS.settings, JSON.stringify({ displayName: "Newer name" }));
  });
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(KEYS.settings)!))).toEqual({ displayName: "Newer name" });
  expect(await page.evaluate(() => localStorage.getItem("ft_last_backup_download_request"))).toBe("2026-02-02T10:00:00Z");
  expect(await page.evaluate(() => localStorage.getItem("ft_clear_preferences_recovery_v1"))).toBeNull();

  await page.evaluate(async () => {
    const after = {
      ft_settings: JSON.stringify({ displayName: "Restored by committed Undo" }), ft_onboarding_complete: "1",
      ft_last_backup_download_request: null, ft_workout_draft_v1: null,
    };
    const before = { ...after, ft_settings: null };
    await writeEntityRecord("ft_clear_preferences_commit_v1", "committed");
    localStorage.setItem("ft_clear_preferences_recovery_v1", JSON.stringify({ id: "committed", before, after }));
    localStorage.setItem(KEYS.settings, after.ft_settings);
  });
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(KEYS.settings)!))).toEqual({ displayName: "Restored by committed Undo" });
  expect(await page.evaluate(() => localStorage.getItem("ft_clear_preferences_recovery_v1"))).toBeNull();
});

test("a second Delete All in another tab invalidates the first Undo even when storage stays empty", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await studio(mirror);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.workouts, [{ id: "deleted", date: "2025-02-18", name: "Original workout" }]);
    localStorage.setItem(KEYS.settings, JSON.stringify({ displayName: "Original profile" }));
  });

  const receipt = (p: Page) => p.evaluate(async () => {
    const db = await openEntityDb();
    const tx = db.transaction("entities", "readonly");
    return new Promise<string | undefined>((resolve, reject) => {
      const request = tx.objectStore("entities").get("ft_clear_preferences_commit_v1");
      request.onsuccess = () => resolve(request.result?.value);
      request.onerror = () => reject(request.error);
    });
  });
  for (const tab of [page, mirror]) await tab.locator("#deleteAllDataBtn").press("Enter");
  await page.locator("#confirmOk").click();
  const originalUndo = page.locator(".toast-undo").getByRole("button", { name: "Undo" });
  await expect(originalUndo).toBeVisible();
  const originalReceipt = await receipt(page);
  await mirror.locator("#confirmOk").click();
  await expect(mirror.locator(".toast-undo")).toContainText("All data deleted");
  const latestReceipt = await receipt(mirror);
  expect(originalReceipt).toBeTruthy();
  expect(latestReceipt).toBeTruthy();
  expect(latestReceipt).not.toBe(originalReceipt);

  await originalUndo.click();
  await expect(page.getByText(/Undo stopped.*newer Delete All/)).toBeVisible();
  expect(await rows(mirror, "workouts")).toEqual([]);
  expect(await receipt(mirror)).toBe(latestReceipt);
  expect(await mirror.evaluate(() => localStorage.getItem(KEYS.settings))).toBeNull();
});

test("a newer Replace invalidates an older restore confirmation even when its records match", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await studio(mirror);

  await page.evaluate(() => writeEntityRecord(KEYS.food, [
    { id: "original", name: "Original food", date: "2025-02-18" },
  ]));
  const replacement = "id,date,food_name,protein,timestamp\nreplacement,2025-02-18,Replacement,12,1740000000000";
  const replace = async (tab: Page) => {
    await tab.getByLabel("Dataset").selectOption("food_logs");
    await tab.getByLabel("Import mode").selectOption("replace");
    await upload(tab, "#importFile", "replacement.csv", replacement);
    await tab.locator("#commitImportBtn").click();
    await expect(tab.locator("#importSummary")).toContainText("Imported 1");
  };
  await replace(page);
  await page.getByRole("button", { name: "Review Restore" }).click();
  await expect(page.getByRole("button", { name: "Confirm Restore" })).toBeVisible();
  const originalSnapshot = (await rows(page, "importRecovery"))[0];
  const replacementRows = await rows(page, "food");
  await replace(mirror);
  const latestSnapshot = (await rows(mirror, "importRecovery"))[0];
  expect(latestSnapshot.id).not.toBe(originalSnapshot.id);
  expect(await rows(mirror, "food")).toEqual(replacementRows);

  await page.getByRole("button", { name: "Confirm Restore" }).click();
  await expect(page.locator("#importRecoveryMessage")).toContainText("The recovery snapshot changed");
  expect(await rows(mirror, "importRecovery")).toEqual([latestSnapshot]);
  expect(await rows(mirror, "food")).toEqual(replacementRows);
});

declare function deleteWorkout(id: string): void;
declare function refreshCommittedWorkouts(): Promise<unknown>;
declare function deleteFood(id: string): void;
declare function clearTodayFood(): void;
declare function deleteBody(id: string): Promise<void>;
declare function deleteProtocol(id: string): void;
declare function deleteRecipe(id: string): void;
declare function today(): string;

async function secondStudio(page: Page) {
  await page.goto("/");
  await ready(page);
  await studio(page);
}

async function keepUndo(page: Page) {
  const toast = page.locator(".toast-undo");
  await toast.evaluate(node => clearTimeout((node as HTMLElement & { _timer: number })._timer));
  return toast.getByRole("button", { name: "Undo" });
}

async function replaceDataset(page: Page, dataset: string, record: object) {
  await page.getByLabel("Dataset").selectOption(dataset);
  await page.getByLabel("Import mode").selectOption("replace");
  await upload(page, "#importFile", "replacement.json", JSON.stringify([record]));
  await expect(page.locator("#importSummary")).toContainText("1 record to write");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1");
}

test("workout Undo in another tab cannot cross a committed Delete All", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.workouts, [{ id: "original", name: "Original workout", date: today() }]);
    await refreshCommittedWorkouts();
    deleteWorkout("original");
  });
  await page.locator("#confirmOk").click();
  const undo = await keepUndo(page);
  expect(await rows(mirror, "workouts")).toEqual([]);
  await confirmDeleteAll(mirror);
  await expect(mirror.locator(".toast-undo")).toContainText("All data deleted");
  await mirror.evaluate(() => writeEntityRecord(KEYS.workouts, [{ id: "later", name: "Later workout", date: today() }]));
  await undo.click();
  await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
  expect((await rows(mirror, "workouts")).map(row => row.id)).toEqual(["later"]);
});

test("food Undo survives unrelated Replace but a stale day-clear Undo cannot cross food Replace", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await page.evaluate(() => writeEntityRecord(KEYS.food, [
    { id: "original", name: "Original food", date: today() },
  ]));
  await page.reload();
  await ready(page);
  await page.evaluate(() => deleteFood("original"));
  await page.locator("#confirmOk").click();
  const foodUndo = await keepUndo(page);
  await replaceDataset(mirror, "measurements", { id: "weight", date: "2025-02-18", weight: 81 });
  await mirror.evaluate(() => writeEntityRecord(KEYS.food, [{ id: "later", name: "Later food", date: today() }]));
  await foodUndo.click();
  await expect.poll(async () => (await rows(mirror, "food")).map(row => row.id)).toEqual(["later", "original"]);

  await page.evaluate(() => clearTodayFood());
  await page.locator("#confirmOk").click();
  const clearUndo = await keepUndo(page);
  expect(await rows(mirror, "food")).toEqual([]);
  await replaceDataset(mirror, "food_logs", { id: "replacement", date: "2025-02-18", food_name: "Replacement" });
  await clearUndo.click();
  await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
  expect((await rows(mirror, "food")).map(row => row.id)).toEqual(["replacement"]);
  expect((await rows(mirror, "body")).map(row => row.id)).toEqual(["weight"]);
});

test("measurement Undo cannot cross restoration of the pre-Replace backup", async ({ page, context }) => {
  await start(page);
  await page.evaluate(() => writeEntityRecord(KEYS.body, [{ id: "original", date: today(), weight: 78 }]));
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await replaceDataset(mirror, "measurements", { id: "replacement", date: "2025-02-18", weight: 80 });
  await mirror.getByRole("button", { name: "Review Restore" }).click();
  const confirm = mirror.getByRole("button", { name: "Confirm Restore" });
  await expect(confirm).toBeVisible();
  await page.evaluate(async () => {
    const records = (await loadEntityRecords()).find(row => row.key === KEYS.body)!.value;
    await writeEntityRecord(KEYS.body, [...records, { id: "temporary", date: today(), weight: 82 }]);
  });
  await page.reload();
  await ready(page);
  await page.evaluate(() => deleteBody("temporary"));
  const undo = await keepUndo(page);
  await confirm.click();
  await expect(mirror.locator("#importRecoveryMessage")).toContainText("Restored records");
  await undo.click();
  await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
  expect((await rows(mirror, "body")).map(row => row.id)).toEqual(["original"]);
});

test("photo and protocol Undo cannot cross Replace of their datasets", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  const uri = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  await page.evaluate(async uri => {
    await writeEntityRecord(KEYS.photos, [{ id: 0, date: today(), uri, label: "Old photo" }]);
    await writeEntityRecord(KEYS.protocols, [{ id: "old", name: "Old protocol", exercises: [] }]);
  }, uri);
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Log", exact: true }).press("Enter");
  await page.locator('[data-subtab="log-body"]').press("Enter");
  await page.getByAltText("Old photo").dispatchEvent("contextmenu");
  await page.locator("#confirmOk").click();
  const photoUndo = await keepUndo(page);
  await replaceDataset(mirror, "photos", { id: "0", date: "2025-02-18", uri, label: "Replacement photo" });
  await photoUndo.click();
  await expect(page.getByText(/Undo stopped because newer data/).last()).toBeVisible();
  expect((await rows(mirror, "photos")).map(row => row.id)).toEqual(["0"]);

  await page.locator(".toast").evaluate(node => node.remove());
  await page.evaluate(() => deleteProtocol("old"));
  await page.locator("#confirmOk").click();
  const protocolUndo = await keepUndo(page);
  await replaceDataset(mirror, "protocols", { id: "new", name: "Replacement protocol" });
  await protocolUndo.click();
  await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
  expect((await rows(mirror, "protocols")).map(row => row.id)).toEqual(["new"]);
});

test("linked recipe Undo restores both rows or neither after its food items are replaced", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.recipes, [{ id: "recipe", name: "Original recipe" }]);
    await writeEntityRecord(KEYS.foodItems, [{ id: "linked", sourceRecipeId: "recipe", name: "Original item" }]);
  });
  for (const stale of [false, true]) {
    await page.evaluate(() => deleteRecipe("recipe"));
    await page.locator("#confirmOk").click();
    const undo = await keepUndo(page);
    expect(await rows(mirror, "recipes")).toEqual([]);
    if (stale) {
      await replaceDataset(mirror, "food_items", { id: "replacement", name: "Replacement food" });
    } else {
      await mirror.evaluate(() => changeManagedEntries(KEYS.foodItems, current => current.concat({ id: "later", name: "Later food" })));
    }
    await undo.click();
    if (stale) {
      await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
      expect(await rows(mirror, "recipes")).toEqual([]);
      expect((await rows(mirror, "foodItems")).map(row => row.id)).toEqual(["replacement"]);
    } else {
      await expect.poll(async () => (await rows(mirror, "recipes")).map(row => row.id)).toEqual(["recipe"]);
      expect((await rows(mirror, "foodItems")).map(row => row.id)).toEqual(["later", "linked"]);
    }
  }
});

test("activity Undo cannot restore linked cardio after its dataset was replaced", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await upload(page, "#activityImportFile", "strava.csv",
    "Activity ID,Activity Date,Activity Name,Elapsed Time,Distance (km)\n1,2025-02-18,Original ride,2700,10");
  await page.locator("#commitImportBtn").click();
  await expect(page.locator("#importSummary")).toContainText("Imported 1 activity");
  const id = (await rows(page, "workouts"))[0].id as string;
  await page.evaluate(id => deleteWorkout(id), id);
  await page.locator("#confirmOk").click();
  const undo = await keepUndo(page);
  expect(await rows(mirror, "cardios")).toEqual([]);
  await replaceDataset(mirror, "cardios", { id: "new-ride", date: "2025-02-18", name: "New ride", duration_min: 42 });
  await undo.click();
  await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
  expect(await rows(mirror, "workouts")).toEqual([]);
  expect((await rows(mirror, "cardios")).map(row => row.id)).toEqual(["new-ride"]);
});

test("offline workout Undo survives journal replay but cannot follow a committed Replace", async ({ page, context }) => {
  await page.addInitScript(() => {
    const database = window.indexedDB;
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      get: () => sessionStorage.getItem("simulate-workout-outage") ? undefined : database,
    });
  });
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  for (const stale of [false, true]) {
    const id = stale ? "offline-stale" : "offline-valid";
    await page.evaluate(id => {
      sessionStorage.setItem("simulate-workout-outage", "1");
      localStorage.setItem("ft_storage_v2:" + KEYS.workouts, JSON.stringify([{ id, name: id, date: today() }]));
      return refreshCommittedWorkouts();
    }, id);
    await page.evaluate(id => deleteWorkout(id), id);
    await page.locator("#confirmOk").click();
    const undo = await keepUndo(page);
    await page.evaluate(() => sessionStorage.removeItem("simulate-workout-outage"));
    await mirror.evaluate(() => changeWorkoutRecord("nonexistent"));
    expect(await mirror.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workout_changes_v1"))).toBeNull();
    if (stale) {
      await replaceDataset(mirror, "workouts", { id: "replacement", date: "2025-02-18", name: "Replacement" });
    }
    await undo.click();
    if (stale) {
      await expect(page.getByText(/Undo stopped because newer data/)).toBeVisible();
      expect((await rows(mirror, "workouts")).map(row => row.id)).toEqual(["replacement"]);
    } else {
      await expect.poll(async () => (await rows(mirror, "workouts")).map(row => row.id)).toEqual([id]);
    }
  }
});

declare function undoWater(): Promise<void>;

test("water Undo uses current entries instead of writing a stale list after Delete All", async ({ page, context }) => {
  await start(page);
  await page.evaluate(() => writeEntityRecord(KEYS.water, [
    { date: "2025-02-18", amount: 200, timestamp: 1 },
    { date: today(), amount: 250, timestamp: 2 },
    { date: today(), amount: 300, timestamp: 3 },
  ]));
  await page.reload();
  await ready(page);
  await page.evaluate(() => undoWater());
  expect((await rows(page, "water")).map(row => row.amount)).toEqual([200, 250]);

  const mirror = await context.newPage();
  await secondStudio(mirror);
  await confirmDeleteAll(mirror);
  await expect(mirror.locator(".toast-undo")).toContainText("All data deleted");
  await page.evaluate(() => undoWater());
  expect(await rows(mirror, "water")).toEqual([]);
  await mirror.evaluate(() => writeEntityRecord(KEYS.water, [{ date: today(), amount: 400, timestamp: 4 }]));
  await page.evaluate(() => undoWater());
  expect((await rows(mirror, "water")).map(row => row.amount)).toEqual([400]);
});

test("an aborted Replace rolls back its Undo invalidation with the data", async ({ page, context }) => {
  await start(page);
  const mirror = await context.newPage();
  await secondStudio(mirror);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.workouts, [{ id: "original", date: today(), name: "Original workout" }]);
    await refreshCommittedWorkouts();
    deleteWorkout("original");
  });
  await page.locator("#confirmOk").click();
  const undo = await keepUndo(page);
  await mirror.getByLabel("Dataset").selectOption("workouts");
  await mirror.getByLabel("Import mode").selectOption("replace");
  await upload(mirror, "#importFile", "replacement.json", JSON.stringify([
    { id: "replacement", date: "2025-02-18", name: "Replacement workout" },
  ]));
  await expect(mirror.locator("#importSummary")).toContainText("1 record to write");
  await mirror.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_undo_generations_v1") {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await mirror.locator("#commitImportBtn").click();
  await expect(mirror.locator("#importSummary")).toContainText("Import was not saved");
  expect(await rows(mirror, "workouts")).toEqual([]);
  expect(await rows(mirror, "importRecovery")).toEqual([]);
  await undo.click();
  await expect.poll(async () => (await rows(mirror, "workouts")).map(row => row.id)).toEqual(["original"]);
});

test("v24 writers and Undo are fenced off from the new destructive operations", async ({ page, context, baseURL }) => {
  const old = await context.newPage();
  await old.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL!).origin) return route.continue();
    const asset = url.pathname.slice(1) || "index.html";
    if (asset !== "index.html" && !asset.endsWith(".js")) return route.continue();
    const body = execFileSync("git", ["show", "7133dc8:" + asset]);
    await route.fulfill({ body, contentType: asset.endsWith(".js") ? "text/javascript" : "text/html" });
  });
  await start(old);
  await old.evaluate(async () => {
    await writeEntityRecord(KEYS.food, [{ id: "old", date: today(), name: "Original food" }]);
  });
  await old.reload();
  await ready(old);
  await studio(old);
  // Keep an actual legacy record-level Undo open across the attempted upgrade.
  await old.evaluate(() => deleteFood("old"));
  await old.locator("#confirmOk").click();
  const oldUndo = await keepUndo(old);
  await start(page);
  await page.getByLabel("Dataset").selectOption("food_logs");
  await page.getByLabel("Import mode").selectOption("replace");
  const replacement = JSON.stringify([{ id: "new", date: "2025-02-18", food_name: "Replacement food" }]);
  await upload(page, "#importFile", "food.json", replacement);
  await expect(page.locator("#importSummary")).toContainText(/Close other FitOne tabs/);
  await expect(page.locator("#commitImportBtn")).toHaveCount(0);
  await confirmDeleteAll(page);
  await expect(page.getByText(/Delete All stopped.*Close other FitOne tabs/)).toBeVisible();
  await fillSampleRecipe(page);
  await page.getByRole("button", { name: "Save Recipe" }).press("Enter");
  await expect(page.locator("#recipeBuilderName")).toHaveValue("Sample recipe");
  await expect(page.getByText(/Close other FitOne tabs/).last()).toBeVisible();
  await expect(page.getByText("Recipe saved", { exact: true })).toHaveCount(0);
  expect(await rows(old, "recipes")).toEqual([]);
  expect(await rows(old, "foodItems")).toEqual([]);
  await page.locator("#recipeBuilderClose").press("Enter");
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.locator('[data-action="addWater"][data-amount="250"]').press("Enter");
  await expect(page.locator("#waterInfo")).toContainText(/^0 /);
  await expect(page.locator(".toast")).toContainText("Close other FitOne tabs");
  expect(await rows(old, "water")).toEqual([]);
  await oldUndo.press("Enter");
  await expect.poll(async () => (await rows(old, "food")).map(row => row.id)).toEqual(["old"]);
  await old.getByLabel("Dataset").selectOption("food_logs");
  await old.getByLabel("Import mode").selectOption("replace");
  await upload(old, "#importFile", "legacy.json", JSON.stringify([
    { id: "legacy-commit", date: "2025-02-18", food_name: "Legacy replacement" },
  ]));
  await expect(old.locator("#importSummary")).toContainText("1 record to write");
  await old.locator("#commitImportBtn").press("Enter");
  await expect(old.locator("#importSummary")).toContainText("Imported 1");
  await old.evaluate(() => {
    localStorage.setItem(KEYS.photos, JSON.stringify([{ id: "prior-fallback", date: today(), label: "Pending photo" }]));
  });
  await old.close();
  await page.reload();
  await ready(page);
  await studio(page);
  await expect.poll(async () => (await rows(page, "food")).map(row => row.id)).toEqual(["legacy-commit"]);
  expect((await rows(page, "photos")).map(row => row.id)).toEqual(["prior-fallback"]);
  await page.evaluate(() => deleteFood("legacy-commit"));
  await page.locator("#confirmOk").click();
  const newUndo = await keepUndo(page);

  // A cached v24 shell that opens again cannot use its exact v1 writer.
  const stale = await context.newPage();
  await stale.route("**/src/dataStore.js?*", route => route.fulfill({
    body: execFileSync("git", ["show", "7133dc8:src/dataStore.js"]),
    contentType: "text/javascript",
  }));
  await stale.goto("/");
  await stale.evaluate(() => entityStoreReady);
  const error = await stale.evaluate(() => openEntityDb().then(() => "opened", error => error.name));
  expect(error).toBe("VersionError");
  await expect(stale.evaluate(() => writeEntityRecord(KEYS.food, [{ id: "bad-write" }]))).rejects.toThrow();
  await stale.evaluate(() => changeLogEntries(KEYS.food, () => [{ id: "old-fallback" }], { replace: true }));
  expect(await stale.evaluate(() => localStorage.getItem("ft_food_log_changes_v1"))).toContain("old-fallback");
  expect(await rows(page, "food")).toEqual([]);
  await newUndo.press("Enter");
  await expect.poll(async () => (await rows(page, "food")).map(row => row.id)).toEqual(["legacy-commit"]);
  await page.reload();
  await ready(page);
  expect((await rows(page, "food")).map(row => row.id)).toEqual(["legacy-commit"]);
  await studio(page);
  await confirmDeleteAll(page);
  await expect(page.getByText(/Delete All stopped.*older FitOne tab has retained browser records/)).toBeVisible();
});

for (const mutation of ["Delete All", "Replace", "Restore"]) {
  test("a cached offline routine cannot be restored after " + mutation, async ({ page, context }) => {
    await page.addInitScript(() => {
      const database = window.indexedDB;
      Object.defineProperty(window, "indexedDB", {
        get: () => sessionStorage.getItem("simulate-routine-outage") ? undefined : database,
      });
    });
    await start(page);
    const mirror = await context.newPage();
    await secondStudio(mirror);
    await replaceDataset(mirror, "protocols", { id: "old-plan", name: "Old routine" });
    await page.reload();
    await ready(page);
    if (mutation === "Delete All") {
      await confirmDeleteAll(mirror);
      await expect(mirror.locator(".toast-undo")).toContainText("All data deleted");
    } else if (mutation === "Replace") {
      await replaceDataset(mirror, "protocols", { id: "new-plan", name: "New routine" });
    } else {
      await mirror.getByRole("button", { name: "Review Restore" }).click();
      await mirror.getByRole("button", { name: "Confirm Restore" }).click();
      await expect(mirror.locator("#importRecoveryMessage")).toContainText("Restored records");
    }
    await page.evaluate(() => {
      sessionStorage.setItem("simulate-routine-outage", "1");
      deleteProtocol("old-plan");
    });
    await page.locator("#confirmOk").click();
    await expect(page.getByText("Protocol deletion is pending.")).toBeVisible();
    await expect(page.locator(".toast-undo")).toHaveCount(0);
    await page.evaluate(() => sessionStorage.removeItem("simulate-routine-outage"));
    await expect(page.evaluate(() => changeManagedEntries(KEYS.protocols, rows => rows))).rejects.toThrow(/dataset was deleted or replaced/);
    await page.reload();
    await ready(page);
    expect((await rows(mirror, "protocols")).map(row => row.id)).toEqual(mutation === "Replace" ? ["new-plan"] : []);
  });
}

declare function openRecipeBuilderModal(id?: string): void;
declare function addWater(amount: number): Promise<boolean>;

async function fillSampleRecipe(page: Page) {
  await page.evaluate(() => openRecipeBuilderModal());
  await expect(page.locator("#recipeBuilderName")).toBeFocused();
  await page.locator("#recipeBuilderName").fill("Sample recipe");
  await page.locator(".recipe-ingredient-name").fill("Oats");
  await page.locator(".recipe-ingredient-calories").fill("150");
  await expect(page.locator(".recipe-ingredient-name")).toHaveValue("Oats");
}

test("recipe save abort retains form input and retry commits both linked rows", async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      if (row.key === KEYS.foodItems && sessionStorage.getItem("abort-recipe")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
    sessionStorage.setItem("abort-recipe", "1");
  });
  await fillSampleRecipe(page);
  await page.getByRole("button", { name: "Save Recipe" }).press("Enter");
  await expect(page.locator(".toast")).toContainText(/abort/i);
  await expect(page.locator("#recipeBuilderName")).toHaveValue("Sample recipe");
  await expect(page.locator(".recipe-ingredient-name")).toHaveValue("Oats");
  expect(await rows(page, "recipes")).toEqual([]);
  expect(await rows(page, "foodItems")).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem("abort-recipe"));
  await page.getByRole("button", { name: "Save Recipe" }).press("Enter");
  await expect(page.locator("#recipeBuilderModal")).toHaveCount(0);
  const [recipe] = await rows(page, "recipes");
  expect(await rows(page, "foodItems")).toEqual([
    expect.objectContaining({ name: "Sample recipe", sourceRecipeId: recipe.id, calories: 150 }),
  ]);
});

test("water queue survives failed recovery and composes with a concurrent append", async ({ page, context }) => {
  await page.addInitScript(() => {
    const db = window.indexedDB;
    Object.defineProperty(window, "indexedDB", { get: () => sessionStorage.getItem("water-outage") ? undefined : db });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      const request = put.call(this, row, ...args);
      if (row.key === "ft_water" && sessionStorage.getItem("abort-water")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await start(page);
  await page.evaluate(() => writeEntityRecord(KEYS.water, [{ date: today(), amount: 250, timestamp: 1 }]));
  await page.evaluate(() => sessionStorage.setItem("water-outage", "1"));
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.getByRole("button", { name: "+500ml", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("pending recovery");
  const stored = await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water_pending_v1"));
  const [queued] = JSON.parse(stored!).rows;
  await page.evaluate(() => {
    sessionStorage.removeItem("water-outage");
    sessionStorage.setItem("abort-water", "1");
  });
  await page.reload();
  await ready(page);
  expect((await rows(page, "water")).map(row => row.amount)).toEqual([250]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water_pending_v1"))).toBe(stored);
  const mirror = await context.newPage();
  await mirror.goto("/");
  await ready(mirror);
  await page.evaluate(() => sessionStorage.removeItem("abort-water"));
  const result = await Promise.all([page.evaluate(() => addWater(120)), mirror.evaluate(() => addWater(400))]);
  expect(result).toEqual([true, true]);
  await page.reload();
  await ready(page);
  const water = await rows(page, "water");
  expect(water.map(row => row.amount).sort((a, b) => a - b)).toEqual([120, 250, 400, 500]);
  expect(water.filter(row => row.id === queued.id)).toEqual([queued]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water_pending_v1"))).toBeNull();
});

test("failed raw seed and changed bytes survive reopen until safely reconciled", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      if (row.key === "ft_water" && sessionStorage.getItem("fail-raw-seed")) throw new DOMException("Seed failed", "QuotaExceededError");
      const req = put.call(this, row, ...args);
      if (row.key === "ft_water" && sessionStorage.getItem("change-raw-seed")) {
        req.addEventListener("success", () => {
          const value = JSON.parse(localStorage.getItem("ft_storage_v2:ft_water")!);
          localStorage.setItem("ft_storage_v2:ft_water", JSON.stringify(value.concat({ date: value[0].date, amount: 300 })));
        }, { once: true });
      }
      return req;
    };
  });
  await start(page);
  const raw = JSON.stringify([{ date: "2025-02-18", amount: 250, timestamp: 1 }]);
  await page.evaluate(raw => {
    sessionStorage.setItem("fail-raw-seed", "1");
    localStorage.setItem("ft_storage_v2:ft_water", raw);
  }, raw);
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water"))).toBe(raw);
  await page.evaluate(() => {
    sessionStorage.removeItem("fail-raw-seed");
    sessionStorage.setItem("change-raw-seed", "1");
  });
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual(JSON.parse(raw));
  const changed = await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water"));
  expect(JSON.parse(changed!).map((row: { amount: number }) => row.amount)).toEqual([250, 300]);
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water"))).toBe(changed);
  expect(await rows(page, "water")).toEqual(JSON.parse(raw));
});

test("verified identical legacy copy permits Delete All and Undo; later conflict blocks deletion", async ({ page }) => {
  await start(page);
  const water = [{ date: "2025-02-18", amount: 250, timestamp: 1 }];
  await page.evaluate(async water => {
    await writeEntityRecord(KEYS.water, water);
    localStorage.setItem(KEYS.water, JSON.stringify(water));
  }, water);
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("Active data deleted. Verified older browser copies are retained.");
  const undo = await keepUndo(page);
  expect(await rows(page, "water")).toEqual([]);
  await undo.press("Enter");
  await expect.poll(() => rows(page, "water")).toEqual(water);
  await page.evaluate(() => localStorage.setItem(KEYS.water, JSON.stringify([{ amount: 320 }])));
  await confirmDeleteAll(page);
  await expect(page.locator(".toast")).toContainText("older FitOne tab has retained browser records");
  expect(await rows(page, "water")).toEqual(water);
});

test("legacy raw migration preserves its staged copy on failure and verifies it on retry", async ({ page }) => {
  const legacy = [{ date: "2025-02-18", amount: 250, timestamp: 1 }];
  await page.addInitScript(legacy => {
    if (!sessionStorage.getItem("legacy-water-fixture")) {
      localStorage.setItem("ft_water", JSON.stringify(legacy));
      sessionStorage.setItem("legacy-water-fixture", "staged");
    }
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
      if (row.key === "ft_water" && sessionStorage.getItem("legacy-water-fixture") === "staged") {
        throw new DOMException("Migration seed failed", "QuotaExceededError");
      }
      return put.call(this, row, ...args);
    };
  }, legacy);
  await start(page);
  expect(await rows(page, "water")).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water"))).toBe(JSON.stringify(legacy));
  await page.evaluate(() => sessionStorage.setItem("legacy-water-fixture", "retry"));
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual(legacy);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_water"))).toBeNull();
  // The committed recovery receipt still identifies the old bytes once the live list changes.
  expect(await page.evaluate(() => addWater(320))).toBe(true);
  await studio(page);
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("Active data deleted");
  expect(await rows(page, "water")).toEqual([]);
});

declare function withLogWriteLock(key: string, work: () => void): Promise<void>;
declare function clearEntityStore(): Promise<void>;

const pendingWaterKey = "ft_storage_v2:ft_water_pending_v1";
const retainedWaterKey = "ft_storage_v2:ft_water_recovery_v1";

async function openOlderStorageTab(context: BrowserContext, baseURL: string, commit: string) {
  const tab = await context.newPage();
  await tab.route("**/*", async route => {
    const url = new URL(route.request().url());
    const asset = url.pathname.slice(1) || "index.html";
    if (url.origin !== new URL(baseURL).origin || (asset !== "index.html" && !asset.endsWith(".js"))) {
      return route.continue();
    }
    const body = execFileSync("git", ["show", commit + ":" + asset]);
    await route.fulfill({ body, contentType: asset.endsWith(".js") ? "text/javascript" : "text/html" });
  });
  await tab.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await tab.goto("/");
  await expect(tab.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await tab.evaluate(() => typeof entityStoreReady === "undefined" ? null : entityStoreReady);
  return tab;
}

async function queueWaterAcrossBriefOutage(page: Page) {
  return page.evaluate(async key => {
    const database = window.indexedDB;
    const setItem = Storage.prototype.setItem;
    let outage = true;
    Object.defineProperty(window, "indexedDB", { configurable: true, get: () => outage ? undefined : database });
    Storage.prototype.setItem = function (writtenKey, value) {
      setItem.call(this, writtenKey, value);
      // Storage returns after the water operation is queued, before derived sync/XP writes.
      if (writtenKey === key) outage = false;
    };
    try {
      const saved = await addWater(350);
      await Promise.all([KEYS.syncOps, KEYS.xpProfile].map(key => withLogWriteLock(key, () => {})));
      return { saved, raw: localStorage.getItem(key) };
    } finally {
      Storage.prototype.setItem = setItem;
      Object.defineProperty(window, "indexedDB", { configurable: true, value: database });
    }
  }, pendingWaterKey);
}

test("water replay retains the queue after a v26 Delete All commits on the same database", async ({ page, context, baseURL }) => {
  const old = await openOlderStorageTab(context, baseURL!, "ddcaf5280200e9761bd33faa7e01ff922057e31c");
  await studio(old);
  await start(page);
  expect(await old.evaluate(async () => (await openEntityDb()).version)).toBe(2);
  await page.evaluate(() => writeEntityRecord(KEYS.water, [{ date: today(), amount: 250 }]));
  const pending = await queueWaterAcrossBriefOutage(page);
  expect(pending.saved).toBe(true);
  expect(JSON.parse(pending.raw!).base).toEqual([null, null]);
  await confirmDeleteAll(old);
  await expect(old.locator(".toast-undo")).toContainText("All data deleted");
  expect(await rows(old, "water")).toEqual([]);
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual([]);
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBeNull();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), retainedWaterKey)).toEqual([pending.raw]);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.getByRole("button", { name: "+250ml", exact: true }).click();
  await expect(page.locator("#waterInfo")).toContainText("250 /");
  expect((await rows(page, "water")).map(row => row.amount)).toEqual([250]);
});

test("water queue blocks Delete All in another current tab and then recovers exactly once", async ({ page, context }) => {
  await start(page);
  const current = await context.newPage();
  await secondStudio(current);
  await page.evaluate(() => new Promise<void>(entered => {
    void navigator.locks.request("fitone-log-ft_water", async () => {
      await new Promise<void>(release => {
        (window as Window & { releaseWaterLock?: () => void }).releaseWaterLock = release;
        entered();
      });
    });
  }));
  const queued = queueWaterAcrossBriefOutage(page);
  const waitingOnWater = () => current.evaluate(async () => (await navigator.locks.query()).pending
    .filter(lock => lock.name === "fitone-log-ft_water").length);
  await expect.poll(waitingOnWater).toBe(1);
  await confirmDeleteAll(current);
  await expect.poll(waitingOnWater).toBe(2);
  await page.evaluate(() => (window as Window & { releaseWaterLock?: () => void }).releaseWaterLock?.());
  const pending = await queued;
  expect(pending.saved).toBe(true);
  await expect(current.locator(".toast")).toContainText("pending browser records");
  expect(await rows(current, "water")).toEqual([]);
  // A pending queue becomes durable only when the current app reconciles it.
  await page.reload();
  await ready(page);
  const [stored] = JSON.parse(pending.raw!).rows;
  expect(await rows(current, "water")).toEqual([stored]);
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBeNull();
});

test("water replay retains an unbound v27 queue and a superseded replacement generation", async ({ page }) => {
  await start(page);
  const rowsToReplay = [{ id: "old-water", date: "2025-02-18", amount: 350 }];
  const legacy = JSON.stringify(rowsToReplay);
  await page.evaluate(({ key, legacy }) => localStorage.setItem(key, legacy), { key: pendingWaterKey, legacy });
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual([]);
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBeNull();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), retainedWaterKey)).toEqual([legacy]);

  // Replay receives a real captured stamp, but the durable water generation has superseded it.
  const pending = await queueWaterAcrossBriefOutage(page);
  await page.evaluate(async () => {
    const db = await openEntityDb();
    await updateEntityRecords(db, [KEYS.water], current => {
      current[KEYS.water] = [{ id: "replacement", amount: 100, date: today() }];
    }, { invalidate: [KEYS.water] });
  });
  await page.reload();
  await ready(page);
  expect((await rows(page, "water")).map(row => row.id)).toEqual(["replacement"]);
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBeNull();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), retainedWaterKey)).toEqual([legacy, pending.raw]);
});

test("published v11 writer holds the database upgrade and cannot clear v2 on reopen", async ({ page, context, baseURL }) => {
  const published = "28d6f691b0ba141528907ff536dcbc1b5a76cc44";
  const old = await openOlderStorageTab(context, baseURL!, published);
  expect(await old.evaluate(async () => (await openEntityDb()).version)).toBe(1);
  await start(page);
  expect(await page.evaluate(() => addWater(120))).toBe(false);
  await expect(page.locator(".toast")).toContainText("Close other FitOne tabs");
  await old.close();
  await page.reload();
  await ready(page);
  expect(await page.evaluate(async () => (await openEntityDb()).version)).toBe(2);
  const existing = [{ date: "2025-02-18", amount: 200, timestamp: 1 }];
  expect(await page.evaluate(existing => writeEntityRecord(KEYS.water, existing), existing)).toBe(true);
  const pending = await queueWaterAcrossBriefOutage(page);
  const legacy = await openOlderStorageTab(context, baseURL!, published);
  expect(await legacy.evaluate(() => openEntityDb().then(() => "opened", error => error.name))).toBe("VersionError");
  expect(await legacy.evaluate(() => clearEntityStore())).toBe(false);
  expect(await rows(page, "water")).toEqual(existing);
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBe(pending.raw);
  await page.reload();
  await ready(page);
  expect(await rows(page, "water")).toEqual([...existing, ...JSON.parse(pending.raw!).rows]);
});


test("water recovery separates a stale current tab log and lets the user review, export and dismiss", async ({ page, context }) => {
  await start(page);
  const other = await context.newPage();
  await secondStudio(other);
  await confirmDeleteAll(other);
  await expect(other.locator(".toast-undo")).toContainText("All data deleted");
  const pending = await queueWaterAcrossBriefOutage(page);
  expect(JSON.parse(pending.raw!).base).toEqual([null, null]);
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.getByText("Review retained water", { exact: true }).click();
  await expect(page.locator("#waterRecoveryEntries")).toContainText("350 ml");
  expect(await rows(page, "water")).toEqual([]);
  await page.getByRole("button", { name: "+500ml", exact: true }).click();
  await expect(page.locator("#waterInfo")).toContainText("500 /");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download retained water" }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/^fitone-retained-water-/);
  expect(JSON.parse(readFileSync((await download.path())!, "utf8"))).toEqual({
    type: "fitone-retained-water", originalPayloads: [pending.raw],
  });
  expect(await page.evaluate(id => JSON.stringify(buildBackupSnapshot("review")).includes(id), JSON.parse(pending.raw!).rows[0].id)).toBe(false);
  await studio(page);
  await expect(page.getByText("Retained water is separate from backups.", { exact: false })).toBeAttached();
  await page.locator("#deleteAllDataBtn").press("Enter");
  await expect(page.locator(".confirm-message")).toContainText("water held for separate review stays");
  await page.locator("#confirmCancel").click();
  await expect(page.locator(".confirm-overlay")).toHaveCount(0);
  await confirmDeleteAll(page);
  await expect(page.locator(".toast-undo")).toContainText("Retained water stays in this browser");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), retainedWaterKey)).toEqual([pending.raw]);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Dismiss retained water" }).click();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#waterRecovery")).toBeHidden();
  expect(await page.evaluate(key => localStorage.getItem(key), retainedWaterKey)).toBeNull();
  expect(await rows(page, "water")).toEqual([]);
});

test("water recovery preserves a first-outage queue when the recovery copy write fails", async ({ page }) => {
  await page.addInitScript(({ retained }) => {
    const database = window.indexedDB;
    Object.defineProperty(window, "indexedDB", { get: () => sessionStorage.getItem("storage-returned") ? database : undefined });
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === retained && sessionStorage.getItem("fail-copy")) throw new DOMException("Recovery full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  }, { retained: retainedWaterKey });
  await start(page);
  await page.getByRole("tab", { name: "Today", exact: true }).press("Enter");
  await page.getByRole("button", { name: "+250ml", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Reopen FitOne");
  const raw = await page.evaluate(key => localStorage.getItem(key), pendingWaterKey);
  expect(JSON.parse(raw!).base).toBeNull();
  await page.evaluate(() => {
    sessionStorage.setItem("storage-returned", "1");
    sessionStorage.setItem("fail-copy", "1");
  });
  await page.reload();
  await ready(page);
  await page.getByRole("button", { name: "+500ml", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Could not separate pending water safely");
  expect(await page.evaluate(key => localStorage.getItem(key), pendingWaterKey)).toBe(raw);
  expect(await rows(page, "water")).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem("fail-copy"));
  await page.reload();
  await ready(page);
  await page.getByRole("button", { name: "+500ml", exact: true }).click();
  await expect(page.locator("#waterInfo")).toContainText("500 /");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), retainedWaterKey)).toEqual([raw]);
  expect((await rows(page, "water")).map(row => row.amount)).toEqual([500]);
});
