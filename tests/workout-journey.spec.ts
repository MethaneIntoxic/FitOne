import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function today(): string;
declare function localDateStr(date: Date): string;
declare function detectWorkoutPRs(workout: unknown): Array<{ type: string; value: number }>;
declare function writeEntityRecord(key: string, rows: unknown[]): Promise<boolean>;
declare function saveData(key: string, rows: unknown[]): void;
declare function loadData(key: string): Array<{ id: string; workout_id?: string; type?: string }>;

test.use({ viewport: { width: 390, height: 844 } });

async function openFitOne(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
}

async function openWorkoutDetails(page: Page) {
  const details = page.locator("#workoutDetails");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
}

async function returnToToday(page: Page) {
  const back = page.locator('[data-action="workoutBack"]');
  if (await back.isVisible()) await back.click();
  if (!(await page.locator("#panel-today").isVisible())) await page.getByRole("tab", { name: "Today", exact: true }).click();
}

async function openMoreToday(page: Page) {
  const details = page.locator("#panel-today .training-more");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
}

test("starts a planned workout, applies comparable targets, resumes offline and commits once", async ({ page, context }) => {
  await openFitOne(page);
  const dates = await page.evaluate(async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const previous = new Date(yesterday);
    previous.setDate(previous.getDate() - 1);
    const scheduled = today();
    const protocol = { id: "smith", name: "Smith session", exercises: [{ name: "Smith bench", sets: 3 }] };
    if (!await writeEntityRecord(KEYS.protocols, [protocol])) throw new Error("Could not seed protocol");
    if (!await writeEntityRecord(KEYS.dayPlans, [{ id: "plan-one", date: scheduled, protocolId: protocol.id }])) throw new Error("Could not seed scheduled workout");
    if (!await writeEntityRecord(KEYS.workouts, [
      { id: "smith-history", date: localDateStr(previous), weightUnit: "lbs", exercises: [{ name: "Smith bench", sets: 3, weight: 110, reps: 8 }] },
      { id: "barbell-history", date: localDateStr(yesterday), weightUnit: "kg", exercises: [{ name: "Barbell bench", sets: 1, weight: 80, reps: 12 }] },
    ])) throw new Error("Could not seed workout history");
    return { yesterday: localDateStr(yesterday), scheduled };
  });
  await page.reload();
  await expect(page.locator("#nextWorkoutContent")).toContainText("Smith session");
  await page.locator("#nextWorkoutContent").getByRole("button", { name: "Start planned workout", exact: true }).press("Enter");
  await expect(page.locator("#workoutName")).toHaveValue("Smith session");
  await page.locator("#workoutDate").fill(dates.yesterday);
  await expect(page.locator("#exprg_1")).toContainText("110 lbs × 8");
  await page.getByRole("button", { name: "Use last", exact: true }).click();
  await expect(page.locator("#extargetwt_1")).toHaveValue("49.9");
  await expect(page.locator("#extargetreps_1")).toHaveValue("8");
  await expect(page.locator("#exwt_1")).toHaveValue("");
  await expect(page.locator("#exreps_1")).toHaveValue("");
  await page.locator("#exwt_1").fill("50");
  await page.locator("#exreps_1").fill("8");
  await openWorkoutDetails(page);
  await page.locator("#workoutNotes").fill("Keep my notes");
  await openWorkoutDetails(page);
  await page.locator('[data-action="addExerciseRow"]').click();
  await page.locator("#exname_2").fill("Accessory lift");
  await expect(page.locator("#workoutDraftStatus")).toContainText("Draft saved");

  await page.getByRole("button", { name: "Back to Today" }).click();
  await expect(page.getByRole("button", { name: "Resume workout" })).toBeInViewport();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const mirror = await context.newPage();
  await openFitOne(mirror);
  await context.setOffline(true);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await page.getByRole("button", { name: "Resume workout" }).press("Enter");
  await expect(page.locator("#workoutHeading")).toBeFocused();
  await expect(page.locator("#workoutDate")).toHaveValue(dates.yesterday);
  await expect(page.locator("#workoutNotes")).toHaveValue("Keep my notes");
  await expect(page.locator("#exname_2")).toHaveValue("Accessory lift");
  await expect(page.locator("#exwt_1")).toHaveValue("50");
  await mirror.getByRole("button", { name: "Resume workout" }).click();
  await Promise.all([
    page.locator("#saveWorkoutBtn").press("Enter"),
    mirror.locator("#saveWorkoutBtn").press("Enter"),
  ]);
  await expect.poll(() => page.evaluate(() => loadData(KEYS.workouts).length)).toBe(3);
  await page.reload();
  const saved = await page.evaluate(async () => {
    await entityStoreReady;
    const workouts = loadData(KEYS.workouts).filter(row => !["smith-history", "barbell-history"].includes(row.id));
    return { workouts, sets: loadData(KEYS.strengthSets) };
  });
  expect(saved.workouts).toEqual([expect.objectContaining({
    name: "Smith session", date: dates.yesterday, scheduledDate: dates.scheduled,
    dayPlanId: "plan-one", protocolId: "smith", weightUnit: "kg",
  })]);
  expect(saved.sets).toHaveLength(2);
  expect(saved.sets.every(row => row.workout_id === saved.workouts[0].id)).toBe(true);
  await returnToToday(page);
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.locator("#nextWorkoutContent")).toContainText("No workout scheduled");
});

