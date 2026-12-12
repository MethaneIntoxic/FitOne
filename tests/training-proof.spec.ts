import { expect, test, type Locator, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare function writeEntityRecord(key: string, rows: unknown[]): Promise<boolean>;
declare function loadData(key: string): unknown[];
declare function loadSettings(): Record<string, unknown>;
declare function updateSettings(settings: Record<string, unknown>): void;
declare function safeSetItem(key: string, value: string): boolean;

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
  await expect(page.locator("#workoutHeading")).toBeFocused();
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

test("Rest survives navigation and a failed Finish, then ends at the single durable Finish", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_workouts" && sessionStorage.getItem("abort-finish")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await seedTraining(page);
  await page.evaluate(() => {
    updateSettings({ ...loadSettings(), disableCooldownSuggestions: true });
  });
  await page.getByRole("button", { name: "Start planned workout" }).click();
  await page.locator("#exwt_1").fill("50");
  await page.locator("#exreps_1").fill("8");
  await page.getByRole("button", { name: "Done editing Smith bench" }).click();
  const timer = page.getByRole("region", { name: "Rest timer" });
  await expect(timer).toContainText("Smith bench");
  await page.getByRole("button", { name: "Back to Today" }).click();
  await expect(timer).toBeHidden();
  await page.getByRole("button", { name: "Resume workout" }).click();
  await expect(timer).toBeVisible();
  await expect(page.locator("#exwt_1")).toHaveValue("50");

  const finish = page.getByRole("button", { name: "Finish and save workout" });
  await page.evaluate(() => sessionStorage.setItem("abort-finish", "1"));
  await finish.click();
  await expect(page.locator("#workoutDraftStatus")).toContainText("could not be saved");
  await expect(timer).toBeVisible();
  await expect(page.locator("#exreps_1")).toHaveValue("8");
  const counts = () => page.evaluate(async () => {
    await entityStoreReady;
    return [loadData(KEYS.workouts).length, loadData(KEYS.strengthSets).length];
  });
  expect(await counts()).toEqual([1, 0]);
  await page.evaluate(() => sessionStorage.removeItem("abort-finish"));
  await finish.click();
  await expect.poll(counts).toEqual([2, 1]);
  await expect(timer).toBeHidden();
  await page.locator("#pwDoneBtn").click();
  if (await page.locator("#routineUseOnceBtn").isVisible()) await page.locator("#routineUseOnceBtn").click();
  await page.getByRole("button", { name: "Back to Today" }).click();
  await page.getByRole("button", { name: "Start planned workout" }).click();
  await expect(page.locator("#exwt_1")).toHaveValue("");
  await expect(timer).toBeHidden();
  expect(await counts()).toEqual([2, 1]);
});

test("Auto Lock contains keyboard and pointer actions and returns focus on dismissal", async ({ page }) => {
  await seedTraining(page);
  await page.evaluate(() => {
    updateSettings({ ...loadSettings(), autoLock: true });
  });
  await page.getByRole("button", { name: "Start planned workout" }).click();
  const rest = page.getByRole("button", { name: "Rest", exact: true });
  const back = page.locator('[data-action="workoutBack"]');
  const backBox = (await back.boundingBox())!;
  await rest.click();
  const timer = page.getByRole("dialog", { name: "Rest timer" });
  const skip = timer.getByRole("button", { name: "Skip rest" });
  const details = timer.locator("summary");
  await expect(timer).toHaveAttribute("aria-modal", "true");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(details).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(skip).toBeFocused();
  await back.evaluate(element => element.focus());
  await expect(skip).toBeFocused();
  await page.mouse.click(backBox.x + backBox.width / 2, backBox.y + backBox.height / 2);
  await expect(skip).toBeFocused();
  await expect(timer).toBeVisible();
  await expect(page.locator("#panel-log")).toHaveClass(/active/);
  await page.keyboard.press("Escape");
  await expect(timer).toBeHidden();
  await expect(rest).toBeFocused();

  await rest.click();
  await expect(timer.locator("time")).not.toHaveText("1:30");
  await skip.click();
  await expect(rest).toBeFocused();
  await page.evaluate(() => updateSettings({ ...loadSettings(), autoLock: true, defaultRestTime: 2 }));
  await rest.click();
  await expect(timer).toBeVisible();
  await expect(timer).toBeHidden();
  await expect(rest).toBeFocused();
  await back.click();
  await expect(page.getByRole("button", { name: "Resume workout" })).toBeVisible();
});

