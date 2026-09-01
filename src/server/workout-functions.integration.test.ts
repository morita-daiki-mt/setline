import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, d1Adapter } from "./d1-test";
import {
  getWorkoutDashboardForOwner,
  recordSetForOwner,
  startWorkoutForOwner,
  updateWorkoutForOwner,
} from "./workout-functions";

const migrations = [
  "0000_slimy_satana",
  "0001_great_micromacro",
  "0002_solid_night_nurse",
  "0003_spotty_galactus",
  "0004_round_pet_avengers",
  "0005_quick_master_chief",
  "0006_first_morg",
];

function selectionSnapshot({
  dayId,
  dayName,
  dayOrderIndex,
  slotId,
  slotName,
  slotOrderIndex,
  exerciseId,
  exerciseName,
  weightMode = "external",
  setCount = 1,
}: {
  dayId: string;
  dayName: string;
  dayOrderIndex: number;
  slotId: string;
  slotName: string;
  slotOrderIndex: number;
  exerciseId: string;
  exerciseName: string;
  weightMode?: "external" | "unilateral";
  setCount?: number;
}) {
  return JSON.stringify({
    exercise: {
      id: exerciseId,
      name: exerciseName,
      weightMode,
      unit: "kg",
      minIncrementGrams: 1000,
      note: null,
      referenceUrl: null,
    },
    slot: {
      id: slotId,
      name: slotName,
      orderIndex: slotOrderIndex,
      setCount,
      repMin: 5,
      repMax: 8,
      targetRpe: 8,
      restMinSeconds: 60,
      restMaxSeconds: 90,
    },
    rule: null,
    program: { id: "program-a", name: "Program A", weeks: 2, dayCount: 2 },
    day: { id: dayId, name: dayName, orderIndex: dayOrderIndex },
  });
}

function fixture(onQuery?: () => void) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigrations(db, migrations);
  db.exec(`
    INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES ('owner-a', 'Owner A', 'a@example.test', 1, 0, 0),
           ('owner-b', 'Owner B', 'b@example.test', 1, 0, 0);
    INSERT INTO exercise
      (id, ownerId, name, weightMode, unit, minIncrementGrams,
       note, referenceUrl, createdAt, updatedAt)
    VALUES ('exercise-press', 'owner-a', 'Press', 'external', 'kg', 1000,
            NULL, NULL, 0, 0),
           ('exercise-row', 'owner-a', 'Row', 'unilateral', 'kg', 1000,
            NULL, NULL, 0, 0),
           ('exercise-squat', 'owner-a', 'Squat', 'external', 'kg', 1000,
            NULL, NULL, 0, 0);
    INSERT INTO program
      (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt)
    VALUES ('program-a', 'owner-a', 'Program A', 2, 2, 'active', 0, 0);
    INSERT INTO program_day (id, programId, orderIndex, name)
    VALUES ('day-1', 'program-a', 0, 'Day 1'),
           ('day-2', 'program-a', 1, 'Day 2');
    INSERT INTO exercise_slot
      (id, dayId, orderIndex, name, setCount, repMin, repMax,
       targetRpe, restMinSeconds, restMaxSeconds, ruleId)
    VALUES ('slot-press', 'day-1', 0, 'Press slot', 2, 5, 8, 8, 60, 90, NULL),
           ('slot-row', 'day-1', 1, 'Row slot', 1, 5, 8, 8, 60, 90, NULL),
           ('slot-squat', 'day-2', 0, 'Squat slot', 1, 5, 8, 8, 60, 90, NULL);
    INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
    VALUES ('option-press', 'slot-press', 'exercise-press', 0),
           ('option-row', 'slot-row', 'exercise-row', 0),
           ('option-squat', 'slot-squat', 'exercise-squat', 0);
    INSERT INTO cycle
      (id, ownerId, programId, clientMutationId, previousCycleId, startDate,
       currentWeek, status, createdAt)
    VALUES ('cycle-a', 'owner-a', 'program-a', 'cycle-mutation', NULL,
            '2026-09-01', 1, 'active', 0);
  `);
  const selections = [
    selectionSnapshot({
      dayId: "day-1",
      dayName: "Day 1",
      dayOrderIndex: 0,
      slotId: "slot-press",
      slotName: "Press slot",
      slotOrderIndex: 0,
      exerciseId: "exercise-press",
      exerciseName: "Press",
      setCount: 2,
    }),
    selectionSnapshot({
      dayId: "day-1",
      dayName: "Day 1",
      dayOrderIndex: 0,
      slotId: "slot-row",
      slotName: "Row slot",
      slotOrderIndex: 1,
      exerciseId: "exercise-row",
      exerciseName: "Row",
      weightMode: "unilateral",
    }),
    selectionSnapshot({
      dayId: "day-2",
      dayName: "Day 2",
      dayOrderIndex: 1,
      slotId: "slot-squat",
      slotName: "Squat slot",
      slotOrderIndex: 0,
      exerciseId: "exercise-squat",
      exerciseName: "Squat",
    }),
  ];
  const insertSelection = db.prepare(
    `INSERT INTO cycle_slot_selection
     (id, cycleId, slotId, exerciseId, snapshot, createdAt)
     VALUES (?, 'cycle-a', ?, ?, ?, 0)`,
  );
  const insertTarget = db.prepare(
    `INSERT INTO cycle_target
     (id, cycleId, slotId, week, weightGrams, rep, targetRpe,
      approved, snapshot, createdAt)
     VALUES (?, 'cycle-a', ?, 1, ?, 5, 8, 1, '{}', 0)`,
  );
  const rows = [
    ["press", "slot-press", "exercise-press", 20000],
    ["row", "slot-row", "exercise-row", 12000],
    ["squat", "slot-squat", "exercise-squat", 40000],
  ] as const;
  rows.forEach(([id, slotId, exerciseId, weight], index) => {
    insertSelection.run(
      `selection-${id}`,
      slotId,
      exerciseId,
      selections[index],
    );
    insertTarget.run(`target-${id}`, slotId, weight);
  });
  return { db, DB: d1Adapter(db, onQuery) };
}

