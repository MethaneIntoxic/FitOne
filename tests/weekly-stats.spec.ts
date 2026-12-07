import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function writeEntityRecord(key: string, value: unknown[]): Promise<boolean>;

test.use({
  viewport: { width: 320, height: 720 },
  timezoneId: "America/New_York",
  locale: "en-US",
  serviceWorkers: "block",
});

async function start(page: Page, time: string) {
  await page.clock.setFixedTime(new Date(time));
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
}

test("leads Stats with comparable weeks and leaves detailed date controls independent", async ({ page }) => {
  await start(page, "2025-01-02T17:00:00Z");
  await page.evaluate(async () => {
    const workout = { type: "strength", duration: 30, exercises: [], timestamp: Date.now() };
    await writeEntityRecord(KEYS.workouts, [
      { ...workout, id: 0, name: "Morning workout", date: "2024-12-30" },
      { ...workout, id: "0", name: "Evening workout", date: "2024-12-30" },
      { ...workout, id: "prior", name: "Prior workout", date: "2024-12-23" },
      { ...workout, id: "later", name: "Later last week", date: "2024-12-27" },
    ]);
    await writeEntityRecord(KEYS.cardios, [
      { id: "linked", workout_id: 0, date: "2024-12-30" },
      { id: "standalone", date: "2024-12-31" },
    ]);
    const food = { name: "Sample food", meal: "lunch", calories: 300, timestamp: Date.now() };
    await writeEntityRecord(KEYS.food, [
      { ...food, id: "a", date: "2024-12-30", protein: 25 },
      { ...food, id: "b", date: "2024-12-30", protein: 15 },
      { ...food, id: "c", date: "2025-01-01", protein: 20 },
      { ...food, id: "d", date: "2024-12-24", protein: 10 },
      { ...food, id: "e", date: "2024-12-27", protein: 300 },
    ]);
    await writeEntityRecord(KEYS.body, [
      { id: "aa", date: "2024-12-30", weight: 74, weightUnit: "kg" },
      { id: "bb", date: "2025-01-01", weight: 76 / 0.45359237, weightUnit: "lbs" },
      { id: "legacy", date: "2025-01-02", weight: 160 },
      { id: "cc", date: "2024-12-23", weight: 76, weightUnit: "kg" },
      { id: "dd", date: "2024-12-26", weight: 78, weightUnit: "kg" },
    ]);
  });
  // Open directly on Stats and check that restored records populate the card after hydration.
  await page.goto("/#analytics");
  await page.reload();
  const overview = page.getByRole("region", { name: "This week vs last week" });
  await expect(overview.getByRole("columnheader", { name: /This week/ })).toContainText("Dec 30, 2024 – Jan 2, 2025");
  await expect(overview.getByRole("columnheader", { name: /Last week/ })).toContainText("Dec 23, 2024 – Dec 26, 2024");
  await expect(overview.getByRole("row", { name: /Sessions completed/ }).getByRole("cell")).toHaveText(["3", "1"]);
  await expect(overview.locator("#weeklyStatsCurrentProtein")).toContainText("30 g");
  await expect(overview.locator("#weeklyStatsCurrentProtein")).toContainText("2 of 4 days logged");
  await expect(overview.locator("#weeklyStatsPreviousProtein")).toContainText("10 g");
  await expect(overview.locator("#weeklyStatsPreviousProtein")).toContainText("1 of 4 days logged");
  await expect(overview.locator("#weeklyStatsCurrentWeight")).toContainText("75.0 kg");
  await expect(overview.locator("#weeklyStatsPreviousWeight")).toContainText("77.0 kg");
  await expect(overview.locator("#weeklyStatsWeightTrend")).toHaveText("Average weight fell by 2.0 kg.");
  await expect(overview.locator("#weeklyStatsUnknownWeights")).toBeVisible();

  await expect(page.locator("#chartTonnage")).toBeVisible();
  await page.locator("#statsTimeRange").selectOption("6m");
  await expect(page.locator("#statsTimeRange")).toHaveValue("6m");
  await page.getByRole("button", { name: "Diet", exact: true }).click();
  await page.getByLabel("Analytics date range").selectOption("custom");
  await expect(page.locator("#analyticsCustomRangeRow")).toBeVisible();
  await expect(overview.locator("#weeklyStatsCurrentSessions")).toHaveText("3");

  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const fits = await overview.evaluate(element => {
    const r = element.getBoundingClientRect();
    const table = element.querySelector("table")!;
    return r.left >= 0 && r.right <= innerWidth && table.scrollWidth <= table.clientWidth;
  });
  expect(fits).toBe(true);
});

test("shows sparse states and compares only Sundays reached in a DST week", async ({ page }) => {
  await start(page, "2024-03-11T03:30:00Z"); // Sunday at 11:30 pm after the local clock change.
  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  const overview = page.getByRole("region", { name: "This week vs last week" });
  await expect(overview.locator("#weeklyStatsCurrentRange")).toHaveText("Mar 4 – Mar 10");
  await expect(overview.locator("#weeklyStatsPreviousRange")).toHaveText("Feb 26 – Mar 3");
  await expect(overview.getByRole("row", { name: /Sessions completed/ }).getByRole("cell")).toHaveText(["0", "0"]);
  await expect(overview.locator("#weeklyStatsCurrentProtein")).toContainText("No food logged");
  await expect(overview.locator("#weeklyStatsCurrentProtein")).toContainText("0 of 7 days logged");
  await expect(overview.locator("#weeklyStatsCurrentWeight")).toContainText("No comparable weights");
  await expect(overview.locator("#weeklyStatsWeightTrend")).toContainText("Not enough weight data");
});
