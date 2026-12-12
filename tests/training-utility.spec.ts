import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });
test("returns to Food after Workout, retains draft and picker search through guide", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.getByRole("tab", {name:"Log", exact:true}).press("Enter");
  await page.locator('[data-subtab="log-food"]').press("Enter");
  await page.locator('[data-subtab="log-workout"]').press("Enter");
  await page.locator("#workoutName").fill("Test training");
  await page.getByRole("button", {name:"Add exercise", exact:true}).press("Enter");
  const picker=page.getByRole("dialog", {name:"Exercise browser"});
  await picker.getByRole("textbox", {name:"Filter exercises"}).fill("Barbell Bench Press");
  await picker.getByRole("button", {name:"Info",exact:true}).first().press("Enter");
  await page.locator("#exerciseDetailBack").press("Enter");
  await expect(picker.getByRole("textbox",{name:"Filter exercises"})).toHaveValue("Barbell Bench Press");
  await picker.getByRole("button",{name:"Use",exact:true}).first().press("Enter");
  await page.locator("#exwt_1").fill("0");
  await page.locator("#exreps_1").fill("10");
  await page.getByRole("button",{name:"Back to Log"}).press("Enter");
  await expect(page.locator("#log-food")).toBeVisible();
  await page.locator('[data-subtab="log-workout"]').press("Enter");
  await expect(page.locator("#workoutName")).toHaveValue("Test training");
  await expect(page.locator("#exwt_1")).toHaveValue("0");
  await page.locator("#discardWorkoutBtn").press("Enter");
  await expect(page.locator("#confirmCancel")).toBeFocused();
  await page.locator("#confirmCancel").press("Shift+Tab");
  await expect(page.locator("#confirmOk")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#discardWorkoutBtn")).toBeFocused();
  await expect(page.locator("#workoutName")).toHaveValue("Test training");
});
