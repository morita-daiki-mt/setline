import { describe, expect, it } from "vitest";
import {
  type AnalyticsSet,
  bodyWeightPoints,
  buildAnalytics,
  e1rmKg,
  overlaySeriesSegments,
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
    const points = buildAnalytics([
      set("unilateral", {
        weightMode: "unilateral",
        actualRep: null,
        leftRep: 8,
        rightRep: 6,
      }),
    ]).weightRep;
    expect(points[0]).toMatchObject({
      rep: 6,
      leftRep: 8,
      rightRep: 6,
    });
  });

  it("keeps one representative record per exercise in the same session", () => {
    expect(
      buildAnalytics([
        set("press", { sessionId: "shared", exerciseId: "press" }),
        set("squat", { sessionId: "shared", exerciseId: "squat" }),
      ]).weightRep.map((point) => point.exerciseId),
    ).toEqual(["press", "squat"]);
  });

  it("marks only strict same-weight REP improvements as PRs", () => {
    const points = buildAnalytics([
      set("first", { startedAt: 1_000, actualRep: 6 }),
      set("same", { startedAt: 2_000, actualRep: 6 }),
      set("better", { startedAt: 3_000, actualRep: 7 }),
    ]).repPr;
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
      buildAnalytics([
        set("cancelled", { sessionStatus: "cancelled" }),
        set("assistance", { weightMode: "assistance" }),
      ]).e1rm,
    ).toEqual([]);
  });

  it("filters before selecting representative sets and keeps all valid PR attempts", () => {
    const sets = [
      set("later", { startedAt: 2, sessionId: "shared", actualRep: 8 }),
      set("warmup", { kind: "warmup", actualWeightGrams: 90000 }),
      set("first", { startedAt: 1, sessionId: "shared", actualRep: 6 }),
    ];
    const charts = buildAnalytics(sets);
    expect(charts.weightRep.map((p) => p.id)).toEqual(["later"]);
    expect(charts.e1rm.map((p) => p.id)).toEqual(["later"]);
    expect(charts.sameRpe.map((p) => p.id)).toEqual(["first", "later"]);
    expect(charts.repPr.map((p) => p.isPr)).toEqual([false, true]);
    expect(charts.overlay.map((p) => p.id)).toEqual(["later"]);
    expect(sets[0].id).toBe("later");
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
