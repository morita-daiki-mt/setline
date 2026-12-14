import { createServerFn } from "@tanstack/react-start";
import {
  createSelectionSnapshot,
  createTargetSnapshot,
  type ExerciseSnapshot,
  inheritCycleSelection,
  type RuleSnapshot,
  type SlotSnapshot,
  validateTarget,
} from "#/domain/cycles";
import {
  type HistoricalSet,
  type Recommendation,
  recommendNextCycleTarget,
} from "#/domain/recommendation";
import { ownerMiddleware } from "./authorization";
import {
  type ConfirmCycleInput,
  type CreateProgramInput,
  confirmCycleInputSchema,
  createCycleDraftInputSchema,
  createProgramInputSchema,
  kgToGrams,
  MAX_PROGRAM_OPTIONS,
  MAX_PROGRAM_SLOTS,
  type ManageExerciseInput,
  type ManageIntensityRuleInput,
  manageExerciseInputSchema,
  manageIntensityRuleInputSchema,
  type UpdateWeekOneMenuInput,
  updateWeekOneMenuInputSchema,
} from "./cycle-input";

type ExerciseRow = {
  id: string;
  name: string;
  weightMode: ExerciseSnapshot["weightMode"];
  unit: "kg";
  minIncrementGrams: number;
  note: string | null;
  referenceUrl: string | null;
};

type ProgramRow = {
  id: string;
  name: string;
  weeks: number;
  dayCount: number;
  status: string;
};

type DayRow = {
  id: string;
  orderIndex: number;
  name: string;
};

type SlotRow = {
  id: string;
  dayId: string;
  orderIndex: number;
  name: string;
  setCount: number;
  repMin: number;
  repMax: number;
  targetRpe: number | null;
  targetsByWeek: string | null;
  restMinSeconds: number;
  restMaxSeconds: number;
  ruleId: string | null;
  ruleName: string | null;
  ruleWeekStart: number | null;
  ruleWeekEnd: number | null;
  ruleInputKind: string | null;
  ruleExcludeFromProgression: number | null;
  ruleDefinition: string | null;
};

type OptionRow = {
  id: string;
  slotId: string;
  orderIndex: number;
  exerciseId: string;
  exerciseName: string;
  weightMode: ExerciseSnapshot["weightMode"];
  unit: "kg";
  minIncrementGrams: number;
  note: string | null;
  referenceUrl: string | null;
};

type PreviousSelectionRow = {
  slotId: string;
  exerciseId: string;
  weightGrams: number | null;
  rep: number | null;
  targetRpe: number | null;
};

type CycleHistoryRow = HistoricalSet & {
  sessionStatus: string;
  sessionEndedAt: number | null;
};

type LoadedRule = RuleSnapshot | null;

type LoadedSlot = SlotSnapshot & {
  dayId: string;
  dayName: string;
  dayOrderIndex: number;
  ruleId: string | null;
  rule: LoadedRule;
  options: ExerciseSnapshot[];
};

type LoadedProgram = ProgramRow & {
  days: Array<{
    id: string;
    orderIndex: number;
    name: string;
    slots: LoadedSlot[];
  }>;
};

type ExerciseView = ExerciseSnapshot & { minIncrementKg: number };

type CycleDraft = {
  exercises: ExerciseView[];
  programs: Array<
    Pick<ProgramRow, "id" | "name" | "weeks" | "dayCount" | "status">
  >;
  selectedProgramId: string | null;
  previousCycleId: string | null;
  program: {
    id: string;
    name: string;
    weeks: number;
    days: Array<{
      id: string;
      orderIndex: number;
      name: string;
      slots: Array<{
        id: string;
        orderIndex: number;
        name: string;
        setCount: number;
        repMin: number;
        repMax: number;
        targetRpe: number | null;
        restMinSeconds: number;
        restMaxSeconds: number;
        rule: LoadedRule;
        options: ExerciseView[];
        selectedExerciseId: string | null;
        inherited: boolean;
        target: {
          weightKg: number;
          rep: number;
          targetRpe: number | null;
        };
        recommendation: Recommendation | null;
      }>;
    }>;
  } | null;
};

async function runtimeDb() {
  const { getRuntimeEnv } = await import("./runtime-env");
  return getRuntimeEnv().DB;
}

function badRequest(message: string): never {
  throw new Response(message, { status: 400 });
}

function notFound(message: string): never {
  throw new Response(message, { status: 404 });
}

async function all<T>(db: D1Database, query: string, ...params: unknown[]) {
  const result = await db
    .prepare(query)
    .bind(...params)
    .all<T>();
  return result.results;
}

async function first<T>(db: D1Database, query: string, ...params: unknown[]) {
  return db
    .prepare(query)
    .bind(...params)
    .first<T>();
}

async function findCycleByMutationId(
  db: D1Database,
  ownerId: string,
  clientMutationId: string,
) {
  return first<{ id: string; previousCycleId: string | null }>(
    db,
    `SELECT id, previousCycleId
     FROM cycle WHERE ownerId = ? AND clientMutationId = ?`,
    ownerId,
    clientMutationId,
  );
}

export async function ensureOwnedExercises(
  db: D1Database,
  ownerId: string,
  exerciseIds: string[],
) {
  const uniqueExerciseIds = [...new Set(exerciseIds)];
  const ownedIds = new Set<string>();
  for (let offset = 0; offset < uniqueExerciseIds.length; offset += 99) {
    const ids = uniqueExerciseIds.slice(offset, offset + 99);
    const rows = await all<{ id: string }>(
      db,
      `SELECT id FROM exercise WHERE ownerId = ? AND id IN (${ids
        .map(() => "?")
        .join(", ")})`,
      ownerId,
      ...ids,
    );
    rows.forEach((row) => {
      ownedIds.add(row.id);
    });
  }
  if (ownedIds.size !== uniqueExerciseIds.length) {
    badRequest("Every slot option must belong to the current owner");
  }
}

