import { expect, test, type Page } from "@playwright/test";

declare const KEYS: Record<string, string>;
declare const entityStoreReady: Promise<void>;
declare let settings: Record<string, unknown>;
declare function updateSettings(settings: Record<string, unknown>): void;
declare function loadData(key: string): Array<Record<string, unknown>>;
declare function loadEntityRecords(): Promise<Array<{ key: string; value: Array<Record<string, unknown>> }>>;
declare function writeEntityRecord(key: string, value: unknown[]): Promise<boolean>;
declare function applySyncPayload(payload: unknown, mode: string): Promise<unknown>;
declare function changeLogEntries(key: string, update: (rows: unknown[]) => unknown[], options: { replace: boolean }): Promise<void>;
declare function today(): string;
declare let grantXP: (amount: number, reason: string) => unknown;
declare let emitWebhookEvent: (type: string) => unknown;
declare global { interface Window { reviewCallbacks: unknown[][] } }
declare function localDateStr(date: Date): string;

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function ready(page: Page) {
  await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "1");
  await page.evaluate(() => entityStoreReady);
}

async function dates(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("ft_onboarding_complete", "1");
    localStorage.setItem("ft_onboarding_done", "1");
  });
  await page.goto("/");
  await ready(page);
  return page.evaluate(() => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return { current: today(), yesterday: localDateStr(yesterday) };
  });
}

async function foodPanel(page: Page) {
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await page.locator('[data-subtab="log-food"]').click();
}

async function seedRepeats(page: Page) {
  await page.evaluate(async () => {
    const oats = { id: "fav-oats", name: "Oats", meal: "breakfast", serving: "60 g",
      calories: 228, protein: 7, carbs: 40, fat: 4, fiber: 6, sugar: 1, sodium: 12 };
    await writeEntityRecord(KEYS.favorites, [oats]);
    await writeEntityRecord(KEYS.mealTemplates, [{ id: "lunch", name: "Packed lunch", meal: "lunch", items: [
      { name: "Rice", calories: 150, protein: 4.5, carbs: 32, fat: 0, fiber: 0.7, sugar: 0, sodium: 25 },
      { name: "Beans", calories: 100, protein: 7, carbs: 14, fat: 1, fiber: 5, sugar: 2, sodium: 80 },
    ] }]);
  });
  await page.reload();
  await ready(page);
}

function stored(page: Page, key: "food" | "body") {
  return page.evaluate(async key => (await loadEntityRecords()).find(row => row.key === KEYS[key])?.value || [], key);
}