test("keeps a date error and retries a partial local-storage save using the same records", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "ft_storage_v2:ft_cardios" && this.getItem("review-fail-write") === "1") {
        throw new DOMException("Test quota exceeded", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
  });
  await openFitOne(page);
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.locator("#workoutName").fill("Fallback ride");
  await openWorkoutDetails(page);
  await page.locator("#workoutType").selectOption("cardio");
  await page.locator("#workoutDuration").fill("25");
  await page.locator('[data-action="addExerciseRow"]').click();
  await page.locator("#exname_1").fill("Ride warm-up");
  const date = await page.locator("#workoutDate").inputValue();
  await page.locator("#workoutDate").fill("");
  await page.locator("#saveWorkoutBtn").click();
  await expect(page.locator("#workoutDateError")).toBeVisible();
  await expect(page.locator("#workoutName")).toHaveValue("Fallback ride");
  await page.locator("#workoutDate").fill(date);
  await page.evaluate(() => localStorage.setItem("review-fail-write", "1"));
  await page.locator("#saveWorkoutBtn").click();
  await expect(page.locator("#workoutDraftStatus")).toContainText("could not be saved");
  expect(await page.evaluate(() => loadData(KEYS.workouts))).toHaveLength(0);
  const draftId = await page.evaluate(() => JSON.parse(localStorage.getItem("ft_workout_draft_v1")!).id);
  await page.getByRole("button", { name: "Back to Today" }).click();
  await expect(page.getByRole("button", { name: "Resume workout" })).toBeVisible();
  await page.reload();
  await returnToToday(page);
  await page.getByRole("button", { name: "Resume workout" }).click();
  await expect(page.locator("#workoutName")).toHaveValue("Fallback ride");
  await page.evaluate(() => localStorage.removeItem("review-fail-write"));
  await page.locator("#saveWorkoutBtn").click();
  await expect.poll(() => page.evaluate(() => loadData(KEYS.workouts))).toEqual([
    expect.objectContaining({ id: draftId, type: "cardio", date }),
  ]);
  expect(await page.evaluate(() => loadData(KEYS.cardios))).toEqual([
    expect.objectContaining({ workout_id: draftId }),
  ]);
  expect(await page.evaluate(() => loadData(KEYS.strengthSets))).toEqual([
    expect.objectContaining({ workout_id: draftId }),
  ]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workout_pending_v1"))).toBeNull();
});