function exerciseSnapshot(row: {
  id: string;
  name: string;
  weightMode: ExerciseSnapshot["weightMode"];
  unit: "kg";
  minIncrementGrams: number;
  note: string | null;
  referenceUrl: string | null;
}): ExerciseSnapshot {
  return {
    id: row.id,
    name: row.name,
    weightMode: row.weightMode,
    unit: row.unit,
    minIncrementGrams: row.minIncrementGrams,
    note: row.note,
    referenceUrl: row.referenceUrl,
  };
}

function slotSnapshot(row: SlotRow): SlotSnapshot {
  return {
    id: row.id,
    name: row.name,
    orderIndex: row.orderIndex,
    setCount: row.setCount,
    repMin: row.repMin,
    repMax: row.repMax,
    targetRpe: row.targetRpe,
    ...(row.targetsByWeek
      ? {
          targetsByWeek: JSON.parse(
            row.targetsByWeek,
          ) as SlotSnapshot["targetsByWeek"],
        }
      : {}),
    restMinSeconds: row.restMinSeconds,
    restMaxSeconds: row.restMaxSeconds,
  };
}

async function readExercises(db: D1Database, ownerId: string) {
  const rows = await all<ExerciseRow>(
    db,
    `SELECT id, name, weightMode, unit, minIncrementGrams, note, referenceUrl
     FROM exercise WHERE ownerId = ? ORDER BY name COLLATE NOCASE, id`,
    ownerId,
  );
  return rows.map((row) => ({
    ...exerciseSnapshot(row),
    minIncrementKg: row.minIncrementGrams / 1000,
  }));
}

async function readProgram(
  db: D1Database,
  ownerId: string,
  programId: string,
): Promise<LoadedProgram | null> {
  const program = await first<ProgramRow>(
    db,
    `SELECT id, name, weeks, dayCount, status
     FROM program WHERE id = ? AND ownerId = ?`,
    programId,
    ownerId,
  );
  if (!program) return null;

  const days = await all<DayRow>(
    db,
    `SELECT pd.id, pd.orderIndex, pd.name
     FROM program_day pd
     JOIN program p ON p.id = pd.programId
     WHERE pd.programId = ? AND p.ownerId = ?
     ORDER BY pd.orderIndex`,
    programId,
    ownerId,
  );
  const slots = await all<SlotRow>(
    db,
    `SELECT ps.id, ps.dayId, ps.orderIndex, ps.name, ps.setCount,
              ps.repMin, ps.repMax, ps.targetRpe, ps.targetsByWeek,
              ps.restMinSeconds, ps.restMaxSeconds, ps.ruleId,
              ir.name AS ruleName, ir.weekStart AS ruleWeekStart,
              ir.weekEnd AS ruleWeekEnd, ir.inputKind AS ruleInputKind,
              ir.excludeFromProgression AS ruleExcludeFromProgression,
              ir.definition AS ruleDefinition
       FROM exercise_slot ps
       JOIN program_day pd ON pd.id = ps.dayId
       JOIN program p ON p.id = pd.programId
       LEFT JOIN intensity_rule ir
         ON ir.id = ps.ruleId AND ir.ownerId = p.ownerId
       WHERE pd.programId = ? AND p.ownerId = ?
       ORDER BY pd.orderIndex, ps.orderIndex`,
    programId,
    ownerId,
  );
  const options = await all<OptionRow>(
    db,
    `SELECT so.id, so.slotId, so.orderIndex,
                e.id AS exerciseId, e.name AS exerciseName,
                e.weightMode, e.unit, e.minIncrementGrams,
                e.note, e.referenceUrl
         FROM slot_option so
         JOIN exercise_slot ps ON ps.id = so.slotId
         JOIN program_day pd ON pd.id = ps.dayId
         JOIN program p ON p.id = pd.programId
         JOIN exercise e ON e.id = so.exerciseId AND e.ownerId = p.ownerId
         WHERE pd.programId = ? AND p.ownerId = ?
         ORDER BY pd.orderIndex, ps.orderIndex, so.orderIndex`,
    programId,
    ownerId,
  );
  const optionsBySlot = new Map<string, ExerciseSnapshot[]>();
  for (const option of options) {
    const current = optionsBySlot.get(option.slotId) ?? [];
    current.push(
      exerciseSnapshot({
        id: option.exerciseId,
        name: option.exerciseName,
        weightMode: option.weightMode,
        unit: option.unit,
        minIncrementGrams: option.minIncrementGrams,
        note: option.note,
        referenceUrl: option.referenceUrl,
      }),
    );
    optionsBySlot.set(option.slotId, current);
  }
  return {
    ...program,
    days: days.map((day) => ({
      ...day,
      slots: slots
        .filter((slot) => slot.dayId === day.id)
        .map((slot) => ({
          ...slotSnapshot(slot),
          dayId: day.id,
          dayName: day.name,
          dayOrderIndex: day.orderIndex,
          ruleId: slot.ruleId,
          rule:
            slot.ruleId &&
            slot.ruleName &&
            slot.ruleWeekStart !== null &&
            slot.ruleWeekEnd !== null &&
            slot.ruleInputKind &&
            slot.ruleExcludeFromProgression !== null &&
            slot.ruleDefinition !== null
              ? {
                  id: slot.ruleId,
                  name: slot.ruleName,
                  weekStart: slot.ruleWeekStart,
                  weekEnd: slot.ruleWeekEnd,
                  inputKind: slot.ruleInputKind,
                  excludeFromProgression: Boolean(
                    slot.ruleExcludeFromProgression,
                  ),
                  definition: slot.ruleDefinition,
                }
              : null,
          options: optionsBySlot.get(slot.id) ?? [],
        })),
    })),
  };
}

