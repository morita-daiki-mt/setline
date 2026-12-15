import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, d1Adapter } from "#/server/d1-test";
import {
  getHistoryDetailForOwner,
  getHistoryForOwner,
} from "#/server/history-functions";
import { getHistoryInputSchema } from "#/server/history-input";
import { loadWorkout } from "#/server/workout-functions";
import type {
  NormalizedImport,
  NormalizedSession,
  Provenance,
} from "./import-model.ts";
import {
  applyNormalizedImport,
  type ImportDayReference,
  type ImportReferences,
} from "./import-writer.ts";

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

const source: Provenance = {
  source: { sheet: "Log1", range: "H5:J5" },
  formulaResult: false,
  sourceUnit: "kg",
  datePrecision: "day",
  legacyAssumedEqual: false,
};

function snapshot(id: string, name: string, weightMode = "external") {
  return {
    exercise: {
      id,
      name,
      weightMode,
      unit: "kg",
      minIncrementGrams: 1000,
      note: null,
      referenceUrl: null,
    },
    slot: {
      id: `slot-${id}`,
      name: `${name} slot`,
      orderIndex: 0,
      setCount: 2,
      repMin: 5,
      repMax: 8,
      targetRpe: 8,
      restMinSeconds: 60,
      restMaxSeconds: 90,
    },
    rule: null,
  };
}

function session(
  sourceKey: string,
  day: number,
  date: string,
  slotKey: string,
): NormalizedSession {
  const row = day + 4;
  const exerciseSource = `Log1:row-${row}`;
  const sets = [
    {
      sourceKey: `${exerciseSource}:set-1`,
      source: { sheet: "Log1", range: `H${row}:J${row}` },
      orderIndex: 0,
      kind: "work" as const,
      status: "completed" as const,
      weightGrams: 20_000,
      rep: 8,
      leftRep: null,
      rightRep: null,
      rpe: 8,
      provenance: source,
    },
    {
      sourceKey: `${exerciseSource}:set-2`,
      source: { sheet: "Log1", range: `K${row}:M${row}` },
      orderIndex: 1,
      kind: "work" as const,
      status: "missing" as const,
      weightGrams: null,
      rep: null,
      leftRep: null,
      rightRep: null,
      rpe: null,
      provenance: source,
    },
  ];
  return {
    sourceKey,
    source: { sheet: "Log1", range: `A${day}:M${day + 10}` },
    sheet: "Log1",
    week: 1,
    day,
    dayName: `Day ${day}`,
    date,
    datePrecision: "day",
    readiness: { bodyWeightGrams: 70_500, sleep: null, fatigue: null },
    sourceReadiness: { sleepHours: 7.5, fatigueOutOfTen: 3 },
    reviewNote: "import note",
    exercises: [
      {
        sourceKey: exerciseSource,
        source: { sheet: "Log1", range: `A${row}:M${row}` },
        formulaResult: false,
        slotKey,
        exerciseName: "Press",
        orderIndex: row,
        recommendation: {
          setCount: 2,
          repTarget: "8",
          targetRpe: "8",
          rest: "2分",
        },
        sets,
        techniques:
          day === 1
            ? [
                {
                  sourceKey: `${exerciseSource}:technique`,
                  source: { sheet: "Log1", range: `G${row}` },
                  ruleSnapshot: "rest-pause",
                  status: "recorded",
                  provenance: { ...source, sourceUnit: null },
                },
              ]
            : [],
        note: "exercise note",
      },
    ],
  };
}

function input(
  sourceHash = "a".repeat(64),
  twoSessions = false,
): NormalizedImport {
  const sessions = [session("Log1:day-1", 1, "2026-08-01", "press-1")];
  if (twoSessions) {
    sessions.push(session("Log1:day-2", 2, "2026-08-08", "press-2"));
  }
  const exercises = sessions.reduce(
    (count, item) => count + item.exercises.length,
    0,
  );
  const sets = sessions.reduce(
    (count, item) =>
      count +
      item.exercises.reduce(
        (exerciseCount, itemExercise) =>
          exerciseCount + itemExercise.sets.length,
        0,
      ),
    0,
  );
  const completedSets = sessions.reduce(
    (count, item) =>
      count +
      item.exercises.reduce(
        (exerciseCount, itemExercise) =>
          exerciseCount +
          itemExercise.sets.filter((set) => set.status === "completed").length,
        0,
      ),
    0,
  );
  const techniques = sessions.reduce(
    (count, item) =>
      count +
      item.exercises.reduce(
        (exerciseCount, itemExercise) =>
          exerciseCount + itemExercise.techniques.length,
        0,
      ),
    0,
  );
  return {
    schemaVersion: 1,
    sourceHash,
    sessions,
    warnings: [],
    errors: [],
    counts: {
      sessions: sessions.length,
      exercises,
      sets,
      completedSets,
      missingSets: sets - completedSets,
      techniques,
      warnings: 0,
      errors: 0,
    },
    sheetCounts: { Log1: sessions.length },
    weekCounts: { "1": sessions.length },
  };
}

