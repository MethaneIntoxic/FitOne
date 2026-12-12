import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

test("set up a log and save a workout on a phone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Set up my log" }).click();
  for (let step = 1; step < 5; step++) {
    await page.locator("#obNext").click();
  }
  await page.getByRole("button", { name: "Finish setup" }).click();

  for (const name of ["Log", "Stats", "Profile", "Today"]) {
    const tab = page.getByRole("tab", { name, exact: true });
    await expect(tab).toBeInViewport({ ratio: 0.99 });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }

  await page.locator("#igniteSessionBtn").press("Enter");
  const name = page.getByLabel("Workout Name", { exact: true });
  await expect(name).toBeFocused();
  await name.fill("Morning walk");
  await page.locator("#workoutDetails summary").click();
  await page.getByLabel("Duration (min)", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Finish and save workout", exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ft_workout_draft_v1"))).toBeNull();
  await page.reload();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.locator("#igniteSessionBtn").click();
  await expect(page.locator("#recentWorkouts")).toContainText("Morning walk");
});

test("keeps navigation usable without the icon font and preserves a food name with emoji", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await context.route("**/assets/material-symbols.woff", (route) => route.abort());
  await page.goto("/");

  for (const name of ["Log", "Stats", "Profile", "Today"]) {
    const tab = page.getByRole("tab", { name, exact: true });
    await expect(tab).toBeInViewport({ ratio: 0.99 });
    await expect(tab.locator("svg use")).toHaveAttribute("href", /(?:ui-icons\.svg#|^#fitone-icon-)/);
    await expect(tab).toHaveText(name);
    await tab.press("Enter");
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }
  await expect(page.locator("#igniteSessionBtn .material-symbols-outlined")).toBeHidden();

  await page.locator(".training-more summary").first().click();
  await page.getByRole("button", { name: "Quick add food" }).click();
  const foodName = "Breakfast 🥑";
  await page.locator("#quickFoodName").fill(foodName);
  await page.locator("#quickFoodCalories").fill("320");
  await page.locator('#quickFoodForm button[type="submit"]').click();
  await expect(page.locator("#todayFood")).toContainText(foodName);
  await page.reload();
  await expect(page.locator("#todayFood")).toContainText(foodName);

  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await page.locator('[data-subtab="log-food"]').click();
  await page.getByRole("button", { name: "Delete", exact: true }).first().click();
  await expect(page.locator(".confirm-title")).toHaveText("Delete Food Entry");
  await expect(page.locator(".confirm-message")).toContainText(foodName);
  await expect(page.locator("#confirmCancel")).toBeFocused();
  await page.locator("#confirmCancel").press("Enter");
  await expect(page.locator("#log-food .list-item-title")).toContainText(foodName);
});