async function latestCycle(db: D1Database, ownerId: string) {
  return first<{ id: string }>(
    db,
    `SELECT id FROM cycle WHERE ownerId = ?
     ORDER BY createdAt DESC, id DESC LIMIT 1`,
    ownerId,
  );
}

async function activeCycle(db: D1Database, ownerId: string) {
  return first<{ id: string }>(
    db,
    `SELECT id FROM cycle
     WHERE ownerId = ? AND status = 'active'
     LIMIT 1`,
    ownerId,
  );
}

async function activeWorkoutSession(
  db: D1Database,
  ownerId: string,
): Promise<{ tableAvailable: boolean; id: string | null }> {
  try {
    const row = await first<{ id: string }>(
      db,
      `SELECT id FROM workout_session
       WHERE ownerId = ? AND status IN ('in-progress', 'paused')
       LIMIT 1`,
      ownerId,
    );
    return { tableAvailable: true, id: row?.id ?? null };
  } catch (error) {
    if (error instanceof Error && /no such table/i.test(error.message)) {
      return { tableAvailable: false, id: null };
    }
    throw error;
  }
}

async function previousSelections(
  db: D1Database,
  ownerId: string,
  cycleId: string,
) {
  return all<PreviousSelectionRow>(
    db,
    `SELECT css.slotId, css.exerciseId,
            ct.weightGrams, ct.rep, ct.targetRpe
     FROM cycle_slot_selection css
     JOIN cycle c ON c.id = css.cycleId
     LEFT JOIN cycle_target ct
       ON ct.cycleId = css.cycleId
      AND ct.slotId = css.slotId
      AND ct.approved = 1
      AND ct.week = 1
     WHERE css.cycleId = ? AND c.ownerId = ?`,
    cycleId,
    ownerId,
  );
}

async function previousCycleHistory(
  db: D1Database,
  ownerId: string,
  cycleId: string,
) {
  try {
    return await all<CycleHistoryRow>(
      db,
      `SELECT sl.id, ws.id AS sessionId, ws.ownerId, se.exerciseId, se.slotId,
              ws.status AS sessionStatus, ws.startedAt AS sessionStartedAt,
              ws.endedAt AS sessionEndedAt,
              sl.kind, sl.status, sl.orderIndex, sl.actualWeightGrams, sl.actualRep,
              sl.leftRep, sl.rightRep, sl.rpe, sl.completedAt,
              CASE WHEN ws.status = 'partially-completed' AND EXISTS (
                SELECT 1 FROM set_log pain
                JOIN session_exercise stopped
                  ON stopped.id = pain.sessionExerciseId
                WHERE stopped.sessionId = ws.id
                  AND pain.status = 'skipped' AND pain.skipReason = 'pain'
              ) THEN 1 ELSE 0 END AS sessionPainStop,
              COALESCE(
                json_extract(se.slotSnapshot, '$.rule.excludeFromProgression'),
                json_extract(css.snapshot, '$.rule.excludeFromProgression')
              ) AS excludeFromProgression
       FROM set_log sl
       JOIN session_exercise se ON se.id = sl.sessionExerciseId
       JOIN workout_session ws ON ws.id = se.sessionId
       LEFT JOIN cycle_slot_selection css
         ON css.cycleId = ws.cycleId AND css.slotId = se.slotId
       WHERE ws.ownerId = ? AND ws.cycleId = ?
         AND ws.status IN ('completed', 'partially-completed')
         AND sl.status IN ('completed', 'skipped', 'missing')
         AND sl.kind = 'work'
       ORDER BY COALESCE(ws.endedAt, ws.startedAt) DESC, ws.id DESC,
                sl.orderIndex DESC, sl.id DESC`,
      ownerId,
      cycleId,
    );
  } catch (error) {
    if (error instanceof Error && /no such table/i.test(error.message)) {
      return [];
    }
    throw error;
  }
}

export async function makeCycleDraft(
  db: D1Database,
  ownerId: string,
  requestedProgramId?: string,
): Promise<CycleDraft> {
  const [exercises, programs] = await Promise.all([
    readExercises(db, ownerId),
    all<ProgramRow>(
      db,
      `SELECT id, name, weeks, dayCount, status
       FROM program WHERE ownerId = ?
       ORDER BY createdAt DESC, id DESC`,
      ownerId,
    ),
  ]);
  const selectedProgramId = requestedProgramId ?? programs[0]?.id ?? null;
  const selectedProgram = selectedProgramId
    ? await readProgram(db, ownerId, selectedProgramId)
    : null;
  if (requestedProgramId && !selectedProgram) notFound("Program not found");

  const [active, latest] = await Promise.all([
    activeCycle(db, ownerId),
    latestCycle(db, ownerId),
  ]);
  const previous = active ?? latest;
  const priorRows = previous
    ? await previousSelections(db, ownerId, previous.id)
    : [];
  const priorHistory = previous
    ? await previousCycleHistory(db, ownerId, previous.id)
    : [];
  const priorBySlot = new Map(priorRows.map((row) => [row.slotId, row]));
  const exerciseById = new Map(
    exercises.map((exercise) => [exercise.id, exercise]),
  );

  return {
    exercises,
    programs,
    selectedProgramId,
    previousCycleId: previous?.id ?? null,
    program: selectedProgram
      ? {
          id: selectedProgram.id,
          name: selectedProgram.name,
          weeks: selectedProgram.weeks,
          days: selectedProgram.days.map((day) => ({
            ...day,
            slots: day.slots.map((slot) => {
              const prior = priorBySlot.get(slot.id);
              const { selectedExerciseId, inherited } = inheritCycleSelection(
                slot.options,
                prior?.exerciseId,
              );
              const selectedExercise = selectedExerciseId
                ? exerciseById.get(selectedExerciseId)
                : undefined;
              const inheritedTarget = {
                weightGrams:
                  inherited && prior?.weightGrams !== null
                    ? (prior?.weightGrams ?? 0)
                    : 0,
                rep: inherited ? (prior?.rep ?? slot.repMin) : slot.repMin,
                targetRpe: inherited
                  ? (prior?.targetRpe ?? slot.targetRpe)
                  : slot.targetRpe,
              };
              const recommendation =
                inherited && selectedExercise
                  ? recommendNextCycleTarget({
                      ownerId,
                      exerciseId: selectedExercise.id,
                      slotId: slot.id,
                      current: inheritedTarget,
                      repMin: slot.repMin,
                      repMax: slot.repMax,
                      restSeconds: slot.restMaxSeconds,
                      minIncrementGrams: selectedExercise.minIncrementGrams,
                      weightMode: selectedExercise.weightMode,
                      history: priorHistory,
                      setCount: slot.setCount,
                      isPrimary: slot.orderIndex === 0,
                    })
                  : null;
              return {
                id: slot.id,
                orderIndex: slot.orderIndex,
                name: slot.name,
                setCount: slot.setCount,
                repMin: slot.repMin,
                repMax: slot.repMax,
                targetRpe: slot.targetRpe,
                restMinSeconds: slot.restMinSeconds,
                restMaxSeconds: slot.restMaxSeconds,
                rule: slot.rule,
                options: slot.options.map((option) => ({
                  ...option,
                  minIncrementKg: option.minIncrementGrams / 1000,
                })),
                selectedExerciseId,
                inherited,
                target: {
                  weightKg:
                    (recommendation?.weightGrams ??
                      inheritedTarget.weightGrams) / 1000,
                  rep: recommendation?.rep ?? inheritedTarget.rep,
                  targetRpe:
                    recommendation?.targetRpe ?? inheritedTarget.targetRpe,
                },
                recommendation,
              };
            }),
          })),
        }
      : null,
  };
}