function references(): ImportReferences {
  const day = (dayId: string, slotId: string): ImportDayReference => ({
    dayId,
    slots: {
      [`press-${dayId.slice(-1)}`]: {
        slotId,
        exerciseId: "exercise-press",
        exerciseSnapshot: JSON.stringify(snapshot("exercise-press", "Press")),
        slotSnapshot: JSON.stringify(snapshot("exercise-press", "Press").slot),
      },
    },
  });
  return {
    cycleId: "cycle-import",
    days: {
      "1:1": day("day-1", "slot-1"),
      "1:2": day("day-2", "slot-2"),
    },
  };
}

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigrations(db, migrations);
  db.exec(
    [
      "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('owner-a', 'Owner A', 'owner@example.test', 1, 0, 0);",
      "INSERT INTO exercise (id, ownerId, name, weightMode, unit, minIncrementGrams, note, referenceUrl, createdAt, updatedAt) VALUES ('exercise-press', 'owner-a', 'Press', 'external', 'kg', 1000, NULL, NULL, 0, 0);",
      "INSERT INTO program (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt) VALUES ('program-import', 'owner-a', 'Imported history', 2, 2, 'active', 0, 0);",
      "INSERT INTO program_day (id, programId, orderIndex, name) VALUES ('day-1', 'program-import', 0, 'Day 1'), ('day-2', 'program-import', 1, 'Day 2');",
      "INSERT INTO exercise_slot (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId) VALUES ('slot-1', 'day-1', 0, 'Press slot', 2, 5, 8, 8, 60, 90, NULL), ('slot-2', 'day-2', 0, 'Press slot', 2, 5, 8, 8, 60, 90, NULL);",
      "INSERT INTO slot_option (id, slotId, exerciseId, orderIndex) VALUES ('option-1', 'slot-1', 'exercise-press', 0), ('option-2', 'slot-2', 'exercise-press', 0);",
      "INSERT INTO cycle (id, ownerId, programId, startDate, currentWeek, status, createdAt) VALUES ('cycle-import', 'owner-a', 'program-import', '2026-08-01', 1, 'completed', 0);",
    ].join("\n"),
  );
  return { db, DB: d1Adapter(db) };
}

const historyInput = getHistoryInputSchema.parse({});