test("repeat foods preview half portions, cancel safely and use yesterday without replacing an edit", async ({ page }) => {
  const { current, yesterday } = await dates(page);
  await seedRepeats(page);
  await foodPanel(page);
  await page.locator("#foodName").fill("Unfinished entry");
  await page.locator("#foodDate").fill("");
  await page.locator("#foodSubmitBtn").click();
  await expect(page.locator("#foodDateError")).toBeVisible();
  await expect(page.locator("#foodName")).toHaveValue("Unfinished entry");
  await page.locator('[data-log-yesterday="foodDate"]').click();
  await expect(page.locator("#foodDate")).toHaveValue(yesterday);
  const sources = page.getByLabel("Choose from");
  await sources.selectOption("favorites");
  const oats = page.getByRole("button", { name: /Oats 60 g/ });
  await oats.focus();
  await oats.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Oats" });
  await expect(dialog.getByLabel("Portions")).toBeFocused();
  await dialog.getByLabel("Portions").fill("0.5");
  await expect(dialog.locator("#repeatFoodNutrition")).toHaveText("114 kcal · 3.5 g protein · 20 g carbs · 2 g fat · 3 g fibre · 0.5 g sugar · 6 mg sodium");
  await expect(dialog.getByLabel("Log date")).toHaveValue(yesterday);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(oats).toBeFocused();
  await expect(page.locator("#foodName")).toHaveValue("Unfinished entry");
  expect(await stored(page, "food")).toEqual([]);

  await oats.press("Enter");
  await dialog.getByLabel("Portions").fill("0.5");
  await page.setViewportSize({ width: 320, height: 620 });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const confirm = dialog.getByRole("button", { name: "Log food", exact: true });
  await confirm.scrollIntoViewIfNeeded();
  expect(await confirm.evaluate(button => {
    const r = button.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.height >= 44 &&
      button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
  await confirm.press("Enter");
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await expect(dialog).toBeHidden();
  await expect(page.locator("#foodName")).toHaveValue("Unfinished entry");
  await expect(page.locator("#foodDate")).toHaveValue(yesterday);
  const [first] = await stored(page, "food");
  expect(first).toMatchObject({ date: yesterday, calories: 114, protein: 3.5, fiber: 3, sugar: 0.5, sodium: 6, serving: "60 g × 0.5" });
  await page.reload();
  await ready(page);
  await foodPanel(page);
  await expect(page.getByRole("button", { name: /Oats 60 g × 0.5/ })).toBeVisible();
  await page.locator("#recentFood [data-edit-food]").click();
  await expect(page.locator("#foodDate")).toHaveValue(yesterday);
  await page.locator("#foodDate").fill(current);
  await expect(page.locator("#foodProtein")).toHaveValue("3.5");
  await page.getByRole("button", { name: "Update Food" }).click();
  await expect.poll(() => stored(page, "food")).toEqual([expect.objectContaining({ id: first.id, date: current, protein: 3.5 })]);
});

test("saved meal retries an aborted batch and concurrent confirms keep all rows exactly once", async ({ page, context }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = original.call(this, record, ...args);
      if (record.key === "ft_food" && sessionStorage.getItem("abort-meal")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  const { yesterday } = await dates(page);
  await seedRepeats(page);
  const sibling = await context.newPage();
  await sibling.goto("/");
  await ready(sibling);
  const preview = async (target: Page) => {
    await foodPanel(target);
    await target.getByLabel("Choose from").selectOption("meals");
    await target.getByRole("button", { name: /Packed lunch/ }).click();
    const dialog = target.getByRole("dialog", { name: "Packed lunch" });
    await dialog.getByLabel("Portions").fill("2");
    await dialog.getByLabel("Log date").fill(yesterday);
    await expect(dialog.getByLabel("Meal", { exact: true })).toHaveValue("lunch");
    await expect(dialog.locator("#repeatFoodNutrition")).toContainText("500 kcal · 23 g protein");
    return dialog;
  };
  const dialog = await preview(page);
  await page.evaluate(() => sessionStorage.setItem("abort-meal", "1"));
  await dialog.getByRole("button", { name: "Log meal" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not save");
  expect(await stored(page, "food")).toEqual([]);
  await expect(dialog.getByLabel("Portions")).toHaveValue("2");
  const other = await preview(sibling);
  await page.evaluate(() => sessionStorage.removeItem("abort-meal"));
  await Promise.all([page, sibling].map(target => target.locator("#repeatFoodForm").evaluate(form => {
    (form as HTMLFormElement).requestSubmit();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  })));
  await expect(dialog).toBeHidden();
  await expect(other).toBeHidden();
  const rows = await stored(page, "food");
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map(row => row.id)).size).toBe(4);
  expect(rows.filter(row => row.name === "Beans")).toEqual(Array(2).fill(expect.objectContaining({
    date: yesterday, meal: "lunch", calories: 200, protein: 14, fiber: 10, sugar: 4, sodium: 160,
  })));
});

test("local fallback meal batch survives quota rejection and migrates once on database return", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("no-db")) Object.defineProperty(window, "indexedDB", { value: undefined });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_food" && sessionStorage.getItem("abort-replay")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "ft_storage_v2:ft_food_log_changes_v1" && sessionStorage.getItem("quota")) {
        throw new DOMException("Injected failure", "QuotaExceededError");
      }
      setItem.call(this, key, value);
    };
  });
  const { yesterday } = await dates(page);
  await seedRepeats(page);
  await page.evaluate(async date => {
    await writeEntityRecord(KEYS.food, [{ id: "unrelated", name: "Unrelated", date, calories: 20 }]);
  }, yesterday);
  // The meal templates were already migrated to IndexedDB. Provide an existing
  // cached template to exercise the documented local-only startup path.
  await page.evaluate(() => {
    localStorage.setItem("ft_storage_v2:" + KEYS.mealTemplates, JSON.stringify(loadData(KEYS.mealTemplates)));
    sessionStorage.setItem("no-db", "1");
    sessionStorage.setItem("quota", "1");
  });
  await page.reload();
  await ready(page);
  await foodPanel(page);
  await page.getByLabel("Choose from").selectOption("meals");
  await page.getByRole("button", { name: /Packed lunch/ }).click();
  const dialog = page.getByRole("dialog", { name: "Packed lunch" });
  await dialog.getByLabel("Log date").fill(yesterday);
  await dialog.getByRole("button", { name: "Log meal" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could not save");
  expect(await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_food_log_changes_v1"))).toBeNull();
  await page.evaluate(() => sessionStorage.removeItem("quota"));
  await dialog.getByRole("button", { name: "Log meal" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => loadData(KEYS.food).length)).toBe(2);
  const journal = await page.evaluate(() => localStorage.getItem("ft_storage_v2:ft_food_log_changes_v1"));
  await page.evaluate(() => {
    sessionStorage.removeItem("no-db");
    sessionStorage.setItem("abort-replay", "1");
  });
  await page.reload();
  await ready(page);
  expect(await stored(page, "food")).toEqual([expect.objectContaining({ id: "unrelated" })]);
  expect(await page.evaluate(() => ({
    journal: localStorage.getItem("ft_storage_v2:ft_food_log_changes_v1"),
    count: loadData(KEYS.food).length,
  }))).toEqual({ journal, count: 3 });
  await page.evaluate(() => sessionStorage.removeItem("abort-replay"));
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await ready(page);
    expect(await stored(page, "food")).toEqual([
      expect.objectContaining({ id: "unrelated", date: yesterday }),
      expect.objectContaining({ name: "Rice", date: yesterday }),
      expect.objectContaining({ name: "Beans", date: yesterday }),
    ]);
  }
});

