import { describe, expect, it } from "vitest";
import {
  type AnalyticsSet,
  bodyWeightPoints,
  e1rmKg,
  e1rmPoints,
  overlaySeriesSegments,
  repPrPoints,
  weightRepPoints,
} from "./analytics";

function set(id: string, options: Partial<AnalyticsSet> = {}): AnalyticsSet {
  return {
    id,
    sessionId: options.sessionId ?? `session-${id}`,
    exerciseId: options.exerciseId ?? "exercise",
    slotId: options.slotId ?? "slot",
    cycleId: options.cycleId ?? "cycle",
    week: options.week ?? 1,
    dayOrderIndex: options.dayOrderIndex ?? 0,
    startedAt: options.startedAt ?? Number(id.replace(/\D/g, "")) * 1000,
    status: options.status ?? "completed",
    sessionStatus: options.sessionStatus ?? "completed",
    kind: options.kind ?? "work",
    orderIndex: options.orderIndex ?? 0,
    weightMode: options.weightMode ?? "external",
    actualWeightGrams: options.actualWeightGrams ?? 60_000,
    actualRep: options.actualRep ?? 5,
    leftRep: options.leftRep ?? null,
    rightRep: options.rightRep ?? null,
    rpe: options.rpe ?? 8,
    sessionPainStop: options.sessionPainStop ?? false,
  };
}

describe("analytics", () => {
  it("calculates the reference e1RM range", () => {
    expect(e1rmKg(60, 5)).toBe(70);
    expect(e1rmKg(60, 1)).toBe(60);
    expect(e1rmKg(60, 11)).toBeNull();
  });

  it("uses the lower side REP and keeps both sides in a point", () => {
    const points = weightRepPoints([
      set("unilateral", {
        weightMode: "unilateral",
        actualRep: null,
        leftRep: 8,
        rightRep: 6,
      }),
    ]);
    expect(points[0]).toMatchObject({
      rep: 6,
      leftRep: 8,
      rightRep: 6,
    });
  });

  it("keeps one representative record per exercise in the same session", () => {
    expect(
      weightRepPoints([
        set("press", { sessionId: "shared", exerciseId: "press" }),
        set("squat", { sessionId: "shared", exerciseId: "squat" }),
      ]).map((point) => point.exerciseId),
    ).toEqual(["press", "squat"]);
  });

  it("marks only strict same-weight REP improvements as PRs", () => {
    const points = repPrPoints([
      set("first", { startedAt: 1_000, actualRep: 6 }),
      set("same", { startedAt: 2_000, actualRep: 6 }),
      set("better", { startedAt: 3_000, actualRep: 7 }),
    ]);
    expect(points.map((point) => [point.isBaseline, point.isPr])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
  });

  it("keeps zero bodyweight and excludes cancelled sets", () => {
    expect(
      bodyWeightPoints([
        { id: "null", sessionId: "s0", startedAt: 0, bodyWeightGrams: null },
        { id: "zero", sessionId: "s1", startedAt: 1, bodyWeightGrams: 0 },
        {
          id: "normal",
          sessionId: "s2",
          startedAt: 2,
          bodyWeightGrams: 70_500,
        },
      ]),
    ).toMatchObject([{ weightKg: 0 }, { weightKg: 70.5 }]);
    expect(
      e1rmPoints([
        set("cancelled", { sessionStatus: "cancelled" }),
        set("assistance", { weightMode: "assistance" }),
      ]),
    ).toEqual([]);
  });

  it("keeps overlay continuity within each slot", () => {
    const points = [
      {
        id: "a1",
        cycleId: "cycle",
        slotId: "slot-a",
        x: "W1 D1",
        startedAt: 1,
      },
      {
        id: "b1",
        cycleId: "cycle",
        slotId: "slot-b",
        x: "W1 D2",
        startedAt: 2,
      },
      {
        id: "a2",
        cycleId: "cycle",
        slotId: "slot-a",
        x: "W2 D1",
        startedAt: 3,
      },
      {
        id: "b2",
        cycleId: "cycle",
        slotId: "slot-b",
        x: "W2 D2",
        startedAt: 4,
      },
    ];
    const xValues = ["W1 D1", "W1 D2", "W2 D1", "W2 D2"];

    expect(
      overlaySeriesSegments(points, xValues).map((segment) =>
        segment.points.map((point) => point.x),
      ),
    ).toEqual([
      ["W1 D1", "W2 D1"],
      ["W1 D2", "W2 D2"],
    ]);
    expect(
      overlaySeriesSegments(
        [
          {
            id: "a1",
            cycleId: "cycle",
            slotId: "slot-a",
            x: "W1 D1",
            startedAt: 1,
          },
          {
            id: "a3",
            cycleId: "cycle",
            slotId: "slot-a",
            x: "W3 D1",
            startedAt: 3,
          },
        ],
        ["W1 D1", "W1 D2", "W2 D1", "W2 D2", "W3 D1", "W3 D2"],
      ).map((segment) => segment.points.map((point) => point.x)),
    ).toEqual([["W1 D1"], ["W3 D1"]]);
  });
});