test("Today shortcuts open their forms and discarding clears the unfinished draft", async ({ page }) => {
  await openFitOne(page);
  await page.getByRole("button", { name: "Log food", exact: true }).first().press("Enter");
  await expect(page.locator("#foodName")).toBeFocused();
  await returnToToday(page);
  await page.getByRole("button", { name: "Log weight", exact: true }).press("Enter");
  await expect(page.locator("#bodyWeight")).toBeFocused();
  await returnToToday(page);
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.locator("#workoutName").fill("Discard this workout");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.locator("#confirmCancel")).toBeFocused();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#workoutName")).toHaveValue("");
  await returnToToday(page);
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
});

test("legacy weight requires a unit choice and targets remain separate from actual sets", async ({ page }) => {
  await openFitOne(page);
  await page.evaluate(() => {
    saveData(KEYS.workouts, [{
      id: "legacy-weight",
      date: today(),
      exercises: [{ name: "Smith bench", sets: 3, weight: 110, reps: 8 }],
    }]);
  });
  const records = await page.evaluate(() => detectWorkoutPRs({
    id: "new-workout",
    exercises: [{ name: "Smith bench", sets: [{ weight: 120, reps: 8 }] }],
  }));
  expect(records).toContainEqual(expect.objectContaining({ type: "WEIGHT PR", value: 120 }));
  await page.getByRole("button", { name: "Start workout" }).click();
  await openWorkoutDetails(page);
  await page.locator('[data-action="addExerciseRow"]').click();
  await page.locator("#exname_1").fill("Smith bench");
  await page.locator("#exname_1").press("Tab");
  await expect(page.locator("#exprg_1")).toContainText("unit unrecorded");
  await page.getByRole("button", { name: "Use last", exact: true }).press("Enter");
  await expect(page.locator("#extargetwt_1")).toHaveValue("");
  await expect(page.locator("#confirmCancel")).toBeFocused();
  await page.getByRole("button", { name: "Use lbs", exact: true }).press("Enter");
  await expect(page.locator("#extargetwt_1")).toHaveValue("49.9");
  await expect(page.locator("#extargetreps_1")).toHaveValue("8");
  await expect(page.locator("#exreps_1")).toHaveValue("");
  await expect(page.locator("#exwt_1")).toHaveValue("");
});

declare function loadEntityRecords(): Promise<Array<{key: string; value: unknown[]}>>;
declare function writeEntityRecord(key: string, value: unknown[]): Promise<boolean>;
declare function refreshCommittedWorkouts(): Promise<void>;
declare function checkWorkoutForPRs(exercises: unknown[], date: string, exclude: string, unit: string): unknown[];

async function startNamedWorkout(page: Page, name: string) {
  await returnToToday(page);
  await page.getByRole("button", { name: "Start workout", exact: true }).press("Enter");
  await expect(page.locator("#workoutName")).toBeFocused();
  await page.locator("#workoutName").fill(name);
}

function todayWorkoutDelete(page: Page, id: string) {
  return page.locator(`#panel-today [data-delete-workout=${JSON.stringify(JSON.stringify(id))}]`);
}

async function expectDurableWorkouts(page: Page, names: string[]) {
  await expect.poll(() => page.evaluate(async () => {
    const row = (await loadEntityRecords()).find(item => item.key === KEYS.workouts);
    return (row?.value as Array<{ name: string }> | undefined)?.map(entry => entry.name).sort() || [];
  })).toEqual(names.slice().sort());
}

