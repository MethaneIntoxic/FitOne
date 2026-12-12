import { expect, test } from "@playwright/test";

// Keep first-install worker navigation from interrupting keyboard assertions.
test.use({ viewport: { width: 320, height: 568 }, serviceWorkers: "block" });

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
  await expect(picker.locator("#exerciseFilterLabel")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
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

  await add.press("Enter");
  await search.fill("Barbell Bench Press");
  await picker.getByRole("button", { name: "Use", exact: true }).first().press("Enter");
  const row = page.locator("#exerciseRows > *").last();
  await row.locator(".exercise-row-more summary").press("Enter");
  const info = row.getByRole("button", { name: "Exercise info", exact: true });
  await info.press("Enter");
  const guideBack = guide.getByRole("button", { name: "Back" });
  await expect(guideBack).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(guide.getByRole("button", { name: "Start workout with this lift" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(guideBack).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(info).toBeFocused();
  await info.press("Enter");
  await guide.getByRole("button", { name: "Open deep dive metrics" }).press("Enter");
  const metrics = page.getByRole("dialog", { name: "Deep Dive Metric" });
  await expect(metrics.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(info).toBeFocused();
});

test("routine fields stay labelled after typing in both themes", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  const app = page.locator("#app");
  await expect(app).toHaveAttribute("data-app-ready", "1");
  for (const dark of [false, true]) {
    await page.evaluate(darkMode => {
      const settings = localStorage.getItem("ft_settings");
      localStorage.setItem("ft_settings", JSON.stringify({ ...JSON.parse(settings || "{}"), darkMode }));
    }, dark);
    await page.reload();
    await expect(app).toHaveAttribute("data-app-ready", "1");
    await expect(page.locator("html")).toHaveAttribute("data-theme", dark ? "" : "light");
    await page.locator("#viewAllRoutines").press("Enter");
    await page.locator('[data-subtab=protocols-list]').press("Enter");
    await page.locator('[data-action=showProtocolModal]').press("Enter");
    const editor = page.getByRole("dialog", { name: "New Protocol" });
    await expect(editor).toBeVisible();
    const ratios = await editor.evaluate(modal => {
      function luminance(channels: number[]) {
        return channels.map(channel => channel / 255)
          .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
          .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
      }
      return ["#protoName", "#protoDesc"].map(selector => {
        const field = modal.querySelector(selector)!;
        const placeholder = getComputedStyle(field, "::placeholder");
        const ink = placeholder.color.match(/[\d.]+/g)!.map(Number);
        const paper = getComputedStyle(field).backgroundColor.match(/[\d.]+/g)!.slice(0, 3).map(Number);
        const alpha = (ink[3] ?? 1) * Number(placeholder.opacity);
        const bg = luminance(paper);
        const fg = luminance(paper.map((channel, index) => ink[index] * alpha + channel * (1 - alpha)));
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      });
    });
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    await editor.getByRole("button", { name: "+ Add" }).press("Enter");
    for (const [label, value] of [["Routine Title", "Upper body"], ["Description", "Fixture"],
      ["Exercise", "Bench"], ["Sets", "3"], ["Reps", "8"], ["Weight", "42"], ["RPE", "7"]]) {
      const input = editor.getByLabel(label, { exact: true });
      await input.fill(value);
      await expect(input).toHaveValue(value);
      await expect.poll(() => input.evaluate(element =>
        !!(element as HTMLInputElement).labels?.[0]?.getClientRects().length)).toBe(true);
    }
    await expect.poll(() => editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});