let currentDb: DatabaseSync | undefined;

afterEach(() => {
  currentDb?.close();
  currentDb = undefined;
});

describe("online workout session core", () => {
  it("records arbitrary exercise order, one-tap RPE, REST, skips, and all session transitions", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;

    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({
      currentWeek: 1,
      suggestedDayId: "day-1",
    });
    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: 70.5, sleep: 4, fatigue: 2 },
    });
    let workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    expect(workout?.exercises).toHaveLength(2);
    expect(
      db.prepare("SELECT bodyWeightGrams FROM session_readiness").get(),
    ).toEqual({ bodyWeightGrams: 70500 });

    const rowSet = workout?.exercises[1]?.sets[0];
    expect(rowSet).toBeDefined();
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: rowSet?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    expect(
      db
        .prepare(
          "SELECT leftRep, rightRep, actualWeightGrams FROM set_log WHERE id = ?",
        )
        .get(rowSet?.id ?? ""),
    ).toEqual({ leftRep: 5, rightRep: 5, actualWeightGrams: 12000 });

    workout = (await getWorkoutDashboardForOwner(DB, "owner-a")).activeSession;
    const pressSets = workout?.exercises[0]?.sets ?? [];
    const firstPress = pressSets[0];
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: firstPress?.id ?? "",
      action: "complete",
      rpe: 7,
    });
    const restEndsAt = Number(
      db
        .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
        .get(started.sessionId)?.restEndsAt,
    );
    expect(restEndsAt).toBeGreaterThan(Date.now());
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      action: "adjust-rest",
      restDeltaSeconds: 30,
    });
    expect(
      Number(
        db
          .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
          .get(started.sessionId)?.restEndsAt,
      ),
    ).toBe(restEndsAt + 30000);
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: firstPress?.id ?? "",
      action: "undo",
    });
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: firstPress?.id ?? "",
      action: "complete",
      rpe: 7,
    });
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: pressSets[1]?.id ?? "",
      action: "skip",
      skipReason: "other",
      skipNote: "フォームを確認",
    });

    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      action: "pause",
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      action: "resume",
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      action: "complete",
      quickReview: "good",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({
      currentWeek: 1,
      suggestedDayId: "day-2",
    });

    const second = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    await expect(
      getWorkoutDashboardForOwner(DB, "owner-b"),
    ).resolves.toMatchObject({
      activeSession: null,
      cycle: null,
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: second.sessionId,
      action: "partial",
      reason: "time",
      note: "閉館",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({
      currentWeek: 2,
      suggestedDayId: "day-1",
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: second.sessionId,
      action: "cancel",
      note: "誤操作",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({
      currentWeek: 1,
      suggestedDayId: "day-2",
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: second.sessionId,
      action: "restore",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({
      currentWeek: 2,
      suggestedDayId: "day-1",
    });
  });

  it("rejects another owner and completes warmups without RPE", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const exercise = db
      .prepare("SELECT id FROM session_exercise WHERE sessionId = ? LIMIT 1")
      .get(started.sessionId) as { id: string };
    db.prepare(
      `INSERT INTO set_log
       (id, sessionExerciseId, kind, orderIndex, status,
        recommendedWeightGrams, recommendedRep, restSeconds)
       VALUES ('warmup-1', ?, 'warmup', 0, 'pending', 10000, 5, 0)`,
    ).run(exercise.id);
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: "warmup-1",
      action: "complete",
    });
    expect(
      db.prepare("SELECT status, rpe FROM set_log WHERE id = 'warmup-1'").get(),
    ).toEqual({
      status: "completed",
      rpe: null,
    });
    await expect(
      recordSetForOwner(DB, "owner-b", {
        sessionId: started.sessionId,
        setId: "warmup-1",
        action: "undo",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("keeps the current REST when an older set is undone", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const sets = workout?.exercises[0]?.sets ?? [];
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: sets[0]?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      action: "adjust-rest",
      restDeltaSeconds: 30,
    });
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: sets[1]?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    const currentRest = db
      .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
      .get(started.sessionId) as { restEndsAt: number };

    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: sets[0]?.id ?? "",
      action: "undo",
    });

    expect(
      db
        .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual(currentRest);
  });

  it("rejects stale undo and old-cycle cancellation before changing data", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const setId = workout?.exercises[0]?.sets[0]?.id ?? "";
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId,
      action: "complete",
      rpe: 8,
    });
    db.prepare(
      "UPDATE workout_session SET status = 'completed' WHERE id = ?",
    ).run(started.sessionId);
    await expect(
      recordSetForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        setId,
        action: "undo",
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db.prepare("SELECT status FROM set_log WHERE id = ?").get(setId),
    ).toEqual({ status: "completed" });

    db.exec(`
      UPDATE cycle SET status = 'completed' WHERE id = 'cycle-a';
      INSERT INTO cycle
        (id, ownerId, programId, clientMutationId, previousCycleId, startDate,
         currentWeek, status, createdAt)
      VALUES ('cycle-b', 'owner-a', 'program-a', 'cycle-b-mutation', 'cycle-a',
              '2026-10-01', 1, 'active', 1);
    `);
    await expect(
      updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        action: "cancel",
        note: "old cycle",
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db
        .prepare("SELECT status FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ status: "completed" });
  });

  it("starts a 50-set M3 slot within the D1 Free query limit", async () => {
    let queryCount = 0;
    const value = fixture(() => {
      queryCount += 1;
    });
    currentDb = value.db;
    const snapshotRow = value.db
      .prepare(
        "SELECT snapshot FROM cycle_slot_selection WHERE id = 'selection-press'",
      )
      .get() as { snapshot: string };
    const snapshot = JSON.parse(snapshotRow.snapshot) as {
      slot: { setCount: number };
    };
    snapshot.slot.setCount = 50;
    value.db
      .prepare(
        "UPDATE cycle_slot_selection SET snapshot = ? WHERE id = 'selection-press'",
      )
      .run(JSON.stringify(snapshot));

    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });

    expect(
      value.db
        .prepare(
          `SELECT COUNT(*) AS count FROM set_log sl
           JOIN session_exercise se ON se.id = sl.sessionExerciseId
           WHERE se.sessionId = ?`,
        )
        .get(started.sessionId),
    ).toEqual({ count: 51 });
    expect(queryCount).toBeLessThanOrEqual(10);
  });

  it("does not write dependent rows for a losing terminal transition", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });

    const results = await Promise.allSettled([
      updateWorkoutForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        action: "cancel",
        note: "cancel wins",
      }),
      updateWorkoutForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        action: "partial",
        reason: "time",
        note: "must not persist",
      }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const session = value.db
      .prepare("SELECT status FROM workout_session WHERE id = ?")
      .get(started.sessionId) as { status: string };
    const changedSets = value.db
      .prepare(
        `SELECT COUNT(*) AS count FROM set_log sl
         JOIN session_exercise se ON se.id = sl.sessionExerciseId
         WHERE se.sessionId = ? AND sl.status <> 'pending'`,
      )
      .get(started.sessionId);
    const review = value.db
      .prepare(
        "SELECT COUNT(*) AS count FROM session_review WHERE sessionId = ?",
      )
      .get(started.sessionId);
    const cancellation = value.db
      .prepare("SELECT COUNT(*) AS count FROM tombstone WHERE sessionId = ?")
      .get(started.sessionId);
    if (session.status === "cancelled") {
      expect(changedSets).toEqual({ count: 0 });
      expect(review).toEqual({ count: 0 });
      expect(cancellation).toEqual({ count: 1 });
    } else {
      expect(session.status).toBe("partially-completed");
      expect(changedSets).toEqual({ count: 3 });
      expect(review).toEqual({ count: 1 });
      expect(cancellation).toEqual({ count: 0 });
    }
  });

  it("keeps the winning cancellation payload under the same-operation race", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const reasons = ["first cancellation", "second cancellation"];
    const results = await Promise.allSettled(
      reasons.map((note) =>
        updateWorkoutForOwner(value.DB, "owner-a", {
          sessionId: started.sessionId,
          action: "cancel",
          note,
        }),
      ),
    );
    const winner = results.findIndex((result) => result.status === "fulfilled");

    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(
      value.db
        .prepare("SELECT cancelReason FROM tombstone WHERE sessionId = ?")
        .get(started.sessionId),
    ).toEqual({ cancelReason: reasons[winner] });
  });

  it("rolls back the whole set mutation and terminal progression on failure", async () => {
    let queryCount = 0;
    let failAt = Number.POSITIVE_INFINITY;
    const value = fixture(() => {
      queryCount += 1;
      if (queryCount === failAt) throw new Error("injected D1 failure");
    });
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const setId = workout?.exercises[0]?.sets[0]?.id ?? "";

    queryCount = 0;
    failAt = 3;
    await expect(
      recordSetForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        setId,
        action: "complete",
        rpe: 8,
      }),
    ).rejects.toThrow("injected D1 failure");
    failAt = Number.POSITIVE_INFINITY;
    expect(
      value.db.prepare("SELECT status FROM set_log WHERE id = ?").get(setId),
    ).toEqual({ status: "pending" });
    expect(
      value.db
        .prepare("SELECT revision FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ revision: 0 });

    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId,
      action: "complete",
      rpe: 8,
    });
    queryCount = 0;
    failAt = 5;
    await expect(
      updateWorkoutForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        action: "complete",
      }),
    ).rejects.toThrow("injected D1 failure");
    failAt = Number.POSITIVE_INFINITY;
    expect(
      value.db
        .prepare("SELECT status FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ status: "in-progress" });
    expect(
      value.db
        .prepare("SELECT currentWeek FROM cycle WHERE id = 'cycle-a'")
        .get(),
    ).toEqual({ currentWeek: 1 });
  });

  it("keeps REST source and session deadline consistent under a race", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const setId = workout?.exercises[0]?.sets[0]?.id ?? "";
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId,
      action: "complete",
      rpe: 8,
    });
    const original = value.db
      .prepare("SELECT restEndsAt FROM set_log WHERE id = ?")
      .get(setId) as { restEndsAt: number };

    const results = await Promise.allSettled([
      updateWorkoutForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        action: "end-rest",
      }),
      updateWorkoutForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        action: "adjust-rest",
        restDeltaSeconds: 30,
      }),
    ]);
    const session = value.db
      .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
      .get(started.sessionId) as { restEndsAt: number | null };
    const set = value.db
      .prepare("SELECT restEndsAt FROM set_log WHERE id = ?")
      .get(setId) as { restEndsAt: number };

    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    if (results[0]?.status === "fulfilled") {
      expect(session.restEndsAt).toBeNull();
      expect(set).toEqual(original);
    } else {
      expect(session.restEndsAt).toBe(set.restEndsAt);
      expect(set.restEndsAt).toBe(original.restEndsAt + 30000);
    }
  });

  it("adds 30 seconds from now after a REST deadline has expired", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const setId = workout?.exercises[0]?.sets[0]?.id ?? "";
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId,
      action: "complete",
      rpe: 8,
    });
    const expiredAt = Date.now() - 60000;
    value.db
      .prepare("UPDATE workout_session SET restEndsAt = ? WHERE id = ?")
      .run(expiredAt, started.sessionId);
    value.db
      .prepare("UPDATE set_log SET restEndsAt = ? WHERE id = ?")
      .run(expiredAt, setId);
    const before = Date.now();

    const result = await updateWorkoutForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      action: "adjust-rest",
      restDeltaSeconds: 30,
    });

    expect(result.restEndsAt).toBeGreaterThanOrEqual(before + 30000);
    expect(result.restEndsAt).toBeLessThanOrEqual(Date.now() + 30000);
  });
});