test("recovers a confirmed fallback save when IndexedDB returns, even after a failed migration", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("review-outage") === "1") {
      Object.defineProperty(window, "indexedDB", { value: undefined });
      return;
    }
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_cardios" && localStorage.getItem("review-abort") === "1") {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await openFitOne(page);
  await startNamedWorkout(page, "Original session");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expectDurableWorkouts(page, ["Original session"]);
  await page.evaluate(() => localStorage.setItem("review-outage", "1"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await startNamedWorkout(page, "Outage ride");
  await openWorkoutDetails(page);
  await page.locator("#workoutType").selectOption("cardio");
  await page.locator("#workoutDuration").fill("10");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toContain("Outage ride");
  await page.evaluate(() => {
    localStorage.removeItem("review-outage");
    localStorage.setItem("review-abort", "1");
  });
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expectDurableWorkouts(page, ["Original session"]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toContain("Outage ride");
  await page.evaluate(() => localStorage.removeItem("review-abort"));
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await page.evaluate(() => entityStoreReady);
    await expectDurableWorkouts(page, ["Original session", "Outage ride"]);
    const rows = await page.evaluate(() => loadData(KEYS.cardios));
    expect(rows).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toBeNull();
  }
});

test("confirming an old workout deletion preserves another tab's save and supports undo", async ({ page, context }) => {
  await openFitOne(page);
  await startNamedWorkout(page, "Old session");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expectDurableWorkouts(page, ["Old session"]);
  await page.locator("#pwDoneBtn").click();
  const mirror = await context.newPage();
  await openFitOne(mirror);
  await openMoreToday(mirror);
  await mirror.locator("#panel-today [data-delete-workout]").press("Enter");
  await expect(mirror.locator(".confirm-message")).toContainText("Old session");
  await startNamedWorkout(page, "New session");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expectDurableWorkouts(page, ["Old session", "New session"]);
  await mirror.locator("#confirmOk").press("Enter");
  await expectDurableWorkouts(mirror, ["New session"]);
  await mirror.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  await expectDurableWorkouts(mirror, ["Old session", "New session"]);
});

test("discard invalidates a workout save already waiting for the shared lock", async ({ page, context }) => {
  await openFitOne(page);
  await startNamedWorkout(page, "Discard while waiting");
  const mirror = await context.newPage();
  await openFitOne(mirror);
  await mirror.getByRole("button", { name: "Resume workout" }).press("Enter");
  await mirror.evaluate(() => new Promise<void>(acquired => {
    navigator.locks.request("fitone-workout-save", () => new Promise<void>(release => {
      Object.assign(window, { releaseReviewLock: release });
      acquired();
    }));
  }));
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).pending.some(lock => lock.name === "fitone-workout-save"))).toBe(true);
  await mirror.getByRole("button", { name: "Discard draft" }).press("Enter");
  await mirror.locator("#confirmOk").press("Enter");
  await expect(mirror.locator("#workoutName")).toHaveValue("");
  await mirror.evaluate(() => (window as unknown as { releaseReviewLock: () => void }).releaseReviewLock());
  await expect(page.locator(".toast")).toContainText("discarded before saving");
  await expectDurableWorkouts(page, []);
});

test("save-side PR checks convert known units and skip unrecorded units", async ({ page }) => {
  await openFitOne(page);
  const result = await page.evaluate(() => {
    const exercise = (name: string, weight: number) => ({ name, weight, reps: 8, sets: 3 });
    saveData(KEYS.workouts, [
      { id: "kg", weightUnit: "kg", exercises: [exercise("Smith bench", 60)] },
      { id: "legacy", exercises: [exercise("Smith bench", 400), exercise("Cable row", 10)] },
    ]);
    const lower = exercise("Smith bench", 110);
    const higher = exercise("Smith bench", 140);
    const unknown = exercise("Cable row", 30);
    const summary = (row: {name: string; weight: number; reps: number}) => detectWorkoutPRs({
      weightUnit: "lbs",
      exercises: [{ name: row.name, sets: [{ weight: row.weight, reps: row.reps }] }],
    });
    return {
      lower: checkWorkoutForPRs([lower], today(), "new", "lbs"),
      higher: checkWorkoutForPRs([higher], today(), "new", "lbs"),
      unknown: checkWorkoutForPRs([unknown], today(), "other", "lbs"),
      summaryLower: summary(lower),
      summaryUnknown: summary(unknown),
    };
  });
  expect(result.lower).toEqual([]);
  expect(result.higher).toContainEqual(expect.objectContaining({ type: "weight", value: 140, weightUnit: "lbs" }));
  expect(result.unknown).toEqual([]);
  expect(result.summaryLower).toEqual([]);
  expect(result.summaryUnknown).toEqual([]);
});

