import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 320, height: 568 } });

test("featured routine starts under CSP and opens a readable exercise picker", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.locator("#viewAllRoutines").press("Enter");
  const featured = page.locator("#featuredRoutineContainer");
  const expectedName = await featured.locator(".featured-routine-name").innerText();
  await featured.getByRole("button", { name: "Start featured routine" }).press("Enter");
  await expect(page.locator("#workoutName")).toHaveValue(expectedName);
  await page.getByRole("button", { name: "Add exercise", exact: true }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Exercise browser" })).toBeVisible();
  await page.locator("html").evaluate(html => { html.style.fontSize = "200%"; });
  const search = page.getByRole("textbox", { name: "Filter exercises" });
  await search.fill("Barbell Bench Press");
  await expect(search).toBeFocused();
  const picker = page.getByRole("dialog", { name: "Exercise browser" });
  await expect.poll(() => picker.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true);
  await picker.getByRole("button", { name: "Use", exact: true }).first().press("Enter");
  await expect(picker).toBeHidden();
  await expect(page.locator("#exerciseRows input[id^=exname_]").last()).toHaveValue(/Barbell Bench Press/i);
});