test("Body and Today quick logs retain chosen dates and entry units on a narrow screen", async ({ page }) => {
  const { current, yesterday } = await dates(page);
  await page.setViewportSize({ width: 320, height: 620 });
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await page.locator('[data-subtab="log-body"]').click();
  await page.locator("#bodyWeight").fill("72.5");
  await page.locator("#bodyMoreMeasurements summary").click();
  await page.locator("#bodyNotes").fill("Late entry");
  await page.locator('[data-log-yesterday="bodyDate"]').click();
  await expect(page.locator("#bodyWeight")).toHaveValue("72.5");
  await page.locator("#bodySubmitBtn").press("Enter");
  await expect.poll(() => stored(page, "body")).toEqual([expect.objectContaining({ date: yesterday, weight: 72.5, weightUnit: "kg", notes: "Late entry" })]);
  await expect(page.locator("#bodyDate")).toHaveValue(yesterday);

  await page.evaluate(() => updateSettings({ ...settings, weightUnit: "lbs" }));
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.locator("#panel-today .training-more summary").click();
  await page.getByRole("button", { name: "Quick add bodyweight" }).click();
  await expect(page.getByLabel("Weight (lbs)", { exact: true })).toBeVisible();
  await expect(page.locator("#quickBodyDate")).toHaveValue(yesterday);
  await page.locator("#quickBodyWeight").fill("160.2");
  await page.locator("#quickBodyDate").fill(current);
  await page.locator("#quickBodyForm button[type=submit]").press("Enter");
  await expect(page.locator("#quickBodyOverlay")).toBeHidden();
  await page.getByRole("button", { name: "Quick add food" }).click();
  await page.locator("#quickFoodName").fill("Evening snack");
  await page.locator("#quickFoodCalories").fill("100");
  await page.locator("#quickFoodYesterday").click();
  await page.locator("#quickFoodForm button[type=submit]").press("Enter");
  await expect(page.locator("#quickFoodOverlay")).toBeHidden();
  await page.reload();
  await ready(page);
  expect(await stored(page, "body")).toEqual([
    expect.objectContaining({ date: yesterday, weight: 72.5, weightUnit: "kg" }),
    expect.objectContaining({ date: current, weight: 160.2, weightUnit: "lbs" }),
  ]);
  expect(await stored(page, "food")).toEqual([expect.objectContaining({ date: yesterday, name: "Evening snack" })]);
});

