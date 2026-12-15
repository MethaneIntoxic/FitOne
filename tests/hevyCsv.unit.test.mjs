import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";
import { describe, expect, test } from "vitest";

const source = readFileSync(new URL("../src/hevyCsvImport.js", import.meta.url), "utf8");
const hevy = runInNewContext(source + "\nHevyCsv", { crypto: webcrypto, TextEncoder });
const fixture = readFileSync(new URL("./fixtures/hevy-public-example.csv", import.meta.url), "utf8");
const options = { zone: "UTC" };
const header = "title,start_time,end_time,exercise_title,set_index,set_type,weight_lbs,reps,rpe";
const row = (time, index, weight, reps) => `Session,"${time}",,Bench,${index},normal,${weight},${reps},8.5`;

describe("Hevy CSV", () => {
  test("reads the pinned public example as four exact sets in one session", async () => {
    // https://github.com/matanabudy/workout-data-sync/blob/3cdf456fb1ac13629c20748d8b9e054fa434474f/examples/hevy_export_sample.csv
    const { candidates, invalid } = await hevy.parse(fixture, options);
    expect(invalid).toEqual([]);
    expect(candidates).toHaveLength(1);
    const [workout] = candidates;
    expect(workout.date).toBe("2025-12-22");
    expect(workout.duration).toBe(37);
    expect(workout.exercises[0].isAssistedBodyweight).toBe(true);
    expect(workout.exercises.flatMap(exercise => exercise.sets).map(set => [set.weight, set.reps, set.rpe]))
      .toEqual([[21, 10, 8.5], [90, 12, 7.5], [10, 15, 8], [25, 8, 9]]);
  });

  test("retains equal values at distinct indices and converts source units", async () => {
    const time = "Dec 22, 2025, 8:00 AM";
    const content = [header, row(time, 0, 220, 8), row(time, 1, 220, 8), row(time, 2, 180, 10)].join("\n");
    const [workout] = (await hevy.parse(content, options)).candidates;
    expect(workout.exercises[0].sets.map(set => [set.sourceIndex, set.weight, set.reps]))
      .toEqual([[0, 220 * 0.45359237, 8], [1, 220 * 0.45359237, 8], [2, 180 * 0.45359237, 10]]);
    const [repeat] = (await hevy.parse("\uFEFF" + content.replaceAll("\n", "\r\n"), { zone: "America/New_York" })).candidates;
    expect(repeat.id).toBe(workout.id);
    expect(repeat.timestamp).not.toBe(workout.timestamp);
    expect(hevy.classify([repeat], [workout]).duplicates).toEqual([repeat]);
    const [changed] = (await hevy.parse(content.replace("180,10", "170,10"), options)).candidates;
    expect(hevy.classify([changed], [workout]).possible).toEqual([changed]);
    expect(hevy.classify([changed], [workout], new Set([changed.id])).ready).toEqual([changed]);
    expect(hevy.classify([workout], [{ id: workout.id, name: "Native" }]).conflicts).toEqual([workout]);
  });

  test("holds a session with duplicate indices while keeping another same-title session", async () => {
    const first = "22 Dec 2025, 08:00";
    const second = "22 Dec 2025, 09:00";
    const result = await hevy.parse([header, row(first, 0, 220, 8), row(first, 0, 220, 8), row(second, 0, 130, 2)].join("\n"), options);
    expect(result.invalid[0].errors).toEqual([{ line: 3, reason: "Duplicate or ambiguous set index." }]);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].importSource.source.start).toBe("2025-12-22T09:00:00");
  });

  test("rejects invalid and ambiguous times without shifting calendar dates", async () => {
    for (const time of ["2 Nov 2025, 01:30", "9 Mar 2025, 02:30"]) {
      const result = await hevy.parse(header + "\n" + row(time, 0, 140, 3), { zone: "America/New_York" });
      expect(result.candidates).toHaveLength(0);
      expect(result.invalid[0].errors[0].reason).toMatch(/Ambiguous or nonexistent/);
    }
    const explicit = await hevy.parse(header + "\n" + row("2025-11-02T01:30:00-04:00", 0, 140, 3));
    expect(explicit.candidates[0].timestamp).toBe(Date.UTC(2025, 10, 2, 5, 30));
    await expect(hevy.parse(header + "\n" + row("30 Feb 2025, 08:00", 0, 150, 2), options)).rejects.toThrow(/Invalid calendar/);
    await expect(hevy.parse(header + '\n"unfinished', options)).rejects.toThrow(/Unclosed quoted/);
  });

  test("preserves quoted multiline text and rejects partial numbers", async () => {
    const extra = header + ",description";
    const result = await hevy.parse(extra + "\n" + row("22 Dec 2025, 08:00", 0, 120, 4) + ',"a ""quoted"" note\nline two"', options);
    expect(result.candidates[0].notes).toBe('a "quoted" note\nline two');
    const invalid = await hevy.parse(header + "\n" + row("22 Dec 2025, 08:00", 0, "120kg", 4), options);
    expect(invalid.invalid[0].errors[0].reason).toBe("Invalid weight.");
  });
});

test("holds repeated whole sessions and preserves an isolated repeated exercise", async () => {
  const [columns, ...sets] = fixture.trimEnd().split("\n");
  for (const repeat of [sets, sets.map(line => line.replace(",90,12", ",91,12"))]) {
    const result = await hevy.parse([columns, ...sets, ...repeat].join("\n"), options);
    expect(result.candidates).toEqual([]);
    expect(result.invalid[0].errors[0].reason).toMatch(/Repeated session blocks are ambiguous/);
  }
  const time = "22 Dec 2025, 08:00";
  const valid = await hevy.parse([
    header, row(time, 0, 220, 8), row(time, 1, 220, 8),
    row(time, 0, 180, 10), row(time, 0, 90, 15).replace(",Bench,", ",Row,"),
    row(time, 0, 130, 8),
  ].join("\n"), options);
  expect(valid.invalid).toEqual([]);
  expect(valid.candidates[0].exercises.map(exercise => exercise.sets.length)).toEqual([2, 1, 1, 1]);
});

test("rebuilds a near-limit source and rejects malformed structured provenance", async () => {
  const columns = "title,start_time,description,exercise_title,set_index,set_type,weight_kg,reps";
  const rows = Array.from({ length: 10260 }, (_, index) =>
    ["Limit", "2025-07-04T00:30:00Z", "x".repeat(970), "Squat", index, "normal", 100, 5].join(","));
  const [workout] = (await hevy.parse([columns, ...rows].join("\n"))).candidates;
  const downloaded = JSON.parse(JSON.stringify(workout));
  expect(await hevy.rebuildBackup(downloaded)).toEqual(downloaded);
  downloaded.importSource.source.blocks[0].sets[0][2] = "100";
  await expect(hevy.rebuildBackup(downloaded)).rejects.toThrow(/Invalid Hevy workout backup/);
});