test("deleted history is removed when returning to a draft and rechecked before Use last", async ({ page, context }) => {
  await openFitOne(page);
  await page.evaluate(async () => {
    await writeEntityRecord(KEYS.workouts, [{ id: "history", name: "History", date: today(), type: "strength", weightUnit: "kg", exercises: [{ name: "Smith bench", weight: 55, reps: 9, sets: 2 }] }]);
    await refreshCommittedWorkouts();
  });
  await startNamedWorkout(page, "Draft");
  await openWorkoutDetails(page);
  await page.locator('[data-action="addExerciseRow"]').press("Enter");
  await page.locator("#exname_1").fill("Smith bench");
  await page.locator("#exname_1").press("Tab");
  await expect(page.locator("#exprg_1")).toContainText("55 kg × 9");
  const mirror = await context.newPage();
  await openFitOne(mirror);
  await openMoreToday(mirror);
  await todayWorkoutDelete(mirror, "history").press("Enter");
  await mirror.locator("#confirmOk").press("Enter");
  await expectDurableWorkouts(mirror, []);
  await page.getByRole("button", { name: "Use last", exact: true }).press("Enter");
  await expect(page.locator("#exprg_1")).toContainText("No comparable set history");
  await expect(page.locator("#extargetwt_1")).toHaveValue("");
  await page.getByRole("button", { name: "Back to Today" }).press("Enter");
  await page.getByRole("button", { name: "Resume workout" }).press("Enter");
  await expect(page.locator("#exprg_1")).toContainText("No comparable set history");
});

test("an aborted IndexedDB workout write leaves no linked rows and retry writes each once", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_cardios" && localStorage.getItem("review-abort") === "1") {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await openFitOne(page);
  await startNamedWorkout(page, "Atomic ride");
  await openWorkoutDetails(page);
  await page.locator("#workoutType").selectOption("cardio");
  await page.locator("#workoutDuration").fill("25");
  await page.locator('[data-action="addExerciseRow"]').press("Enter");
  await page.locator("#exname_1").fill("Warm-up");
  await page.evaluate(() => localStorage.setItem("review-abort", "1"));
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect(page.locator("#workoutDraftStatus")).toContainText("could not be saved");
  const counts = () => page.evaluate(async () => {
    const rows = await loadEntityRecords();
    return [KEYS.workouts, KEYS.strengthSets, KEYS.cardios].map(key => rows.find(row => row.key === key)?.value.length || 0);
  });
  expect(await counts()).toEqual([0, 0, 0]);
  await page.evaluate(() => localStorage.removeItem("review-abort"));
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect.poll(counts).toEqual([1, 1, 1]);
});