test("peer sync keeps numeric and string IDs distinct and both foods selectable after reload", async ({ page }) => {
  const { yesterday } = await dates(page);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(async date => {
    await applySyncPayload({
      version: 2, entities: { food: [
        { id: 101, name: "Numeric lentils", date, meal: "lunch", calories: 131, timestamp: 1 },
        { id: "101", name: "String lentils", date, meal: "lunch", calories: 202, timestamp: 2 },
      ] },
    }, "merge");
  }, yesterday);
  await page.reload();
  await ready(page);
  await foodPanel(page);
  for (const [name, calories] of [["Numeric lentils", 131], ["String lentils", 202]] as const) {
    await page.getByRole("button", { name: new RegExp("^" + name) }).click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.locator("#repeatFoodNutrition")).toContainText(calories + " kcal");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  }
  await page.locator("#recentFood .list-item").filter({ hasText: "Numeric lentils" })
    .getByRole("button", { name: "Log again" }).click();
  await expect(page.getByRole("dialog", { name: "Numeric lentils" })).toBeVisible();
  expect((await stored(page, "food")).map(row => row.id)).toEqual([101, "101"]);
  expect(errors).toEqual([]);
});

test("peer edits and Replace supersede earlier fallback writes through abort and recovery", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("no-db")) Object.defineProperty(window, "indexedDB", { value: undefined });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_food" && sessionStorage.getItem("abort-replay")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  const { yesterday } = await dates(page);
  await page.evaluate(async date => {
    await writeEntityRecord(KEYS.food, [{ id: "db-food", name: "Existing IndexedDB food", date }]);
    await writeEntityRecord(KEYS.body, [{ id: "db-body", weight: 72, date }]);
    sessionStorage.setItem("no-db", "1");
  }, yesterday);
  await page.reload();
  await ready(page);
  const logFood = async (name: string) => {
    await foodPanel(page);
    await page.locator("#foodName").fill(name);
    await page.locator("#foodCalories").fill("100");
    await page.locator("#foodDate").fill(yesterday);
    await page.locator("#foodSubmitBtn").click();
    await expect(page.locator("#foodName")).toHaveValue("");
  };
  await logFood("Fallback food");
  await logFood("Unrelated fallback food");
  const editedId = await page.evaluate(async () => {
    const row = loadData(KEYS.food).find(row => row.name === "Fallback food")!;
    await applySyncPayload({
      version: 2, entities: { food: [{ ...row, calories: 180, timestamp: Number(row.timestamp) + 10_000 }] },
    }, "merge");
    return row.id;
  });
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => loadData(KEYS.food).map(row => row.calories))).toEqual([180, 100]);
  await page.evaluate(() => sessionStorage.removeItem("no-db"));
  await page.reload();
  await ready(page);
  expect(await stored(page, "food")).toEqual([
    expect.objectContaining({ id: "db-food" }),
    expect.objectContaining({ id: editedId, calories: 180 }),
    expect.objectContaining({ name: "Unrelated fallback food" }),
  ]);

  await page.evaluate(() => sessionStorage.setItem("no-db", "1"));
  await page.reload();
  await ready(page);
  await logFood("Fallback food to replace");
  await page.evaluate(async date => {
    // Exercise the underlying log journal. Data Studio now requires a complete
    // IndexedDB view for Replace before it can promise a recoverable snapshot.
    await changeLogEntries(KEYS.food, () => [{ id: "replace", name: "Replacement", date, calories: 215 }], { replace: true });
  }, yesterday);
  await logFood("Appended after Replace");
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => loadData(KEYS.food).map(row => row.name))).toEqual(["Replacement", "Appended after Replace"]);
  await page.evaluate(() => {
    sessionStorage.removeItem("no-db");
    sessionStorage.setItem("abort-replay", "1");
  });
  await page.reload();
  await ready(page);
  expect((await stored(page, "food")).map(row => row.name)).toContain("Existing IndexedDB food");
  expect(await page.evaluate(() => loadData(KEYS.food).map(row => row.name))).toEqual(["Replacement", "Appended after Replace"]);
  await page.evaluate(() => sessionStorage.removeItem("abort-replay"));
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await ready(page);
    expect((await stored(page, "food")).map(row => row.name)).toEqual(["Replacement", "Appended after Replace"]);
    expect((await stored(page, "body")).map(row => row.id)).toEqual(["db-body"]);
  }
});

