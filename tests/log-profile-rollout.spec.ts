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