test("a failed fallback delete preserves the only copy through reload and IndexedDB recovery", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem("test-workout-outage") === "1") {
      Object.defineProperty(window, "indexedDB", { value: undefined });
    }
  });
  await openFitOne(page);
  await startNamedWorkout(page, "IndexedDB session");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expectDurableWorkouts(page, ["IndexedDB session"]);
  await page.evaluate(() => localStorage.setItem("test-workout-outage", "1"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await startNamedWorkout(page, "Only fallback copy");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toContain("Only fallback copy");
  await page.locator("#pwDoneBtn").click();
  await returnToToday(page);
  const id = await page.evaluate(() => loadData(KEYS.workouts)[0].id);
  await openMoreToday(page);
  await todayWorkoutDelete(page, id).press("Enter");
  // Fail the old implementation's second write and the fixed version's only write.
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "ft_storage_v2:ft_workouts" || key === "ft_storage_v2:ft_workout_changes_v1") throw new DOMException("Injected quota failure", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await page.locator("#confirmOk").click();
  await expect(page.getByText("Workout could not be deleted.", { exact: true })).toBeVisible();
  await expect(page.locator(".toast-undo")).toHaveCount(0);
  expect(await page.evaluate(() => [
    localStorage.getItem("ft_storage_v2:ft_workout_deletions_v1"),
    localStorage.getItem("ft_storage_v2:ft_workout_changes_v1"),
  ])).toEqual([null, null]);
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await openMoreToday(page);
  await expect(todayWorkoutDelete(page, id)).toBeVisible();
  // Also recover from the orphan deletion marker the previous build could leave.
  await page.evaluate(id => {
    localStorage.setItem("ft_storage_v2:ft_workout_deletions_v1", JSON.stringify([id]));
    localStorage.removeItem("test-workout-outage");
  }, id);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await page.evaluate(() => entityStoreReady);
    await expectDurableWorkouts(page, ["IndexedDB session", "Only fallback copy"]);
  }
});

