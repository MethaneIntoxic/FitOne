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

test("picker contains focus, skips unavailable controls, and restores the opener", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.locator("#igniteSessionBtn").press("Enter");
  const add = page.getByRole("button", { name: "Add exercise", exact: true });
  const picker = page.getByRole("dialog", { name: "Exercise browser" });
  const search = picker.getByRole("textbox", { name: "Filter exercises" });
  const close = picker.getByRole("button", { name: "Close", exact: true });
  await add.press("Enter");
  await expect(search).toBeFocused();
  await expect(page.locator("#app")).toHaveAttribute("inert", "");
  await close.evaluate(button => { (button as HTMLButtonElement).disabled = true; });
  await picker.locator(".exercise-group-chip").first().evaluate(button => { (button as HTMLElement).hidden = true; });
  await search.press("Tab");
  await expect(picker.locator(".exercise-group-chip").nth(1)).toBeFocused();
  await search.press("Shift+Tab");
  await expect(picker.getByRole("button", { name: "Use", exact: true }).last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(add).toBeFocused();
  await expect(page.locator("#app")).not.toHaveAttribute("inert");

  await add.press("Enter");
  await search.fill("Barbell Bench Press");
  await picker.getByRole("button", { name: "Info", exact: true }).first().press("Enter");
  const guide = page.getByRole("dialog", { name: "Exercise Detail" });
  await expect(guide.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();

  await add.press("Enter");
  await close.press("Enter");
  await expect(add).toBeFocused();
  await expect(page.locator(".confirm-overlay")).toHaveCount(0);
});

test("routine fields stay labelled after typing in both themes", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.locator("#viewAllRoutines").press("Enter");
  await page.locator('[data-subtab=protocols-list]').press("Enter");
  await page.locator('[data-action=showProtocolModal]').press("Enter");
  const editor = page.getByRole("dialog", { name: "New Protocol" });
  await editor.getByRole("button", { name: "+ Add" }).press("Enter");
  for (const [label, value] of [["Routine Title", "Upper body"], ["Description", "Fixture"],
    ["Exercise", "Bench"], ["Sets", "3"], ["Reps", "8"], ["Weight", "42"], ["RPE", "7"]]) {
    const input = editor.getByLabel(label, { exact: true });
    await input.fill(value);
    await expect(input).toHaveValue(value);
    assertLabel(await input.evaluate(element => !!(element as HTMLInputElement).labels?.[0]?.getClientRects().length));
  }
  for (const theme of ["light", "dark"]) {
    const colors = await editor.getByLabel("Routine Title").evaluate((field, value) => {
      document.documentElement.dataset.theme = value;
      const styles = getComputedStyle(field);
      return [styles.color,styles.backgroundColor,getComputedStyle(field, "::placeholder").color];
    }, theme);
    expect(colors[0]).not.toBe(colors[1]);
    expect(colors[2]).not.toMatch(/rgba\([^)]*0\.19\)/);
  }
  await expect.poll(() => editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

function assertLabel(visible: boolean) {
  expect(visible).toBe(true);
}
