import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  confirmCycleForOwner,
  ensureOwnedExercises,
  makeCycleDraft,
} from "./cycle-functions";
import type { ConfirmCycleInput } from "./cycle-input";

type Prepared = {
  bind: (...values: unknown[]) => Prepared;
  all: <T>() => Promise<{ results: T[] }>;
  first: <T>() => Promise<T | null>;
  run: () => Promise<{ results: unknown[]; meta: { changes: number } }>;
  execute: () => unknown;
};

function d1Adapter(db: DatabaseSync) {
  function meta(result: unknown) {
    const changes =
      result && typeof result === "object" && "changes" in result
        ? Number(result.changes)
        : 0;
    return { changes };
  }

  function prepare(query: string, values: unknown[] = []): Prepared {
    const execute = () => db.prepare(query).run(...(values as never[]));
    return {
      bind: (...nextValues) => prepare(query, nextValues),
      async all<T>() {
        return {
          results: db.prepare(query).all(...(values as never[])) as T[],
        };
      },
      async first<T>() {
        return (db.prepare(query).get(...(values as never[])) as T) ?? null;
      },
      async run() {
        return { results: [], meta: meta(execute()) };
      },
      execute,
    };
  }

  return {
    prepare,
    async batch(statements: Prepared[]) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          return { results: [], meta: meta(statement.execute()) };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}

function applyMigrations(db: DatabaseSync, migrations: string[]) {
  for (const migration of migrations) {
    db.exec(readFileSync(`drizzle/${migration}.sql`, "utf8"));
  }
}

function applyForwardMigration(db: DatabaseSync) {
  db.exec("BEGIN");
  try {
    db.exec(readFileSync("drizzle/0003_spotty_galactus.sql", "utf8"));
    db.exec(readFileSync("drizzle/0004_round_pet_avengers.sql", "utf8"));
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

afterEach(() => {
  currentDb?.close();
  currentDb = undefined;
});

describe("cycle core on a migrated D1 adapter", () => {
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
