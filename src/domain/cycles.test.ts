import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  createSelectionSnapshot,
  inheritCycleSelection,
  targetAfterExerciseChange,
  validateTarget,
} from "./cycles";

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("drizzle/0000_slimy_satana.sql", "utf8"));
  db.exec(readFileSync("drizzle/0001_great_micromacro.sql", "utf8"));
  db.exec(readFileSync("drizzle/0002_solid_night_nurse.sql", "utf8"));
  db.exec(readFileSync("drizzle/0003_spotty_galactus.sql", "utf8"));
  db.exec(readFileSync("drizzle/0004_round_pet_avengers.sql", "utf8"));
  db.exec("PRAGMA foreign_keys = ON");
  for (const [id, email] of [
    ["owner-a", "a@example.test"],
    ["owner-b", "b@example.test"],
  ]) {
    db.prepare(
      "INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)",
    ).run(id, id, email);
  }
  return db;
}

function insertExercise(
  db: DatabaseSync,
  id: string,
  ownerId: string,
  name: string,
) {
  db.prepare(
    `INSERT INTO exercise
     (id, ownerId, name, weightMode, unit, minIncrementGrams,
      note, referenceUrl, createdAt, updatedAt)
     VALUES (?, ?, ?, 'external', 'kg', 1250, NULL, NULL, 0, 0)`,
  ).run(id, ownerId, name);
}