export async function getWeekOneMenuForOwner(DB: D1Database, ownerId: string) {
  const cycle = await first<{ id: string; programId: string }>(
    DB,
    `SELECT id, programId FROM cycle
     WHERE ownerId = ? AND status = 'active' AND currentWeek = 1 LIMIT 1`,
    ownerId,
  );
  if (!cycle) return null;
  const draft = await makeCycleDraft(DB, ownerId, cycle.programId);
  const program = draft.program;
  if (!program) notFound("Program not found");
  const current = await previousSelections(DB, ownerId, cycle.id);
  const bySlot = new Map(current.map((row) => [row.slotId, row]));
  return {
    cycleId: cycle.id,
    removedSlotIds: program.days.flatMap((day) =>
      day.slots.filter((slot) => !bySlot.has(slot.id)).map((slot) => slot.id),
    ),
    draft: {
      ...draft,
      program: {
        ...program,
        days: program.days.map((day) => ({
          ...day,
          slots: day.slots.map((slot) => {
            const saved = bySlot.get(slot.id);
            return {
              ...slot,
              selectedExerciseId: saved?.exerciseId ?? null,
              inherited: false,
              recommendation: null,
              target: {
                weightKg: (saved?.weightGrams ?? 0) / 1000,
                rep: saved?.rep ?? slot.repMin,
                targetRpe: saved ? saved.targetRpe : slot.targetRpe,
              },
            };
          }),
        })),
      },
    },
  };
}

export const getWeekOneMenu = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(async ({ context }) => {
    const DB = await runtimeDb();
    return getWeekOneMenuForOwner(DB, context.ownerId);
  });

const starterDays = [
  [
    ["腕立て伏せ", "膝つき腕立て伏せ"],
    ["バックランジ", "サイドランジ"],
    ["タオルロー", "チューブロー"],
    ["プランク", "デッドバグ"],
  ],
  [
    ["ステップアップ", "踏み台昇降"],
    ["ヒップリフト", "片脚ヒップリフト"],
    ["バードドッグ", "スーパーマン"],
    ["サイドプランク", "サイドベント"],
    ["リバースクランチ", "レッグレイズ"],
  ],
  [
    ["パイクプッシュアップ", "壁腕立て伏せ"],
    ["チューブロー", "タオルロー"],
    ["サイドランジ", "バックランジ"],
    ["デッドバグ", "プランク"],
  ],
  [
    ["片脚ヒップリフト", "ヒップリフト"],
    ["踏み台昇降", "ステップアップ"],
    ["スーパーマン", "バードドッグ"],
    ["レッグレイズ", "リバースクランチ"],
  ],
] as const;

