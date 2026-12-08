import { expect, test, type Locator } from "@playwright/test";

declare const entityStoreReady: Promise<void>;

test.use({ viewport: { width: 320, height: 568 }, serviceWorkers: "block" });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
  await page.addStyleTag({ content: "html { font-size: 200% !important }" });
});

async function expectReachable(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  expect(await target.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2)) &&
      document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
}

test("manual and repeated logging keep their own input and date at 200% text", async ({ page }) => {
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await expect(page.locator(".training-log-title")).toBeVisible();
  await expect(page.locator("#repeatFoodCard .rollout-band")).toHaveCSS("color", "rgb(244, 240, 232)");
  await page.getByRole("button", { name: "Enter food", exact: true }).press("Enter");
  const name = page.getByLabel("Food Name", { exact: true });
  await expect(name).toBeFocused();
  await expectReachable(name);
  await name.fill("Travel meal");
  await page.locator("#foodCalories").fill("240");
  await page.locator('[data-log-yesterday="foodDate"]').click();
  const chosen = await page.locator("#foodDate").inputValue();
  const save = page.locator("#foodSubmitBtn");
  await expectReachable(save);
  await save.click();
  await expect(page.locator("#recentFood")).toContainText("Travel meal");
  await page.locator("#repeatFoodList .repeat-food-choice").filter({ hasText: "Travel meal" }).click();
  const dialog = page.locator("#repeatFoodDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Log date")).toHaveValue(chosen);
  await expectReachable(dialog.getByRole("button", { name: "Log food", exact: true }));
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("Profile puts a single backup action and data route beside the existing shortcuts", async ({ page }) => {
  await page.getByRole("tab", { name: "Profile", exact: true }).press("Enter");
  await expect(page.locator(".training-profile-title")).toBeVisible();
  await expect(page.locator("#fabBtn")).toBeHidden();
  const backup = page.locator("#privacySafetyCard #runBackupNowBtn");
  await expect(page.locator("#runBackupNowBtn")).toHaveCount(1);
  await expectReachable(backup);
  await expect(page.locator("#backupLocalStatus")).toContainText("Saved in this browser");
  await expect(page.locator("#backupDownloadStatus")).toContainText("Last backup download request");
  await page.locator(".profile-quick-actions summary").press("Enter");
  await page.getByRole("button", { name: "Quick add food", exact: true }).click();
  await expect(page.locator("#quickFoodName")).toBeFocused();
  await page.getByRole("button", { name: "Close quick add" }).click();
  await page.getByRole("button", { name: "Import, export and restore" }).press("Enter");
  await expect(page.locator("#panel-data")).toBeVisible();
  await expect(page.getByLabel("Dataset")).toBeVisible();
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(backup).toBeVisible();
  await expect(page.locator("#runBackupNowBtn")).toHaveCount(1);
});

test("Today shortcuts expose the focused field between the header and tabs at 200% text", async ({ page }) => {
  const today = page.getByRole("tab", { name: "Today", exact: true });
  await expect(page.locator("html")).toHaveCSS("font-size", "32px");
  for (const [shortcut, fieldId, dateId] of [
    ["Log food", "foodName", "foodDate"],
    ["Log weight", "bodyWeight", "bodyDate"],
  ]) {
    const action = page.getByRole("button", { name: shortcut, exact: true });
    const field = page.locator("#" + fieldId);
    const date = page.locator("#" + dateId);
    await action.press("Enter");
    await page.locator('[data-log-yesterday="' + dateId + '"]').click();
    const chosen = await date.inputValue();
    await today.press("Enter");
    await action.press("Enter");
    await expect(field).toBeFocused();
    await expect(date).toHaveValue(chosen);
    // Do not scroll the field in this assertion. The shortcut itself must make it reachable.
    await expect.poll(() => field.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const header = document.querySelector(".app > .header")!.getBoundingClientRect();
      const tabs = document.querySelector(".tab-bar")!.getBoundingClientRect();
      return rect.top >= header.bottom && rect.bottom <= tabs.top &&
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
    })).toBe(true);
    await today.press("Enter");
  }
});

declare function loadSettings(): Record<string, unknown>;
declare function applyThemeAndAccent(settings: Record<string, unknown>): void;

test("Save This Meal has a keyboard-only ring that contrasts with the ink band", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addStyleTag({ content: "html { font-size: 100% !important }" });
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  const save = page.getByRole("button", { name: "Save This Meal", exact: true });
  const band = page.locator(".repeat-food-heading");
  for (const [darkMode, accentColor, background] of [
    [false, "#8B5CF6", "rgb(33, 31, 27)"],
    [false, "#211F1B", "rgb(33, 31, 27)"],
    [true, "#8B5CF6", "rgb(59, 48, 43)"],
  ] as const) {
    await page.evaluate(palette => applyThemeAndAccent({ ...loadSettings(), ...palette }), { darkMode, accentColor });
    await expect(band).toHaveCSS("background-color", background);
    await save.evaluate(button => (button as HTMLElement).blur());
    await save.click();
    await expect(save).toHaveCSS("outline-style", "none");
    await page.locator("#repeatFoodSource").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(save).toBeFocused();
    await expect(save).toHaveCSS("outline-style", "solid");
    await expect(save).toHaveCSS("outline-color", "rgb(255, 255, 255)");
    const channels = background.match(/\d+/g)!.map(channel => Number(channel) / 255)
      .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(3);
  }
});
