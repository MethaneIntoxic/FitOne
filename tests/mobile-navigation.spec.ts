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
    await expect(tab).toBeInViewport({ ratio: 1 });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }

  await page.locator("#igniteSessionBtn").press("Enter");
  const name = page.getByLabel("Workout Name", { exact: true });
  await expect(name).toBeFocused();
  await name.fill("Morning walk");
  await page.getByLabel("Duration (min)", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Save workout", exact: true }).click();
  await page.reload();
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.locator("#igniteSessionBtn").click();
  await expect(page.locator("#recentWorkouts")).toContainText("Morning walk");
});