export async function ensureStarterProgramForOwner(
  DB: D1Database,
  ownerId: string,
) {
  const existing = await first<{ id: string }>(
    DB,
    "SELECT id FROM program WHERE ownerId = ? ORDER BY createdAt DESC, id DESC LIMIT 1",
    ownerId,
  );
  if (existing) return existing;

  const programId = `starter:${ownerId}`;
  const now = Date.now();
  const exerciseNames = [...new Set(starterDays.flat(2))];
  const ownedExercises = await readExercises(DB, ownerId);
  const exerciseIds = new Map(
    ownedExercises.map((exercise) => [exercise.name, exercise.id]),
  );
  const newExercises: Array<[string, string]> = [];
  exerciseNames.forEach((name, index) => {
    if (exerciseIds.has(name)) return;
    const id = `starter:${ownerId}:exercise:${index}`;
    exerciseIds.set(name, id);
    newExercises.push([id, name]);
  });
  const dayRows: Array<[string, number, string]> = [];
  const slotRows: Array<[string, string, number, string]> = [];
  const optionRows: Array<[string, string, string, number]> = [];
  starterDays.forEach((slots, dayIndex) => {
    const dayId = `starter:${ownerId}:day:${dayIndex}`;
    dayRows.push([dayId, dayIndex, `DAY ${dayIndex + 1}`]);
    slots.forEach((options, slotIndex) => {
      const slotId = `starter:${ownerId}:slot:${dayIndex}:${slotIndex}`;
      slotRows.push([slotId, dayId, slotIndex, options[0]]);
      options.forEach((name, optionIndex) => {
        optionRows.push([
          `starter:${ownerId}:option:${dayIndex}:${slotIndex}:${optionIndex}`,
          slotId,
          exerciseIds.get(name) ?? "",
          optionIndex,
        ]);
      });
    });
  });
  const statements = [
    DB.prepare(
      `INSERT OR IGNORE INTO program
       (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt)
       SELECT ?, ?, 'スターターメニュー', 8, ?, 'active', ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM program WHERE ownerId = ?)`,
    ).bind(programId, ownerId, starterDays.length, now, now, ownerId),
  ];
  if (newExercises.length) {
    statements.push(
      DB.prepare(
        `WITH starter(id, name) AS (VALUES ${newExercises.map(() => "(?, ?)").join(", ")})
         INSERT OR IGNORE INTO exercise
         (id, ownerId, name, weightMode, unit, minIncrementGrams,
          note, referenceUrl, createdAt, updatedAt)
         SELECT id, ?, name, 'external', 'kg', 1250, NULL, NULL, ?, ? FROM starter
         WHERE EXISTS (SELECT 1 FROM program WHERE id = ? AND ownerId = ?)`,
      ).bind(...newExercises.flat(), ownerId, now, now, programId, ownerId),
    );
  }
  statements.push(
    DB.prepare(
      `WITH starter(id, orderIndex, name) AS (VALUES ${dayRows.map(() => "(?, ?, ?)").join(", ")})
       INSERT OR IGNORE INTO program_day (id, programId, orderIndex, name)
       SELECT id, ?, orderIndex, name FROM starter
       WHERE EXISTS (SELECT 1 FROM program WHERE id = ? AND ownerId = ?)`,
    ).bind(...dayRows.flat(), programId, programId, ownerId),
    DB.prepare(
      `WITH starter(id, dayId, orderIndex, name) AS (VALUES ${slotRows.map(() => "(?, ?, ?, ?)").join(", ")})
       INSERT OR IGNORE INTO exercise_slot
           (id, dayId, orderIndex, name, setCount, repMin, repMax,
            targetRpe, restMinSeconds, restMaxSeconds, ruleId)
       SELECT id, dayId, orderIndex, name, 3, 5, 8, 8, 120, 180, NULL
       FROM starter
       WHERE EXISTS (SELECT 1 FROM program WHERE id = ? AND ownerId = ?)`,
    ).bind(...slotRows.flat(), programId, ownerId),
  );
  for (let offset = 0; offset < optionRows.length; offset += 20) {
    const rows = optionRows.slice(offset, offset + 20);
    statements.push(
      DB.prepare(
        `WITH starter(id, slotId, exerciseId, orderIndex) AS (VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")})
         INSERT OR IGNORE INTO slot_option
             (id, slotId, exerciseId, orderIndex)
         SELECT id, slotId, exerciseId, orderIndex FROM starter
         WHERE EXISTS (SELECT 1 FROM program WHERE id = ? AND ownerId = ?)`,
      ).bind(...rows.flat(), programId, ownerId),
    );
  }
  await DB.batch(statements);
  const program = await first<{ id: string }>(
    DB,
    "SELECT id FROM program WHERE ownerId = ? ORDER BY createdAt DESC, id DESC LIMIT 1",
    ownerId,
  );
  if (!program) throw new Error("Starter program was not created");
  return program;
}

export const ensureStarterProgram = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .handler(async ({ context }) => {
    const DB = await runtimeDb();
    return ensureStarterProgramForOwner(DB, context.ownerId);
  });

export const createCycleDraft = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(createCycleDraftInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    return makeCycleDraft(DB, context.ownerId, data.programId);
  });

