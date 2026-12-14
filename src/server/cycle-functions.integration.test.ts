import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  confirmCycleForOwner,
  ensureOwnedExercises,
  ensureStarterProgramForOwner,
  getWeekOneMenuForOwner,
  makeCycleDraft,
  updateWeekOneMenuForOwner,
} from "./cycle-functions";
import type { ConfirmCycleInput } from "./cycle-input";
import { applyMigrations, d1Adapter } from "./d1-test";
import { updateWorkoutForOwner } from "./workout-functions";

function applyForwardMigration(db: DatabaseSync) {
  db.exec("BEGIN");
  try {
    db.exec(readFileSync("drizzle/0003_spotty_galactus.sql", "utf8"));
    db.exec(readFileSync("drizzle/0004_round_pet_avengers.sql", "utf8"));
    db.exec(readFileSync("drizzle/0012_daily_mysterio.sql", "utf8"));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function fixture({ legacyCycle = false }: { legacyCycle?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigrations(db, [
    "0000_slimy_satana",
    "0001_great_micromacro",
    "0002_solid_night_nurse",
  ]);
  db.exec(`
    INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
    VALUES ('owner-a', 'Owner A', 'a@example.test', 1, 0, 0),
           ('owner-b', 'Owner B', 'b@example.test', 1, 0, 0);
    INSERT INTO exercise
      (id, ownerId, name, weightMode, unit, minIncrementGrams,
       note, referenceUrl, createdAt, updatedAt)
    VALUES ('exercise-a1', 'owner-a', 'Press A', 'external', 'kg', 1250,
            NULL, NULL, 0, 0),
           ('exercise-a2', 'owner-a', 'Press B', 'external', 'kg', 1250,
            NULL, NULL, 0, 0),
           ('exercise-b1', 'owner-b', 'Press B owner', 'external', 'kg', 1250,
            NULL, NULL, 0, 0);
    INSERT INTO intensity_rule
      (id, ownerId, name, weekStart, weekEnd, inputKind,
       excludeFromProgression, definition, createdAt, updatedAt)
    VALUES ('rule-a', 'owner-a', 'Technique', 1, 4, 'custom', 0, '', 0, 0);
    INSERT INTO program
      (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt)
    VALUES ('program-a', 'owner-a', 'Program A', 4, 1, 'active', 0, 0),
           ('program-b', 'owner-b', 'Program B', 4, 1, 'active', 0, 0);
    INSERT INTO program_day (id, programId, orderIndex, name)
    VALUES ('day-a', 'program-a', 0, 'Day A'),
           ('day-b', 'program-b', 0, 'Day B');
    INSERT INTO program_slot
      (id, dayId, orderIndex, name, setCount, repMin, repMax,
       targetRpe, restMinSeconds, restMaxSeconds, ruleId)
    VALUES ('slot-a', 'day-a', 0, 'Main A', 3, 5, 8, 8, 120, 180, 'rule-a'),
           ('slot-b', 'day-b', 0, 'Main B', 3, 5, 8, 8, 120, 180, NULL);
    INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
    VALUES ('option-a1', 'slot-a', 'exercise-a1', 0),
           ('option-a2', 'slot-a', 'exercise-a2', 1),
           ('option-b1', 'slot-b', 'exercise-b1', 0);
  `);
  if (legacyCycle) {
    db.exec(`
      INSERT INTO cycle
        (id, ownerId, programId, startDate, currentWeek, status, createdAt)
      VALUES ('legacy-cycle-a', 'owner-a', 'program-a', '2026-08-01', 1, 'active', 1);
      INSERT INTO cycle_slot_selection
        (id, cycleId, slotId, exerciseId, snapshot, createdAt)
      VALUES ('legacy-selection-a', 'legacy-cycle-a', 'slot-a', 'exercise-a1', '{}', 1);
      INSERT INTO cycle_target
        (id, cycleId, slotId, week, weightGrams, rep, targetRpe,
         approved, snapshot, createdAt)
      VALUES ('legacy-target-a', 'legacy-cycle-a', 'slot-a', 1, 20000, 5, 8,
              1, '{}', 1);
    `);
  }
  applyForwardMigration(db);
  return { db, DB: d1Adapter(db) };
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

function input(
  programId: string,
  slotId: string,
  exerciseId: string,
  weightKg = 20,
  clientMutationId = `mutation-${exerciseId}-${weightKg}`,
): ConfirmCycleInput {
  return {
    clientMutationId,
    programId,
    startDate: "2026-09-01",
    selections: [
      {
        slotId,
        exerciseId,
        target: { weightKg, rep: 5, targetRpe: 8 },
      },
    ],
  };
}

let currentDb: DatabaseSync | undefined;

describe("imported-size menus", () => {
  it("keeps weekly targets in confirmed cycle selections", async () => {
    const { db, DB } = fixture();
    currentDb = db;
    const targetsByWeek = [
      { repMin: 4, repMax: 9, rpes: [6, 8] },
      { repMin: 7, repMax: 11, rpes: [9, 10] },
    ];
    db.prepare(
      "UPDATE exercise_slot SET targetsByWeek = ? WHERE id = 'slot-a'",
    ).run(JSON.stringify(targetsByWeek));
    await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    const row = db
      .prepare(
        "SELECT snapshot FROM cycle_slot_selection WHERE slotId = 'slot-a'",
      )
      .get() as { snapshot: string };
    expect(JSON.parse(row.snapshot).slot.targetsByWeek).toEqual(targetsByWeek);
  });

  it.each([24, 32])("confirms and edits a %i-slot menu", async (slotCount) => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    applyMigrations(db, ["0005_quick_master_chief"]);
    const selections = input("program-a", "slot-a", "exercise-a1").selections;
    for (let index = 1; index < slotCount; index += 1) {
      const slotId = `slot-a-${index}`;
      db.prepare(
        `INSERT INTO exercise_slot
         (id, dayId, orderIndex, name, setCount, repMin, repMax,
          targetRpe, restMinSeconds, restMaxSeconds, ruleId)
         VALUES (?, 'day-a', ?, ?, 1, 5, 8, 8, 60, 90, NULL)`,
      ).run(slotId, index, `Slot ${index}`);
      db.prepare(
        "INSERT INTO slot_option (id, slotId, exerciseId, orderIndex) VALUES (?, ?, 'exercise-a1', 0)",
      ).run(`option-a-${index}`, slotId);
      selections.push({
        slotId,
        exerciseId: "exercise-a1",
        target: { weightKg: 0, rep: 5, targetRpe: null },
      });
    }
    const result = await confirmCycleForOwner(DB, "owner-a", {
      clientMutationId: `imported-size-menu-${slotCount}`,
      programId: "program-a",
      startDate: "2026-09-01",
      selections,
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_slot_selection WHERE cycleId = ?",
        )
        .get(result.cycleId),
    ).toEqual({ count: slotCount });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_target WHERE cycleId = ? AND week = 1",
        )
        .get(result.cycleId),
    ).toEqual({ count: slotCount });
    await updateWeekOneMenuForOwner(DB, "owner-a", {
      cycleId: result.cycleId,
      selections,
      removedSlotIds: [],
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_slot_selection WHERE cycleId = ?",
        )
        .get(result.cycleId),
    ).toEqual({ count: slotCount });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_target WHERE cycleId = ? AND week = 1",
        )
        .get(result.cycleId),
    ).toEqual({ count: slotCount });
  });
});

