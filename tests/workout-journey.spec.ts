import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function today(): string;
declare function localDateStr(date: Date): string;
declare function detectWorkoutPRs(workout: unknown): Array<{ type: string; value: number }>;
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

test("starts a planned workout, applies comparable targets, resumes offline and commits once", async ({ page, context }) => {
  await openFitOne(page);
  const dates = await page.evaluate(() => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const previous = new Date(yesterday);
    previous.setDate(previous.getDate() - 1);
    const scheduled = today();
    const protocol = { id: "smith", name: "Smith session", exercises: [{ name: "Smith bench", sets: 3 }] };
    saveData(KEYS.protocols, [protocol]);
    saveData(KEYS.dayPlans, [{ id: "plan-one", date: scheduled, protocolId: protocol.id }]);
    saveData(KEYS.workouts, [
      { id: "smith-history", date: localDateStr(previous), weightUnit: "lbs", exercises: [{ name: "Smith bench", sets: 3, weight: 110, reps: 8 }] },
      { id: "barbell-history", date: localDateStr(yesterday), weightUnit: "kg", exercises: [{ name: "Barbell bench", sets: 1, weight: 80, reps: 12 }] },
    ]);
    return { yesterday: localDateStr(yesterday), scheduled };
  });
  await page.reload();
  await expect(page.locator("#nextWorkoutContent")).toContainText("Smith session");
  await page.locator("#nextWorkoutContent").getByRole("button", { name: "Start", exact: true }).press("Enter");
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
  await page.locator("#workoutNotes").fill("Keep my notes");
  await page.locator('[data-action="addExerciseRow"]').click();
  await page.locator("#exname_2").fill("Accessory lift");
  await expect(page.locator("#workoutDraftStatus")).toContainText("Draft saved");

  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await expect(page.getByRole("button", { name: "Resume workout" })).toBeInViewport();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const mirror = await context.newPage();
  await openFitOne(mirror);
  await context.setOffline(true);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await page.getByRole("button", { name: "Resume workout" }).press("Enter");
  await expect(page.locator("#workoutName")).toBeFocused();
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
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start workout" })).toBeVisible();
  await expect(page.locator("#nextWorkoutContent")).toContainText("No workout scheduled");
});

test("keeps a date error and retries a partial local-storage save using the same records", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "ft_cardios" && this.getItem("review-fail-write") === "1") {
        throw new DOMException("Test quota exceeded", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
  });
  await openFitOne(page);
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.locator("#workoutName").fill("Fallback ride");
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
  await page.reload();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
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
  expect(await page.evaluate(() => localStorage.getItem("ft_workout_pending_v1"))).toBeNull();
});

test("Today shortcuts open their forms and discarding clears the unfinished draft", async ({ page }) => {
  await openFitOne(page);
  await page.getByRole("button", { name: "Log food", exact: true }).first().press("Enter");
  await expect(page.locator("#foodName")).toBeFocused();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Log weight", exact: true }).press("Enter");
  await expect(page.locator("#bodyWeight")).toBeFocused();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Start workout" }).click();
  await page.locator("#workoutName").fill("Discard this workout");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.locator("#confirmCancel")).toBeFocused();
  await page.locator("#confirmOk").click();
  await expect(page.locator("#workoutName")).toHaveValue("");
  await page.getByRole("tab", { name: "Today", exact: true }).click();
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
  await page.locator('[data-action="addExerciseRow"]').click();
  await page.locator("#exname_1").fill("Smith bench");
  await page.locator("#exname_1").press("Tab");
  await expect(page.locator("#exprg_1")).toContainText("unit unrecorded");
  await page.getByRole("button", { name: "Use last", exact: true }).press("Enter");
  await expect(page.locator("#extargetwt_1")).toHaveValue("");
  await page.getByRole("button", { name: "Use lbs", exact: true }).press("Enter");
  await expect(page.locator("#extargetwt_1")).toHaveValue("49.9");
  await expect(page.locator("#extargetreps_1")).toHaveValue("8");
  await expect(page.locator("#exreps_1")).toHaveValue("");
  await expect(page.locator("#exwt_1")).toHaveValue("");
});
