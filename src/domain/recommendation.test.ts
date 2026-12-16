import { describe, expect, it } from "vitest";
import {
  filterComparableSets,
  generateWarmupSets,
  recommendNextCycleTarget,
  recommendSet,
  selectBestSet,
} from "./recommendation";

const base = {
  ownerId: "owner-a",
  exerciseId: "exercise-a",
  slotId: "slot-a",
  sessionStatus: "completed" as const,
  status: "completed" as const,
  kind: "work" as const,
};

function set(
  id: string,
  sessionId: string,
  values: Partial<{
    ownerId: string;
    exerciseId: string;
    slotId: string;
    sessionStatus: string;
    status: string;
    kind: string;
    weightGrams: number | null | undefined;
    actualRep: number | null | undefined;
    rep: number | null | undefined;
    leftRep: number | null | undefined;
    rightRep: number | null | undefined;
    rpe: number | null | undefined;
    orderIndex: number | null | undefined;
    completedAt: number | null | undefined;
    sessionStartedAt: number | null | undefined;
    sessionEndedAt: number | null | undefined;
    sessionPainStop: boolean | number | null | undefined;
    sessionTerminal: boolean | number | null | undefined;
  }> = {},
) {
  return {
    ...base,
    id,
    sessionId,
    weightGrams: 20000,
    rep: 5,
    rpe: 8,
    ...values,
  };
}

function input(history: Parameters<typeof recommendSet>[0]["history"]) {
  return {
    ownerId: "owner-a",
    exerciseId: "exercise-a",
    slotId: "slot-a",
    weightGrams: 20000,
    repMin: 5,
    repMax: 8,
    targetRpe: 8,
    minIncrementGrams: 1250,
    history,
    setCount: 3,
  };
}