describe("normalized import writer", () => {
  let db: DatabaseSync | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  it("registers provenance and is idempotent for a completed hash", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    const first = await applyNormalizedImport({
      db: fixtureDb.DB,
      ownerId: "owner-a",
      input: input(),
      references: references(),
      now: 1_000,
    });
    const second = await applyNormalizedImport({
      db: fixtureDb.DB,
      ownerId: "owner-a",
      input: input(),
      references: references(),
      now: 2_000,
    });

    expect(first).toMatchObject({
      status: "completed",
      alreadyCompleted: false,
      sessionCount: 1,
      exerciseCount: 1,
      setCount: 2,
      techniqueCount: 1,
    });
    expect(second).toMatchObject({
      status: "completed",
      alreadyCompleted: true,
      runId: first.runId,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM workout_session").get(),
    ).toEqual({ count: 1 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM set_log").get()).toEqual({
      count: 2,
    });
    expect(db.prepare("SELECT restSeconds FROM set_log LIMIT 1").get()).toEqual(
      {
        restSeconds: 120,
      },
    );
    const detail = await getHistoryDetailForOwner(
      fixtureDb.DB,
      "owner-a",
      `import:${first.runId}:Log1:day-1`,
    );
    expect(detail.importSource?.sourceLocation).toEqual({
      sheet: "Log1",
      range: "A1:M11",
    });
    expect(detail.exercises[0]?.techniques[0]).toMatchObject({
      ruleSnapshot: "rest-pause",
      provenance: {
        sourceLocation: { sheet: "Log1", range: "G5" },
      },
    });
    expect(detail.exercises[0]?.sets[1]).toMatchObject({
      status: "missing",
      provenance: { sourceLocation: { range: "K5:M5" } },
    });
    expect(
      db
        .prepare("SELECT status FROM workout_session WHERE id = ?")
        .get(`import:${first.runId}:Log1:day-1`),
    ).toEqual({ status: "partially-completed" });
  });

  it("hides importing sessions from history and direct loading", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    db.exec(
      [
        "INSERT INTO import_run (id, ownerId, sourceHash, schemaVersion, status, sessionCount, exerciseCount, setCount, completedSetCount, missingSetCount, techniqueCount, warningSummary, createdAt) VALUES ('run-processing', 'owner-a', 'processing-hash', 1, 'processing', 1, 0, 0, 0, 0, 0, '{}', 0);",
        "INSERT INTO workout_session (id, ownerId, cycleId, dayId, week, status, startedAt, revision) VALUES ('importing-session', 'owner-a', 'cycle-import', 'day-1', 1, 'importing', 1, 0);",
        "INSERT INTO import_record (id, runId, sourceKey, entityType, entityId, sessionId, sourceLocation, provenance) VALUES ('record-processing', 'run-processing', 'Log1:day-1', 'session', 'importing-session', 'importing-session', '{}', '{}');",
      ].join("\n"),
    );

    await expect(
      getHistoryForOwner(fixtureDb.DB, "owner-a", historyInput),
    ).resolves.toMatchObject({ items: [] });
    await expect(
      loadWorkout(fixtureDb.DB, "owner-a", "importing-session"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("resumes after a session batch fails without duplicating the first session", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    let batchCount = 0;
    const failingDb = {
      prepare: fixtureDb.DB.prepare,
      batch: async (statements: D1PreparedStatement[]) => {
        batchCount += 1;
        if (batchCount === 2) throw new Error("injected session failure");
        return fixtureDb.DB.batch(statements);
      },
    } as unknown as D1Database;

    await expect(
      applyNormalizedImport({
        db: failingDb,
        ownerId: "owner-a",
        input: input("b".repeat(64), true),
        references: references(),
      }),
    ).rejects.toThrow("injected session failure");
    expect(db.prepare("SELECT status FROM import_run").get()).toEqual({
      status: "failed",
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM workout_session").get(),
    ).toEqual({ count: 1 });

    const result = await applyNormalizedImport({
      db: fixtureDb.DB,
      ownerId: "owner-a",
      input: input("b".repeat(64), true),
      references: references(),
    });
    expect(result.alreadyCompleted).toBe(false);
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM workout_session").get(),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare(
          "SELECT entityType, COUNT(*) AS count FROM import_record GROUP BY entityType ORDER BY entityType",
        )
        .all(),
    ).toEqual([
      { entityType: "exercise", count: 2 },
      { entityType: "session", count: 2 },
      { entityType: "set", count: 4 },
      { entityType: "technique", count: 1 },
    ]);
  });

  it("does not resume a failed run with a different target mapping", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    db.exec(
      "INSERT INTO cycle (id, ownerId, programId, startDate, currentWeek, status, createdAt) VALUES ('cycle-import-other', 'owner-a', 'program-import', '2026-08-01', 1, 'completed', 0)",
    );
    let batchCount = 0;
    const failingDb = {
      prepare: fixtureDb.DB.prepare,
      batch: async (statements: D1PreparedStatement[]) => {
        batchCount += 1;
        if (batchCount === 2) throw new Error("injected session failure");
        return fixtureDb.DB.batch(statements);
      },
    } as unknown as D1Database;
    const sourceHash = "e".repeat(64);
    await expect(
      applyNormalizedImport({
        db: failingDb,
        ownerId: "owner-a",
        input: input(sourceHash, true),
        references: references(),
      }),
    ).rejects.toThrow("injected session failure");

    const otherReferences = references();
    otherReferences.cycleId = "cycle-import-other";
    await expect(
      applyNormalizedImport({
        db: fixtureDb.DB,
        ownerId: "owner-a",
        input: input(sourceHash, true),
        references: otherReferences,
      }),
    ).rejects.toMatchObject({ code: "invalid-reference" });
  });

  it("does not resume a failed run with a different normalized result", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    let batchCount = 0;
    const failingDb = {
      prepare: fixtureDb.DB.prepare,
      batch: async (statements: D1PreparedStatement[]) => {
        batchCount += 1;
        if (batchCount === 2) throw new Error("injected session failure");
        return fixtureDb.DB.batch(statements);
      },
    } as unknown as D1Database;
    const sourceHash = "g".repeat(64);
    await expect(
      applyNormalizedImport({
        db: failingDb,
        ownerId: "owner-a",
        input: input(sourceHash, true),
        references: references(),
      }),
    ).rejects.toThrow("injected session failure");

    const changed = input(sourceHash, true);
    const firstSet = changed.sessions[0]?.exercises[0]?.sets[0];
    if (!firstSet) throw new Error("expected a normalized set");
    firstSet.rep = 7;
    await expect(
      applyNormalizedImport({
        db: fixtureDb.DB,
        ownerId: "owner-a",
        input: changed,
        references: references(),
      }),
    ).rejects.toMatchObject({ code: "invalid-reference" });
  });

  it("finishes an import that has no technique rows", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    const value = input("f".repeat(64));
    const exercise = value.sessions[0]?.exercises[0];
    if (!exercise) throw new Error("expected an exercise");
    exercise.techniques = [];
    value.counts.techniques = 0;
    const result = await applyNormalizedImport({
      db: fixtureDb.DB,
      ownerId: "owner-a",
      input: value,
      references: references(),
    });
    expect(result.techniqueCount).toBe(0);
    expect(db.prepare("SELECT status FROM workout_session").get()).toEqual({
      status: "partially-completed",
    });
  });

  it("rejects a different hash that overlaps an imported session", async () => {
    const fixtureDb = fixture();
    db = fixtureDb.db;
    await applyNormalizedImport({
      db: fixtureDb.DB,
      ownerId: "owner-a",
      input: input("c".repeat(64)),
      references: references(),
    });

    await expect(
      applyNormalizedImport({
        db: fixtureDb.DB,
        ownerId: "owner-a",
        input: input("d".repeat(64)),
        references: references(),
      }),
    ).rejects.toMatchObject({
      code: "duplicate-range",
    });
  });
});