export const manageExercise = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(manageExerciseInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    const now = Date.now();
    const minIncrementGrams = kgToGrams(data.minIncrementKg);
    if (minIncrementGrams <= 0)
      badRequest("Minimum increment must be positive");

    if (data.id) {
      if (data.dayId) badRequest("A day can only be set for a new exercise");
      const result = await DB.prepare(
        `UPDATE exercise
         SET name = ?, weightMode = ?, unit = ?, minIncrementGrams = ?,
             note = ?, referenceUrl = ?, updatedAt = ?
         WHERE id = ? AND ownerId = ?`,
      )
        .bind(
          data.name,
          data.weightMode,
          data.unit,
          minIncrementGrams,
          data.note,
          data.referenceUrl,
          now,
          data.id,
          context.ownerId,
        )
        .run();
      if (!result.meta.changes) notFound("Exercise not found");
      return { id: data.id };
    }

    const day = data.dayId
      ? await first<{ programId: string; nextIndex: number }>(
          DB,
          `SELECT pd.programId,
                  (SELECT COALESCE(MAX(orderIndex), -1) + 1
                   FROM exercise_slot WHERE dayId = pd.id) AS nextIndex
           FROM program_day pd
           JOIN program p ON p.id = pd.programId
           WHERE pd.id = ? AND p.ownerId = ?`,
          data.dayId,
          context.ownerId,
        )
      : null;
    if (data.dayId && !day) notFound("Day not found");
    if (day) {
      const counts = await first<{ slotCount: number; optionCount: number }>(
        DB,
        `SELECT COUNT(DISTINCT es.id) AS slotCount,
                COUNT(so.id) AS optionCount
         FROM exercise_slot es
         JOIN program_day pd ON pd.id = es.dayId
         LEFT JOIN slot_option so ON so.slotId = es.id
         WHERE pd.programId = ?`,
        day.programId,
      );
      if (
        (counts?.slotCount ?? 0) >= MAX_PROGRAM_SLOTS ||
        (counts?.optionCount ?? 0) >= MAX_PROGRAM_OPTIONS
      ) {
        badRequest("Program slot or option limit reached");
      }
    }
    const id = crypto.randomUUID();
    const statements = [
      DB.prepare(
        `INSERT INTO exercise
       (id, ownerId, name, weightMode, unit, minIncrementGrams,
        note, referenceUrl, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        context.ownerId,
        data.name,
        data.weightMode,
        data.unit,
        minIncrementGrams,
        data.note,
        data.referenceUrl,
        now,
        now,
      ),
    ];
    if (day && data.dayId) {
      const slotId = crypto.randomUUID();
      statements.push(
        DB.prepare(
          `INSERT INTO exercise_slot
           (id, dayId, orderIndex, name, setCount, repMin, repMax,
            targetRpe, restMinSeconds, restMaxSeconds, ruleId)
           SELECT ?, ?, ?, ?, 3, 5, 8, 8, 120, 180, NULL
           WHERE (SELECT COUNT(*) FROM exercise_slot es
                  JOIN program_day pd ON pd.id = es.dayId
                  WHERE pd.programId = ?) < ?
             AND (SELECT COUNT(*) FROM slot_option so
                  JOIN exercise_slot es ON es.id = so.slotId
                  JOIN program_day pd ON pd.id = es.dayId
                  WHERE pd.programId = ?) < ?`,
        ).bind(
          slotId,
          data.dayId,
          day.nextIndex,
          data.name,
          day.programId,
          MAX_PROGRAM_SLOTS,
          day.programId,
          MAX_PROGRAM_OPTIONS,
        ),
        DB.prepare(
          "INSERT INTO slot_option (id, slotId, exerciseId, orderIndex) VALUES (?, ?, ?, 0)",
        ).bind(crypto.randomUUID(), slotId, id),
      );
    }
    await DB.batch(statements);
    return { id };
  });

export const manageIntensityRule = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(manageIntensityRuleInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    const now = Date.now();
    if (data.id) {
      const result = await DB.prepare(
        `UPDATE intensity_rule
         SET name = ?, weekStart = ?, weekEnd = ?, inputKind = ?,
             excludeFromProgression = ?, definition = ?, updatedAt = ?
         WHERE id = ? AND ownerId = ?`,
      )
        .bind(
          data.name,
          data.weekStart,
          data.weekEnd,
          data.inputKind,
          data.excludeFromProgression ? 1 : 0,
          data.definition,
          now,
          data.id,
          context.ownerId,
        )
        .run();
      if (!result.meta.changes) notFound("Intensity rule not found");
      return { id: data.id };
    }

    const id = crypto.randomUUID();
    await DB.prepare(
      `INSERT INTO intensity_rule
       (id, ownerId, name, weekStart, weekEnd, inputKind,
        excludeFromProgression, definition, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        context.ownerId,
        data.name,
        data.weekStart,
        data.weekEnd,
        data.inputKind,
        data.excludeFromProgression ? 1 : 0,
        data.definition,
        now,
        now,
      )
      .run();
    return { id };
  });

export const createProgram = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(createProgramInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    const exerciseIds = [
      ...new Set(
        data.days.flatMap((day) =>
          day.slots.flatMap((slot) => slot.exerciseIds),
        ),
      ),
    ];
    await ensureOwnedExercises(DB, context.ownerId, exerciseIds);
    for (const day of data.days) {
      for (const slot of day.slots) {
        if (
          slot.repMin > slot.repMax ||
          slot.restMinSeconds > slot.restMaxSeconds
        ) {
          badRequest("Slot ranges are invalid");
        }
        if (slot.ruleId) {
          const rule = await first<{ id: string }>(
            DB,
            "SELECT id FROM intensity_rule WHERE id = ? AND ownerId = ?",
            slot.ruleId,
            context.ownerId,
          );
          if (!rule) badRequest("Intensity rule does not belong to the owner");
        }
      }
    }

    const programId = crypto.randomUUID();
    const now = Date.now();
    const statements = [
      DB.prepare(
        `INSERT INTO program
         (id, ownerId, name, weeks, dayCount, status, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).bind(
        programId,
        context.ownerId,
        data.name,
        data.weeks,
        data.days.length,
        now,
        now,
      ),
    ];
    const dayRows: (string | number)[][] = [];
    const slotRows: (string | number | null)[][] = [];
    const optionRows: (string | number)[][] = [];
    data.days.forEach((day, dayIndex) => {
      const dayId = crypto.randomUUID();
      dayRows.push([dayId, programId, dayIndex, day.name]);
      day.slots.forEach((slot, slotIndex) => {
        const slotId = crypto.randomUUID();
        slotRows.push([
          slotId,
          dayId,
          slotIndex,
          slot.name,
          slot.setCount,
          slot.repMin,
          slot.repMax,
          slot.targetRpe,
          slot.restMinSeconds,
          slot.restMaxSeconds,
          slot.ruleId,
          slot.targetsByWeek ? JSON.stringify(slot.targetsByWeek) : null,
        ]);
        [...new Set(slot.exerciseIds)].forEach((exerciseId, optionIndex) => {
          optionRows.push([
            crypto.randomUUID(),
            slotId,
            exerciseId,
            optionIndex,
          ]);
        });
      });
    });
    for (let offset = 0; offset < dayRows.length; offset += 20) {
      const rows = dayRows.slice(offset, offset + 20);
      statements.push(
        DB.prepare(
          `INSERT INTO program_day (id, programId, orderIndex, name) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}`,
        ).bind(...rows.flat()),
      );
    }
    for (let offset = 0; offset < slotRows.length; offset += 8) {
      const rows = slotRows.slice(offset, offset + 8);
      statements.push(
        DB.prepare(
          `INSERT INTO exercise_slot
           (id, dayId, orderIndex, name, setCount, repMin, repMax,
            targetRpe, restMinSeconds, restMaxSeconds, ruleId, targetsByWeek)
           VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
        ).bind(...rows.flat()),
      );
    }
    for (let offset = 0; offset < optionRows.length; offset += 20) {
      const rows = optionRows.slice(offset, offset + 20);
      statements.push(
        DB.prepare(
          `INSERT INTO slot_option (id, slotId, exerciseId, orderIndex) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}`,
        ).bind(...rows.flat()),
      );
    }
    await DB.batch(statements);
    return { id: programId };
  });

