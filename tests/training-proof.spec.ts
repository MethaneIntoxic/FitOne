import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function writeEntityRecord(key: string, rows: unknown[]): Promise<boolean>;
declare function loadData(key: string): unknown[];

test.use({ viewport: { width: 390, height: 844 }, timezoneId: "Etc/UTC" });

async function seedTraining(page: Page, twoOccurrences = true) {
  await page.clock.setFixedTime(new Date("2026-03-18T12:00:00Z"));
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_done", "1");
    localStorage.setItem("ft_onboarding_complete", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(async two => {
    await entityStoreReady;
    await writeEntityRecord(KEYS.protocols, [{ id: "upper", name: "Upper body", exercises: [{ name: "Smith bench", sets: 3 }] }]);
    await writeEntityRecord(KEYS.dayPlans, [
      { id: "wednesday", date: "2026-03-18", protocolId: "upper" },
      ...(two ? [{ id: "friday", date: "2026-03-20", protocolId: "upper" }] : []),
    ]);
    await writeEntityRecord(KEYS.workouts, [
      { id: "previous", name: "Upper body", date: "2026-03-16", type: "strength", weightUnit: "kg",
        exercises: [{ name: "Smith bench", sets: 3, reps: 8, weight: 50 }] },
    ]);
  }, twoOccurrences);
  await page.reload();
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
}

test("runs the designed Today, draft, Rest, Finish and Stats journey", async ({ page }) => {
  await seedTraining(page);
  await page.getByRole("button", { name: "Start planned workout" }).press("Enter");
  await expect(page.locator("#workoutName")).toBeFocused();
  await expect(page.locator("#exprg_1")).toContainText("50 kg × 8");
  await page.getByRole("button", { name: "Use last", exact: true }).press("Enter");
  await expect(page.locator("#extargetwt_1")).toHaveValue("50");
  await expect(page.locator("#exwt_1")).toHaveValue("");
  await page.locator("#exwt_1").fill("50");
  await page.locator("#exwt_1").press("ArrowUp");
  await page.locator("#exwt_1").press("Enter");
  await expect(page.locator("#exreps_1")).toBeFocused();
  await page.locator("#exreps_1").fill("8");
  await page.locator("#exreps_1").press("Tab");
  await expect(page.locator("#exsets_1")).toBeFocused();
  await expect(page.getByRole("region", { name: "Rest timer" })).toBeHidden();
  const done = page.getByRole("button", { name: "Done editing Smith bench" });
  await done.press("Enter");
  const timer = page.getByRole("region", { name: "Rest timer" });
  await expect(timer).toBeVisible();
  await expect(timer.getByRole("button", { name: "Skip rest" })).toBeFocused();
  await timer.getByRole("button", { name: "Skip rest" }).press("Escape");
  await expect(done).toBeFocused();
  await page.getByRole("button", { name: "Back to Today" }).press("Enter");
  const resume = page.getByRole("button", { name: "Resume workout" });
  await expect(resume).toBeFocused();
  await expect(page.locator("#nextWorkoutContent")).toContainText("Mar 20");
  await expect(page.getByRole("button", { name: "Start planned workout" })).toHaveCount(1);
  await page.reload();
  await resume.click();
  await expect(page.locator("#exwt_1")).toHaveValue("52.5");
  await expect(page.locator("#workoutDate")).toHaveValue("2026-03-18");
  const manualRest = page.getByRole("button", { name: "Rest", exact: true });
  await manualRest.click();
  await timer.getByRole("button", { name: "Skip rest" }).click();
  await expect(manualRest).toBeFocused();
  await page.getByRole("button", { name: "Finish and save workout" }).click();
  await expect.poll(() => page.evaluate(async () => {
    await entityStoreReady;
    return [loadData(KEYS.workouts).length, loadData(KEYS.strengthSets).length];
  })).toEqual([2, 1]);
  await page.reload();
  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  await expect(page.locator("#weeklyStatsCurrentSessions")).toHaveText("2");
  await expect(page.locator("#chartTonnage")).toBeVisible();
});

test("keeps focused fields and the single Finish reachable at 320px and 200% text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await seedTraining(page, false);
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  await page.getByRole("button", { name: "Start planned workout" }).click();
  const weight = page.locator("#exwt_1");
  await weight.fill("52.5");
  await weight.press("Enter");
  const reps = page.locator("#exreps_1");
  await expect(reps).toBeFocused();
  await reps.scrollIntoViewIfNeeded();
  const hitTest = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2)) &&
      document.documentElement.scrollWidth <= innerWidth;
  };
  expect(await reps.evaluate(hitTest)).toBe(true);
  await reps.fill("8");
  await reps.press("Tab");
  await expect(page.locator("#exsets_1")).toBeFocused();
  await expect(page.getByRole("region", { name: "Rest timer" })).toBeHidden();
  await page.getByRole("button", { name: "Back to Today" }).click();
  await expect(page.getByRole("button", { name: "Resume workout" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start planned workout" })).toHaveCount(0);
  await page.getByRole("button", { name: "Resume workout" }).click();
  const finish = page.getByRole("button", { name: "Finish and save workout" });
  await expect(finish).toHaveCount(1);
  await finish.scrollIntoViewIfNeeded();
  expect(await finish.evaluate(hitTest)).toBe(true);
  await finish.click();
  await expect.poll(() => page.evaluate(() => loadData(KEYS.workouts).length)).toBe(2);
  await page.reload();
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  const comparison = page.getByRole("table", { name: "This week vs last week" });
  await expect(comparison.getByRole("rowheader", { name: "Average protein" })).toBeVisible();
  expect(await comparison.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});