test("fallback Delete and Undo survive write failures and interrupted reconciliation", async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    if (localStorage.getItem("test-workout-outage") === "1") {
      Object.defineProperty(window, "indexedDB", { value: undefined });
    }
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_workouts" && localStorage.getItem("test-abort-replay")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
    const write = Storage.prototype.setItem;
    const remove = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "ft_storage_v2:ft_workout_changes_v1" && this.getItem("test-fail-change")) {
        throw new DOMException("Injected quota failure", "QuotaExceededError");
      }
      write.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (key === this.getItem("test-stop-cleanup")) throw new Error("Interrupted reconciliation");
      remove.call(this, key);
    };
  });
  await openFitOne(page);
  await page.evaluate(() => localStorage.setItem("test-workout-outage", "1"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  for (const name of ["Delete then restore", "Unrelated fallback session"]) {
    await startNamedWorkout(page, name);
    await page.locator("#saveWorkoutBtn").press("Enter");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toContain(name);
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_workout_draft_v1"))).toBeNull();
    await page.locator("#pwDoneBtn").click();
  }
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await returnToToday(page);
  const id = await page.evaluate(() => loadData(KEYS.workouts)[0].id);
  const removeWorkout = async () => {
    await openMoreToday(page);
    await todayWorkoutDelete(page, id).press("Enter");
    await page.locator("#confirmOk").click();
    await expect(todayWorkoutDelete(page, id)).toHaveCount(0);
  };
  const undo = page.locator(".toast-undo").getByRole("button", { name: "Undo" });
  await page.evaluate(() => localStorage.setItem("test-fail-change", "1"));
  await openMoreToday(page);
  await todayWorkoutDelete(page, id).press("Enter");
  await page.locator("#confirmOk").click();
  await expect(page.getByText("Workout could not be deleted.", { exact: true })).toBeVisible();
  await expect(page.locator("#confirmOk")).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem("test-fail-change"));
  await removeWorkout();
  await page.evaluate(() => localStorage.setItem("test-fail-change", "1"));
  await undo.click();
  await expect(page.getByText("Workout could not be restored.", { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("test-fail-change"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expect(page.locator("#panel-today [data-delete-workout]")).toHaveCount(1);
  await expect(todayWorkoutDelete(page, id)).toHaveCount(0);
  // An aborted IndexedDB replay leaves the raw rows and committed deletion together.
  await page.evaluate(() => {
    localStorage.removeItem("test-workout-outage");
    localStorage.setItem("test-abort-replay", "1");
  });
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expectDurableWorkouts(page, []);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workout_changes_v1"))).toContain(id);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workouts"))).toContain(id);
  // Next restart commits the replay, then is interrupted before retiring the journal.
  await page.evaluate(() => {
    localStorage.removeItem("test-abort-replay");
    localStorage.setItem("test-stop-cleanup", "ft_storage_v2:ft_workout_changes_v1");
  });
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expectDurableWorkouts(page, ["Unrelated fallback session"]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workout_changes_v1"))).toContain(id);
  await page.evaluate(() => localStorage.removeItem("test-stop-cleanup"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expectDurableWorkouts(page, ["Unrelated fallback session"]);
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_workout_changes_v1"))).toBeNull();

  await page.evaluate(() => localStorage.setItem("test-workout-outage", "1"));
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await startNamedWorkout(page, "Successful fallback Undo");
  await page.locator("#saveWorkoutBtn").press("Enter");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_workout_draft_v1"))).toBeNull();
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await returnToToday(page);
  await openMoreToday(page);
  await page.locator("#panel-today [data-delete-workout]").press("Enter");
  await page.locator("#confirmOk").click();
  await expect(page.locator("#panel-today [data-delete-workout]")).toHaveCount(0);
  await undo.click();
  await expect(page.locator("#panel-today [data-delete-workout]")).toHaveCount(1);
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  await expect(page.locator("#panel-today [data-delete-workout]")).toHaveCount(1);
  await page.evaluate(() => {
    localStorage.removeItem("test-workout-outage");
    localStorage.setItem("test-stop-cleanup", "ft_storage_v2:ft_workout_changes_v1");
  });
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await page.evaluate(() => entityStoreReady);
    await expectDurableWorkouts(page, ["Unrelated fallback session", "Successful fallback Undo"]);
  }
});

test("workout history and activity feed keep typed detail, delete and undo targets", async ({ page }) => {
  await openFitOne(page);
  await page.evaluate(async () => {
    const date = today();
    const base = { date, type: "strength", exercises: [], timestamp: Date.now() };
    await writeEntityRecord(KEYS.workouts, [
      { ...base, id: "0", name: "String workout" },
      { ...base, id: 0, name: "Numeric workout" },
      { ...base, id: "other", name: "Unrelated workout" },
    ]);
  });
  await page.reload();
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
  await page.locator('[data-action="openActivityFeed"]').click();
  await page.locator("#activityFeedOverlay").getByRole("button", { name: /Numeric workout completed/ }).click();
  await expect(page.locator("#workoutDetailOverlay h2")).toHaveText("Numeric workout");
  await page.locator("#workoutDetailBack").click();
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await page.locator('[data-subtab="log-workout"]').click();
  const recent = (name: string) => page.locator("#recentWorkouts .list-item").filter({ hasText: name });
  for (const name of ["Numeric workout", "String workout"]) {
    await recent(name).locator(".list-item-title").click();
    await expect(page.locator("#workoutDetailOverlay h2")).toHaveText(name);
    await page.locator("#workoutDetailBack").click();
  }
  await recent("Numeric workout").locator("[data-delete-workout]").click();
  await expect(page.locator(".confirm-message")).toContainText("Numeric workout");
  await page.locator("#confirmOk").click();
  await expectDurableWorkouts(page, ["String workout", "Unrelated workout"]);
  await expect(page.locator("#confirmOk")).toHaveCount(0);
  await page.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  await expectDurableWorkouts(page, ["Numeric workout", "String workout", "Unrelated workout"]);
  await returnToToday(page);
  await openMoreToday(page);
  await todayWorkoutDelete(page, "0").click();
  await expect(page.locator(".confirm-message")).toContainText("String workout");
  await page.locator("#confirmOk").click();
  await expectDurableWorkouts(page, ["Numeric workout", "Unrelated workout"]);
  await page.reload();
  await page.evaluate(() => entityStoreReady);
  const ids = await page.evaluate(async () => (await loadEntityRecords())
    .find(item => item.key === KEYS.workouts)?.value.map((row: { id: string | number }) => row.id));
  expect(ids).toEqual(["other", 0]);
});
