import { describe, expect, it } from "vitest";
import XLSX from "xlsx";
import type { WorkbookMapping } from "./import-model";
import { parseXlsxBuffer } from "./xlsx-parser";

const mapping: WorkbookMapping = {
  schemaVersion: 1,
  weekSheetPattern: "^Log(?<week>\\d+)$",
  dayTitlePattern: "^Block (?<week>\\d+) / (?<day>\\d+) / (?<dayName>.+)$",
  columns: {
    date: "C",
    bodyWeightKg: "D",
    sleepHours: "F",
    fatigueOutOfTen: "G",
    exercise: "A",
    setCount: "E",
    repTarget: "D",
    targetRpe: "C",
    rest: "B",
    sets: [
      { weightKg: "H", rep: "I", rpe: "J" },
      { weightKg: "K", rep: "L", rpe: "M" },
    ],
    technique: "G",
    note: "F",
    memo: "B",
  },
  labels: { date: "DATE", exerciseHeader: "Exercise", memo: "MEMO" },
  exerciseList: {
    sheet: "Catalog",
    headerRow: 1,
    columns: { slotKey: "B", dayName: "A", exerciseNames: ["C", "D"] },
  },
  blankMarkers: ["", "—", "-", "–"],
  unilateralExercises: ["One Arm"],
};

function fixture() {
  const week = XLSX.utils.aoa_to_sheet([
    ["Block 1 / 1 / Sample"],
    ["subtitle"],
    ["phase"],
    ["DATE", null, 46193, 60, null, 8, 4],
    ["note"],
    [
      "Exercise",
      "Time",
      "Goal",
      "Reps",
      "Sets",
      "Note",
      "Method",
      "kg",
      "n",
      "RPE",
      "kg",
      "n",
      "RPE",
    ],
    ["Bench", "2分", "8 / 9", "6–10", 2, "note", "—", 40, 8, 8, 40, 7, 9],
    [
      "One Arm",
      "1分",
      "8",
      "8–12",
      1,
      "note",
      "Drop 1回",
      10,
      10,
      8,
      "—",
      "—",
      "—",
    ],
    ["☐ checklist"],
    ["MEMO", "memo"],
  ]);
  week.A7 = { t: "s", f: "'Log1'!A7", v: "Bench" };
  week.A8 = { t: "s", f: "'Log1'!A8", v: "One Arm" };
  week.M7 = { t: "n", v: 9 };
  const list = XLSX.utils.aoa_to_sheet([
    ["Day", "Slot ID", "Main Exercise", "Option 1"],
    ["Sample", "ID-01", "Bench", "Bench"],
    ["Sample", "ID-02", "One Arm", ""],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, week, "Log1");
  XLSX.utils.book_append_sheet(workbook, list, "Catalog");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

describe("parseXlsxBuffer", () => {
  it("normalizes saved formula results, missing values, dates, techniques, and provenance", () => {
    const result = parseXlsxBuffer(fixture(), "hash", mapping);
    const session = result.sessions[0];
    const bench = session?.exercises[0];
    const unilateral = session?.exercises[1];

    expect(result.counts).toMatchObject({
      sessions: 1,
      exercises: 2,
      sets: 3,
      completedSets: 3,
      missingSets: 0,
      techniques: 1,
    });
    expect(session).toMatchObject({
      date: "2026-06-20",
      readiness: { bodyWeightGrams: 60000, sleep: null, fatigue: null },
      sourceReadiness: { sleepHours: 8, fatigueOutOfTen: 4 },
      reviewNote: "memo",
    });
    expect(bench).toMatchObject({
      formulaResult: true,
      slotKey: "ID-01",
      sets: [
        { status: "completed", weightGrams: 40000, rep: 8, rpe: 8 },
        { status: "completed", weightGrams: 40000, rep: 7, rpe: 9 },
      ],
    });
    expect(bench?.sets[0]?.provenance.formulaResult).toBe(false);
    expect(unilateral?.sets[0]).toMatchObject({
      leftRep: 10,
      rightRep: 10,
      rep: null,
      provenance: { legacyAssumedEqual: true },
    });
    expect(result.warnings.map((issue) => issue.code)).toEqual([
      "sleep_scale_mismatch",
      "fatigue_scale_mismatch",
    ]);
  });

  it("reports missing dates and invalid set values without exposing source values", () => {
    const workbook = XLSX.read(fixture(), {
      type: "buffer",
      cellFormula: true,
    });
    const sheet = workbook.Sheets.Log1;
    sheet.C4 = { t: "s", v: "" };
    sheet.J7 = { t: "n", v: 11 };
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
    const result = parseXlsxBuffer(buffer, "hash", mapping);

    expect(result.errors).toEqual([
      { code: "missing_date", location: { sheet: "Log1", range: "C4" } },
    ]);
    expect(result.warnings).toContainEqual({
      code: "invalid_set_value",
      location: { sheet: "Log1", range: "H7:J7" },
    });
    expect(result.sessions[0]?.exercises[0]?.sets[0]).toMatchObject({
      status: "missing",
      weightGrams: null,
      rep: null,
      rpe: null,
    });
  });
});