describe("deterministic recommendation", () => {
  it.each([
    ["external", 20000, 7],
    ["bodyweight", 0, 6],
    ["bodyweight-added", 0, 6],
    ["assistance", 0, 6],
  ] as const)("handles zero %s targets without qualifying RPE", (weightMode, weightGrams, rep) => {
    const result = recommendSet({
      ...input([
        set("first", "s1", { orderIndex: 0, rep: 7, rpe: 10 }),
        set("last", "s1", {
          orderIndex: 1,
          weightGrams: 15000,
          rep: 5,
          rpe: null,
        }),
      ]),
      weightMode,
      weightGrams: 0,
      currentRep: 6,
    });
    expect(result).toMatchObject({
      weightGrams,
      rep,
      reasonCode: "no-rpe-qualified-set",
    });
  });

  it("filters owner, slot, status, and non-work sets", () => {
    const comparable = filterComparableSets(
      [
        set("keep", "s1"),
        { ...set("wrong-owner", "s1"), ownerId: "owner-b" },
        { ...set("skip", "s1"), status: "skipped" },
        { ...set("warmup", "s1"), kind: "warmup" },
        { ...set("technique", "s1"), kind: "technique" },
        { ...set("cancelled", "s1"), sessionStatus: "cancelled" },
        { ...set("missing-status", "s1"), status: "missing" },
        {
          ...set("missing-actual", "s1"),
          actualWeightGrams: null,
          actualRep: null,
        },
        set("unknown-status", "s1", { status: "unknown" }),
        set("missing", "s1", { weightGrams: undefined }),
      ],
      { ownerId: "owner-a", exerciseId: "exercise-a", slotId: "slot-a" },
    );
    expect(comparable.map((item) => item.id)).toEqual(["keep"]);
  });

  it("chooses highest weight, then REP, then lowest RPE", () => {
    expect(
      selectBestSet(
        [
          set("low-rpe", "s1", { weightGrams: 20000, rep: 6, rpe: 7 }),
          set("high-rep", "s1", { weightGrams: 20000, rep: 7, rpe: 8 }),
          set("high-weight", "s1", { weightGrams: 21000, rep: 5, rpe: 8 }),
        ],
        8,
      )?.id,
    ).toBe("high-weight");
  });

  it("requires both sides for unilateral history and excludes pain sessions", () => {
    expect(
      filterComparableSets(
        [
          set("actual-only", "s1", { actualRep: 8 }),
          set("left-only", "s1", { leftRep: 8, rightRep: null }),
          set("pain-session", "s2", {
            leftRep: 8,
            rightRep: 8,
            sessionPainStop: true,
          }),
          set("both-sides", "s3", { leftRep: 8, rightRep: 7 }),
        ],
        {
          ownerId: "owner-a",
          exerciseId: "exercise-a",
          slotId: "slot-a",
          weightMode: "unilateral",
        },
      ).map((item) => item.id),
    ).toEqual(["both-sides"]);
  });

  it("ignores cancelled sessions when grouping history", () => {
    const result = recommendSet(
      input([
        set("cancelled", "cancelled", {
          sessionStatus: "cancelled",
          weightGrams: 30000,
          rep: 8,
          sessionEndedAt: 3,
        }),
        set("valid", "valid", {
          weightGrams: 20000,
          rep: 8,
          sessionEndedAt: 2,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 21250,
      reasonCode: "increase-after-top-reps",
      usedSetIds: ["valid"],
      previous: { setId: "valid" },
    });
  });

  it("increases by one increment at the REP ceiling and rounds weight", () => {
    const result = recommendSet(
      input([set("top", "s1", { weightGrams: 20100, rep: 8, rpe: 8 })]),
    );
    expect(result).toMatchObject({
      weightGrams: 21250,
      rep: 5,
      reasonCode: "increase-after-top-reps",
      usedSetIds: ["top"],
      params: { repMax: 8, incrementGrams: 1250 },
    });
  });

  it("increments REP independently by set number while maintaining weight", () => {
    const result = recommendSet(
      input([
        set("s2", "latest", {
          orderIndex: 1,
          weightGrams: 20000,
          rep: 7,
          rpe: 8,
          sessionEndedAt: 2,
        }),
        set("s1", "latest", {
          orderIndex: 0,
          weightGrams: 20000,
          rep: 5,
          rpe: 8,
          sessionEndedAt: 2,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 20000,
      reps: [6, 8, 5],
      reasonCode: "maintain-set-reps",
      usedSetIds: ["s2", "s1"],
    });
  });

  it("does not increase when every set is above target RPE", () => {
    const result = recommendSet(
      input([
        set("too-hard-1", "s1", {
          weightGrams: 21000,
          rep: 8,
          rpe: 9,
          orderIndex: 0,
        }),
        set("too-hard-2", "s1", {
          weightGrams: 21000,
          rep: 7,
          rpe: 9,
          orderIndex: 1,
        }),
        set("too-hard-1", "s1", {
          weightGrams: 21000,
          rep: 6,
          rpe: 9,
          orderIndex: 2,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 20000,
      reasonCode: "no-rpe-qualified-set",
      usedSetIds: ["too-hard-1", "too-hard-2"],
    });
  });

  it("does not exceed the 1000kg recommendation limit", () => {
    const result = recommendSet(
      input([
        set("limit-1", "s1", {
          weightGrams: 1_000_000,
          rep: 8,
          orderIndex: 0,
        }),
        set("limit-2", "s1", {
          weightGrams: 1_000_000,
          rep: 7,
          orderIndex: 1,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 1_000_000,
      reasonCode: "weight-limit-reached",
      params: { maxWeightGrams: 1_000_000 },
      usedSetIds: ["limit-2", "limit-1"],
    });
  });

  it("returns to the latest successful weight after two majority failures", () => {
    const result = recommendSet(
      input([
        set("fail-2a", "fail-2", {
          weightGrams: 25000,
          rep: 4,
          orderIndex: 0,
          sessionEndedAt: 4,
        }),
        set("fail-2b", "fail-2", {
          weightGrams: 25000,
          rep: 4,
          orderIndex: 1,
          sessionEndedAt: 4,
        }),
        set("fail-1a", "fail-1", {
          weightGrams: 25000,
          rep: 4,
          orderIndex: 0,
          sessionEndedAt: 3,
        }),
        set("fail-1b", "fail-1", {
          weightGrams: 25000,
          rep: 4,
          orderIndex: 1,
          sessionEndedAt: 3,
        }),
        set("success-a", "success", {
          weightGrams: 20000,
          rep: 5,
          orderIndex: 0,
          sessionEndedAt: 2,
        }),
        set("success-b", "success", {
          weightGrams: 20000,
          rep: 6,
          orderIndex: 1,
          sessionEndedAt: 2,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 20000,
      reasonCode: "decrease-after-two-failed-sessions",
      params: { failedSessions: 2, successWeightGrams: 20000 },
      usedSetIds: [
        "fail-2b",
        "fail-2a",
        "fail-1b",
        "fail-1a",
        "success-b",
        "success-a",
      ],
    });
  });

  it("does not increase after two failures when no successful weight exists", () => {
    const result = recommendSet(
      input([
        set("fail-2a", "fail-2", {
          weightGrams: 20000,
          rep: 4,
          orderIndex: 0,
          sessionEndedAt: 4,
        }),
        set("fail-2b", "fail-2", {
          weightGrams: 20000,
          rep: 4,
          orderIndex: 1,
          sessionEndedAt: 4,
        }),
        set("fail-2-top", "fail-2", {
          weightGrams: 20000,
          rep: 8,
          orderIndex: 2,
          sessionEndedAt: 4,
        }),
        set("fail-1a", "fail-1", {
          weightGrams: 20000,
          rep: 4,
          orderIndex: 0,
          sessionEndedAt: 3,
        }),
        set("fail-1b", "fail-1", {
          weightGrams: 20000,
          rep: 4,
          orderIndex: 1,
          sessionEndedAt: 3,
        }),
        set("fail-1-top", "fail-1", {
          weightGrams: 20000,
          rep: 8,
          orderIndex: 2,
          sessionEndedAt: 3,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 20000,
      reasonCode: "increase-blocked-after-failures",
      params: { failedSessions: 2 },
      usedSetIds: [
        "fail-2-top",
        "fail-2b",
        "fail-2a",
        "fail-1-top",
        "fail-1b",
        "fail-1a",
      ],
    });
  });

  it.each([
    [
      "pain partial",
      set("gap-pain", "gap", {
        sessionStatus: "partially-completed",
        rep: 4,
        sessionEndedAt: 3,
        sessionPainStop: true,
      }),
    ],
    [
      "all skipped",
      set("gap-skip", "gap", {
        status: "skipped",
        sessionEndedAt: 3,
      }),
    ],
  ])("breaks failure continuity after a %s session", (_name, excludedSet) => {
    const result = recommendSet(
      input([
        set("latest-failure", "latest", {
          rep: 4,
          sessionEndedAt: 4,
        }),
        excludedSet,
        set("old-failure", "old", {
          rep: 4,
          sessionEndedAt: 2,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 20000,
      reasonCode: "maintain-set-reps",
    });
  });

  it("orders legacy sessions by startedAt when endedAt is absent", () => {
    const result = recommendSet(
      input([
        set("old-session", "old", {
          weightGrams: 20000,
          rep: 6,
          sessionStartedAt: 10,
          sessionEndedAt: null,
          completedAt: 100,
        }),
        set("new-session", "new", {
          weightGrams: 21000,
          rep: 6,
          sessionStartedAt: 20,
          sessionEndedAt: null,
          completedAt: 1,
        }),
      ]),
    );
    expect(result).toMatchObject({
      weightGrams: 21250,
      previous: { setId: "new-session" },
    });
  });

  it("keeps the initial rep target on both sides without comparable history", () => {
    const result = recommendSet({
      ...input([]),
      weightMode: "unilateral",
      currentRep: 7,
    });
    expect(result).toMatchObject({
      reasonCode: "no-comparable-history",
      rep: 7,
      reps: [7, 7, 7],
      leftReps: [7, 7, 7],
      rightReps: [7, 7, 7],
    });
    expect(result.leftReps).not.toBe(result.rightReps);
  });

  it("uses the lower side for unilateral judgment and keeps side targets", () => {
    const result = recommendSet({
      ...input([
        set("left-right", "latest", {
          weightGrams: 20000,
          leftRep: 8,
          rightRep: 6,
          rpe: 8,
          orderIndex: 0,
        }),
      ]),
      weightMode: "unilateral",
    });
    expect(result).toMatchObject({
      weightGrams: 20000,
      reps: [7, 5, 5],
      leftReps: [8, 5, 5],
      rightReps: [7, 5, 5],
    });
  });

  it("generates rounded primary/follow-up warmups without zero or duplicates", () => {
    expect(
      generateWarmupSets({
        workingWeightGrams: 20000,
        minIncrementGrams: 1250,
        repMin: 5,
        isPrimary: true,
      }),
    ).toEqual([
      { weightGrams: 7500, rep: 5 },
      { weightGrams: 12500, rep: 3 },
      { weightGrams: 16250, rep: 1 },
    ]);
    expect(
      generateWarmupSets({
        workingWeightGrams: 1000,
        minIncrementGrams: 1000,
        repMin: 5,
        isPrimary: true,
      }),
    ).toEqual([{ weightGrams: 1000, rep: 3 }]);
    expect(
      generateWarmupSets({
        workingWeightGrams: 0,
        minIncrementGrams: 1000,
        repMin: 5,
        isPrimary: true,
      }),
    ).toEqual([]);
  });

  it("uses the rounded working weight for warmups and preserves an edited REP", () => {
    expect(
      recommendSet({
        ...input([]),
        weightGrams: 20100,
        currentRep: 7,
        isPrimary: true,
      }),
    ).toMatchObject({
      weightGrams: 20000,
      rep: 7,
      warmup: [
        { weightGrams: 7500 },
        { weightGrams: 12500 },
        { weightGrams: 16250 },
      ],
    });
  });

  it("keeps a cycle target when there is no comparable history", () => {
    expect(
      recommendNextCycleTarget({
        ownerId: "owner-a",
        exerciseId: "exercise-a",
        slotId: "slot-a",
        current: { weightGrams: 20000, rep: 5, targetRpe: 8 },
        repMin: 5,
        repMax: 8,
        minIncrementGrams: 1250,
        history: [],
      }),
    ).toMatchObject({
      weightGrams: 20000,
      reasonCode: "cycle-target-carryover",
    });
  });
});