describe("M3 cycle domain and storage boundaries", () => {
  it("restores the original target after changing A to B and back to A", () => {
    const slot = {
      currentExerciseId: "exercise-a",
      originalExerciseId: "exercise-a",
      originalTarget: { weightGrams: 20000, rep: 6, targetRpe: 8 },
      repMin: 5,
      defaultTargetRpe: 8,
    };
    expect(
      targetAfterExerciseChange({
        ...slot,
        nextExerciseId: "exercise-b",
      }),
    ).toEqual({ weightGrams: 0, rep: 5, targetRpe: 8 });
    expect(
      targetAfterExerciseChange({
        ...slot,
        currentExerciseId: "exercise-b",
        nextExerciseId: "exercise-a",
      }),
    ).toEqual(slot.originalTarget);
  });

  it("starts unset, inherits a compatible option, and preserves replacement snapshots", () => {
    expect(inheritCycleSelection([{ id: "exercise-a" }], undefined)).toEqual({
      selectedExerciseId: null,
      inherited: false,
    });
    expect(inheritCycleSelection([{ id: "exercise-a" }], "exercise-a")).toEqual(
      {
        selectedExerciseId: "exercise-a",
        inherited: true,
      },
    );
    expect(inheritCycleSelection([{ id: "exercise-b" }], "exercise-a")).toEqual(
      {
        selectedExerciseId: null,
        inherited: false,
      },
    );

    const db = database();
    insertExercise(db, "exercise-a", "owner-a", "Original press");
    insertExercise(db, "exercise-b", "owner-a", "Replacement press");
    db.prepare(
      "INSERT INTO program (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt) VALUES ('program-a', 'owner-a', 'Program', 4, 1, 'active', 0, 0)",
    ).run();
    db.prepare(
      "INSERT INTO program_day (id, programId, orderIndex, name) VALUES ('day-a', 'program-a', 0, 'Day 1')",
    ).run();
    db.prepare(
      `INSERT INTO exercise_slot
       (id, dayId, orderIndex, name, setCount, repMin, repMax,
        targetRpe, restMinSeconds, restMaxSeconds, ruleId)
       VALUES ('slot-a', 'day-a', 0, 'Main', 3, 5, 8, 8, 120, 180, NULL)`,
    ).run();
    db.prepare(
      "INSERT INTO slot_option (id, slotId, exerciseId, orderIndex) VALUES ('option-a', 'slot-a', 'exercise-a', 0), ('option-b', 'slot-a', 'exercise-b', 1)",
    ).run();

    const exerciseSnapshot = createSelectionSnapshot(
      {
        id: "exercise-a",
        name: "Original press",
        weightMode: "external",
        unit: "kg",
        minIncrementGrams: 1250,
        note: null,
        referenceUrl: null,
      },
      {
        id: "slot-a",
        name: "Main",
        orderIndex: 0,
        setCount: 3,
        repMin: 5,
        repMax: 8,
        targetRpe: 8,
        restMinSeconds: 120,
        restMaxSeconds: 180,
      },
      null,
    );
    db.prepare(
      "INSERT INTO cycle (id, ownerId, programId, startDate, currentWeek, status, createdAt) VALUES ('cycle-a', 'owner-a', 'program-a', '2026-09-01', 1, 'active', 1)",
    ).run();
    db.prepare(
      "INSERT INTO cycle_slot_selection (id, cycleId, slotId, exerciseId, snapshot, createdAt) VALUES ('selection-a', 'cycle-a', 'slot-a', 'exercise-a', ?, 1)",
    ).run(JSON.stringify(exerciseSnapshot));
    db.prepare(
      "INSERT INTO cycle_target (id, cycleId, slotId, week, weightGrams, rep, targetRpe, approved, snapshot, createdAt) VALUES ('target-a', 'cycle-a', 'slot-a', 1, 20000, 5, 8, 1, ?, 1)",
    ).run(JSON.stringify({ target: { weightGrams: 20000, rep: 5 } }));

    db.prepare(
      "UPDATE cycle SET status = 'completed' WHERE id = 'cycle-a'",
    ).run();
    db.prepare(
      "INSERT INTO cycle (id, ownerId, programId, previousCycleId, startDate, currentWeek, status, createdAt) VALUES ('cycle-b', 'owner-a', 'program-a', 'cycle-a', '2026-10-01', 1, 'active', 2)",
    ).run();
    db.prepare(
      "INSERT INTO cycle_slot_selection (id, cycleId, slotId, exerciseId, snapshot, createdAt) VALUES ('selection-b', 'cycle-b', 'slot-a', 'exercise-b', ?, 2)",
    ).run(
      JSON.stringify({
        exercise: { id: "exercise-b", name: "Replacement press" },
      }),
    );

    const selected = db
      .prepare("SELECT exerciseId FROM cycle_slot_selection WHERE cycleId = ?")
      .get("cycle-b") as { exerciseId: string };
    expect(selected.exerciseId).toBe("exercise-b");

    db.prepare("UPDATE exercise SET name = ? WHERE id = ? AND ownerId = ?").run(
      "Changed later",
      "exercise-a",
      "owner-a",
    );
    const saved = db
      .prepare(
        "SELECT snapshot FROM cycle_slot_selection WHERE cycleId = 'cycle-a'",
      )
      .get() as { snapshot: string };
    expect(JSON.parse(saved.snapshot).exercise.name).toBe("Original press");
    db.close();
  });

  it("keeps exercise reads separated by owner", () => {
    const db = database();
    insertExercise(db, "exercise-a", "owner-a", "A");
    insertExercise(db, "exercise-b", "owner-b", "B");
    const own = db
      .prepare("SELECT id FROM exercise WHERE id = ? AND ownerId = ?")
      .get("exercise-a", "owner-a");
    const other = db
      .prepare("SELECT id FROM exercise WHERE id = ? AND ownerId = ?")
      .get("exercise-b", "owner-a");
    expect(own).toEqual({ id: "exercise-a" });
    expect(other).toBeUndefined();
    db.close();
  });

  it("rejects targets outside REP range or weight increments", () => {
    const slot = { repMin: 5, repMax: 8 };
    expect(() =>
      validateTarget({ weightGrams: 20000, rep: 5, targetRpe: 8 }, slot, 1250),
    ).not.toThrow();
    expect(() =>
      validateTarget({ weightGrams: 20000, rep: 4, targetRpe: 8 }, slot, 1250),
    ).toThrow();
    expect(() =>
      validateTarget({ weightGrams: 20500, rep: 5, targetRpe: 8 }, slot, 1250),
    ).toThrow();
  });
});
