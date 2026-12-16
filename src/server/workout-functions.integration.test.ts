import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { getAnalyticsForOwner } from "./analytics-functions";
import { getAnalyticsInputSchema } from "./analytics-input";
import { updateWeekOneMenuForOwner } from "./cycle-functions";
import { applyMigrations, d1Adapter } from "./d1-test";
import {
  getHistoryDetailForOwner,
  getHistoryForOwner,
} from "./history-functions";
import {
  getHistoryInputSchema,
  updateHistoryInputSchema,
} from "./history-input";
import {
  getOfflineBootstrapForOwner,
  syncMutationsForOwner,
  transferSessionLeaseForOwner,
} from "./offline-functions";
import {
  getWorkoutDashboardForOwner,
  recordSetForOwner,
  startWorkoutForOwner,
  updateHistoryForOwner,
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
  "0007_overconfident_nova",
  "0008_hesitant_vulture",
  "0009_sour_cable",
  "0010_spotty_the_hand",
  "0011_mute_black_crow",
  "0012_daily_mysterio",
  "0013_account_provider_key",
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

function withBatchRace(DB: D1Database, beforeBatch: () => void) {
  return {
    prepare: DB.prepare,
    batch: async (statements: unknown) => {
      beforeBatch();
      return DB.batch(statements as never);
    },
  } as unknown as D1Database;
}

function insertHistoryRecord(
  db: DatabaseSync,
  index: number,
  startedAt: number,
  options: {
    status?: "completed" | "cancelled";
    exerciseId?: string;
    bodyWeightGrams?: number | null;
    note?: string | null;
  } = {},
) {
  const suffix = String(index).padStart(2, "0");
  const cycleId = `history-cycle-${suffix}`;
  const sessionId = `history-session-${suffix}`;
  const exerciseSessionId = `history-exercise-${suffix}`;
  const setId = `history-set-${suffix}`;
  const status = options.status ?? "completed";
  db.prepare(
    `INSERT INTO cycle
     (id, ownerId, programId, clientMutationId, startDate, currentWeek, status, createdAt)
     VALUES (?, 'owner-a', 'program-a', ?, '2026-09-01', 1, 'completed', ?)`,
  ).run(cycleId, `history-mutation-${suffix}`, startedAt);
  db.prepare(
    `INSERT INTO workout_session
     (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
     VALUES (?, 'owner-a', ?, 'day-1', 1, ?, ?, ?, 1)`,
  ).run(sessionId, cycleId, status, startedAt, startedAt + 60_000);
  db.prepare(
    `INSERT INTO session_exercise
     (id, sessionId, slotId, exerciseId, orderIndex, status,
      exerciseSnapshot, slotSnapshot, recommendationSnapshot)
     VALUES (?, ?, 'slot-press', ?, 0, 'completed', '{}', '{}', '{}')`,
  ).run(exerciseSessionId, sessionId, options.exerciseId ?? "exercise-press");
  db.prepare(
    `INSERT INTO set_log
     (id, sessionExerciseId, kind, orderIndex, status,
      actualWeightGrams, actualRep, completedAt)
     VALUES (?, ?, 'work', 0, ?, ?, ?, ?)`,
  ).run(
    setId,
    exerciseSessionId,
    status === "cancelled" ? "skipped" : "completed",
    status === "cancelled" ? null : 20_000,
    status === "cancelled" ? null : 8,
    startedAt + 60_000,
  );
  if (options.bodyWeightGrams !== undefined) {
    db.prepare(
      `INSERT INTO session_readiness (sessionId, bodyWeightGrams, sleep, fatigue)
       VALUES (?, ?, 4, 2)`,
    ).run(sessionId, options.bodyWeightGrams);
  }
  if (options.note !== undefined) {
    db.prepare(
      `INSERT INTO session_review (sessionId, quickReview, note)
       VALUES (?, 'good', ?)`,
    ).run(sessionId, options.note);
  }
  return sessionId;
}

let currentDb: DatabaseSync | undefined;

afterEach(() => {
  currentDb?.close();
  currentDb = undefined;
});

describe("online workout session core", () => {
  it("advances W2 to W3 after three workouts and a skipped fourth Day", async () => {
    const { db, DB } = fixture();
    currentDb = db;
    db.exec(`
      UPDATE program SET weeks = 3, dayCount = 4 WHERE id = 'program-a';
      UPDATE cycle SET currentWeek = 2 WHERE id = 'cycle-a';
      UPDATE program_day SET name = 'UPPER1' WHERE id = 'day-1';
      UPDATE program_day SET name = 'LOWER1' WHERE id = 'day-2';
    `);
    for (const [index, name] of [
      [3, "UPPER2"],
      [4, "LOWER2"],
    ] as const) {
      db.prepare("INSERT INTO program_day VALUES (?, 'program-a', ?, ?)").run(
        `day-${index}`,
        index - 1,
        name,
      );
      db.prepare(`INSERT INTO exercise_slot
        (id, dayId, orderIndex, name, setCount, repMin, repMax,
         targetRpe, restMinSeconds, restMaxSeconds, ruleId)
        SELECT ?, ?, orderIndex, name, setCount, repMin, repMax,
               targetRpe, restMinSeconds, restMaxSeconds, ruleId
        FROM exercise_slot WHERE id = 'slot-squat'`).run(
        `slot-${index}`,
        `day-${index}`,
      );
      db.prepare(`INSERT INTO cycle_slot_selection
        SELECT ?, cycleId, ?, exerciseId, snapshot, createdAt
        FROM cycle_slot_selection WHERE slotId = 'slot-squat'`).run(
        `selection-${index}`,
        `slot-${index}`,
      );
      db.prepare(`INSERT INTO cycle_target
        SELECT ?, cycleId, ?, week, weightGrams, rep, targetRpe,
               approved, snapshot, createdAt
        FROM cycle_target WHERE slotId = 'slot-squat'`).run(
        `target-${index}`,
        `slot-${index}`,
      );
    }
    db.exec(`INSERT INTO workout_session
      (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt)
      SELECT 'week1-' || id, 'owner-a', 'cycle-a', id, 1, 'completed', 0, 1
      FROM program_day WHERE programId = 'program-a'`);
    for (const dayId of ["day-1", "day-2", "day-3"]) {
      const { sessionId } = await startWorkoutForOwner(DB, "owner-a", {
        dayId,
        readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
      });
      const { activeSession } = await getWorkoutDashboardForOwner(
        DB,
        "owner-a",
      );
      for (const set of activeSession?.exercises.flatMap((item) => item.sets) ??
        []) {
        await recordSetForOwner(DB, "owner-a", {
          sessionId,
          setId: set.id,
          action: "complete",
          rpe: 8,
        });
      }
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId,
        action: "complete",
      });
    }
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({ currentWeek: 2, suggestedDayId: "day-4" });
    const { sessionId } = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-4",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId,
      action: "partial",
      reason: "other",
      note: "Day全体をスキップ",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({ currentWeek: 3, suggestedDayId: "day-1" });
    const skipped = await getHistoryDetailForOwner(DB, "owner-a", sessionId);
    expect(
      skipped.exercises
        .flatMap((item) => item.sets)
        .every(
          (set) =>
            set.status === "skipped" &&
            set.actualRep === null &&
            set.actualWeightGrams === null,
        ),
    ).toBe(true);
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId,
      action: "cancel",
      note: "誤操作",
    });
    expect(
      (await getWorkoutDashboardForOwner(DB, "owner-a")).cycle,
    ).toMatchObject({ currentWeek: 2, suggestedDayId: "day-4" });
  });

  it.each([
    1, 2, 3,
  ])("uses Week %i targets for both online and offline starts", async (week) => {
    const { db, DB } = fixture();
    currentDb = db;
    const targets = [
      { repMin: 4, repMax: 9, rpes: [6, 8] },
      { repMin: 7, repMax: 11, rpes: [8, { min: 9, max: 10 }] },
      { repMin: 3, repMax: 6, repMaxPlus: true, rpes: [9.5] },
    ];
    db.prepare("UPDATE cycle SET currentWeek = ? WHERE id = 'cycle-a'").run(
      week,
    );
    db.prepare(
      "UPDATE cycle_slot_selection SET snapshot = json_set(snapshot, '$.slot.targetsByWeek', json(?)) WHERE slotId = 'slot-press'",
    ).run(JSON.stringify(targets));
    const bootstrap = await getOfflineBootstrapForOwner(
      DB,
      "owner-a",
      "00000000-0000-4000-8000-000000000031",
      "Test browser",
    );
    const offline = bootstrap.startTemplate?.exercises.find(
      (exercise) => exercise.slotId === "slot-press",
    );
    await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const online = (
      await getWorkoutDashboardForOwner(DB, "owner-a")
    ).activeSession?.exercises.find(
      (exercise) => exercise.slotId === "slot-press",
    );
    const expected = targets[week - 1];
    for (const exercise of [online, offline]) {
      expect(exercise?.slot).toMatchObject({
        repMin: expected.repMin,
        repMax: expected.repMax,
        setCount: expected.rpes.length,
      });
      expect(
        exercise?.sets
          .filter((set) => set.kind === "work")
          .map((set) => set.targetRpe),
      ).toEqual(
        expected.rpes.map((rpe) => (typeof rpe === "number" ? rpe : rpe.min)),
      );
    }
    expect(online?.slot).toEqual(expect.objectContaining(offline?.slot ?? {}));
    if (week === 2) expect(online?.slot.setTargetRpeMaxes).toEqual([null, 10]);
    if (week === 3) expect(online?.slot.repMaxPlus).toBe(true);
  });

  it("starts with the revised Week 1 exercise and target", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    db.exec(`INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
      VALUES ('option-press-squat', 'slot-press', 'exercise-squat', 1)`);
    await updateWeekOneMenuForOwner(DB, "owner-a", {
      cycleId: "cycle-a",
      selections: [
        {
          slotId: "slot-press",
          exerciseId: "exercise-squat",
          target: { weightKg: 25, rep: 6, targetRpe: 8 },
        },
        {
          slotId: "slot-row",
          exerciseId: "exercise-row",
          target: { weightKg: 12, rep: 5, targetRpe: 8 },
        },
        {
          slotId: "slot-squat",
          exerciseId: "exercise-squat",
          target: { weightKg: 40, rep: 5, targetRpe: 8 },
        },
      ],
    });
    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    expect(
      db
        .prepare(`SELECT se.exerciseId, sl.recommendedWeightGrams, sl.recommendedRep
        FROM session_exercise se JOIN set_log sl ON sl.sessionExerciseId = se.id
        WHERE se.sessionId = ? AND se.slotId = 'slot-press' AND sl.kind = 'work'
        ORDER BY sl.orderIndex LIMIT 1`)
        .get(started.sessionId),
    ).toEqual({
      exerciseId: "exercise-squat",
      recommendedWeightGrams: 25000,
      recommendedRep: 6,
    });
  });

  it("does not start from a menu replaced before the start batch", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const raceDB = withBatchRace(DB, () => {
      db.prepare(
        "UPDATE cycle_slot_selection SET id = 'selection-press-edited' WHERE id = 'selection-press'",
      ).run();
    });
    await expect(
      startWorkoutForOwner(raceDB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM workout_session").get(),
    ).toEqual({ count: 0 });
  });

  it("rolls back when the active cycle changes before the start batch", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const raceDB = withBatchRace(DB, () => {
      db.prepare(
        "UPDATE cycle SET status = 'completed' WHERE id = 'cycle-a'",
      ).run();
    });

    await expect(
      startWorkoutForOwner(raceDB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM workout_session").get(),
    ).toEqual({
      count: 0,
    });
    expect(
      db.prepare("SELECT status FROM cycle WHERE id = 'cycle-a'").get(),
    ).toEqual({ status: "completed" });
  });

  it("does not start a workout from an unapproved target", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    db.prepare(
      "UPDATE cycle_target SET approved = 0 WHERE cycleId = 'cycle-a' AND slotId = 'slot-press'",
    ).run();

    const bootstrap = await getOfflineBootstrapForOwner(
      DB,
      "owner-a",
      "00000000-0000-4000-8000-000000000031",
      "Test browser",
      "day-1",
    );
    expect(bootstrap.startTemplate).toBeNull();

    await expect(
      startWorkoutForOwner(DB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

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
      readiness: { bodyWeightKg: 70.5, sleep: 4, sleepHours: 7, fatigue: 2 },
    });
    let workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    expect(workout?.exercises).toHaveLength(2);
    expect(
      db.prepare("SELECT bodyWeightGrams FROM session_readiness").get(),
    ).toEqual({ bodyWeightGrams: 70500 });
    expect(
      db.prepare("SELECT sleepHours FROM session_readiness").get(),
    ).toEqual({ sleepHours: 7 });

    const rowSet = workout?.exercises[1]?.sets.find(
      (set) => set.kind === "work",
    );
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
    const pressSets =
      workout?.exercises[0]?.sets.filter((set) => set.kind === "work") ?? [];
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

  it("edits a completed set during rest without resetting its timer", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const set = workout?.exercises[0]?.sets.find(
      (item) => item.kind === "work",
    );
    expect(set).toBeDefined();
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId: set?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    const before = value.db
      .prepare(
        "SELECT actualRep, rpe, restEndsAt, completedAt FROM set_log WHERE id = ?",
      )
      .get(set?.id ?? "") as {
      actualRep: number;
      rpe: number;
      restEndsAt: number;
      completedAt: number;
    };
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId: set?.id ?? "",
      action: "edit",
      weightKg: 20,
      rep: 7,
      rpe: 7,
    });
    expect(
      value.db
        .prepare(
          "SELECT actualRep, rpe, restEndsAt, completedAt FROM set_log WHERE id = ?",
        )
        .get(set?.id ?? ""),
    ).toEqual({ ...before, actualRep: 7, rpe: 7 });
    expect(
      (await getWorkoutDashboardForOwner(value.DB, "owner-a")).activeSession
        ?.restEndsAt,
    ).toBe(before.restEndsAt);
  });

  it("does not start REST after the final work set", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const finalSet = workout?.exercises[1]?.sets.find(
      (set) => set.kind === "work",
    );
    expect(finalSet).toBeDefined();
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId: finalSet?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    expect(
      value.db
        .prepare("SELECT restEndsAt FROM set_log WHERE id = ?")
        .get(finalSet?.id ?? ""),
    ).toEqual({ restEndsAt: null });
    expect(
      value.db
        .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ restEndsAt: null });
  });

  it("keeps recommended warmups out of new workout sets", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const first = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    let workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const pressWork =
      workout?.exercises[0]?.sets.filter((set) => set.kind === "work") ?? [];
    const historySetId = pressWork[0]?.id ?? "";
    await recordSetForOwner(DB, "owner-a", {
      sessionId: first.sessionId,
      setId: historySetId,
      action: "complete",
      weightKg: 20,
      rep: 8,
      rpe: 8,
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: first.sessionId,
      action: "partial",
      reason: "time",
    });

    const second = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-2",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: second.sessionId,
      action: "partial",
      reason: "time",
    });

    const next = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const snapshotRow = db
      .prepare(
        `SELECT se.recommendationSnapshot
         FROM session_exercise se
         WHERE se.sessionId = ? AND se.slotId = 'slot-press'`,
      )
      .get(next.sessionId) as { recommendationSnapshot: string };
    const recommendation = JSON.parse(snapshotRow.recommendationSnapshot) as {
      weightGrams: number;
      reasonCode: string;
      usedSetIds: string[];
      warmup: unknown[];
    };
    expect(recommendation).toMatchObject({
      weightGrams: 21000,
      reasonCode: "increase-after-top-reps",
      usedSetIds: [historySetId],
    });
    expect(recommendation.warmup).toHaveLength(3);
    workout = (await getWorkoutDashboardForOwner(DB, "owner-a")).activeSession;
    expect(workout?.exercises[0]?.sets.map((set) => set.kind)).toEqual([
      "work",
      "work",
    ]);
  });

  it("ignores a cancelled partial session when recommending from prior work", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    db.exec(`
      INSERT INTO cycle
        (id, ownerId, programId, clientMutationId, previousCycleId, startDate,
         currentWeek, status, createdAt)
      VALUES ('history-cycle', 'owner-a', 'program-a', 'history-mutation', NULL,
              '2026-08-01', 1, 'completed', -1);
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('valid-history-session', 'owner-a', 'history-cycle', 'day-1', 1,
              'completed', 10, 11, 0),
             ('cancelled-history-session', 'owner-a', 'cycle-a', 'day-1', 1,
              'partially-completed', 20, 21, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('valid-history-exercise', 'valid-history-session', 'slot-press',
              'exercise-press', 0, 'completed', '{}', '{}', '{}'),
             ('cancelled-history-exercise', 'cancelled-history-session',
              'slot-press', 'exercise-press', 0, 'completed', '{}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('valid-history-set', 'valid-history-exercise', 'work', 0,
              'completed', 20000, 8, 8, 11),
             ('cancelled-history-set', 'cancelled-history-exercise', 'work', 0,
              'completed', 25000, 8, 8, 21);
    `);
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: "cancelled-history-session",
      action: "cancel",
      note: "誤操作",
    });
    db.prepare("UPDATE cycle SET currentWeek = 2 WHERE id = 'cycle-a'").run();

    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const recommendation = JSON.parse(
      (
        db
          .prepare(
            "SELECT recommendationSnapshot FROM session_exercise WHERE sessionId = ? AND slotId = 'slot-press'",
          )
          .get(started.sessionId) as { recommendationSnapshot: string }
      ).recommendationSnapshot,
    ) as { weightGrams: number; usedSetIds: string[] };
    expect(recommendation).toMatchObject({
      weightGrams: 21000,
      usedSetIds: ["valid-history-set"],
    });
  });

  it.each([
    ["external", 20000, 8, 20000, "approved-target"],
    ["external", 0, 8, 21000, "m5-recommendation"],
    ["external", 0, 10, 20000, "m5-recommendation"],
    ["bodyweight", 0, 8, 0, "approved-target"],
    ["bodyweight-added", 0, 8, 0, "approved-target"],
    ["assistance", 0, 8, 0, "approved-target"],
  ] as const)("plans %s Week 1 with target %i and previous RPE %i", async (mode, target, rpe, weightGrams, source) => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    db.exec(`
      INSERT INTO cycle
        (id, ownerId, programId, clientMutationId, startDate,
         currentWeek, status, createdAt)
      VALUES ('previous-cycle', 'owner-a', 'program-a', 'previous-mutation',
              '2026-08-01', 2, 'completed', -1);
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('previous-session', 'owner-a', 'previous-cycle', 'day-1', 2,
              'completed', 20, NULL, 0),
             ('previous-session-old', 'owner-a', 'previous-cycle', 'day-1', 1,
              'completed', 10, NULL, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('previous-exercise', 'previous-session', 'slot-press',
              'exercise-press', 0, 'completed', '{}', '{"rule":null}', '{}');
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('previous-exercise-old', 'previous-session-old', 'slot-press',
              'exercise-press', 0, 'completed', '{}', '{"rule":null}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('previous-set', 'previous-exercise', 'work', 0, 'completed',
              20000, 8, ${rpe}, 1);
      UPDATE cycle_slot_selection SET snapshot = json_set(snapshot, '$.exercise.weightMode', '${mode}') WHERE slotId = 'slot-press';
      UPDATE cycle_target SET weightGrams = ${target}, rep = 6 WHERE slotId = 'slot-press';
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('previous-set-old', 'previous-exercise-old', 'work', 0,
              'completed', 19000, 8, 8, 100);
    `);

    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const recommendation = JSON.parse(
      (
        db
          .prepare(
            "SELECT recommendationSnapshot FROM session_exercise WHERE sessionId = ? AND slotId = 'slot-press'",
          )
          .get(started.sessionId) as { recommendationSnapshot: string }
      ).recommendationSnapshot,
    ) as {
      weightGrams: number;
      reasonCode: string;
      source: string;
      usedSetIds: string[];
    };
    expect(recommendation).toMatchObject({
      weightGrams,
      rep: source === "approved-target" ? 6 : rpe === 8 ? 5 : 8,
      reasonCode:
        rpe === 8 ? "increase-after-top-reps" : "no-rpe-qualified-set",
      source,
      usedSetIds: ["previous-set"],
      previous: { setId: "previous-set" },
    });
  });

  it("uses unilateral snapshot side REP defaults when input omits both sides", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('unilateral-history-session', 'owner-a', 'cycle-a', 'day-1', 1,
              'completed', 1, 2, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('unilateral-history-exercise', 'unilateral-history-session',
              'slot-row', 'exercise-row', 1, 'completed',
              '${selectionSnapshot({
                dayId: "day-1",
                dayName: "Day 1",
                dayOrderIndex: 0,
                slotId: "slot-row",
                slotName: "Row slot",
                slotOrderIndex: 1,
                exerciseId: "exercise-row",
                exerciseName: "Row",
                weightMode: "unilateral",
              }).replace(/'/g, "''")}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, leftRep, rightRep, rpe, completedAt)
      VALUES ('unilateral-history-set', 'unilateral-history-exercise', 'work', 0,
              'completed', 12000, 8, 6, 8, 2);
      UPDATE cycle SET currentWeek = 2 WHERE id = 'cycle-a';
    `);

    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const rowSet = workout?.exercises
      .find((exercise) => exercise.exerciseId === "exercise-row")
      ?.sets.find((set) => set.kind === "work");
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: rowSet?.id ?? "",
      action: "complete",
      rpe: 8,
    });

    expect(
      db
        .prepare("SELECT leftRep, rightRep FROM set_log WHERE id = ?")
        .get(rowSet?.id ?? ""),
    ).toEqual({ leftRep: 8, rightRep: 7 });
  });

  it("excludes every set from a pain partial session", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const exercise = selectionSnapshot({
      dayId: "day-1",
      dayName: "Day 1",
      dayOrderIndex: 0,
      slotId: "slot-press",
      slotName: "Press slot",
      slotOrderIndex: 0,
      exerciseId: "exercise-press",
      exerciseName: "Press",
      setCount: 2,
    });
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('pain-history-session', 'owner-a', 'cycle-a', 'day-1', 1,
              'partially-completed', 1, 2, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('pain-history-exercise', 'pain-history-session', 'slot-press',
              'exercise-press', 0, 'completed',
              '${exercise.replace(/'/g, "''")}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('pain-history-low', 'pain-history-exercise', 'work', 0,
              'completed', 20000, 4, 8, 2);
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         skipReason, completedAt)
      VALUES ('pain-history-stop', 'pain-history-exercise', 'work', 1,
              'skipped', 'pain', 2);
      UPDATE cycle SET currentWeek = 2 WHERE id = 'cycle-a';
    `);

    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const recommendation = JSON.parse(
      (
        db
          .prepare(
            "SELECT recommendationSnapshot FROM session_exercise WHERE sessionId = ? AND slotId = 'slot-press'",
          )
          .get(started.sessionId) as { recommendationSnapshot: string }
      ).recommendationSnapshot,
    ) as { reasonCode: string; usedSetIds: string[] };
    expect(recommendation).toMatchObject({
      reasonCode: "no-comparable-history",
      usedSetIds: [],
    });
  });

  it("falls back to the cycle selection rule for a legacy session snapshot", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const selection = JSON.parse(
      (
        db
          .prepare(
            "SELECT snapshot FROM cycle_slot_selection WHERE id = 'selection-press'",
          )
          .get() as { snapshot: string }
      ).snapshot,
    ) as { rule: unknown };
    selection.rule = { excludeFromProgression: true };
    db.prepare(
      "UPDATE cycle_slot_selection SET snapshot = ? WHERE id = 'selection-press'",
    ).run(JSON.stringify(selection));
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('legacy-rule-session', 'owner-a', 'cycle-a', 'day-1', 1,
              'completed', 1, 2, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('legacy-rule-exercise', 'legacy-rule-session', 'slot-press',
              'exercise-press', 0, 'completed', '{}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('legacy-rule-set', 'legacy-rule-exercise', 'work', 0,
              'completed', 20000, 8, 8, 2);
      UPDATE cycle SET currentWeek = 2 WHERE id = 'cycle-a';
    `);

    const started = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const recommendation = JSON.parse(
      (
        db
          .prepare(
            "SELECT recommendationSnapshot FROM session_exercise WHERE sessionId = ? AND slotId = 'slot-press'",
          )
          .get(started.sessionId) as { recommendationSnapshot: string }
      ).recommendationSnapshot,
    ) as { reasonCode: string; usedSetIds: string[] };
    expect(recommendation).toMatchObject({
      reasonCode: "no-comparable-history",
      usedSetIds: [],
    });
  });

  it("rejects another owner and completes warmups without RPE", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const started = await startWorkoutForOwner(DB, "owner-a", {
      // Legacy offline start with three press warmups and one row warmup.
      setIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const warmupId = workout?.exercises[0]?.sets.find(
      (set) => set.kind === "warmup",
    )?.id;
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: warmupId ?? "",
      action: "complete",
    });
    expect(
      db
        .prepare("SELECT status, rpe FROM set_log WHERE id = ?")
        .get(warmupId ?? ""),
    ).toEqual({
      status: "completed",
      rpe: null,
    });
    await expect(
      recordSetForOwner(DB, "owner-b", {
        sessionId: started.sessionId,
        setId: warmupId ?? "",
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
    const sets =
      workout?.exercises[0]?.sets.filter((set) => set.kind === "work") ?? [];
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

  it("keeps another work set REST when a warmup is completed", async () => {
    const value = fixture();
    currentDb = value.db;
    const { db, DB } = value;
    const started = await startWorkoutForOwner(DB, "owner-a", {
      // Legacy offline start with three press warmups and one row warmup.
      setIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(DB, "owner-a"))
      .activeSession;
    const pressSet = workout?.exercises
      .find((exercise) => exercise.exerciseId === "exercise-press")
      ?.sets.find((set) => set.kind === "work");
    const rowWarmup = workout?.exercises
      .find((exercise) => exercise.exerciseId === "exercise-row")
      ?.sets.find((set) => set.kind === "warmup");
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: pressSet?.id ?? "",
      action: "complete",
      rpe: 8,
    });
    const before = (
      db
        .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
        .get(started.sessionId) as { restEndsAt: number }
    ).restEndsAt;
    await recordSetForOwner(DB, "owner-a", {
      sessionId: started.sessionId,
      setId: rowWarmup?.id ?? "",
      action: "complete",
    });

    expect(
      db
        .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ restEndsAt: before });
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
    const setId =
      workout?.exercises[0]?.sets.find((set) => set.kind === "work")?.id ?? "";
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

  it("starts a 50-set slot within the D1 Free query limit", async () => {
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
    const setId =
      workout?.exercises[0]?.sets.find((set) => set.kind === "work")?.id ?? "";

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
    const setId =
      workout?.exercises[0]?.sets.find((set) => set.kind === "work")?.id ?? "";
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
    const setId =
      workout?.exercises[0]?.sets.find((set) => set.kind === "work")?.id ?? "";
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

  it("synchronizes idempotently and lets later writes from either device overwrite stale revisions", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const set = workout?.exercises[0]?.sets.find(
      (item) => item.kind === "work",
    );
    expect(set).toBeDefined();
    const deviceId = "00000000-0000-4000-8000-000000000001";
    const mutation = {
      clientMutationId: "00000000-0000-4000-8000-000000000011",
      deviceId,
      entityType: "set" as const,
      entityId: set?.id ?? "",
      operation: "record-set" as const,
      baseRevision: 0,
      occurredAt: new Date().toISOString(),
      payload: {
        sessionId: started.sessionId,
        setId: set?.id ?? "",
        action: "complete" as const,
        weightKg: null,
        rep: null,
        leftRep: null,
        rightRep: null,
        rpe: 8 as const,
        skipReason: null,
        skipNote: null,
      },
    };
    const firstSync = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [mutation],
    });
    expect(firstSync.results[0]).toMatchObject({
      clientMutationId: mutation.clientMutationId,
      status: "applied",
      revision: 1,
    });
    const duplicate = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [mutation],
    });
    expect(duplicate.results[0]).toMatchObject({ status: "applied" });
    expect(
      value.db
        .prepare("SELECT revision FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ revision: 1 });

    value.db
      .prepare(
        "UPDATE sync_mutation SET status = 'processing', result = NULL WHERE clientMutationId = ?",
      )
      .run(mutation.clientMutationId);
    const recovered = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [mutation],
    });
    expect(recovered.results[0]).toMatchObject({
      status: "applied",
      revision: 1,
    });

    value.db
      .prepare(
        "INSERT INTO session_lease (sessionId, deviceId, revision, updatedAt) VALUES (?, ?, 1, 0)",
      )
      .run(started.sessionId, deviceId);
    const stale = {
      ...mutation,
      clientMutationId: "00000000-0000-4000-8000-000000000012",
      deviceId: "00000000-0000-4000-8000-000000000002",
      occurredAt: "2026-01-01T00:00:00.000Z",
      payload: { ...mutation.payload, weightKg: 30, rep: 6 },
    };
    const overwritten = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId: stale.deviceId,
      deviceName: "Other browser",
      mutations: [stale],
    });
    expect(overwritten.results[0]).toMatchObject({
      status: "applied",
      revision: 2,
    });
    expect(
      value.db
        .prepare(
          "SELECT actualWeightGrams, actualRep FROM set_log WHERE id = ?",
        )
        .get(set?.id ?? ""),
    ).toEqual({ actualWeightGrams: 30000, actualRep: 6 });
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId: mutation.entityId,
      expectedRevision: 0,
      action: "skip",
      skipReason: "time",
    });
    expect(
      value.db
        .prepare(
          "SELECT status, actualWeightGrams, rpe, restEndsAt FROM set_log WHERE id = ?",
        )
        .get(mutation.entityId),
    ).toEqual({
      status: "skipped",
      actualWeightGrams: null,
      rpe: null,
      restEndsAt: null,
    });
    await recordSetForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      setId: mutation.entityId,
      expectedRevision: 0,
      action: "complete",
      weightKg: 25,
      rep: 7,
      rpe: 8,
    });
    expect(
      value.db
        .prepare(
          "SELECT status, actualWeightGrams, skipReason FROM set_log WHERE id = ?",
        )
        .get(mutation.entityId),
    ).toEqual({
      status: "completed",
      actualWeightGrams: 25000,
      skipReason: null,
    });
    const following = {
      ...mutation,
      clientMutationId: crypto.randomUUID(),
      payload: { ...mutation.payload, action: "undo" as const },
    };
    const undone = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId,
      deviceName: "Original browser",
      mutations: [following],
    });
    expect(undone.results[0]).toMatchObject({ status: "applied", revision: 5 });
    expect(
      value.db
        .prepare("SELECT status, actualWeightGrams FROM set_log WHERE id = ?")
        .get(set?.id ?? ""),
    ).toEqual({ status: "pending", actualWeightGrams: null });
    await updateWorkoutForOwner(value.DB, "owner-a", {
      sessionId: started.sessionId,
      action: "pause",
      expectedRevision: 0,
    });
    expect(
      value.db
        .prepare("SELECT status FROM workout_session WHERE id = ?")
        .get(started.sessionId),
    ).toEqual({ status: "paused" });
    expect(
      value.db.prepare("SELECT COUNT(*) AS count FROM sync_conflict").get(),
    ).toEqual({ count: 0 });
  });

  it("keeps transient sync failures retryable instead of recording conflicts", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const set = workout?.exercises[0]?.sets.find(
      (item) => item.kind === "work",
    );
    value.db
      .prepare(
        "UPDATE session_exercise SET exerciseSnapshot = '{' WHERE id = ?",
      )
      .run(set?.sessionExerciseId ?? "");
    const deviceId = "00000000-0000-4000-8000-000000000041";
    const clientMutationId = "00000000-0000-4000-8000-000000000042";
    await expect(
      syncMutationsForOwner(value.DB, "owner-a", {
        deviceId,
        deviceName: "Test browser",
        mutations: [
          {
            clientMutationId,
            deviceId,
            entityType: "set",
            entityId: set?.id ?? "",
            operation: "record-set",
            baseRevision: 0,
            occurredAt: new Date().toISOString(),
            payload: {
              sessionId: started.sessionId,
              setId: set?.id ?? "",
              action: "complete",
              rpe: 8,
            },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(SyntaxError);
    expect(
      value.db
        .prepare("SELECT status FROM sync_mutation WHERE clientMutationId = ?")
        .get(clientMutationId),
    ).toEqual({ status: "processing" });
    expect(
      value.db.prepare("SELECT COUNT(*) AS count FROM sync_conflict").get(),
    ).toEqual({ count: 0 });
  });

  it("accepts a legacy outbox mutation without newer optional fields", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const set = workout?.exercises[0]?.sets.find(
      (item) => item.kind === "work",
    );
    expect(set).toBeDefined();

    const result = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId: "00000000-0000-4000-8000-000000000051",
      deviceName: "Legacy browser",
      mutations: [
        {
          clientMutationId: "00000000-0000-4000-8000-000000000052",
          deviceId: "00000000-0000-4000-8000-000000000051",
          entityType: "set",
          entityId: set?.id ?? "",
          operation: "record-set",
          baseRevision: 0,
          occurredAt: new Date().toISOString(),
          payload: {
            sessionId: started.sessionId,
            setId: set?.id ?? "",
            action: "complete",
            rpe: 8,
          },
        },
      ],
    });

    expect(result.results[0]).toMatchObject({ status: "applied", revision: 1 });
  });

  it("supports legacy lease transfers at the expected synchronized revision", async () => {
    const value = fixture();
    currentDb = value.db;
    const started = await startWorkoutForOwner(value.DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const workout = (await getWorkoutDashboardForOwner(value.DB, "owner-a"))
      .activeSession;
    const set = workout?.exercises[0]?.sets.find(
      (item) => item.kind === "work",
    );
    expect(set).toBeDefined();
    const sourceDeviceId = "00000000-0000-4000-8000-000000000021";
    await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId: sourceDeviceId,
      deviceName: "Old browser",
      mutations: [
        {
          clientMutationId: "00000000-0000-4000-8000-000000000022",
          deviceId: sourceDeviceId,
          entityType: "set",
          entityId: set?.id ?? "",
          operation: "record-set",
          baseRevision: 0,
          occurredAt: new Date().toISOString(),
          payload: {
            sessionId: started.sessionId,
            setId: set?.id ?? "",
            action: "complete",
            rpe: 8,
          },
        },
      ],
    });
    value.db
      .prepare(
        "INSERT INTO session_lease (sessionId, deviceId, revision, updatedAt) VALUES (?, ?, 1, 0)",
      )
      .run(started.sessionId, sourceDeviceId);
    const targetDeviceId = "00000000-0000-4000-8000-000000000023";
    await expect(
      transferSessionLeaseForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        sourceDeviceId,
        targetDeviceId,
        targetDeviceName: "New browser",
        expectedRevision: 1,
      }),
    ).resolves.toEqual({ sessionId: started.sessionId, revision: 2 });
    expect(
      value.db
        .prepare(
          "SELECT deviceId, revision FROM session_lease WHERE sessionId = ?",
        )
        .get(started.sessionId),
    ).toEqual({ deviceId: targetDeviceId, revision: 2 });
    await expect(
      transferSessionLeaseForOwner(value.DB, "owner-a", {
        sessionId: started.sessionId,
        sourceDeviceId,
        targetDeviceId,
        targetDeviceName: "New browser",
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("updates a device only for its owner and preserves the last sync time", async () => {
    const { db, DB } = fixture();
    currentDb = db;
    const deviceId = "00000000-0000-4000-8000-000000000088";
    await Promise.all([
      getOfflineBootstrapForOwner(DB, "owner-a", deviceId, "First"),
      getOfflineBootstrapForOwner(DB, "owner-a", deviceId, "First"),
    ]);
    db.prepare("UPDATE device SET lastSyncedAt = 123 WHERE id = ?").run(
      deviceId,
    );
    await expect(
      getOfflineBootstrapForOwner(DB, "owner-b", deviceId, "Other"),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      db.prepare("SELECT ownerId, name FROM device WHERE id = ?").get(deviceId),
    ).toEqual({ ownerId: "owner-a", name: "First" });
    const { device } = await getOfflineBootstrapForOwner(
      DB,
      "owner-a",
      deviceId,
      "Renamed",
    );
    expect(device).toEqual({
      id: deviceId,
      name: "Renamed",
      lastSyncedAt: 123,
    });
  });

  it("includes an offline start template in the owner-scoped bootstrap", async () => {
    const value = fixture();
    currentDb = value.db;
    const bootstrap = await getOfflineBootstrapForOwner(
      value.DB,
      "owner-a",
      "00000000-0000-4000-8000-000000000031",
      "Test browser",
    );
    expect(bootstrap.startTemplate).toMatchObject({
      dayId: "day-1",
      week: 1,
      revision: 0,
      sourceFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(
      bootstrap.startTemplate?.exercises.map((exercise) =>
        exercise.sets.map((set) => set.kind),
      ),
    ).toEqual([["work", "work"], ["work"]]);
    const selected = await getOfflineBootstrapForOwner(
      value.DB,
      "owner-a",
      "00000000-0000-4000-8000-000000000031",
      "Test browser",
      "day-2",
    );
    expect(selected.startTemplate?.dayId).toBe("day-2");
  });

  it.each([
    1, 2,
  ])("matches offline and persisted recommendations in week %i", async (week) => {
    const { db, DB } = fixture();
    currentDb = db;
    db.prepare("UPDATE cycle SET currentWeek = ? WHERE ownerId = ?").run(
      week,
      "owner-a",
    );
    const { startTemplate } = await getOfflineBootstrapForOwner(
      DB,
      "owner-a",
      "00000000-0000-4000-8000-000000000031",
      "Test browser",
      "day-1",
    );
    if (!startTemplate) throw new Error("Missing start template");
    await startWorkoutForOwner(DB, "owner-a", {
      dayId: startTemplate.dayId,
      sourceFingerprint: startTemplate.sourceFingerprint,
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const { activeSession } = await getWorkoutDashboardForOwner(DB, "owner-a");
    expect(activeSession?.exercises).toMatchObject(
      startTemplate.exercises.map(({ exerciseId, recommendation, sets }) => ({
        exerciseId,
        recommendation,
        sets: sets.map(
          ({
            kind,
            recommendedWeightGrams,
            recommendedRep,
            targetRpe,
            restSeconds,
          }) => ({
            kind,
            recommendedWeightGrams,
            recommendedRep,
            targetRpe,
            restSeconds,
          }),
        ),
      })),
    );
  });

  it("keeps an offline start template as a conflict after history changes", async () => {
    const value = fixture();
    currentDb = value.db;
    insertHistoryRecord(value.db, 60, Date.parse("2026-09-01T01:00:00.000Z"));
    const deviceId = "00000000-0000-4000-8000-000000000061";
    const bootstrap = await getOfflineBootstrapForOwner(
      value.DB,
      "owner-a",
      deviceId,
      "Test browser",
    );
    const template = bootstrap.startTemplate;
    expect(template).not.toBeNull();
    await updateHistoryForOwner(
      value.DB,
      "owner-a",
      updateHistoryInputSchema.parse({
        sessionId: "history-session-60",
        expectedRevision: 1,
        sets: [
          {
            setId: "history-set-60",
            status: "skipped",
            skipReason: "time",
          },
        ],
      }),
    );
    const mutationId = "00000000-0000-4000-8000-000000000062";
    const result = await syncMutationsForOwner(value.DB, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [
        {
          clientMutationId: mutationId,
          deviceId,
          entityType: "workout",
          entityId: template?.id ?? "",
          operation: "start-workout",
          baseRevision: 0,
          occurredAt: "2026-09-04T01:02:03.000Z",
          payload: {
            dayId: template?.dayId ?? "",
            sourceFingerprint: template?.sourceFingerprint,
            sessionId: template?.id,
            sessionExerciseIds: template?.exercises.map((item) => item.id),
            setIds: template?.exercises.flatMap((item) =>
              item.sets.map((set) => set.id),
            ),
            readiness: {
              bodyWeightKg: null,
              sleep: null,
              fatigue: null,
            },
          },
        },
      ],
    });
    expect(result.results[0]?.status).toBe("conflict");
    expect(
      value.db
        .prepare("SELECT id FROM workout_session WHERE id = ?")
        .get(template?.id ?? ""),
    ).toBeUndefined();
  });

  it("rejects a history change between fingerprint validation and start", async () => {
    const value = fixture();
    currentDb = value.db;
    insertHistoryRecord(value.db, 40, Date.parse("2026-09-01T01:00:00.000Z"));
    const deviceId = "00000000-0000-4000-8000-000000000071";
    const bootstrap = await getOfflineBootstrapForOwner(
      value.DB,
      "owner-a",
      deviceId,
      "Test browser",
    );
    const template = bootstrap.startTemplate;
    expect(template).not.toBeNull();
    let injected = false;
    const raceDb = {
      prepare: value.DB.prepare.bind(value.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          value.db
            .prepare(
              "UPDATE workout_session SET revision = revision + 1 WHERE id = ?",
            )
            .run("history-session-40");
        }
        return value.DB.batch(statements);
      },
    } as unknown as D1Database;
    const result = await syncMutationsForOwner(raceDb, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [
        {
          clientMutationId: "00000000-0000-4000-8000-000000000072",
          deviceId,
          entityType: "workout",
          entityId: template?.id ?? "",
          operation: "start-workout",
          baseRevision: 0,
          occurredAt: "2026-09-04T01:02:03.000Z",
          payload: {
            dayId: template?.dayId ?? "",
            sourceFingerprint: template?.sourceFingerprint,
            sessionId: template?.id,
            sessionExerciseIds: template?.exercises.map((item) => item.id),
            setIds: template?.exercises.flatMap((item) =>
              item.sets.map((set) => set.id),
            ),
            readiness: {
              bodyWeightKg: null,
              sleep: null,
              fatigue: null,
            },
          },
        },
      ],
    });
    expect(result.results[0]?.status).toBe("conflict");
    expect(
      value.db
        .prepare("SELECT id FROM workout_session WHERE id = ?")
        .get(template?.id ?? ""),
    ).toBeUndefined();
  });

  it("creates an offline-started session and lease in the same batch", async () => {
    const value = fixture();
    currentDb = value.db;
    const deviceId = "00000000-0000-4000-8000-000000000051";
    const bootstrap = await getOfflineBootstrapForOwner(
      value.DB,
      "owner-a",
      deviceId,
      "Test browser",
    );
    const template = bootstrap.startTemplate;
    expect(template).not.toBeNull();
    const clientMutationId = "00000000-0000-4000-8000-000000000052";
    const occurredAt = "2026-09-04T01:02:03.000Z";
    let checkedCommit = false;
    const checkedDb = {
      prepare: value.DB.prepare.bind(value.DB),
      batch: async (statements: D1PreparedStatement[]) => {
        const results = await value.DB.batch(statements);
        const created = value.db
          .prepare("SELECT id FROM workout_session WHERE id = ?")
          .get(template?.id ?? "");
        if (created) {
          expect(
            value.db
              .prepare(
                "SELECT status FROM sync_mutation WHERE clientMutationId = ?",
              )
              .get(clientMutationId),
          ).toEqual({ status: "applied" });
          checkedCommit = true;
        }
        return results;
      },
    } as D1Database;
    const result = await syncMutationsForOwner(checkedDb, "owner-a", {
      deviceId,
      deviceName: "Test browser",
      mutations: [
        {
          clientMutationId,
          deviceId,
          entityType: "workout",
          entityId: template?.id ?? "",
          operation: "start-workout",
          baseRevision: 0,
          occurredAt,
          payload: {
            dayId: template?.dayId ?? "",
            sourceFingerprint: template?.sourceFingerprint,
            sessionId: template?.id,
            sessionExerciseIds: template?.exercises.map((item) => item.id),
            setIds: template?.exercises.flatMap((item) =>
              item.sets.map((set) => set.id),
            ),
            readiness: {
              bodyWeightKg: null,
              sleep: null,
              fatigue: null,
            },
          },
        },
      ],
    });
    expect(result.results[0]).toMatchObject({ status: "applied", revision: 0 });
    expect(checkedCommit).toBe(true);
    expect(
      value.db
        .prepare(
          `SELECT ws.operationId, ws.startedAt, sl.deviceId, sl.revision
           FROM workout_session ws JOIN session_lease sl ON sl.sessionId = ws.id
           WHERE ws.id = ?`,
        )
        .get(template?.id ?? ""),
    ).toEqual({
      operationId: clientMutationId,
      startedAt: Date.parse(occurredAt),
      deviceId,
      revision: 0,
    });
  });

  describe("history reads", () => {
    it("only evaluates set statuses for the requested page", async () => {
      const { db, DB } = fixture();
      currentDb = db;
      for (let index = 0; index < 23; index += 1) {
        insertHistoryRecord(db, index, index);
      }
      let evaluated = 0;
      db.function("observe_status", (status) => {
        evaluated += 1;
        return status;
      });
      db.exec(`ALTER TABLE set_log RENAME TO stored_set_log;
        CREATE VIEW set_log AS
        SELECT sessionExerciseId, observe_status(status) AS status FROM stored_set_log`);
      const result = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({ limit: 1 }),
      );
      expect(result.items[0]).toMatchObject({
        id: "history-session-22",
        completedSetCount: 1,
        skipCount: 0,
      });
      // One displayed row plus the next-page sentinel, two status sums each.
      expect(evaluated).toBe(4);
    });

    it("paginates by startedAt and id without duplicates", async () => {
      const value = fixture();
      currentDb = value.db;
      const { db, DB } = value;
      const startedAt = Date.parse("2026-09-08T01:00:00.000Z");
      for (let index = 0; index < 23; index += 1) {
        insertHistoryRecord(db, index, startedAt, {
          bodyWeightGrams: index === 0 ? 0 : undefined,
          note: index === 0 ? "n".repeat(140) : undefined,
        });
      }
      const cancelledId = insertHistoryRecord(db, 23, startedAt, {
        status: "cancelled",
      });

      const firstPage = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({ limit: 20 }),
      );
      expect(firstPage.exercises).toEqual([
        { id: "exercise-press", name: "Press" },
      ]);
      expect(firstPage.cycles).toContainEqual(
        expect.objectContaining({ id: "cycle-a", name: "Program A" }),
      );
      expect(firstPage.items[0]?.exerciseNames).toBe("Press");
      expect(firstPage.items).toHaveLength(20);
      expect(firstPage.items[0]?.id).toBe("history-session-22");
      expect(firstPage.items.at(-1)?.id).toBe("history-session-03");
      expect(firstPage.items[0]).toMatchObject({
        completedSetCount: 1,
        skipCount: 0,
      });
      expect(firstPage.nextCursor).not.toBeNull();

      const secondPage = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({
          limit: 20,
          cursor: firstPage.nextCursor,
        }),
      );
      expect(secondPage.items).toHaveLength(3);
      expect(
        new Set(
          [...firstPage.items, ...secondPage.items].map((item) => item.id),
        ),
      ).toHaveProperty("size", 23);
      expect(secondPage.nextCursor).toBeNull();

      const allCompleted = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({ limit: 50 }),
      );
      expect(
        allCompleted.items.find((item) => item.id === "history-session-00"),
      ).toMatchObject({
        bodyWeightGrams: 0,
        noteExcerpt: "n".repeat(100),
      });

      const withCancelled = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({ includeCancelled: true, limit: 50 }),
      );
      expect(withCancelled.items).toHaveLength(24);
      expect(withCancelled.items[0]).toMatchObject({
        id: cancelledId,
        status: "cancelled",
        skipCount: 1,
      });
    });

    it("applies JST date boundaries, filters, and owner scope in SQL", async () => {
      const value = fixture();
      currentDb = value.db;
      const { db, DB } = value;
      const beforeId = insertHistoryRecord(
        db,
        30,
        Date.parse("2026-09-07T14:59:59.999Z"),
      );
      const afterId = insertHistoryRecord(
        db,
        31,
        Date.parse("2026-09-07T15:00:00.000Z"),
        { exerciseId: "exercise-row" },
      );

      const boundary = await getHistoryForOwner(
        DB,
        "owner-a",
        getHistoryInputSchema.parse({
          from: "2026-09-08",
          to: "2026-09-08",
          cycleId: "history-cycle-31",
          limit: 50,
        }),
      );
      expect(boundary.items.map((item) => item.id)).toEqual([afterId]);
      expect(
        (
          await getHistoryForOwner(
            DB,
            "owner-a",
            getHistoryInputSchema.parse({
              exerciseId: "exercise-row",
              limit: 50,
            }),
          )
        ).items.map((item) => item.id),
      ).toContain(afterId);
      expect(boundary.items.map((item) => item.id)).not.toContain(beforeId);
      expect(
        (
          await getHistoryForOwner(
            DB,
            "owner-b",
            getHistoryInputSchema.parse({
              cycleId: "history-cycle-31",
              includeCancelled: true,
              cursor: { startedAt: Number.MAX_SAFE_INTEGER, id: afterId },
            }),
          )
        ).items,
      ).toEqual([]);
      expect(
        (
          await getHistoryForOwner(
            DB,
            "owner-b",
            getHistoryInputSchema.parse({}),
          )
        ).items,
      ).toEqual([]);
    });

    it("returns snapshot details and hides another owner's session", async () => {
      const value = fixture();
      currentDb = value.db;
      const { DB } = value;
      const started = await startWorkoutForOwner(DB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: 70.5, sleep: 4, fatigue: 2 },
      });
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        action: "partial",
        reason: "time",
        note: "途中で終了",
      });

      const detail = await getHistoryDetailForOwner(
        DB,
        "owner-a",
        started.sessionId,
      );
      expect(detail).toMatchObject({
        id: started.sessionId,
        status: "partially-completed",
        readiness: { bodyWeightGrams: 70500, sleep: 4, fatigue: 2 },
        review: { note: "途中で終了" },
        tombstone: null,
      });
      expect(detail.exercises[0]?.exercise.name).toBe("Press");
      expect(detail.exercises[0]?.sets.length).toBeGreaterThan(0);
      await expect(
        getHistoryDetailForOwner(DB, "owner-b", started.sessionId),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("edits terminal sets and review data with an owner revision check", async () => {
      const value = fixture();
      currentDb = value.db;
      const { DB } = value;
      const started = await startWorkoutForOwner(DB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: 70, sleep: 4, fatigue: 2 },
      });
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        action: "partial",
        reason: "time",
        note: "途中で終了",
      });
      const detail = await getHistoryDetailForOwner(
        DB,
        "owner-a",
        started.sessionId,
      );
      const set = detail.exercises[0]?.sets.find(
        (candidate) => candidate.kind === "work",
      );
      if (!set) throw new Error("expected a work set");

      const edited = await updateHistoryForOwner(
        DB,
        "owner-a",
        updateHistoryInputSchema.parse({
          sessionId: started.sessionId,
          expectedRevision: detail.revision,
          sets: [
            {
              setId: set.id,
              status: "completed",
              weightKg: 20,
              rep: 8,
              rpe: 8,
            },
          ],
          readiness: { bodyWeightKg: 71 },
          review: { quickReview: "良い", note: "編集後の記録" },
        }),
      );
      expect(edited.revision).toBe(detail.revision + 1);
      expect(edited.readiness).toMatchObject({ bodyWeightGrams: 71000 });
      expect(edited.review).toEqual({
        quickReview: "良い",
        note: "編集後の記録",
      });
      expect(
        edited.exercises[0]?.sets.find((item) => item.id === set.id),
      ).toMatchObject({
        status: "completed",
        actualWeightGrams: 20000,
        actualRep: 8,
        rpe: 8,
      });

      const overwritten = await updateHistoryForOwner(
        DB,
        "owner-a",
        updateHistoryInputSchema.parse({
          sessionId: started.sessionId,
          expectedRevision: detail.revision,
          sets: [
            {
              setId: set.id,
              status: "completed",
              weightKg: 22,
              rep: 8,
              rpe: 8,
            },
          ],
        }),
      );
      expect(
        overwritten.exercises[0]?.sets.find((item) => item.id === set.id)
          ?.actualWeightGrams,
      ).toBe(22000);
    });

    it("preserves imported missing timestamps and rejects incomplete work edits", async () => {
      const value = fixture();
      currentDb = value.db;
      const sessionId = insertHistoryRecord(
        value.db,
        50,
        Date.parse("2026-09-05T01:00:00.000Z"),
      );
      const setId = "history-set-50";
      value.db
        .prepare(
          "UPDATE set_log SET actualWeightGrams = NULL, actualRep = NULL, rpe = NULL, completedAt = NULL WHERE id = ?",
        )
        .run(setId);

      await updateHistoryForOwner(
        value.DB,
        "owner-a",
        updateHistoryInputSchema.parse({
          sessionId,
          expectedRevision: 1,
          sets: [],
          review: { note: "メモだけ" },
        }),
      );
      expect(
        value.db
          .prepare("SELECT completedAt FROM set_log WHERE id = ?")
          .get(setId),
      ).toEqual({ completedAt: null });
      await expect(
        updateHistoryForOwner(
          value.DB,
          "owner-a",
          updateHistoryInputSchema.parse({
            sessionId,
            expectedRevision: 2,
            sets: [
              {
                setId,
                status: "completed",
                weightKg: null,
                rep: null,
                rpe: 8,
              },
            ],
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("requires restoring a cancellation before editing its history", async () => {
      const value = fixture();
      currentDb = value.db;
      const { DB } = value;
      const started = await startWorkoutForOwner(DB, "owner-a", {
        dayId: "day-1",
        readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
      });
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        action: "partial",
        reason: "time",
      });
      const partial = await getHistoryDetailForOwner(
        DB,
        "owner-a",
        started.sessionId,
      );
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        expectedRevision: partial.revision,
        action: "cancel",
        note: "取消して確認",
      });
      const cancelled = await getHistoryDetailForOwner(
        DB,
        "owner-a",
        started.sessionId,
      );
      await expect(
        updateHistoryForOwner(
          DB,
          "owner-a",
          updateHistoryInputSchema.parse({
            sessionId: started.sessionId,
            expectedRevision: cancelled.revision,
            sets: [],
          }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await updateWorkoutForOwner(DB, "owner-a", {
        sessionId: started.sessionId,
        expectedRevision: cancelled.revision,
        action: "restore",
      });
      const restored = await getHistoryDetailForOwner(
        DB,
        "owner-a",
        started.sessionId,
      );
      expect(restored.status).toBe("partially-completed");
    });

    it("rejects impossible date ranges", () => {
      expect(
        getHistoryInputSchema.safeParse({ from: "2026-02-30" }).success,
      ).toBe(false);
      expect(
        getHistoryInputSchema.safeParse({
          from: "2026-09-09",
          to: "2026-09-08",
        }).success,
      ).toBe(false);
    });
  });

  describe("analytics reads", () => {
    it("returns numeric charts and keeps zero bodyweight", async () => {
      const value = fixture();
      currentDb = value.db;
      const { db, DB } = value;
      insertHistoryRecord(db, 40, Date.parse("2026-09-07T14:00:00.000Z"), {
        bodyWeightGrams: 0,
      });
      const currentId = insertHistoryRecord(
        db,
        41,
        Date.parse("2026-09-08T14:00:00.000Z"),
        { bodyWeightGrams: 70_500 },
      );
      const result = await getAnalyticsForOwner(
        DB,
        "owner-a",
        getAnalyticsInputSchema.parse({
          exerciseId: "exercise-press",
          from: "2026-09-08",
          to: "2026-09-08",
        }),
      );
      expect(result.charts.weightRep).toMatchObject([
        { sessionId: currentId, weightKg: 20, rep: 8 },
      ]);
      expect(result.charts.e1rm[0]?.e1rmKg).toBeCloseTo(20 * (1 + 8 / 30));
      expect(result.charts.bodyWeight).toEqual([
        {
          id: currentId,
          sessionId: currentId,
          startedAt: Date.parse("2026-09-08T14:00:00.000Z"),
          weightKg: 70.5,
        },
      ]);
    });

    it("rejects an analytics range above the configured limit", async () => {
      const value = fixture();
      currentDb = value.db;
      await expect(
        getAnalyticsForOwner(
          value.DB,
          "owner-a",
          getAnalyticsInputSchema.parse({
            from: "2025-01-01",
            to: "2026-09-08",
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("uses earlier records from unselected cycles as the PR baseline", async () => {
      const value = fixture();
      currentDb = value.db;
      insertHistoryRecord(value.db, 40, Date.parse("2026-09-07T14:00:00.000Z"));
      insertHistoryRecord(value.db, 41, Date.parse("2026-09-08T14:00:00.000Z"));
      const result = await getAnalyticsForOwner(
        value.DB,
        "owner-a",
        getAnalyticsInputSchema.parse({
          exerciseId: "exercise-press",
          from: "2026-09-07",
          to: "2026-09-08",
          cycleIds: ["history-cycle-41"],
        }),
      );
      expect(result.charts.repPr).toMatchObject([
        { sessionId: "history-session-41", isBaseline: false, isPr: false },
      ]);
    });

    it("aggregates large history before the selected range", async () => {
      const value = fixture();
      currentDb = value.db;
      const startedAt = Date.parse("2026-09-07T14:00:00.000Z");
      insertHistoryRecord(value.db, 40, startedAt);
      const insertSet = value.db.prepare(
        "INSERT INTO set_log (id, sessionExerciseId, kind, orderIndex, status, actualWeightGrams, actualRep, completedAt) VALUES (?, 'history-exercise-40', 'work', ?, 'completed', 20000, 8, ?)",
      );
      for (let index = 1; index <= 10_000; index += 1) {
        insertSet.run(`history-extra-${index}`, index, startedAt + 60_000);
      }

      const result = await getAnalyticsForOwner(
        value.DB,
        "owner-a",
        getAnalyticsInputSchema.parse({
          exerciseId: "exercise-press",
          from: "2026-09-08",
          to: "2026-09-08",
        }),
      );
      expect(result.charts.repPr).toEqual([]);
    });
  });
});

describe("adversarial review regressions", () => {
  it.each([
    ["partial", false],
    ["partial", true],
    ["complete", false],
    ["complete", true],
  ] as const)("releases a restored %s lease (other device: %s)", async (action, otherDevice) => {
    const { db, DB } = fixture();
    currentDb = db;
    const { sessionId } = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    if (action === "complete") {
      db.prepare(
        "UPDATE set_log SET status = 'skipped', skipReason = 'time' WHERE sessionExerciseId IN (SELECT id FROM session_exercise WHERE sessionId = ?)",
      ).run(sessionId);
    }
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId,
      action,
      reason: "time",
    });
    const deviceId = crypto.randomUUID();
    for (const action of ["cancel", "restore"] as const) {
      const revision =
        (await getWorkoutDashboardForOwner(DB, "owner-a")).recentSession
          ?.revision ?? -1;
      const response = await syncMutationsForOwner(DB, "owner-a", {
        deviceId,
        deviceName: "Review device",
        mutations: [
          {
            clientMutationId: crypto.randomUUID(),
            deviceId,
            entityType: "workout",
            entityId: sessionId,
            operation: "update-workout",
            baseRevision: revision,
            occurredAt: new Date().toISOString(),
            payload: { sessionId, action, note: "Review cancellation" },
          },
        ],
      });
      expect(response.results[0].status).toBe("applied");
    }
    const session = db
      .prepare("SELECT status, revision FROM workout_session WHERE id = ?")
      .get(sessionId);
    const lease = db
      .prepare(
        "SELECT deviceId, revision FROM session_lease WHERE sessionId = ?",
      )
      .get(sessionId);
    expect(session?.status).toBe(
      action === "partial" ? "partially-completed" : "completed",
    );
    expect(lease).toBeUndefined();
    await updateHistoryForOwner(DB, "owner-a", {
      sessionId,
      expectedRevision: Number(session?.revision),
      sets: [],
      review: { note: "Edit history" },
    });
    const retryDeviceId = otherDevice ? crypto.randomUUID() : deviceId;
    const retry = await syncMutationsForOwner(DB, "owner-a", {
      deviceId: retryDeviceId,
      deviceName: "Review device",
      mutations: [
        {
          clientMutationId: crypto.randomUUID(),
          deviceId: retryDeviceId,
          entityType: "workout",
          entityId: sessionId,
          operation: "update-workout",
          baseRevision: Number(session?.revision) + 1,
          occurredAt: new Date().toISOString(),
          payload: { sessionId, action: "cancel", note: "Cancel from today" },
        },
      ],
    });
    expect(retry.results[0].status).toBe("applied");
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId,
      action: "restore",
    });
    await expect(
      updateWorkoutForOwner(DB, "owner-a", {
        sessionId,
        action: "cancel",
        note: "History cancellation",
      }),
    ).resolves.toBeDefined();
  });

  it("acknowledges 60 mutations in bounded responses after response loss", async () => {
    const { db, DB } = fixture();
    currentDb = db;
    const { sessionId } = await startWorkoutForOwner(DB, "owner-a", {
      dayId: "day-1",
      readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
    });
    const deviceId = crypto.randomUUID();
    const initial = db
      .prepare("SELECT revision FROM workout_session WHERE id = ?")
      .get(sessionId);
    const mutations = Array.from({ length: 60 }, (_, index) => ({
      clientMutationId: crypto.randomUUID(),
      deviceId,
      entityType: "workout" as const,
      entityId: sessionId,
      operation: "update-workout" as const,
      baseRevision: Number(initial?.revision) + index,
      occurredAt: new Date().toISOString(),
      payload: { sessionId, action: index % 2 === 0 ? "pause" : "resume" },
    }));
    const data = { deviceId, deviceName: "Review device", mutations };
    for (const mutation of mutations) {
      let queries = 0;
      const limited = d1Adapter(db, () => {
        if (++queries > 45) throw new Error("D1 query budget exceeded");
      });
      const response = await syncMutationsForOwner(limited, "owner-a", {
        ...data,
        mutations: [mutation],
      });
      expect(response.results[0].status).toBe("applied");
    }
    const pending = [...mutations];
    while (pending.length) {
      let queries = 0;
      const limited = d1Adapter(db, () => {
        if (++queries > 45) throw new Error("D1 query budget exceeded");
      });
      const response = await syncMutationsForOwner(limited, "owner-a", {
        ...data,
        mutations: pending,
      });
      expect(response.results).toHaveLength(1);
      expect(response.results[0].clientMutationId).toBe(
        pending[0].clientMutationId,
      );
      expect(response.results[0].status).toBe("applied");
      pending.splice(0, response.results.length);
    }
    expect(
      db
        .prepare("SELECT revision FROM workout_session WHERE id = ?")
        .get(sessionId)?.revision,
    ).toBe(Number(initial?.revision) + 60);
  });

  it.each([
    99, 100,
  ])("edits %i history sets within the D1 binding limit", async (count) => {
    const { db, DB } = fixture();
    currentDb = db;
    const sessionId = insertHistoryRecord(
      db,
      1,
      Date.parse("2026-09-01T00:00:00Z"),
    );
    const inserts = db.prepare(
      "INSERT INTO set_log (id, sessionExerciseId, kind, orderIndex, status, actualWeightGrams, actualRep, rpe) VALUES (?, 'history-exercise-01', 'work', ?, 'completed', 20000, 8, 8)",
    );
    for (let index = 1; index < 50; index++)
      inserts.run(`review-set-${index}`, index);
    db.prepare(
      "INSERT INTO session_exercise (id, sessionId, slotId, exerciseId, orderIndex, status, exerciseSnapshot, slotSnapshot, recommendationSnapshot) VALUES ('review-row', ?, 'slot-row', 'exercise-row', 1, 'completed', '{}', '{}', '{}')",
    ).run(sessionId);
    const rowInserts = db.prepare(
      "INSERT INTO set_log (id, sessionExerciseId, kind, orderIndex, status, actualWeightGrams, leftRep, rightRep, rpe) VALUES (?, 'review-row', 'work', ?, 'completed', 12000, 8, 8, 8)",
    );
    for (let index = 0; index < count - 50; index++)
      rowInserts.run(`review-row-set-${index}`, index);
    db.exec("UPDATE set_log SET rpe = 8");
    const edits = db
      .prepare(
        "SELECT id FROM set_log WHERE sessionExerciseId IN ('history-exercise-01', 'review-row')",
      )
      .all()
      .map((row) => ({
        setId: String(row.id),
        status: "completed" as const,
        rep: 9,
        leftRep: 9,
        rightRep: 9,
      }));
    const data = updateHistoryInputSchema.parse({
      sessionId,
      expectedRevision: 1,
      sets: edits,
    });
    const capped = {
      ...DB,
      prepare(query: string) {
        const statement = DB.prepare(query);
        return {
          ...statement,
          bind(...values: unknown[]) {
            if (values.length > 100)
              throw new Error(
                `D1 bound parameter limit exceeded: ${values.length}`,
              );
            return statement.bind(...values);
          },
        };
      },
    } as D1Database;
    await expect(
      updateHistoryForOwner(capped, "owner-a", data),
    ).resolves.toBeDefined();
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM set_log WHERE actualRep = 9 OR leftRep = 9",
        )
        .get()?.count,
    ).toBe(count);
  });
});

it("starts and returns conflicts for 32 exercises within D1 query and binding limits", async () => {
  const { db } = fixture();
  currentDb = db;
  db.exec(
    "UPDATE exercise_slot SET dayId = 'day-1', orderIndex = 2 WHERE id = 'slot-squat'",
  );
  for (let index = 3; index < 32; index++) {
    const id = `large-${index}`;
    db.prepare(
      "INSERT INTO exercise (id, ownerId, name, weightMode, unit, minIncrementGrams, createdAt, updatedAt) VALUES (?, 'owner-a', ?, 'external', 'kg', 1000, 0, 0)",
    ).run(id, id);
    db.prepare(
      "INSERT INTO exercise_slot (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds) VALUES (?, 'day-1', ?, ?, 1, 5, 8, 8, 60, 90)",
    ).run(id, index, id);
    db.prepare(
      "INSERT INTO cycle_slot_selection (id, cycleId, slotId, exerciseId, snapshot, createdAt) VALUES (?, 'cycle-a', ?, ?, ?, 0)",
    ).run(
      id,
      id,
      id,
      selectionSnapshot({
        dayId: "day-1",
        dayName: "Day 1",
        dayOrderIndex: 0,
        slotId: id,
        slotName: id,
        slotOrderIndex: index,
        exerciseId: id,
        exerciseName: id,
      }),
    );
    db.prepare(
      "INSERT INTO cycle_target (id, cycleId, slotId, week, weightGrams, rep, targetRpe, approved, snapshot, createdAt) VALUES (?, 'cycle-a', ?, 1, 20000, 5, 8, 1, '{}', 0)",
    ).run(id, id);
  }
  let queries = 0;
  const adapter = d1Adapter(db, () => {
    if (++queries > 45) throw new Error("D1 query budget exceeded");
  });
  const DB = {
    ...adapter,
    prepare(query: string) {
      const statement = adapter.prepare(query);
      return {
        ...statement,
        bind(...values: unknown[]) {
          if (values.length > 100)
            throw new Error(`Too many bindings: ${values.length}`);
          return statement.bind(...values);
        },
      };
    },
  } as D1Database;
  const deviceId = crypto.randomUUID();
  const bootstrap = await getOfflineBootstrapForOwner(
    DB,
    "owner-a",
    deviceId,
    "Large workout",
  );
  const template = bootstrap.startTemplate;
  if (!template) throw new Error("Missing template");
  expect(template.exercises).toHaveLength(32);
  queries = 0;
  const started = await syncMutationsForOwner(DB, "owner-a", {
    deviceId,
    deviceName: "Large workout",
    mutations: [
      {
        clientMutationId: crypto.randomUUID(),
        deviceId,
        entityType: "workout",
        entityId: template.id,
        operation: "start-workout",
        baseRevision: 0,
        occurredAt: new Date().toISOString(),
        payload: {
          dayId: template.dayId,
          sourceFingerprint: template.sourceFingerprint,
          sessionId: template.id,
          sessionExerciseIds: template.exercises.map((row) => row.id),
          setIds: template.exercises.flatMap((row) =>
            row.sets.map((set) => set.id),
          ),
        },
      },
    ],
  });
  expect(started.results[0].status).toBe("applied");
  queries = 0;
  const conflict = await syncMutationsForOwner(DB, "owner-a", {
    deviceId,
    deviceName: "Large workout",
    mutations: [
      {
        clientMutationId: crypto.randomUUID(),
        deviceId,
        entityType: "workout",
        entityId: template.id,
        operation: "update-workout",
        baseRevision: 99,
        occurredAt: new Date().toISOString(),
        payload: { sessionId: template.id, action: "restore" },
      },
    ],
  });
  expect(conflict.results[0].status).toBe("conflict");
  const snapshot = conflict.results[0].serverSnapshot as {
    session: {
      exercises: Array<{
        id: string;
        sets: Array<{ sessionExerciseId: string }>;
      }>;
    };
  };
  expect(snapshot.session.exercises).toHaveLength(32);
  for (const exercise of snapshot.session.exercises) {
    expect(exercise.sets.length).toBeGreaterThan(0);
    expect(
      exercise.sets.every((set) => set.sessionExerciseId === exercise.id),
    ).toBe(true);
  }
});

it.each([
  "skip",
  "undo",
] as const)("clears current REST when %s races with completion", async (action) => {
  const { db, DB } = fixture();
  currentDb = db;
  const started = await startWorkoutForOwner(DB, "owner-a", {
    dayId: "day-1",
    readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
  });
  const dashboard = await getWorkoutDashboardForOwner(DB, "owner-a");
  const set = dashboard.activeSession?.exercises[0]?.sets.find(
    (s) => s.kind === "work",
  );
  if (!set) throw new Error("Expected work set");
  let once = false;
  const raced = {
    ...DB,
    batch: async (statements: D1PreparedStatement[]) => {
      if (!once) {
        once = true;
        await recordSetForOwner(DB, "owner-a", {
          sessionId: started.sessionId,
          setId: set.id,
          action: "complete",
          weightKg: 20,
          rep: 5,
          rpe: 8,
        });
      }
      return DB.batch(statements);
    },
  } as D1Database;
  await recordSetForOwner(raced, "owner-a", {
    sessionId: started.sessionId,
    setId: set.id,
    action,
    skipReason: "time",
  });
  const row = db
    .prepare("SELECT status, restEndsAt FROM set_log WHERE id = ?")
    .get(set.id);
  const session = db
    .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
    .get(started.sessionId);

  expect(row).toEqual({
    status: action === "skip" ? "skipped" : "pending",
    restEndsAt: null,
  });
  expect(session?.restEndsAt).toBeNull();
});
it("retries a pause against a concurrent set save", async () => {
  const { db, DB } = fixture();
  currentDb = db;
  const started = await startWorkoutForOwner(DB, "owner-a", {
    dayId: "day-1",
    readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
  });
  const d = await getWorkoutDashboardForOwner(DB, "owner-a");
  const set = d.activeSession?.exercises[0]?.sets.find(
    (s) => s.kind === "work",
  );
  if (!set) throw new Error("Expected work set");
  let once = false;
  const raced = {
    ...DB,
    batch: async (statements: D1PreparedStatement[]) => {
      if (!once) {
        once = true;
        await recordSetForOwner(DB, "owner-a", {
          sessionId: started.sessionId,
          setId: set.id,
          action: "complete",
          weightKg: 20,
          rep: 5,
          rpe: 8,
        });
      }
      return DB.batch(statements);
    },
  } as D1Database;
  const deviceId = crypto.randomUUID();
  const mutation = {
    clientMutationId: crypto.randomUUID(),
    deviceId,
    entityType: "workout" as const,
    entityId: started.sessionId,
    operation: "update-workout" as const,
    baseRevision: 0,
    occurredAt: new Date().toISOString(),
    payload: { sessionId: started.sessionId, action: "pause" },
  };
  const result = await syncMutationsForOwner(raced, "owner-a", {
    deviceId,
    deviceName: "test",
    mutations: [mutation],
  });
  const retry = await syncMutationsForOwner(DB, "owner-a", {
    deviceId,
    deviceName: "test",
    mutations: [mutation],
  });

  expect(result.results[0].status).toBe("applied");
  expect(retry.results[0].status).toBe("applied");
  expect(
    db
      .prepare("SELECT status FROM workout_session WHERE id=?")
      .get(started.sessionId),
  ).toEqual({ status: "paused" });
});

it("prevents an expired processing request from overwriting a newer save", async () => {
  const { db, DB } = fixture();
  currentDb = db;
  const started = await startWorkoutForOwner(DB, "owner-a", {
    dayId: "day-1",
    readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
  });
  const d = await getWorkoutDashboardForOwner(DB, "owner-a");
  const set = d.activeSession?.exercises[0]?.sets.find(
    (s) => s.kind === "work",
  );
  if (!set) throw new Error("Expected work set");
  const deviceId = crypto.randomUUID();
  const mutation = {
    clientMutationId: crypto.randomUUID(),
    deviceId,
    entityType: "set" as const,
    entityId: set.id,
    operation: "record-set" as const,
    baseRevision: 0,
    occurredAt: new Date().toISOString(),
    payload: {
      sessionId: started.sessionId,
      setId: set.id,
      action: "complete",
      weightKg: 20,
      rep: 5,
      rpe: 8,
    },
  };
  let once = false;
  const raced = {
    ...DB,
    batch: async (statements: D1PreparedStatement[]) => {
      if (!once) {
        once = true;
        db.prepare(
          "UPDATE sync_mutation SET createdAt = ? WHERE clientMutationId=?",
        ).run(Date.now() - 61000, mutation.clientMutationId);
        await syncMutationsForOwner(DB, "owner-a", {
          deviceId,
          deviceName: "test",
          mutations: [mutation],
        });
        await recordSetForOwner(DB, "owner-a", {
          sessionId: started.sessionId,
          setId: set.id,
          action: "complete",
          weightKg: 30,
          rep: 6,
          rpe: 8,
        });
      }
      return DB.batch(statements);
    },
  } as D1Database;
  await syncMutationsForOwner(raced, "owner-a", {
    deviceId,
    deviceName: "test",
    mutations: [mutation],
  });
  const result = db
    .prepare("SELECT actualWeightGrams FROM set_log WHERE id=?")
    .get(set.id);
  expect(result).toEqual({ actualWeightGrams: 30000 });
  expect(
    db
      .prepare("SELECT revision FROM workout_session WHERE id=?")
      .get(started.sessionId),
  ).toEqual({ revision: 2 });
});

it.each([
  "skip",
  "undo",
] as const)("preserves adjusted REST during an edit so %s can clear it", async (action) => {
  const { db, DB } = fixture();
  currentDb = db;
  const { sessionId } = await startWorkoutForOwner(DB, "owner-a", {
    dayId: "day-1",
    readiness: { bodyWeightKg: null, sleep: null, fatigue: null },
  });
  const dashboard = await getWorkoutDashboardForOwner(DB, "owner-a");
  const set = dashboard.activeSession?.exercises[0]?.sets.find(
    (set) => set.kind === "work",
  );
  if (!set) throw new Error("Expected work set");
  const completed = await recordSetForOwner(DB, "owner-a", {
    sessionId,
    setId: set.id,
    action: "complete",
    weightKg: 20,
    rep: 5,
    rpe: 8,
  });
  if (completed.restEndsAt === null) throw new Error("Expected REST timer");
  let adjusted = false;
  const raced = {
    ...DB,
    batch: async (statements: D1PreparedStatement[]) => {
      if (!adjusted) {
        adjusted = true;
        await updateWorkoutForOwner(DB, "owner-a", {
          sessionId,
          action: "adjust-rest",
          restDeltaSeconds: 30,
        });
      }
      return DB.batch(statements);
    },
  } as D1Database;
  await recordSetForOwner(raced, "owner-a", {
    sessionId,
    setId: set.id,
    action: "edit",
    weightKg: 25,
    rep: 6,
    rpe: 9,
  });
  const deadline = completed.restEndsAt + 30000;
  expect(
    db
      .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
      .get(sessionId),
  ).toEqual({ restEndsAt: deadline });
  expect(
    db
      .prepare(
        "SELECT restEndsAt, actualWeightGrams, actualRep, rpe FROM set_log WHERE id = ?",
      )
      .get(set.id),
  ).toEqual({
    restEndsAt: deadline,
    actualWeightGrams: 25000,
    actualRep: 6,
    rpe: 9,
  });
  await recordSetForOwner(DB, "owner-a", {
    sessionId,
    setId: set.id,
    action,
    skipReason: "time",
  });
  expect(
    db
      .prepare("SELECT restEndsAt FROM workout_session WHERE id = ?")
      .get(sessionId),
  ).toEqual({ restEndsAt: null });
  expect(
    db
      .prepare("SELECT status, restEndsAt FROM set_log WHERE id = ?")
      .get(set.id),
  ).toEqual({
    status: action === "skip" ? "skipped" : "pending",
    restEndsAt: null,
  });
});
