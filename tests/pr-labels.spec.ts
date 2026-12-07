import { expect, test } from "@playwright/test";

type RecordLabel = { type: string; label: string; value: number; previousBest: number; atWeight?: number };

test("only strips legacy emoji from generated personal record labels", async ({ page }) => {
  await page.goto("/");
  const records: RecordLabel[] = [
    { type: "weight", value: 45.5, previousBest: 40, label: "🏋️ Weight PR: 45.5 (prev: 40)" },
    { type: "reps", value: 8, atWeight: 45.5, previousBest: 7, label: "💪 Rep PR: 8 @ 45.5 (prev: 7)" },
    { type: "volume", value: 1000, previousBest: 900, label: "📊 Volume PR: 1000 (prev: 900)" },
    { type: "est1RM", value: 55, previousBest: 50, label: "🔥 Est. 1RM PR: 55 (prev: 50)" },
    { type: "weight", value: 55, previousBest: 50, label: "🔥 Est. 1RM PR: coach’s note" },
    { type: "est1RM", value: 55, previousBest: 50, label: "🔥 Est. 1RM PR: coach’s note" },
    { type: "weight", value: 55, previousBest: 50, label: "🔥 Est. 1RM PR: 55 (prev: 50)" },
    { type: "est1RM", value: 55, previousBest: 50, label: "🔥 Est. 1RM PR: 55 (prev: 50) 🧪" },
    { type: "est1RM", value: 60, previousBest: 50, label: "🔥 Est. 1RM PR: 55 (prev: 50)" },
  ];
  const expected = [
    "Weight PR: 45.5 (prev: 40)",
    "Rep PR: 8 @ 45.5 (prev: 7)",
    "Volume PR: 1000 (prev: 900)",
    "Est. 1RM PR: 55 (prev: 50)",
    ...records.slice(4).map(record => record.label),
  ];
  const result = await page.evaluate((records) => {
    const app = window as unknown as {
      savePRs: (records: RecordLabel[]) => void;
      loadPRs: () => RecordLabel[];
      formatPRLabel: (record: RecordLabel) => string;
      normalizePRsForSummary: (records: RecordLabel[]) => RecordLabel[];
    };
    app.savePRs(records);
    const stored = app.loadPRs();
    return {
      displayed: stored.map(app.formatPRLabel),
      summary: app.normalizePRsForSummary(stored).map(pr => pr.label),
      stored: app.loadPRs(),
    };
  }, records);

  expect(result.displayed).toEqual(expected);
  expect(result.summary).toEqual(expected);
  expect(result.stored).toEqual(records);
});