it("accepts an imported recent workout ID at the sync envelope", async () => {
  const { getWorkoutDashboardForOwner } = await import(
    "#/server/workout-functions"
  );
  const { syncMutationsInputSchema } = await import("#/server/offline-input");
  const { db, DB } = fixture();
  try {
    await applyNormalizedImport({
      db: DB,
      ownerId: "owner-a",
      input: input(),
      references: references(),
    });
    const dashboard = await getWorkoutDashboardForOwner(DB, "owner-a");
    const recent = dashboard.recentSession;
    if (!recent) throw new Error("Missing imported session");
    expect(recent.id).toMatch(/^import:/);
    const deviceId = crypto.randomUUID();
    const mutation = {
      clientMutationId: crypto.randomUUID(),
      deviceId,
      entityType: "workout",
      entityId: recent.id,
      operation: "update-workout",
      baseRevision: recent.revision,
      occurredAt: new Date().toISOString(),
      payload: {
        sessionId: recent.id,
        action: "cancel",
        note: "Review cancellation",
      },
    };
    const { syncMutationsForOwner } = await import(
      "#/server/offline-functions"
    );
    db.exec(
      "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('owner-b', 'Other', 'other@example.test', 1, 0, 0)",
    );
    const foreign = await syncMutationsForOwner(DB, "owner-b", {
      deviceId,
      deviceName: "Other owner",
      mutations: [mutation as import("#/server/offline-input").SyncMutation],
    });
    expect(foreign.results[0]).toMatchObject({
      status: "conflict",
      serverSnapshot: { session: null },
    });
    mutation.clientMutationId = crypto.randomUUID();
    mutation.deviceId = crypto.randomUUID();
    const own = await syncMutationsForOwner(DB, "owner-a", {
      deviceId: mutation.deviceId,
      deviceName: "Import owner",
      mutations: [mutation as import("#/server/offline-input").SyncMutation],
    });
    expect(own.results[0].status).toBe("applied");
    const result = syncMutationsInputSchema.safeParse({
      deviceId,
      deviceName: "Review device",
      mutations: [mutation],
    });
    expect(result.success).toBe(true);

    const valid = {
      ...mutation,
      clientMutationId: crypto.randomUUID(),
      entityId: crypto.randomUUID(),
    };
    expect(
      syncMutationsInputSchema.safeParse({
        deviceId,
        deviceName: "Review device",
        mutations: [valid],
      }).success,
    ).toBe(true);
    expect(
      syncMutationsInputSchema.safeParse({
        deviceId,
        deviceName: "Review device",
        mutations: [mutation, valid],
      }).success,
    ).toBe(true);
  } finally {
    db.close();
  }
});