function menuRows(
  loadedProgram: LoadedProgram,
  data: Pick<ConfirmCycleInput, "removedSlotIds" | "selections">,
) {
  const slots = loadedProgram.days.flatMap((day) => day.slots);
  if (slots.some((slot) => slot.ruleId && !slot.rule)) {
    badRequest("Intensity rule does not belong to the current owner");
  }
  const bySlot = new Map(
    data.selections.map((selection) => [selection.slotId, selection]),
  );
  const removed = new Set(data.removedSlotIds ?? []);
  if (
    bySlot.size !== data.selections.length ||
    removed.size !== (data.removedSlotIds?.length ?? 0) ||
    bySlot.size + removed.size !== slots.length ||
    slots.some((slot) => bySlot.has(slot.id) === removed.has(slot.id)) ||
    loadedProgram.days.some((day) =>
      day.slots.every((slot) => removed.has(slot.id)),
    )
  ) {
    badRequest("Each day needs at least one selected slot");
  }
  const now = Date.now();
  const selectionRows: Array<[string, string, string, string]> = [];
  const targetRows: Array<
    [string, string, number, number, number | null, string]
  > = [];

  for (const day of loadedProgram.days) {
    for (const slot of day.slots) {
      if (removed.has(slot.id)) continue;
      const selection = bySlot.get(slot.id);
      if (!selection) badRequest("Every program slot must have a selection");
      const exercise = slot.options.find(
        (option) => option.id === selection.exerciseId,
      );
      if (!exercise) badRequest("Selected exercise is not a slot option");
      const target = {
        weightGrams: kgToGrams(selection.target.weightKg),
        rep: selection.target.rep,
        targetRpe: selection.target.targetRpe,
      };
      try {
        validateTarget(target, slot, exercise.minIncrementGrams);
      } catch (error) {
        if (error instanceof Error) badRequest(error.message);
        throw error;
      }

      const selectionSnapshot = {
        ...createSelectionSnapshot(exercise, slot, slot.rule),
        program: {
          id: loadedProgram.id,
          name: loadedProgram.name,
          weeks: loadedProgram.weeks,
          dayCount: loadedProgram.dayCount,
        },
        day: {
          id: day.id,
          name: day.name,
          orderIndex: day.orderIndex,
        },
      };
      const targetSnapshot = createTargetSnapshot(selectionSnapshot, target);
      selectionRows.push([
        crypto.randomUUID(),
        slot.id,
        exercise.id,
        JSON.stringify(selectionSnapshot),
      ]);
      targetRows.push([
        crypto.randomUUID(),
        slot.id,
        target.weightGrams,
        target.rep,
        target.targetRpe,
        targetSnapshot,
      ]);
    }
  }
  return { now, selectionRows, targetRows };
}