test("repeat save emits the legacy callbacks once after durability and skips failures and meal XP", async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (record, ...args) {
      const request = put.call(this, record, ...args);
      if (record.key === "ft_food" && sessionStorage.getItem("abort-repeat")) {
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  });
  await dates(page);
  await seedRepeats(page);
  await page.evaluate(() => {
    window.reviewCallbacks = [];
    grantXP = (amount, reason) => {
      if (["quickaddfavorite", "duplicatefood", "applymealtemplate", "repeatfood"].includes(reason)) {
        window.reviewCallbacks.push(["xp", amount, reason]);
      }
    };
    emitWebhookEvent = type => {
      if (type === "food_logged") window.reviewCallbacks.push(["webhook", type]);
    };
  });
  const callbacks = () => page.evaluate(() => window.reviewCallbacks);
  await foodPanel(page);
  await page.getByLabel("Choose from").selectOption("favorites");
  await page.getByRole("button", { name: /^Oats / }).click();
  await page.evaluate(() => sessionStorage.setItem("abort-repeat", "1"));
  await page.getByRole("dialog").getByRole("button", { name: "Log food", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Could not save");
  expect(await callbacks()).toEqual([]);
  expect(await stored(page, "food")).toEqual([]);
  await page.evaluate(() => sessionStorage.removeItem("abort-repeat"));
  const confirm = async () => {
    await page.locator("#repeatFoodForm").evaluate(form => {
      (form as HTMLFormElement).requestSubmit();
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await expect(page.getByRole("dialog")).toBeHidden();
  };
  await confirm();
  await page.locator("#recentFood").getByRole("button", { name: "Log again" }).click();
  await confirm();
  await page.getByLabel("Choose from").selectOption("meals");
  await page.getByRole("button", { name: /Packed lunch/ }).click();
  await confirm();
  expect(await callbacks()).toEqual([
    ["webhook", "food_logged"], ["xp", 8, "quickaddfavorite"],
    ["webhook", "food_logged"], ["xp", 8, "duplicatefood"],
  ]);
  expect(await stored(page, "food")).toHaveLength(4);
});

test("food history edits, repeats, deletes and undoes the exact typed ID", async ({ page }) => {
  const { current, yesterday } = await dates(page);
  await page.evaluate(async date => {
    await applySyncPayload({ entities: { food: [
      { id: 0, name: "Numeric rye", date, calories: 80, timestamp: 1, meal: "breakfast" },
      { id: "0", name: "String oats", date, calories: 140, timestamp: 2, meal: "breakfast" },
      { id: "keep", name: "Unrelated fruit", date, calories: 35, timestamp: 3, meal: "breakfast" },
    ] } }, "merge");
  }, current);
  await page.reload();
  await ready(page);
  await foodPanel(page);
  const recent = (name: string) => page.locator("#recentFood .list-item").filter({ hasText: name });
  const verify = (rows: unknown[]) => expect.poll(() => stored(page, "food")).toEqual(expect.arrayContaining(rows));
  for (const [id, name, calories] of [[0, "Numeric rye", 81], ["0", "String oats", 141]] as const) {
    await recent(name).getByRole("button", { name: "Log again" }).click();
    const repeat = page.getByRole("dialog", { name });
    await expect(repeat).toBeVisible();
    await repeat.getByRole("button", { name: "Cancel" }).click();
    await recent(name).getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.locator("#foodName")).toHaveValue(name);
    await page.locator("#foodCalories").fill(String(calories));
    await page.locator("#foodDate").fill(yesterday);
    await page.getByRole("button", { name: "Update Food" }).click();
    await verify([expect.objectContaining({ id, name, date: yesterday, calories })]);
  }
  await page.reload();
  await ready(page);
  await foodPanel(page);
  await verify([
    expect.objectContaining({ id: 0, name: "Numeric rye", calories: 81 }),
    expect.objectContaining({ id: "0", name: "String oats", calories: 141 }),
    expect.objectContaining({ id: "keep", calories: 35 }),
  ]);
  const confirmDelete = async (name: string) => {
    await expect(page.locator(".confirm-message")).toContainText(name);
    await page.locator("#confirmOk").click();
    await expect(page.locator("#confirmOk")).toHaveCount(0);
  };
  await recent("Numeric rye").getByRole("button", { name: "Delete", exact: true }).click();
  await confirmDelete("Numeric rye");
  await expect.poll(async () => (await stored(page, "food")).map(row => row.id)).toEqual(["0", "keep"]);
  await page.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  await verify([expect.objectContaining({ id: 0, calories: 81, date: yesterday })]);

  // Move the string-ID entry back to Today to exercise its separate delete handler.
  await recent("String oats").getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator("#foodDate").fill(current);
  await page.getByRole("button", { name: "Update Food" }).click();
  await verify([expect.objectContaining({ id: "0", date: current })]);
  await page.getByRole("tab", { name: "Today", exact: true }).click();
  await page.locator("#panel-today .training-more summary").click();
  await page.locator("#todayFood").getByRole("button", { name: "Delete String oats" }).click();
  await confirmDelete("String oats");
  await expect.poll(async () => (await stored(page, "food")).map(row => row.id)).toEqual(["keep", 0]);
  await page.reload();
  await ready(page);
  expect(await stored(page, "food")).toEqual([
    expect.objectContaining({ id: "keep", calories: 35 }),
    expect.objectContaining({ id: 0, name: "Numeric rye", calories: 81, date: yesterday }),
  ]);
});

test("body history deletes either ID form and undo restores the exact measurement", async ({ page }) => {
  const { current } = await dates(page);
  await page.evaluate(date => applySyncPayload({ entities: { body: [
    { id: 73, date, weight: 70.1, timestamp: 1 },
    { id: "73", date, weight: 81.2, timestamp: 2 },
    { id: "other", date, weight: 72.3, timestamp: 3 },
  ] } }, "merge"), current);
  await page.reload();
  await ready(page);
  await page.getByRole("tab", { name: "Log", exact: true }).click();
  await page.locator('[data-subtab="log-body"]').click();
  const remove = (weight: string) => page.locator("#bodyHistory .list-item")
    .filter({ hasText: weight }).locator("[data-delete-body]").click();
  await remove("70.1");
  await expect.poll(async () => (await stored(page, "body")).map(row => row.id)).toEqual(["73", "other"]);
  await page.locator(".toast-undo").getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await stored(page, "body")).map(row => row.id)).toEqual(["73", "other", 73]);
  await remove("81.2");
  await expect.poll(async () => (await stored(page, "body")).map(row => row.id)).toEqual(["other", 73]);
  await page.reload();
  await ready(page);
  expect(await stored(page, "body")).toEqual([
    expect.objectContaining({ id: "other", weight: 72.3 }),
    expect.objectContaining({ id: 73, weight: 70.1 }),
  ]);
});
