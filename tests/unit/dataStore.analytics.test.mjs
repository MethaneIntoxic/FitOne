import fs from "node:fs";
import vm from "node:vm";
import { describe, it, expect, beforeEach } from "vitest";

function createLocalStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    key(index) {
      return Array.from(store.keys())[index] || null;
    },
    get length() {
      return store.size;
    },
  };
}

function createDocumentMock() {
  return {
    getElementById() {
      return null;
    },
    createElement() {
      let text = "";
      return {
        innerHTML: "",
        set textContent(value) {
          text = String(value || "");
          this.innerHTML = text
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/\"/g, "&quot;")
            .replace(/'/g, "&#39;");
        },
        get textContent() {
          return text;
        },
      };
    },
  };
}

function isoOffset(days, Calendar = Date) {
  const d = new Calendar();
  d.setDate(d.getDate() + days);
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

function loadDataStoreContext(Calendar = Date) {
  const fileUrl = new URL("../../src/dataStore.js", import.meta.url);
  const code = fs.readFileSync(fileUrl, "utf8");
  const localStorage = createLocalStorage();
  const context = {
    console,
    localStorage,
    document: createDocumentMock(),
    navigator: {},
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
    showToast: () => {},
    window: {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date: Calendar,
    Math,
    JSON,
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

describe("dataStore analytics and progression helpers", () => {
  let ctx;

  beforeEach(() => {
    ctx = loadDataStoreContext();
  });

  it("calculates 1RM with Epley formula", () => {
    expect(ctx.calculate1RM(100, 5)).toBeCloseTo(116.7, 1);
    expect(ctx.calculate1RM(120, 1)).toBe(120);
    expect(ctx.calculate1RM(0, 5)).toBe(0);
  });

  it("computes workout volume from set arrays and legacy fields", () => {
    const workout = {
      exercises: [
        {
          sets: [
            { weight: 80, reps: 5 },
            { weight: 85, reps: 5 },
          ],
        },
        {
          weight: 30,
          reps: 10,
          sets: 3,
        },
      ],
    };
    expect(ctx.getWorkoutVolume(workout)).toBe(80 * 5 + 85 * 5 + 30 * 10 * 3);
  });

  it("returns readiness score for a date using wellness modifiers", () => {
    const day = isoOffset(0);
    ctx.saveData("ft_wellness", [
      {
        id: "w1",
        date: day,
        sleep: 5,
        soreness: 5,
        energy: 5,
      },
    ]);
    ctx.saveData("ft_workouts", []);

    const score = ctx.calculateReadinessForDate(day);
    expect(score).toBeGreaterThanOrEqual(65);
    expect(score).toBeLessThanOrEqual(100);
  });

  it.each([
    [10, 3],
    [8, 4],
  ])("applies the weekly freeze limit on December %i", (day, expected) => {
    class Calendar extends Date {
      constructor(...args) {
        super(...(args.length ? args : [2026, 11, day, 12]));
      }
    }
    const ctx = loadDataStoreContext(Calendar);
    const s = ctx.defaultSettings();
    s.streakActiveRule = "any-log";
    s.streakFreezesPerWeek = 1;
    s.streakRestProtection = true;
    ctx.updateSettings(s);

    ctx.saveData("ft_food", [
      { id: "f0", date: isoOffset(0, Calendar), calories: 400 },
      { id: "f2", date: isoOffset(-2, Calendar), calories: 500 },
    ]);
    ctx.saveData("ft_workouts", []);
    ctx.saveData("ft_body", []);
    ctx.saveData("ft_wellness", []);

    expect(ctx.calculateStreak()).toBe(expected);
  });

  it("estimates adaptive TDEE once enough weight and food data exists", () => {
    const start = isoOffset(-8);
    const end = isoOffset(0);

    ctx.saveData("ft_body", [
      { id: "b1", date: start, weight: 80, timestamp: Date.now() - 8 * 86400000 },
      { id: "b2", date: end, weight: 79.5, timestamp: Date.now() },
    ]);

    const food = [];
    for (let i = -8; i <= 0; i++) {
      food.push({
        id: "f" + i,
        date: isoOffset(i),
        calories: 2200,
        protein: 160,
        carbs: 230,
        fat: 70,
      });
    }
    ctx.saveData("ft_food", food);

    const result = ctx.calculateAdaptiveTDEE();
    expect(result.status).toBe("ready");
    expect(result.estimatedTDEE).toBeGreaterThanOrEqual(1000);
    expect(result.estimatedTDEE).toBeLessThanOrEqual(5000);
    expect(result.confidence).toBeGreaterThan(0);
  });

  it("detects weight and strength plateaus", () => {
    ctx.saveData("ft_body", [
      { id: "b1", date: isoOffset(-24), weight: 80.0 },
      { id: "b2", date: isoOffset(-14), weight: 80.1 },
      { id: "b3", date: isoOffset(0), weight: 80.05 },
    ]);

    ctx.saveData("ft_workouts", [
      {
        id: "w1",
        date: isoOffset(-10),
        exercises: [{ name: "Barbell Bench Press", weight: 80, reps: 5, sets: 3 }],
      },
      {
        id: "w2",
        date: isoOffset(-5),
        exercises: [{ name: "Barbell Bench Press", weight: 80, reps: 5, sets: 3 }],
      },
      {
        id: "w3",
        date: isoOffset(-1),
        exercises: [{ name: "Barbell Bench Press", weight: 80, reps: 5, sets: 3 }],
      },
    ]);

    const plateaus = ctx.detectPlateau();
    const types = plateaus.map((p) => p.type);
    expect(types).toContain("weight");
    expect(types).toContain("strength");
  });
});

describe("weekly Stats comparison", () => {
  let ctx;

  beforeEach(() => {
    ctx = loadDataStoreContext();
  });

  function weekly(date, rows = {}) {
    return ctx.calculateWeeklyStats(date, { workouts: [], cardios: [], food: [], body: [], ...rows });
  }

  it("ends both weeks on the reference weekday, including Mondays and the year boundary", () => {
    const monday = weekly("2025-01-06");
    expect(monday).toMatchObject({
      elapsedDays: 1,
      current: { start: "2025-01-06", end: "2025-01-06" },
      previous: { start: "2024-12-30", end: "2024-12-30" },
    });
    const thursday = weekly("2025-01-02");
    expect(thursday).toMatchObject({
      elapsedDays: 4,
      current: { start: "2024-12-30", end: "2025-01-02" },
      previous: { start: "2024-12-23", end: "2024-12-26" },
    });
  });

  it.each([
    ["2024-03-10", "2024-03-04", "2024-02-26", "2024-03-03"],
    ["2024-11-03", "2024-10-28", "2024-10-21", "2024-10-27"],
  ])("keeps seven calendar dates across a clock-change week starting from %s", (anchor, start, priorStart, priorEnd) => {
    const report = weekly(anchor, { workouts: [{ id: "past-boundary", date: priorStart }, { id: "current-boundary", date: anchor }] });
    expect(report).toMatchObject({
      elapsedDays: 7,
      current: { start, end: anchor, sessions: 1 },
      previous: { start: priorStart, end: priorEnd, sessions: 1 },
    });
  });

  it("counts typed distinct sessions on the same day and excludes mirrored and orphaned cardio details", () => {
    const report = weekly("2025-01-08", {
      workouts: [
        { id: 0, date: "2025-01-07" }, { id: "0", date: "2025-01-07" },
        { id: 0, date: "2025-01-07" }, { id: "future", date: "2025-01-09" },
      ],
      cardios: [
        { id: "mirrored-1", workout_id: 0, date: "2025-01-07" },
        { id: "mirrored-2", workout_id: "0", date: "2025-01-07" },
        { id: "orphan", workout_id: "deleted-session", date: "2025-01-06" },
        { id: "0", date: "2025-01-07" }, { id: "0", date: "2025-01-07" },
        { id: "last-week", date: "2025-01-01" },
      ],
    });
    expect(report.current.sessions).toBe(3);
    expect(report.previous.sessions).toBe(1);
  });

  it("uses logged dates and logged-day coverage for protein, with explicit empty periods", () => {
    const report = weekly("2025-01-08", {
      food: [
        { date: "2025-01-06", protein: 25 }, { date: "2025-01-06", protein: "15" },
        { date: "2025-01-08", protein: 0 }, { date: "2025-01-01", protein: 10, timestamp: Date.parse("2025-01-08") },
        { date: "2025-01-02", protein: 100 }, { date: "2025-01-09", protein: 100 },
        { timestamp: Date.parse("2025-01-07"), protein: 120 },
      ],
    });
    expect(report).toMatchObject({
      elapsedDays: 3,
      current: { proteinDays: 2, proteinAverage: 20 },
      previous: { proteinDays: 1, proteinAverage: 10 },
    });
    expect(weekly("2025-01-08").current).toMatchObject({ proteinDays: 0, proteinAverage: null });
  });

  it("converts known units and excludes unknown units, choosing the latest reading per day", () => {
    const report = weekly("2025-01-08", {
      body: [
        { date: "2025-01-06", weight: 77, weightUnit: "kg", timestamp: 1 },
        { date: "2025-01-06", weight: 75, weightUnit: "kg", timestamp: 2 },
        { date: "2025-01-06", weight: 220, weightUnit: "stone", timestamp: 3 },
        { date: "2025-01-07", weight: 165, weightUnit: "lbs" },
        { date: "2025-01-08", weight: 164 },
        { date: "2024-12-30", weight: 76, weightUnit: "kg" },
        { date: "2025-01-01", weight: 167, weightUnit: "lb" },
        { date: "2025-01-02", weight: 800, weightUnit: "kg" },
      ],
    });
    expect(report.current).toMatchObject({ weightDays: 2, unknownWeightUnits: 2 });
    expect(report.previous).toMatchObject({ weightDays: 2, unknownWeightUnits: 0 });
    expect(report.current.averageWeightKg).toBeCloseTo((75 + 165 * 0.45359237) / 2, 8);
    expect(report.weightDeltaKg).toBeCloseTo((-1 - 2 * 0.45359237) / 2, 8);
  });

  it("reports insufficient weight coverage when measurements come from only one comparable day", () => {
    const report = weekly("2025-01-08", {
      body: [
        { date: "2025-01-06", weight: 75, weightUnit: "kg", timestamp: 1 },
        { date: "2025-01-06", weight: 74, weightUnit: "kg", timestamp: 2 },
        { date: "2025-01-07", weight: 165 },
        { date: "2025-01-08", weight: 0, weightUnit: "kg" },
        { date: "2024-12-30", weight: 76, weightUnit: "kg" },
        { date: "2025-01-01", weight: 76, weightUnit: "kg" },
      ],
    });
    expect(report.current).toMatchObject({ weightDays: 1, unknownWeightUnits: 1, averageWeightKg: 74 });
    expect(report.weightDeltaKg).toBeNull();
    expect(weekly("2025-01-08").current.averageWeightKg).toBeNull();
  });
});