afterEach(() => {
  currentDb?.close();
  currentDb = undefined;
});

describe("cycle core on a migrated D1 adapter", () => {
  it("edits the active Week 1 menu without replacing its cycle or recorded snapshots", async () => {
    const { db, DB } = fixture();
    applyMigrations(db, ["0005_quick_master_chief"]);
    const cycle = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    const menu = await getWeekOneMenuForOwner(DB, "owner-a");
    expect(menu?.cycleId).toBe(cycle.cycleId);
    expect(menu?.draft.program?.days[0]?.slots[0]?.selectedExerciseId).toBe(
      "exercise-a1",
    );
    expect(await getWeekOneMenuForOwner(DB, "owner-b")).toBeNull();
    await expect(
      updateWeekOneMenuForOwner(DB, "owner-b", {
        cycleId: cycle.cycleId,
        selections: [
          {
            slotId: "slot-a",
            exerciseId: "exercise-a2",
            target: { weightKg: 25, rep: 6, targetRpe: 8 },
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 409 });
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, revision)
      VALUES ('old-session', 'owner-a', '${cycle.cycleId}', 'day-a', 1,
              'cancelled', 1, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('old-exercise', 'old-session', 'slot-a', 'exercise-a1', 0,
              'completed', '{"name":"Press A"}', '{}', '{}');
    `);

    const edited = await updateWeekOneMenuForOwner(DB, "owner-a", {
      cycleId: cycle.cycleId,
      selections: [
        {
          slotId: "slot-a",
          exerciseId: "exercise-a2",
          target: { weightKg: 25, rep: 6, targetRpe: 8 },
        },
      ],
    });
    expect(edited.cycleId).toBe(cycle.cycleId);
    expect(
      db
        .prepare(
          `SELECT css.exerciseId, ct.weightGrams, ct.rep
           FROM cycle_slot_selection css JOIN cycle_target ct
             ON ct.cycleId = css.cycleId AND ct.slotId = css.slotId
           WHERE css.cycleId = ?`,
        )
        .get(cycle.cycleId),
    ).toEqual({ exerciseId: "exercise-a2", weightGrams: 25000, rep: 6 });
    expect(
      db
        .prepare(
          "SELECT exerciseSnapshot FROM session_exercise WHERE id = 'old-exercise'",
        )
        .get(),
    ).toEqual({ exerciseSnapshot: '{"name":"Press A"}' });
    expect(
      db
        .prepare(
          "SELECT json_extract(slotSnapshot, '$.rule.name') AS ruleName FROM session_exercise WHERE id = 'old-exercise'",
        )
        .get(),
    ).toEqual({ ruleName: "Technique" });
    expect(
      db
        .prepare("SELECT currentWeek, status FROM cycle WHERE id = ?")
        .get(cycle.cycleId),
    ).toEqual({ currentWeek: 1, status: "active" });

    db.exec(`INSERT INTO workout_session
      (id, ownerId, cycleId, dayId, week, status, startedAt, revision)
      VALUES ('active-session', 'owner-a', '${cycle.cycleId}', 'day-a', 1,
              'in-progress', 2, 0)`);
    await expect(
      updateWeekOneMenuForOwner(DB, "owner-a", {
        cycleId: cycle.cycleId,
        selections: [
          {
            slotId: "slot-a",
            exerciseId: "exercise-a1",
            target: { weightKg: 20, rep: 5, targetRpe: 8 },
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db
        .prepare(
          "SELECT exerciseId FROM cycle_slot_selection WHERE cycleId = ?",
        )
        .get(cycle.cycleId),
    ).toEqual({ exerciseId: "exercise-a2" });
    db.exec(
      "UPDATE workout_session SET status = 'completed' WHERE id = 'active-session'",
    );
    db.exec(`UPDATE cycle SET currentWeek = 2 WHERE id = '${cycle.cycleId}'`);
    expect(await getWeekOneMenuForOwner(DB, "owner-a")).toBeNull();
    await expect(
      updateWeekOneMenuForOwner(DB, "owner-a", {
        cycleId: cycle.cycleId,
        selections: [
          {
            slotId: "slot-a",
            exerciseId: "exercise-a1",
            target: { weightKg: 20, rep: 5, targetRpe: 8 },
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("starts a blank owner with editable DAY defaults and can omit one DAY 2 exercise", async () => {
    const value = fixture();
    currentDb = value.db;
    value.db.exec(
      "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('owner-c', 'Owner C', 'c@example.test', 1, 0, 0)",
    );
    let queryCount = 0;
    const countedDb = d1Adapter(value.db, () => {
      queryCount += 1;
    });
    const first = await ensureStarterProgramForOwner(countedDb, "owner-c");
    expect(queryCount).toBeLessThan(50);
    const second = await ensureStarterProgramForOwner(value.DB, "owner-c");
    expect(second.id).toBe(first.id);

    const draft = await makeCycleDraft(value.DB, "owner-c");
    expect(draft.program?.days).toHaveLength(4);
    const day2 = draft.program?.days[1];
    expect(day2?.slots).toHaveLength(5);
    const pushUpOptions = draft.program?.days[0]?.slots[0]?.options.map(
      (exercise) => exercise.name,
    );
    expect(pushUpOptions).toContain("膝つき腕立て伏せ");
    expect(pushUpOptions).not.toContain("ヒップリフト");
    const unavailable = day2?.slots.find(
      (slot) => slot.name === "バードドッグ",
    );
    expect(unavailable).toBeDefined();
    expect(day2?.slots.map((slot) => slot.options[0]?.name)).toEqual(
      day2?.slots.map((slot) => slot.name),
    );

    queryCount = 0;
    const result = await confirmCycleForOwner(countedDb, "owner-c", {
      clientMutationId: "starter-cycle",
      programId: first.id,
      startDate: "2026-09-26",
      removedSlotIds: [unavailable?.id ?? ""],
      selections: (draft.program?.days.flatMap((day) => day.slots) ?? [])
        .filter((slot) => slot.id !== unavailable?.id)
        .map((slot) => ({
          slotId: slot.id,
          exerciseId: slot.options[0]?.id ?? "",
          target: { weightKg: 0, rep: 5, targetRpe: 8 },
        })),
    });
    expect(queryCount).toBeLessThan(20);
    expect(
      value.db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_slot_selection WHERE cycleId = ?",
        )
        .get(result.cycleId),
    ).toEqual({ count: 16 });

    value.db.exec(`
      INSERT INTO exercise_slot
        (id, dayId, orderIndex, name, setCount, repMin, repMax,
         targetRpe, restMinSeconds, restMaxSeconds, ruleId)
      VALUES
        ('extra-1', 'starter:owner-c:day:0', 4, '追加1', 3, 5, 8, 8, 120, 180, NULL),
        ('extra-2', 'starter:owner-c:day:0', 5, '追加2', 3, 5, 8, 8, 120, 180, NULL),
        ('extra-3', 'starter:owner-c:day:0', 6, '追加3', 3, 5, 8, 8, 120, 180, NULL);
      INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
      SELECT 'extra-option-' || es.id, es.id,
             (SELECT exerciseId FROM slot_option
              WHERE slotId = 'starter:owner-c:slot:0:0' AND orderIndex = 0), 0
      FROM exercise_slot es WHERE es.id IN ('extra-1', 'extra-2', 'extra-3');
    `);
    const fullDraft = await makeCycleDraft(value.DB, "owner-c");
    queryCount = 0;
    const fullCycle = await confirmCycleForOwner(countedDb, "owner-c", {
      clientMutationId: "full-starter-cycle",
      programId: first.id,
      startDate: "2026-09-27",
      selections: (
        fullDraft.program?.days.flatMap((day) => day.slots) ?? []
      ).map((slot) => ({
        slotId: slot.id,
        exerciseId: slot.options[0]?.id ?? "",
        target: { weightKg: 0, rep: 5, targetRpe: 8 },
      })),
    });
    expect(queryCount).toBeLessThan(20);
    expect(
      value.db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle_slot_selection WHERE cycleId = ?",
        )
        .get(fullCycle.cycleId),
    ).toEqual({ count: 20 });
    expect(
      value.db
        .prepare("SELECT COUNT(*) AS count FROM cycle_target WHERE cycleId = ?")
        .get(fullCycle.cycleId),
    ).toEqual({ count: 20 });
  });

  it("removes one DAY slot while keeping another available to start", async () => {
    const value = fixture();
    currentDb = value.db;
    value.db.exec(`
      INSERT INTO exercise_slot (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId)
      VALUES ('slot-extra', 'day-a', 1, 'Extra', 2, 5, 8, 8, 120, 180, NULL);
      INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
      VALUES ('option-extra', 'slot-extra', 'exercise-a2', 0);
    `);
    const cycle = await confirmCycleForOwner(value.DB, "owner-a", {
      ...input("program-a", "slot-a", "exercise-a1"),
      removedSlotIds: ["slot-extra"],
    });
    expect(
      value.db
        .prepare("SELECT slotId FROM cycle_slot_selection WHERE cycleId = ?")
        .all(cycle.cycleId),
    ).toEqual([{ slotId: "slot-a" }]);
    await expect(
      confirmCycleForOwner(value.DB, "owner-a", {
        ...input("program-a", "slot-a", "exercise-a1", 20, "bad-removed"),
        removedSlotIds: ["slot-a", "slot-extra"],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it("applies the forward migration with foreign keys enabled", () => {
    const fixtureDb = fixture({ legacyCycle: true });
    currentDb = fixtureDb.db;
    const { db } = fixtureDb;

    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'program_slot'",
        )
        .all(),
    ).toEqual([]);
    expect(
      db
        .prepare("SELECT id, name FROM exercise_slot WHERE id = ?")
        .get("slot-a"),
    ).toEqual({ id: "slot-a", name: "Main A" });
    expect(
      db
        .prepare("SELECT COUNT(*) AS count FROM slot_option WHERE slotId = ?")
        .get("slot-a"),
    ).toEqual({ count: 2 });
    expect(
      db
        .prepare(
          "SELECT cycleId, slotId, exerciseId FROM cycle_slot_selection WHERE id = ?",
        )
        .get("legacy-selection-a"),
    ).toEqual({
      cycleId: "legacy-cycle-a",
      slotId: "slot-a",
      exerciseId: "exercise-a1",
    });
    expect(
      db
        .prepare(
          "SELECT cycleId, slotId, weightGrams FROM cycle_target WHERE id = ?",
        )
        .get("legacy-target-a"),
    ).toEqual({
      cycleId: "legacy-cycle-a",
      slotId: "slot-a",
      weightGrams: 20000,
    });
    for (const table of [
      "cycle_slot_selection",
      "cycle_target",
      "slot_option",
    ]) {
      expect(db.prepare(`PRAGMA foreign_key_list(${table})`).all()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: "exercise_slot" }),
        ]),
      );
    }
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("handles first setup, inheritance, replacement, snapshots, owners, and validation", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;

    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    expect(first.previousCycleId).toBeNull();

    const firstSnapshot = db
      .prepare("SELECT snapshot FROM cycle_slot_selection WHERE cycleId = ?")
      .get(first.cycleId) as { snapshot: string };
    const draft = await makeCycleDraft(DB, "owner-a", "program-a");
    const inheritedSlot = draft.program?.days[0]?.slots[0];
    expect(inheritedSlot).toMatchObject({
      selectedExerciseId: "exercise-a1",
      inherited: true,
      target: { weightKg: 20, rep: 5 },
    });
    expect(inheritedSlot?.rule?.definition).toBe("");

    const second = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a2", 25),
    );
    expect(second.previousCycleId).toBe(first.cycleId);
    expect(
      db.prepare("SELECT status FROM cycle WHERE id = ?").get(first.cycleId),
    ).toEqual({ status: "completed" });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle WHERE ownerId = ? AND status = 'active'",
        )
        .get("owner-a"),
    ).toEqual({ count: 1 });

    const secondCreatedAt = db
      .prepare("SELECT createdAt FROM cycle WHERE id = ?")
      .get(second.cycleId) as { createdAt: number };
    db.prepare(
      `INSERT INTO cycle
         (id, ownerId, programId, startDate, currentWeek, status, createdAt)
       VALUES ('zzzz-cycle', 'owner-a', 'program-a', '2026-12-01', 1, 'completed', ?)`,
    ).run(secondCreatedAt.createdAt);
    const activeDraft = await makeCycleDraft(DB, "owner-a", "program-a");
    expect(activeDraft.previousCycleId).toBe(second.cycleId);
    expect(activeDraft.program?.days[0]?.slots[0]).toMatchObject({
      selectedExerciseId: "exercise-a2",
      inherited: true,
      target: { weightKg: 25, rep: 5 },
    });

    db.prepare("UPDATE exercise SET name = ? WHERE id = ?").run(
      "Changed A",
      "exercise-a1",
    );
    db.prepare("UPDATE exercise_slot SET name = ? WHERE id = ?").run(
      "Changed slot",
      "slot-a",
    );
    expect(
      db
        .prepare("SELECT snapshot FROM cycle_slot_selection WHERE cycleId = ?")
        .get(first.cycleId),
    ).toEqual(firstSnapshot);

    expect(() =>
      db
        .prepare(
          `INSERT INTO cycle
             (id, ownerId, programId, startDate, currentWeek, status, createdAt)
           VALUES ('duplicate-active', 'owner-a', 'program-a', '2026-11-01', 1, 'active', 3)`,
        )
        .run(),
    ).toThrow(/UNIQUE/);

    await expect(
      confirmCycleForOwner(
        DB,
        "owner-b",
        input("program-a", "slot-a", "exercise-a1"),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await confirmCycleForOwner(
      DB,
      "owner-b",
      input("program-b", "slot-b", "exercise-b1"),
    );

    await expect(
      confirmCycleForOwner(
        DB,
        "owner-a",
        input("program-a", "slot-a", "exercise-a2", 20.5),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("does not inherit an unapproved Week 1 target", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    db.prepare(
      "UPDATE cycle_target SET approved = 0 WHERE cycleId = ? AND slotId = 'slot-a'",
    ).run(first.cycleId);

    const draft = await makeCycleDraft(DB, "owner-a", "program-a");
    expect(draft.program?.days[0]?.slots[0]).toMatchObject({
      selectedExerciseId: "exercise-a1",
      target: { weightKg: 0, rep: 5 },
    });
  });

  it("uses the previous cycle's comparable set for the next Week 1 proposal", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    db.exec(readFileSync("drizzle/0005_quick_master_chief.sql", "utf8"));
    db.exec(readFileSync("drizzle/0006_first_morg.sql", "utf8"));
    db.exec(readFileSync("drizzle/0007_overconfident_nova.sql", "utf8"));

    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('history-session', 'owner-a', '${first.cycleId}', 'day-a', 1,
              'completed', 1, 2, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('history-exercise', 'history-session', 'slot-a', 'exercise-a1', 0,
              'completed', '{}', '{"rule":{"excludeFromProgression":false}}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('history-set', 'history-exercise', 'work', 0, 'completed',
              20000, 8, 8, 2);
      UPDATE cycle SET status = 'completed' WHERE id = '${first.cycleId}';
    `);

    const draft = await makeCycleDraft(DB, "owner-a", "program-a");
    const slot = draft.program?.days[0]?.slots[0];
    expect(slot).toMatchObject({
      target: { weightKg: 21.25, rep: 5 },
      recommendation: {
        reasonCode: "cycle-proposal-from-history",
        usedSetIds: ["history-set"],
      },
    });
  });

  it("ignores a cancelled partial session in the next cycle proposal", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    db.exec(readFileSync("drizzle/0005_quick_master_chief.sql", "utf8"));
    db.exec(readFileSync("drizzle/0006_first_morg.sql", "utf8"));
    db.exec(readFileSync("drizzle/0007_overconfident_nova.sql", "utf8"));

    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1", 20, "cancelled-proposal"),
    );
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('valid-proposal-session', 'owner-a', '${first.cycleId}', 'day-a',
              1, 'completed', 10, 11, 0),
             ('cancelled-proposal-session', 'owner-a', '${first.cycleId}',
              'day-a', 2, 'partially-completed', 20, 21, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('valid-proposal-exercise', 'valid-proposal-session', 'slot-a',
              'exercise-a1', 0, 'completed', '{}', '{}', '{}'),
             ('cancelled-proposal-exercise', 'cancelled-proposal-session',
              'slot-a', 'exercise-a1', 0, 'completed', '{}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('valid-proposal-set', 'valid-proposal-exercise', 'work', 0,
              'completed', 20000, 8, 8, 11),
             ('cancelled-proposal-set', 'cancelled-proposal-exercise', 'work', 0,
              'completed', 25000, 8, 8, 21);
    `);
    await updateWorkoutForOwner(DB, "owner-a", {
      sessionId: "cancelled-proposal-session",
      action: "cancel",
      note: "誤操作",
    });
    db.prepare("UPDATE cycle SET status = 'completed'").run();

    const draft = await makeCycleDraft(DB, "owner-a", "program-a");
    expect(draft.program?.days[0]?.slots[0]).toMatchObject({
      target: { weightKg: 21.25 },
      recommendation: {
        reasonCode: "cycle-proposal-from-history",
        usedSetIds: ["valid-proposal-set"],
      },
    });
  });

  it("uses the cycle selection rule when a legacy session lacks the rule", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    db.exec(readFileSync("drizzle/0005_quick_master_chief.sql", "utf8"));
    db.exec(readFileSync("drizzle/0006_first_morg.sql", "utf8"));
    db.exec(readFileSync("drizzle/0007_overconfident_nova.sql", "utf8"));

    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1"),
    );
    const selection = JSON.parse(
      (
        db
          .prepare(
            "SELECT snapshot FROM cycle_slot_selection WHERE cycleId = ? AND slotId = 'slot-a'",
          )
          .get(first.cycleId) as { snapshot: string }
      ).snapshot,
    ) as { rule: unknown };
    selection.rule = { excludeFromProgression: true };
    db.prepare(
      "UPDATE cycle_slot_selection SET snapshot = ? WHERE cycleId = ? AND slotId = 'slot-a'",
    ).run(JSON.stringify(selection), first.cycleId);
    db.exec(`
      INSERT INTO workout_session
        (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
      VALUES ('legacy-rule-session', 'owner-a', '${first.cycleId}', 'day-a', 1,
              'completed', 1, 2, 0);
      INSERT INTO session_exercise
        (id, sessionId, slotId, exerciseId, orderIndex, status,
         exerciseSnapshot, slotSnapshot, recommendationSnapshot)
      VALUES ('legacy-rule-exercise', 'legacy-rule-session', 'slot-a',
              'exercise-a1', 0, 'completed', '{}', '{}', '{}');
      INSERT INTO set_log
        (id, sessionExerciseId, kind, orderIndex, status,
         actualWeightGrams, actualRep, rpe, completedAt)
      VALUES ('legacy-rule-set', 'legacy-rule-exercise', 'work', 0,
              'completed', 20000, 8, 8, 2);
      UPDATE cycle SET status = 'completed' WHERE id = '${first.cycleId}';
    `);

    const draft = await makeCycleDraft(DB, "owner-a", "program-a");
    const slot = draft.program?.days[0]?.slots[0];
    expect(slot).toMatchObject({
      target: { weightKg: 20, rep: 5 },
      recommendation: {
        reasonCode: "cycle-target-carryover",
        usedSetIds: [],
      },
    });
  });

  it("returns the existing cycle for a sequential retry", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    const request = input(
      "program-a",
      "slot-a",
      "exercise-a1",
      20,
      "retry-cycle-a",
    );

    const first = await confirmCycleForOwner(DB, "owner-a", request);
    const retry = await confirmCycleForOwner(DB, "owner-a", request);

    expect(retry).toEqual(first);
    expect(db.prepare("SELECT COUNT(*) AS count FROM cycle").get()).toEqual({
      count: 1,
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM cycle WHERE ownerId = ? AND status = 'active'",
        )
        .get("owner-a"),
    ).toEqual({ count: 1 });
  });

  it("returns the same cycle for a concurrent retry", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    const request = input(
      "program-a",
      "slot-a",
      "exercise-a1",
      20,
      "concurrent-retry-a",
    );

    const [first, retry] = await Promise.all([
      confirmCycleForOwner(DB, "owner-a", request),
      confirmCycleForOwner(DB, "owner-a", request),
    ]);

    expect(retry).toEqual(first);
    expect(db.prepare("SELECT COUNT(*) AS count FROM cycle").get()).toEqual({
      count: 1,
    });
  });

  it("rolls back cycle confirmation when a workout starts after the precheck", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    db.exec(readFileSync("drizzle/0005_quick_master_chief.sql", "utf8"));
    db.exec(readFileSync("drizzle/0006_first_morg.sql", "utf8"));
    db.exec(readFileSync("drizzle/0007_overconfident_nova.sql", "utf8"));

    const first = await confirmCycleForOwner(
      DB,
      "owner-a",
      input("program-a", "slot-a", "exercise-a1", 20, "race-initial"),
    );
    const raceDB = withBatchRace(DB, () => {
      db.prepare(
        `INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, revision)
         VALUES ('race-session', 'owner-a', ?, 'day-a', 1, 'in-progress', 1, 0)`,
      ).run(first.cycleId);
    });

    await expect(
      confirmCycleForOwner(
        raceDB,
        "owner-a",
        input("program-a", "slot-a", "exercise-a1", 20, "race-confirm"),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      db.prepare("SELECT status FROM cycle WHERE id = ?").get(first.cycleId),
    ).toEqual({ status: "active" });
    expect(db.prepare("SELECT COUNT(*) AS count FROM cycle").get()).toEqual({
      count: 1,
    });
    expect(
      db
        .prepare("SELECT status FROM workout_session WHERE id = 'race-session'")
        .get(),
    ).toEqual({ status: "in-progress" });
  });

  it("checks 100 unique exercise IDs in D1-sized chunks", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { db, DB } = fixtureDb;
    const exerciseIds = Array.from(
      { length: 100 },
      (_, index) => `exercise-many-${index}`,
    );
    const insert = db.prepare(
      `INSERT INTO exercise
       (id, ownerId, name, weightMode, unit, minIncrementGrams,
        note, referenceUrl, createdAt, updatedAt)
       VALUES (?, 'owner-a', ?, 'external', 'kg', 1250, NULL, NULL, 0, 0)`,
    );
    for (const id of exerciseIds) insert.run(id, id);

    await expect(
      ensureOwnedExercises(DB, "owner-a", exerciseIds),
    ).resolves.toBeUndefined();
  });

  it("accepts duplicate exercise IDs", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { DB } = fixtureDb;

    await expect(
      ensureOwnedExercises(DB, "owner-a", [
        "exercise-a1",
        "exercise-a1",
        "exercise-a2",
      ]),
    ).resolves.toBeUndefined();
  });

  it("maps a concurrent duplicate confirmation to 409", async () => {
    const fixtureDb = fixture();
    currentDb = fixtureDb.db;
    const { DB } = fixtureDb;
    const [first, second] = await Promise.allSettled([
      confirmCycleForOwner(
        DB,
        "owner-a",
        input("program-a", "slot-a", "exercise-a1", 20, "concurrent-a"),
      ),
      confirmCycleForOwner(
        DB,
        "owner-a",
        input("program-a", "slot-a", "exercise-a1", 20, "concurrent-b"),
      ),
    ]);
    const fulfilled = [first, second].filter(
      (result) => result.status === "fulfilled",
    );
    const rejected = [first, second].find(
      (result) => result.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { status: 409 },
    });
  });
});