export async function confirmCycleForOwner(
  DB: D1Database,
  ownerId: string,
  data: ConfirmCycleInput,
) {
  const existing = await findCycleByMutationId(
    DB,
    ownerId,
    data.clientMutationId,
  );
  if (existing) {
    return {
      cycleId: existing.id,
      previousCycleId: existing.previousCycleId,
    };
  }

  const loadedProgram = await readProgram(DB, ownerId, data.programId);
  if (!loadedProgram) notFound("Program not found");
  const { now, selectionRows, targetRows } = menuRows(loadedProgram, data);

  const activeWorkout = await activeWorkoutSession(DB, ownerId);
  if (activeWorkout.id) {
    throw new Response(
      "An active workout session must be completed before confirming a cycle",
      { status: 409 },
    );
  }

  const [latest, active] = await Promise.all([
    latestCycle(DB, ownerId),
    activeCycle(DB, ownerId),
  ]);
  const previous = active ?? latest;
  const cycleId = crypto.randomUUID();
  const statements = active
    ? [
        DB.prepare(
          `UPDATE cycle
           SET status = 'completed'
           WHERE id = ? AND ownerId = ? AND status = 'active'
           ${
             activeWorkout.tableAvailable
               ? `AND NOT EXISTS (
                    SELECT 1 FROM workout_session
                    WHERE ownerId = ? AND status IN ('in-progress', 'paused')
                  )`
               : ""
           }`,
        ).bind(
          ...(activeWorkout.tableAvailable
            ? [active.id, ownerId, ownerId]
            : [active.id, ownerId]),
        ),
      ]
    : [];
  statements.push(
    DB.prepare(
      `INSERT INTO cycle
       (id, ownerId, programId, clientMutationId, previousCycleId, startDate,
        currentWeek, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'active', ?)`,
    ).bind(
      cycleId,
      ownerId,
      loadedProgram.id,
      data.clientMutationId,
      previous?.id ?? null,
      data.startDate,
      now,
    ),
  );
  for (let offset = 0; offset < selectionRows.length; offset += 20) {
    const rows = selectionRows.slice(offset, offset + 20);
    statements.push(
      DB.prepare(
        `WITH selections(id, slotId, exerciseId, snapshot) AS
         (VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")})
         INSERT INTO cycle_slot_selection
         (id, cycleId, slotId, exerciseId, snapshot, createdAt)
         SELECT id, ?, slotId, exerciseId, snapshot, ? FROM selections`,
      ).bind(...rows.flat(), cycleId, now),
    );
  }
  for (let offset = 0; offset < targetRows.length; offset += 15) {
    const rows = targetRows.slice(offset, offset + 15);
    statements.push(
      DB.prepare(
        `WITH targets(id, slotId, weightGrams, rep, targetRpe, snapshot) AS
         (VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")})
         INSERT INTO cycle_target
         (id, cycleId, slotId, week, weightGrams, rep, targetRpe,
          approved, snapshot, createdAt)
         SELECT id, ?, slotId, 1, weightGrams, rep, targetRpe,
                1, snapshot, ? FROM targets`,
      ).bind(...rows.flat(), cycleId, now),
    );
  }
  try {
    await DB.batch(statements);
  } catch (error) {
    const existing = await findCycleByMutationId(
      DB,
      ownerId,
      data.clientMutationId,
    );
    if (existing) {
      return {
        cycleId: existing.id,
        previousCycleId: existing.previousCycleId,
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    if (
      message.includes("cycle_owner_active_uq") ||
      message.includes("cycle.ownerId")
    ) {
      throw new Response("An active cycle already exists", { status: 409 });
    }
    throw error;
  }
  return { cycleId, previousCycleId: previous?.id ?? null };
}

export const confirmCycle = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(confirmCycleInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    return confirmCycleForOwner(DB, context.ownerId, data);
  });

export async function updateWeekOneMenuForOwner(
  DB: D1Database,
  ownerId: string,
  data: UpdateWeekOneMenuInput,
) {
  const cycle = await first<{ programId: string }>(
    DB,
    `SELECT programId FROM cycle
     WHERE id = ? AND ownerId = ? AND status = 'active' AND currentWeek = 1`,
    data.cycleId,
    ownerId,
  );
  if (!cycle)
    throw new Response("Week 1 menu is no longer editable", { status: 409 });
  const program = await readProgram(DB, ownerId, cycle.programId);
  if (!program) notFound("Program not found");
  const { now, selectionRows, targetRows } = menuRows(program, data);
  const editable = `EXISTS (
    SELECT 1 FROM cycle c WHERE c.id = ? AND c.ownerId = ?
      AND c.status = 'active' AND c.currentWeek = 1
      AND NOT EXISTS (
        SELECT 1 FROM workout_session ws WHERE ws.ownerId = c.ownerId
          AND ws.status IN ('in-progress', 'paused')
      )
  )`;
  const statements = [
    DB.prepare(
      `UPDATE session_exercise AS se
       SET slotSnapshot = json_set(se.slotSnapshot, '$.rule',
         json_extract(css.snapshot, '$.rule'))
       FROM workout_session AS ws
       JOIN cycle_slot_selection AS css ON css.cycleId = ws.cycleId
       WHERE se.sessionId = ws.id AND se.slotId = css.slotId
         AND ws.cycleId = ? AND ws.ownerId = ?
         AND json_valid(se.slotSnapshot)
         AND json_type(se.slotSnapshot, '$.rule') IS NULL
         AND ${editable}`,
    ).bind(data.cycleId, ownerId, data.cycleId, ownerId),
    DB.prepare(
      `DELETE FROM cycle_target
       WHERE cycleId = ? AND week = 1 AND ${editable}`,
    ).bind(data.cycleId, data.cycleId, ownerId),
    DB.prepare(
      `DELETE FROM cycle_slot_selection
       WHERE cycleId = ? AND ${editable}`,
    ).bind(data.cycleId, data.cycleId, ownerId),
  ];
  for (let offset = 0; offset < selectionRows.length; offset += 20) {
    const rows = selectionRows.slice(offset, offset + 20);
    statements.push(
      DB.prepare(
        `WITH selections(id, slotId, exerciseId, snapshot) AS
         (VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")})
         INSERT INTO cycle_slot_selection
         (id, cycleId, slotId, exerciseId, snapshot, createdAt)
         SELECT id, ?, slotId, exerciseId, snapshot, ? FROM selections
         WHERE ${editable}`,
      ).bind(...rows.flat(), data.cycleId, now, data.cycleId, ownerId),
    );
  }
  for (let offset = 0; offset < targetRows.length; offset += 15) {
    const rows = targetRows.slice(offset, offset + 15);
    statements.push(
      DB.prepare(
        `WITH targets(id, slotId, weightGrams, rep, targetRpe, snapshot) AS
         (VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")})
         INSERT INTO cycle_target
         (id, cycleId, slotId, week, weightGrams, rep, targetRpe,
          approved, snapshot, createdAt)
         SELECT id, ?, slotId, 1, weightGrams, rep, targetRpe,
                1, snapshot, ? FROM targets WHERE ${editable}`,
      ).bind(...rows.flat(), data.cycleId, now, data.cycleId, ownerId),
    );
  }
  const results = await DB.batch(statements);
  const selectionResults = results.slice(
    3,
    3 + Math.ceil(selectionRows.length / 20),
  );
  if (
    selectionResults.reduce(
      (count, result) => count + result.meta.changes,
      0,
    ) !== selectionRows.length
  ) {
    throw new Response("Week 1 menu is no longer editable", { status: 409 });
  }
  return { cycleId: data.cycleId };
}

export const updateWeekOneMenu = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(updateWeekOneMenuInputSchema)
  .handler(async ({ data, context }) => {
    const DB = await runtimeDb();
    return updateWeekOneMenuForOwner(DB, context.ownerId, data);
  });

export const cycleInputSchemas = {
  confirmCycle: confirmCycleInputSchema,
  createCycleDraft: createCycleDraftInputSchema,
  createProgram: createProgramInputSchema,
  manageExercise: manageExerciseInputSchema,
  manageIntensityRule: manageIntensityRuleInputSchema,
  updateWeekOneMenu: updateWeekOneMenuInputSchema,
};

export type {
  ConfirmCycleInput,
  CreateProgramInput,
  ManageExerciseInput,
  ManageIntensityRuleInput,
  UpdateWeekOneMenuInput,
};