function contrastRatio(foreground: string, background: string) {
  const luminance = (rgb: string) => {
    const channels = rgb.match(/\d+/g)!.slice(0, 3).map(channel => Number(channel) / 255);
    const [r, g, b] = channels.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function textContrast(locator: Locator) {
  const { color, background } = await locator.evaluate(element => {
    const css = getComputedStyle(element);
    return { color: css.color, background: css.backgroundColor };
  });
  return contrastRatio(color, background);
}

test("keeps one visible identity cue and readable focal actions in both themes", async ({ page }) => {
  await seedTraining(page, false);
  const start = page.getByRole("button", { name: "Start planned workout" });
  const rest = page.getByRole("button", { name: "Rest", exact: true });
  const toolbar = page.locator(".training-session-bar");
  const timer = page.locator("#timerOverlay");
  const hasMark = (element: Element) => getComputedStyle(element, "::before").content !== "none";
  for (const [darkMode, accentColor] of [[false, "#8B5CF6"], [true, "#8B5CF6"], [true, "#205660"]] as const) {
    await page.evaluate(palette => safeSetItem(KEYS.settings, JSON.stringify({ ...loadSettings(), ...palette })), { darkMode, accentColor });
    await page.reload();
    await expect(start).toBeVisible();
    const defaultFill = darkMode ? "rgb(255, 120, 85)" : "rgb(187, 52, 34)";
    if (accentColor === "#8B5CF6") {
      await expect(start).toHaveCSS("background-color", defaultFill);
    } else {
      await expect(start).not.toHaveCSS("background-color", defaultFill);
    }
    expect(await textContrast(start)).toBeGreaterThanOrEqual(4.5);
    expect(await start.evaluate(hasMark)).toBe(true);
    expect(await page.locator("#igniteSessionBtn").evaluate(hasMark)).toBe(false);
  }
  await start.click();
  expect(await toolbar.evaluate(hasMark)).toBe(true);
  await rest.click();
  await expect(timer).toBeVisible();
  expect(await toolbar.evaluate(hasMark)).toBe(false);
  expect(await timer.evaluate(hasMark)).toBe(true);
  await page.getByRole("button", { name: "Skip rest" }).click();
  await expect(rest).toBeFocused();

  await page.getByRole("button", { name: "Back to Today" }).click();
  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  const currentWeek = page.getByRole("columnheader", { name: /^This week/ });
  expect(await textContrast(currentWeek)).toBeGreaterThanOrEqual(4.5);
  expect(await currentWeek.evaluate(hasMark)).toBe(true);
  await expect(page.locator("#weeklyStatsCurrentProtein")).toContainText("No food logged");
  await expect(page.locator("#weeklyStatsCurrentProtein .training-week-value")).toHaveCount(0);
});

test("keeps Finish outlined against the toolbar even with a matching accent", async ({ page }) => {
  await seedTraining(page, false);
  await page.getByRole("button", { name: "Start planned workout" }).click();
  const finish = page.getByRole("button", { name: "Finish and save workout" });
  const readEdge = () => finish.evaluate(button => {
    const css = getComputedStyle(button);
    return {
      fill: css.backgroundColor,
      edge: css.borderTopColor,
      focus: css.outlineColor,
      toolbar: getComputedStyle(button.closest(".training-session-bar")!).backgroundColor,
    };
  });
  for (const dark of [false, true]) {
    await page.evaluate(darkMode => {
      const root = document.documentElement;
      root.dataset.theme = darkMode ? "" : "light";
      root.style.removeProperty("--log-custom-accent");
      root.style.removeProperty("--log-custom-on-fill");
    }, dark);
    const normal = await readEdge();
    expect(normal.fill).not.toEqual(normal.toolbar);
    expect(contrastRatio(normal.edge, normal.toolbar)).toBeGreaterThanOrEqual(3);

    // Exercise exact equality even when the settings contrast adjustment would lighten the accent.
    await page.evaluate(toolbar => {
      document.documentElement.style.setProperty("--log-custom-accent", toolbar);
      document.documentElement.style.setProperty("--log-custom-on-fill", "#fff");
    }, normal.toolbar);
    await expect(finish).toHaveCSS("background-color", normal.toolbar);
    const custom = await readEdge();
    expect(contrastRatio(custom.edge, custom.toolbar)).toBeGreaterThanOrEqual(3);
    await finish.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(finish).toBeFocused();
    await expect(finish).toHaveCSS("outline-color", "rgb(255, 255, 255)");
    const focused = await readEdge();
    expect(contrastRatio(focused.focus, focused.toolbar)).toBeGreaterThanOrEqual(3);
  }
});
