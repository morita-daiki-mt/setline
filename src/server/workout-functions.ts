import { createServerFn } from "@tanstack/react-start";
import {
  type SlotSnapshot,
  slotForWeek,
  type WeightMode,
} from "#/domain/cycles";
import {
  type HistoricalSet,
  MAX_RECOMMENDATION_WEIGHT_GRAMS,
  type RecommendationSnapshot,
  recommendSet,
} from "#/domain/recommendation";
import {
  isWorkoutComplete,
  nextDayOrder,
  type SetStatus,
} from "#/domain/workouts";
import { ownerMiddleware } from "./authorization";
import { kgToGrams } from "./cycle-input";
import type { UpdateHistoryInput } from "./history-input";
import {
  type RecordSetInput,
  type StartWorkoutInput,
  type UpdateWorkoutInput,
  workoutDashboardInputSchema,
} from "./workout-input";

type SessionStatus =
  | "in-progress"
  | "paused"
  | "completed"
  | "partially-completed"
  | "cancelled";

type SyncContext = {
  deviceId: string;
  operationId: string;
  occurredAt: number;
  processingStartedAt: number;
};

export function syncMutationGuard(
  db: D1Database,
  clientMutationId: string,
  processingStartedAt: number,
) {
  // The NOT NULL constraint rolls back stale attempts before any business writes.
  return db
    .prepare(`UPDATE sync_mutation SET status = NULL
    WHERE clientMutationId = ? AND (status <> 'processing' OR createdAt <> ?)`)
    .bind(clientMutationId, processingStartedAt);
}

async function commitWorkoutBatch(
  db: D1Database,
  sync: SyncContext | undefined,
  statements: D1PreparedStatement[],
) {
  if (sync) {
    statements.unshift(
      syncMutationGuard(db, sync.operationId, sync.processingStartedAt),
    );
    statements.push(
      db
        .prepare(`UPDATE sync_mutation SET status = 'applied', result = (
        SELECT json_object('revision', revision) FROM workout_session
        WHERE operationId = ? AND ownerId = sync_mutation.ownerId
      ) WHERE clientMutationId = ? AND status = 'processing' AND EXISTS (
        SELECT 1 FROM workout_session
        WHERE operationId = ? AND ownerId = sync_mutation.ownerId
      )`)
        .bind(sync.operationId, sync.operationId, sync.operationId),
      db
        .prepare(`UPDATE session_lease SET revision = (
        SELECT revision FROM workout_session WHERE id = session_lease.sessionId
      ), updatedAt = ? WHERE deviceId = ? AND sessionId IN (
        SELECT id FROM workout_session WHERE operationId = ?
      )`)
        .bind(Date.now(), sync.deviceId, sync.operationId),
      db
        .prepare(`UPDATE device SET lastSyncedAt = ?, updatedAt = ?
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM sync_mutation WHERE clientMutationId = ?
            AND ownerId = device.ownerId AND status = 'applied'
        )`)
        .bind(Date.now(), Date.now(), sync.deviceId, sync.operationId),
    );
  }
  const results = await db.batch(statements);
  return sync ? results.slice(1) : results;
}

export type SelectionSnapshot = {
  exercise: {
    id: string;
    name: string;
    weightMode: WeightMode;
    unit: "kg";
    minIncrementGrams: number;
    note: string | null;
    referenceUrl: string | null;
  };
  slot: SlotSnapshot;
  rule: {
    excludeFromProgression: boolean;
  } | null;
  day: { id: string; name: string; orderIndex: number };
};

type SessionRow = {
  id: string;
  ownerId: string;
  cycleId: string;
  dayId: string;
  dayName: string;
  dayOrderIndex: number;
  week: number;
  status: SessionStatus;
  startedAt: number;
  endedAt: number | null;
  restEndsAt: number | null;
  revision: number;
};

type SessionExerciseRow = {
  id: string;
  slotId: string;
  exerciseId: string;
  orderIndex: number;
  status: string;
  exerciseSnapshot: string;
  slotSnapshot: string;
  recommendationSnapshot: string;
};

type SetRow = {
  id: string;
  sessionExerciseId: string;
  kind: "warmup" | "work" | "technique";
  orderIndex: number;
  status: SetStatus;
  recommendedWeightGrams: number | null;
  recommendedRep: number | null;
  actualWeightGrams: number | null;
  actualRep: number | null;
  leftRep: number | null;
  rightRep: number | null;
  targetRpe: number | null;
  rpe: number | null;
  restSeconds: number;
  restEndsAt: number | null;
  completedAt: number | null;
  skipReason: string | null;
  skipNote: string | null;
};

type ImportLocation = { sheet: string; range: string };

type ImportProvenance = {
  sourceLocation?: ImportLocation;
  formulaResult?: boolean;
  sourceUnit?: string | null;
  datePrecision?: "day" | null;
  legacyAssumedEqual?: boolean;
  sourceReadiness?: {
    sleepHours: number | null;
    fatigueOutOfTen: number | null;
  };
  note?: string | null;
};

type ImportRecordRow = {
  entityType: string;
  entityId: string;
  sourceKey: string;
  sourceHash: string;
  schemaVersion: number;
  sourceLocation: string;
  provenance: string;
};

type TechniqueRow = {
  id: string;
  ruleSnapshot: string;
  status: string;
  additionalRep: number | null;
  note: string | null;
};

type HistoryRow = HistoricalSet & {
  sessionStatus: SessionStatus;
  sessionEndedAt: number | null;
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

function conflict(message: string): never {
  throw new Response(message, { status: 409 });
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

function parseSnapshot<T>(value: string): T {
  return JSON.parse(value) as T;
}

type WorkoutSourceSelection = {
  slotId: string;
  exerciseId: string;
  snapshot: string;
  targetWeek: number | null;
  weightGrams: number | null;
  rep: number | null;
  targetRpe: number | null;
};

export async function createWorkoutSourceFingerprint({
  cycleId,
  programId,
  week,
  dayId,
  selections,
  history,
}: {
  cycleId: string;
  programId: string;
  week: number;
  dayId: string;
  selections: readonly WorkoutSourceSelection[];
  history: readonly HistoricalSet[];
}) {
  const payload = {
    cycleId,
    programId,
    week,
    dayId,
    selections: selections.map((selection) => ({
      slotId: selection.slotId,
      exerciseId: selection.exerciseId,
      snapshot: selection.snapshot,
      targetWeek: selection.targetWeek,
      weightGrams: selection.weightGrams,
      rep: selection.rep,
      targetRpe: selection.targetRpe,
    })),
    history: history.map((set) => ({
      id: set.id,
      sessionId: set.sessionId ?? null,
      ownerId: set.ownerId ?? null,
      sessionRevision: set.sessionRevision ?? null,
      exerciseId: set.exerciseId ?? null,
      slotId: set.slotId ?? null,
      sessionStatus: set.sessionStatus ?? null,
      status: set.status ?? null,
      kind: set.kind ?? null,
      orderIndex: set.orderIndex ?? null,
      actualWeightGrams: set.actualWeightGrams ?? null,
      actualRep: set.actualRep ?? null,
      leftRep: set.leftRep ?? null,
      rightRep: set.rightRep ?? null,
      rpe: set.rpe ?? null,
      completedAt: set.completedAt ?? null,
      sessionStartedAt: set.sessionStartedAt ?? null,
      sessionEndedAt: set.sessionEndedAt ?? null,
      excludeFromProgression: set.excludeFromProgression ?? null,
      sessionPainStop: set.sessionPainStop ?? null,
      sessionTerminal: set.sessionTerminal ?? null,
    })),
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function ownedSession(
  db: D1Database,
  ownerId: string,
  sessionId: string,
) {
  const row = await first<SessionRow>(
    db,
    `SELECT ws.id, ws.ownerId, ws.cycleId, ws.dayId, pd.name AS dayName,
            pd.orderIndex AS dayOrderIndex, ws.week, ws.status, ws.startedAt,
            ws.endedAt, ws.restEndsAt, ws.revision
     FROM workout_session ws
     JOIN program_day pd ON pd.id = ws.dayId
     WHERE ws.id = ? AND ws.ownerId = ? AND ws.status <> 'importing'`,
    sessionId,
    ownerId,
  );
  if (!row) notFound("Workout session not found");
  return row;
}

export async function loadWorkout(
  db: D1Database,
  ownerId: string,
  sessionId: string,
) {
  const session = await ownedSession(db, ownerId, sessionId);
  const importRecords = await all<ImportRecordRow>(
    db,
    `SELECT ir.entityType, ir.entityId, ir.sourceKey,
            run.sourceHash, run.schemaVersion,
            ir.sourceLocation, ir.provenance
     FROM import_record ir
     JOIN import_run run ON run.id = ir.runId
     WHERE ir.sessionId = ? AND run.status = 'completed'`,
    session.id,
  );
  const recordByEntityId = new Map(
    importRecords.map((record) => [record.entityId, record]),
  );
  const parseImportRecord = (record: ImportRecordRow | undefined) => {
    if (!record) return null;
    return {
      sourceKey: record.sourceKey,
      sourceHash: record.sourceHash,
      schemaVersion: record.schemaVersion,
      sourceLocation: JSON.parse(record.sourceLocation) as ImportLocation,
      provenance: JSON.parse(record.provenance) as ImportProvenance,
    };
  };
  const parseImportProvenance = (record: ImportRecordRow | undefined) => {
    if (!record) return null;
    return {
      ...(JSON.parse(record.provenance) as ImportProvenance),
      sourceLocation: JSON.parse(record.sourceLocation) as ImportLocation,
    };
  };
  const importSource = parseImportRecord(
    importRecords.find((record) => record.entityType === "session"),
  );
  const exercises = await all<SessionExerciseRow>(
    db,
    `SELECT id, slotId, exerciseId, orderIndex, status, exerciseSnapshot,
            slotSnapshot, recommendationSnapshot
     FROM session_exercise WHERE sessionId = ? ORDER BY orderIndex, id`,
    session.id,
  );
  const sets = await all<SetRow>(
    db,
    `SELECT sl.id, sl.sessionExerciseId, sl.kind, sl.orderIndex, sl.status,
            sl.recommendedWeightGrams, sl.recommendedRep, sl.actualWeightGrams,
            sl.actualRep, sl.leftRep, sl.rightRep, sl.targetRpe, sl.rpe,
            sl.restSeconds, sl.restEndsAt, sl.completedAt, sl.skipReason, sl.skipNote
     FROM set_log sl JOIN session_exercise se ON se.id = sl.sessionExerciseId
     WHERE se.sessionId = ?
     ORDER BY CASE sl.kind WHEN 'warmup' THEN 0 WHEN 'work' THEN 1 ELSE 2 END,
              sl.orderIndex, sl.id`,
    session.id,
  );
  const techniques = await all<TechniqueRow & { sessionExerciseId: string }>(
    db,
    `SELECT tl.id, tl.sessionExerciseId, tl.ruleSnapshot, tl.status, tl.additionalRep, tl.note
     FROM technique_log tl JOIN session_exercise se ON se.id = tl.sessionExerciseId
     WHERE se.sessionId = ? ORDER BY tl.id`,
    session.id,
  );
  const loadedExercises = [];
  for (const exercise of exercises) {
    loadedExercises.push({
      id: exercise.id,
      slotId: exercise.slotId,
      exerciseId: exercise.exerciseId,
      orderIndex: exercise.orderIndex,
      status: exercise.status,
      exercise: parseSnapshot<SelectionSnapshot["exercise"]>(
        exercise.exerciseSnapshot,
      ),
      slot: parseSnapshot<SelectionSnapshot["slot"]>(exercise.slotSnapshot),
      recommendation: parseSnapshot<RecommendationSnapshot>(
        exercise.recommendationSnapshot,
      ),
      sets: sets
        .filter((set) => set.sessionExerciseId === exercise.id)
        .map((set) => ({
          ...set,
          provenance: parseImportProvenance(recordByEntityId.get(set.id)),
        })),
      techniques: techniques
        .filter((technique) => technique.sessionExerciseId === exercise.id)
        .map(({ sessionExerciseId: _, ...technique }) => ({
          ...technique,
          provenance: parseImportProvenance(recordByEntityId.get(technique.id)),
        })),
    });
  }
  const review = await first<{
    quickReview: string | null;
    note: string | null;
  }>(
    db,
    "SELECT quickReview, note FROM session_review WHERE sessionId = ?",
    session.id,
  );
  return { ...session, exercises: loadedExercises, review, importSource };
}

export async function getWorkoutDashboardForOwner(
  db: D1Database,
  ownerId: string,
) {
  const activeSession = await first<{ id: string }>(
    db,
    `SELECT id FROM workout_session
     WHERE ownerId = ? AND status IN ('in-progress', 'paused')
     ORDER BY startedAt DESC LIMIT 1`,
    ownerId,
  );
  const cycle = await first<{
    id: string;
    currentWeek: number;
    programId: string;
    programName: string;
    weeks: number;
  }>(
    db,
    `SELECT c.id, c.currentWeek, c.programId, p.name AS programName, p.weeks
     FROM cycle c JOIN program p ON p.id = c.programId
     WHERE c.ownerId = ? AND c.status = 'active' LIMIT 1`,
    ownerId,
  );
  const recentSession = await first<{
    id: string;
    revision: number;
    status: SessionStatus;
    dayName: string;
    week: number;
    endedAt: number | null;
  }>(
    db,
    `SELECT ws.id, ws.revision, ws.status, pd.name AS dayName, ws.week, ws.endedAt
     FROM workout_session ws JOIN program_day pd ON pd.id = ws.dayId
     WHERE ws.ownerId = ? AND ws.status IN ('completed', 'partially-completed', 'cancelled')
     ORDER BY COALESCE(ws.endedAt, ws.startedAt) DESC, ws.id DESC LIMIT 1`,
    ownerId,
  );

  if (!cycle) {
    return {
      cycle: null,
      activeSession: activeSession
        ? await loadWorkout(db, ownerId, activeSession.id)
        : null,
      recentSession,
    };
  }

  const days = await all<{ id: string; orderIndex: number; name: string }>(
    db,
    `SELECT id, orderIndex, name FROM program_day
     WHERE programId = ? ORDER BY orderIndex`,
    cycle.programId,
  );
  const completions = await all<{
    dayId: string;
    dayOrderIndex: number;
    status: SessionStatus;
  }>(
    db,
    `SELECT ws.dayId, pd.orderIndex AS dayOrderIndex, ws.status
     FROM workout_session ws JOIN program_day pd ON pd.id = ws.dayId
     WHERE ws.cycleId = ? AND ws.week = ?
       AND ws.status IN ('completed', 'partially-completed')
     ORDER BY ws.endedAt, ws.id`,
    cycle.id,
    cycle.currentWeek,
  );
  const completedIds = new Set(completions.map((item) => item.dayId));
  const suggestedOrder = nextDayOrder(
    days.map((day) => day.orderIndex),
    completions.map((item) => item.dayOrderIndex),
  );

  return {
    cycle: {
      ...cycle,
      days: days.map((day) => ({
        ...day,
        completed: completedIds.has(day.id),
      })),
      suggestedDayId:
        days.find((day) => day.orderIndex === suggestedOrder)?.id ?? null,
    },
    activeSession: activeSession
      ? await loadWorkout(db, ownerId, activeSession.id)
      : null,
    recentSession,
  };
}

export async function startWorkoutForOwner(
  db: D1Database,
  ownerId: string,
  data: StartWorkoutInput,
  sync?: SyncContext,
) {
  const active = await first<{ id: string }>(
    db,
    `SELECT id FROM workout_session
     WHERE ownerId = ? AND status IN ('in-progress', 'paused') LIMIT 1`,
    ownerId,
  );
  if (active) conflict("A workout session is already active");

  const cycle = await first<{
    id: string;
    programId: string;
    currentWeek: number;
  }>(
    db,
    `SELECT id, programId, currentWeek FROM cycle
     WHERE ownerId = ? AND status = 'active' LIMIT 1`,
    ownerId,
  );
  if (!cycle) badRequest("An active cycle is required");
  const day = await first<{ id: string; name: string; orderIndex: number }>(
    db,
    `SELECT id, name, orderIndex FROM program_day
     WHERE id = ? AND programId = ?`,
    data.dayId,
    cycle.programId,
  );
  if (!day) badRequest("Day does not belong to the active cycle program");
  const completed = await first<{ id: string }>(
    db,
    `SELECT id FROM workout_session
     WHERE cycleId = ? AND week = ? AND dayId = ?
       AND status IN ('completed', 'partially-completed') LIMIT 1`,
    cycle.id,
    cycle.currentWeek,
    day.id,
  );
  if (completed) conflict("The selected day is already completed");

  const selections = await all<{
    selectionRowId: string;
    slotId: string;
    exerciseId: string;
    snapshot: string;
    targetWeek: number | null;
    weightGrams: number | null;
    rep: number | null;
    targetRpe: number | null;
  }>(
    db,
    `SELECT css.id AS selectionRowId, css.slotId, css.exerciseId,
            css.snapshot, ct.week AS targetWeek,
            ct.weightGrams, ct.rep, ct.targetRpe
     FROM cycle_slot_selection css
     JOIN exercise_slot es ON es.id = css.slotId
     LEFT JOIN cycle_target ct ON ct.cycleId = css.cycleId
       AND ct.slotId = css.slotId
       AND ct.approved = 1
       AND ct.week = (
         SELECT MAX(candidate.week) FROM cycle_target candidate
         WHERE candidate.cycleId = css.cycleId
           AND candidate.slotId = css.slotId
           AND candidate.approved = 1
           AND candidate.week IN (?, 1)
       )
     WHERE css.cycleId = ? AND es.dayId = ?
     ORDER BY es.orderIndex`,
    cycle.currentWeek,
    cycle.id,
    day.id,
  );
  if (selections.length === 0) badRequest("The selected day has no exercises");
  const selectionRowIds = selections
    .map((selection) => selection.selectionRowId)
    .sort()
    .join(",");
  if (
    selections.some(
      (selection) =>
        selection.targetWeek === null ||
        selection.weightGrams === null ||
        selection.rep === null,
    )
  ) {
    badRequest("The selected day has no approved target");
  }

  const exerciseIds = [
    ...new Set(selections.map((selection) => selection.exerciseId)),
  ];
  const slotIds = [...new Set(selections.map((selection) => selection.slotId))];
  const comparableHistory = await all<HistoryRow>(
    db,
    `SELECT sl.id, ws.id AS sessionId, ws.ownerId, se.exerciseId, se.slotId,
            ws.status AS sessionStatus, ws.startedAt AS sessionStartedAt,
            ws.revision AS sessionRevision,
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
     WHERE ws.ownerId = ?
       AND ws.status IN ('completed', 'partially-completed')
       AND sl.status IN ('completed', 'skipped', 'missing')
       AND sl.kind = 'work'
       AND se.exerciseId IN (${exerciseIds.map(() => "?").join(", ")})
       AND se.slotId IN (${slotIds.map(() => "?").join(", ")})
     ORDER BY COALESCE(ws.endedAt, ws.startedAt) DESC, ws.id DESC,
              sl.orderIndex DESC, sl.id DESC`,
    ownerId,
    ...exerciseIds,
    ...slotIds,
  );

  if (data.sourceFingerprint) {
    const currentFingerprint = await createWorkoutSourceFingerprint({
      cycleId: cycle.id,
      programId: cycle.programId,
      week: cycle.currentWeek,
      dayId: day.id,
      selections,
      history: comparableHistory,
    });
    if (currentFingerprint !== data.sourceFingerprint) {
      conflict("The workout proposal has changed");
    }
  }

  const historyRevisionGuard = JSON.stringify(
    [
      ...new Map(
        comparableHistory.flatMap((set) =>
          set.sessionId && set.sessionRevision !== undefined
            ? [[set.sessionId, set.sessionRevision] as const]
            : [],
        ),
      ),
    ]
      .map(([sessionId, revision]) => ({ sessionId, revision }))
      .sort((left, right) => left.sessionId.localeCompare(right.sessionId)),
  );
  const historyGuard = data.sourceFingerprint
    ? `
       AND NOT EXISTS (
         SELECT 1 FROM workout_session current_history
         WHERE current_history.ownerId = ?
           AND current_history.status IN ('completed', 'partially-completed')
           AND EXISTS (
             SELECT 1 FROM set_log history_set
             JOIN session_exercise history_exercise
               ON history_exercise.id = history_set.sessionExerciseId
             WHERE history_exercise.sessionId = current_history.id
               AND history_set.status IN ('completed', 'skipped', 'missing')
               AND history_set.kind = 'work'
               AND history_exercise.exerciseId IN (SELECT value FROM json_each(?))
               AND history_exercise.slotId IN (SELECT value FROM json_each(?))
           )
           AND NOT EXISTS (
             SELECT 1 FROM json_each(?) expected_history
             WHERE json_extract(expected_history.value, '$.sessionId') = current_history.id
           )
       )
       AND NOT EXISTS (
         SELECT 1 FROM json_each(?) expected_history
         WHERE NOT EXISTS (
           SELECT 1 FROM workout_session expected_session
           WHERE expected_session.id = json_extract(expected_history.value, '$.sessionId')
             AND expected_session.ownerId = ?
             AND expected_session.revision = json_extract(expected_history.value, '$.revision')
             AND expected_session.status IN ('completed', 'partially-completed')
             AND EXISTS (
               SELECT 1 FROM set_log history_set
               JOIN session_exercise history_exercise
                 ON history_exercise.id = history_set.sessionExerciseId
               WHERE history_exercise.sessionId = expected_session.id
                 AND history_set.status IN ('completed', 'skipped', 'missing')
                 AND history_set.kind = 'work'
                 AND history_exercise.exerciseId IN (SELECT value FROM json_each(?))
                 AND history_exercise.slotId IN (SELECT value FROM json_each(?))
             )
         )
       )`
    : "";

  const now = sync?.occurredAt ?? Date.now();
  const sessionId = data.sessionId ?? crypto.randomUUID();
  const operationId = sync?.operationId ?? crypto.randomUUID();
  const sessionExercises = [];
  const plannedSets = [];
  for (const [selectionIndex, selection] of selections.entries()) {
    if (
      selection.targetWeek === null ||
      selection.weightGrams === null ||
      selection.rep === null
    ) {
      continue;
    }
    const snapshot = parseSnapshot<SelectionSnapshot>(selection.snapshot);
    const slot = slotForWeek(
      snapshot.slot,
      cycle.currentWeek,
      selection.targetRpe,
    );
    const sessionExerciseId =
      data.sessionExerciseIds?.[selectionIndex] ?? crypto.randomUUID();
    const recommendationInput = {
      ownerId,
      exerciseId: selection.exerciseId,
      slotId: selection.slotId,
      weightGrams: selection.weightGrams,
      currentRep: selection.rep,
      repMin: slot.repMin,
      repMax: slot.repMax,
      targetRpe: selection.targetRpe,
      restSeconds: snapshot.slot.restMaxSeconds,
      minIncrementGrams: snapshot.exercise.minIncrementGrams,
      weightMode: snapshot.exercise.weightMode,
      history: comparableHistory,
      setCount: slot.setCount,
      isPrimary: selectionIndex === 0,
    } as const;
    const calculatedRecommendation = recommendSet(recommendationInput);
    const recommendation =
      cycle.currentWeek === 1
        ? {
            ...recommendSet({ ...recommendationInput, history: [] }),
            reasonCode: calculatedRecommendation.reasonCode,
            params: calculatedRecommendation.params,
            usedSetIds: calculatedRecommendation.usedSetIds,
            previous: calculatedRecommendation.previous,
          }
        : calculatedRecommendation;
    const recommendationSnapshot = {
      ...recommendation,
      source:
        cycle.currentWeek === 1
          ? "approved-target"
          : selection.targetWeek === 1 && cycle.currentWeek > 1
            ? "week-1-carryover"
            : "m5-recommendation",
    };
    sessionExercises.push({
      id: sessionExerciseId,
      sessionId,
      slotId: selection.slotId,
      exerciseId: selection.exerciseId,
      orderIndex: snapshot.slot.orderIndex,
      exerciseSnapshot: JSON.stringify(snapshot.exercise),
      slotSnapshot: JSON.stringify({ ...slot, rule: snapshot.rule }),
      recommendationSnapshot: JSON.stringify(recommendationSnapshot),
    });
    recommendation.warmup.forEach((warmup, orderIndex) => {
      plannedSets.push({
        sessionExerciseId,
        kind: "warmup" as const,
        orderIndex,
        recommendedWeightGrams: warmup.weightGrams,
        recommendedRep: warmup.rep,
        targetRpe: null,
        restSeconds: 0,
      });
    });
    for (let orderIndex = 0; orderIndex < slot.setCount; orderIndex += 1) {
      plannedSets.push({
        sessionExerciseId,
        kind: "work" as const,
        orderIndex,
        recommendedWeightGrams: recommendation.weightGrams,
        recommendedRep: recommendation.reps[orderIndex] ?? recommendation.rep,
        targetRpe: slot.setTargetRpes?.[orderIndex] ?? slot.targetRpe,
        restSeconds: snapshot.slot.restMaxSeconds,
      });
    }
  }
  // Older offline starts include warmup IDs interleaved with the work set IDs.
  const sets =
    data.setIds?.length === plannedSets.length
      ? plannedSets
      : plannedSets.filter((set) => set.kind === "work");
  if (
    (data.sessionExerciseIds &&
      (data.sessionExerciseIds.length !== sessionExercises.length ||
        new Set(data.sessionExerciseIds).size !==
          data.sessionExerciseIds.length)) ||
    (data.setIds &&
      (data.setIds.length !== sets.length ||
        new Set(data.setIds).size !== data.setIds.length))
  ) {
    badRequest("The workout snapshot IDs are invalid");
  }
  const statements = [
    db
      .prepare(
        `INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, revision,
          operationId)
         SELECT ?, ?, ?, ?, ?, 'in-progress', ?, 0, ?
         WHERE EXISTS (
           SELECT 1 FROM cycle
           WHERE id = ? AND ownerId = ? AND status = 'active'
             AND currentWeek = ?
         )
           AND (SELECT group_concat(id, ',') FROM (
             SELECT css.id FROM cycle_slot_selection css
             JOIN exercise_slot es ON es.id = css.slotId
             WHERE css.cycleId = ? AND es.dayId = ? ORDER BY css.id
           )) = ?${historyGuard}`,
      )
      .bind(
        sessionId,
        ownerId,
        cycle.id,
        day.id,
        cycle.currentWeek,
        now,
        operationId,
        cycle.id,
        ownerId,
        cycle.currentWeek,
        cycle.id,
        day.id,
        selectionRowIds,
        ...(data.sourceFingerprint
          ? [
              ownerId,
              JSON.stringify(exerciseIds),
              JSON.stringify(slotIds),
              historyRevisionGuard,
              historyRevisionGuard,
              ownerId,
              JSON.stringify(exerciseIds),
              JSON.stringify(slotIds),
            ]
          : []),
      ),
  ];
  const readiness = data.readiness ?? {
    bodyWeightKg: null,
    sleep: null,
    fatigue: null,
  };
  if (
    readiness.bodyWeightKg !== null ||
    readiness.sleep !== null ||
    readiness.sleepHours != null ||
    readiness.fatigue !== null
  ) {
    statements.push(
      db
        .prepare(
          `INSERT INTO session_readiness
           (sessionId, bodyWeightGrams, sleep, sleepHours, fatigue) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(
          sessionId,
          readiness.bodyWeightKg === null
            ? null
            : kgToGrams(readiness.bodyWeightKg),
          readiness.sleep,
          readiness.sleepHours ?? null,
          readiness.fatigue,
        ),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO session_exercise
         (id, sessionId, slotId, exerciseId, orderIndex, status,
          exerciseSnapshot, slotSnapshot, recommendationSnapshot)
         SELECT json_extract(value, '$.id'),
                json_extract(value, '$.sessionId'),
                json_extract(value, '$.slotId'),
                json_extract(value, '$.exerciseId'),
                json_extract(value, '$.orderIndex'), 'pending',
                json_extract(value, '$.exerciseSnapshot'),
                json_extract(value, '$.slotSnapshot'),
                json_extract(value, '$.recommendationSnapshot')
         FROM json_each(?)`,
      )
      .bind(JSON.stringify(sessionExercises)),
    db
      .prepare(
        `INSERT INTO set_log
         (id, sessionExerciseId, kind, orderIndex, status,
         recommendedWeightGrams, recommendedRep, targetRpe, restSeconds)
         SELECT json_extract(value, '$.id'),
                json_extract(value, '$.sessionExerciseId'),
                json_extract(value, '$.kind'),
                json_extract(value, '$.orderIndex'), 'pending',
                json_extract(value, '$.recommendedWeightGrams'),
                json_extract(value, '$.recommendedRep'),
                json_extract(value, '$.targetRpe'),
                json_extract(value, '$.restSeconds')
         FROM json_each(?)`,
      )
      .bind(
        JSON.stringify(
          sets.map((set, index) => ({
            ...set,
            id: data.setIds?.[index] ?? crypto.randomUUID(),
          })),
        ),
      ),
  );
  if (sync) {
    statements.push(
      db
        .prepare(
          `INSERT INTO session_lease (sessionId, deviceId, revision, updatedAt)
           SELECT id, ?, revision, ? FROM workout_session
           WHERE id = ? AND ownerId = ? AND operationId = ?`,
        )
        .bind(sync.deviceId, now, sessionId, ownerId, operationId),
    );
  }
  try {
    const results = await commitWorkoutBatch(db, sync, statements);
    if (!results[0]?.meta.changes) {
      conflict("The workout proposal has changed");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("UNIQUE constraint failed")) {
      conflict("The workout could not be started twice");
    }
    if (message.includes("FOREIGN KEY constraint failed")) {
      conflict("The active cycle changed before the workout could start");
    }
    throw error;
  }
  return { sessionId };
}

function refreshExerciseStatusStatement(
  db: D1Database,
  sessionExerciseId: string,
  setId: string,
  operationId: string,
) {
  return db
    .prepare(
      `UPDATE session_exercise SET status = CASE
         WHEN EXISTS (SELECT 1 FROM set_log
                      WHERE sessionExerciseId = session_exercise.id
                        AND status = 'pending') THEN 'in-progress'
         WHEN EXISTS (SELECT 1 FROM set_log
                      WHERE sessionExerciseId = session_exercise.id
                        AND status = 'completed') THEN 'completed'
         ELSE 'skipped' END
       WHERE id = ? AND EXISTS (
         SELECT 1 FROM set_log sl
         JOIN workout_session ws ON ws.id = (
           SELECT sessionId FROM session_exercise WHERE id = ?
         )
         WHERE sl.id = ? AND sl.operationId = ?
           AND ws.operationId = ?
       )`,
    )
    .bind(
      sessionExerciseId,
      sessionExerciseId,
      setId,
      operationId,
      operationId,
    );
}

export async function recordSetForOwner(
  db: D1Database,
  ownerId: string,
  data: RecordSetInput,
  sync?: SyncContext,
) {
  const row = await first<
    SetRow & {
      sessionId: string;
      sessionStatus: SessionStatus;
      exerciseSnapshot: string;
      recommendationSnapshot: string;
      hasNextPending: number;
    }
  >(
    db,
    `SELECT sl.*, se.sessionId, ws.status AS sessionStatus,
            se.exerciseSnapshot, se.recommendationSnapshot,
            EXISTS (
              SELECT 1 FROM set_log next
              WHERE next.sessionExerciseId = sl.sessionExerciseId
                AND next.kind = 'work' AND next.orderIndex > sl.orderIndex
                AND next.status = 'pending'
            ) AS hasNextPending
     FROM set_log sl
     JOIN session_exercise se ON se.id = sl.sessionExerciseId
     JOIN workout_session ws ON ws.id = se.sessionId
     WHERE sl.id = ? AND se.sessionId = ? AND ws.ownerId = ?`,
    data.setId,
    data.sessionId,
    ownerId,
  );
  if (!row) notFound("Set not found");
  if (row.sessionStatus !== "in-progress") {
    conflict("The workout must be in progress");
  }

  const now = sync?.occurredAt ?? Date.now();
  if (data.action === "undo") {
    const operationId = sync?.operationId ?? crypto.randomUUID();
    const results = await commitWorkoutBatch(db, sync, [
      db
        .prepare(
          `UPDATE workout_session SET restEndsAt = CASE
             WHEN restEndsAt = (SELECT restEndsAt FROM set_log WHERE id = ?)
             THEN NULL ELSE restEndsAt END,
           revision = revision + 1, operationId = ?
           WHERE id = ? AND ownerId = ? AND status = 'in-progress'
             AND EXISTS (
               SELECT 1 FROM set_log sl
               JOIN session_exercise se ON se.id = sl.sessionExerciseId
               WHERE sl.id = ?
                 AND se.sessionId = workout_session.id
             )`,
        )
        .bind(row.id, operationId, row.sessionId, ownerId, row.id),
      db
        .prepare(
          `UPDATE set_log SET status = 'pending', actualWeightGrams = NULL,
           actualRep = NULL, leftRep = NULL, rightRep = NULL, rpe = NULL,
           restEndsAt = NULL, completedAt = NULL, skipReason = NULL,
           skipNote = NULL, operationId = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM workout_session
             WHERE id = ? AND operationId = ?
           )`,
        )
        .bind(operationId, row.id, row.sessionId, operationId),
      refreshExerciseStatusStatement(
        db,
        row.sessionExerciseId,
        row.id,
        operationId,
      ),
    ]);
    if (!results[0]?.meta.changes) conflict("The workout status has changed");
    return { restEndsAt: null };
  }

  if (data.action === "skip") {
    if (!data.skipReason) badRequest("A skip reason is required");
    if (data.skipReason === "other" && !data.skipNote) {
      badRequest("A note is required for the other skip reason");
    }
    const operationId = sync?.operationId ?? crypto.randomUUID();
    const results = await commitWorkoutBatch(db, sync, [
      db
        .prepare(
          `UPDATE workout_session SET restEndsAt = CASE
             WHEN restEndsAt = (SELECT restEndsAt FROM set_log WHERE id = ?)
             THEN NULL ELSE restEndsAt END,
           revision = revision + 1, operationId = ?
           WHERE id = ? AND ownerId = ? AND status = 'in-progress'
             AND EXISTS (
               SELECT 1 FROM set_log sl
               JOIN session_exercise se ON se.id = sl.sessionExerciseId
               WHERE sl.id = ?
                 AND se.sessionId = workout_session.id
             )`,
        )
        .bind(row.id, operationId, row.sessionId, ownerId, row.id),
      db
        .prepare(
          `UPDATE set_log SET status = 'skipped', completedAt = ?,
           actualWeightGrams = NULL, actualRep = NULL, leftRep = NULL,
           rightRep = NULL, rpe = NULL, restEndsAt = NULL,
           skipReason = ?, skipNote = ?, operationId = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM workout_session
             WHERE id = ? AND operationId = ?
           )`,
        )
        .bind(
          now,
          data.skipReason,
          data.skipNote ?? null,
          operationId,
          row.id,
          row.sessionId,
          operationId,
        ),
      refreshExerciseStatusStatement(
        db,
        row.sessionExerciseId,
        row.id,
        operationId,
      ),
    ]);
    if (!results[0]?.meta.changes) {
      conflict("The set or workout status has changed");
    }
    return { restEndsAt: null };
  }

  const exercise = parseSnapshot<SelectionSnapshot["exercise"]>(
    row.exerciseSnapshot,
  );
  const weightGrams =
    data.weightKg === null || data.weightKg === undefined
      ? data.action === "edit"
        ? row.actualWeightGrams
        : row.recommendedWeightGrams
      : kgToGrams(data.weightKg);
  if (
    weightGrams === null ||
    weightGrams < 0 ||
    weightGrams > MAX_RECOMMENDATION_WEIGHT_GRAMS ||
    weightGrams % exercise.minIncrementGrams !== 0
  ) {
    badRequest("Weight must match the exercise increment");
  }
  if (row.kind === "work" && data.rpe == null) {
    badRequest("RPE is required for a work set");
  }
  const unilateral = exercise.weightMode === "unilateral";
  const recommendation = parseSnapshot<RecommendationSnapshot>(
    row.recommendationSnapshot,
  );
  const rep =
    data.rep ?? (data.action === "edit" ? row.actualRep : row.recommendedRep);
  const leftRep =
    data.leftRep ??
    (data.action === "edit" ? row.leftRep : null) ??
    (row.kind === "work" ? recommendation.leftReps?.[row.orderIndex] : null) ??
    row.recommendedRep;
  const rightRep =
    data.rightRep ??
    (data.action === "edit" ? row.rightRep : null) ??
    (row.kind === "work" ? recommendation.rightReps?.[row.orderIndex] : null) ??
    row.recommendedRep;
  if (
    unilateral
      ? !Number.isInteger(leftRep) ||
        Number(leftRep) < 0 ||
        !Number.isInteger(rightRep) ||
        Number(rightRep) < 0
      : !Number.isInteger(rep) || Number(rep) < 0
  ) {
    badRequest("REP must be a non-negative integer");
  }
  const restEndsAt =
    data.action === "edit"
      ? row.restEndsAt
      : row.kind === "work" && row.restSeconds > 0 && row.hasNextPending
        ? now + row.restSeconds * 1000
        : null;
  const sessionRestUpdate =
    row.kind === "work" && data.action !== "edit" ? "restEndsAt = ?," : "";
  const operationId = sync?.operationId ?? crypto.randomUUID();
  const results = await commitWorkoutBatch(db, sync, [
    db
      .prepare(
        `UPDATE workout_session SET ${sessionRestUpdate}
         revision = revision + 1, operationId = ?
         WHERE id = ? AND ownerId = ? AND status = 'in-progress'
           AND EXISTS (
             SELECT 1 FROM set_log sl
             JOIN session_exercise se ON se.id = sl.sessionExerciseId
           WHERE sl.id = ?
               AND se.sessionId = workout_session.id
           )`,
      )
      .bind(
        ...(row.kind === "work" && data.action !== "edit" ? [restEndsAt] : []),
        operationId,
        row.sessionId,
        ownerId,
        row.id,
      ),
    db
      .prepare(
        `UPDATE set_log SET status = 'completed', actualWeightGrams = ?,
         actualRep = ?, leftRep = ?, rightRep = ?, rpe = ?,
         restEndsAt = ${data.action === "edit" ? "restEndsAt" : "?"},
         completedAt = ?, skipReason = NULL, skipNote = NULL, operationId = ?
         WHERE id = ? AND EXISTS (
           SELECT 1 FROM workout_session
           WHERE id = ? AND operationId = ?
         )`,
      )
      .bind(
        weightGrams,
        unilateral ? null : rep,
        unilateral ? leftRep : null,
        unilateral ? rightRep : null,
        row.kind === "work" ? data.rpe : null,
        ...(data.action === "edit" ? [] : [restEndsAt]),
        data.action === "edit" ? row.completedAt : now,
        operationId,
        row.id,
        row.sessionId,
        operationId,
      ),
    refreshExerciseStatusStatement(
      db,
      row.sessionExerciseId,
      row.id,
      operationId,
    ),
  ]);
  if (!results[0]?.meta.changes) {
    conflict("The set or workout status has changed");
  }
  return { restEndsAt };
}

function recalculateCycleStatement(
  db: D1Database,
  cycleId: string,
  sessionId: string,
  operationId: string,
) {
  return db
    .prepare(
      `WITH RECURSIVE
       cycle_config AS (
         SELECT c.id, c.programId, p.weeks
         FROM cycle c JOIN program p ON p.id = c.programId
         WHERE c.id = ?
       ),
       week_numbers(week) AS (
         SELECT 1
         UNION ALL
         SELECT week + 1 FROM week_numbers, cycle_config
         WHERE week < cycle_config.weeks
       ),
       first_incomplete AS (
         SELECT MIN(week_numbers.week) AS week
         FROM week_numbers, cycle_config
         WHERE EXISTS (
           SELECT 1 FROM program_day pd
           WHERE pd.programId = cycle_config.programId
             AND NOT EXISTS (
               SELECT 1 FROM workout_session ws
               WHERE ws.cycleId = cycle_config.id
                 AND ws.week = week_numbers.week
                 AND ws.dayId = pd.id
                 AND ws.status IN ('completed', 'partially-completed')
             )
         )
       )
       UPDATE cycle SET
         currentWeek = COALESCE(
           (SELECT week FROM first_incomplete),
           (SELECT weeks FROM cycle_config)
         ),
         status = CASE
           WHEN (SELECT week FROM first_incomplete) IS NULL
           THEN 'completed' ELSE 'active' END
       WHERE id = ? AND EXISTS (
         SELECT 1 FROM workout_session
         WHERE id = ? AND operationId = ?
       )`,
    )
    .bind(cycleId, cycleId, sessionId, operationId);
}

class WorkoutWriteRace extends Error {
  constructor(readonly status: SessionStatus) {
    super("Workout changed during save");
  }
}

export async function updateWorkoutForOwner(
  db: D1Database,
  ownerId: string,
  data: UpdateWorkoutInput,
  sync?: SyncContext,
) {
  let expectedStatus: SessionStatus | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await applyWorkoutUpdateForOwner(
        db,
        ownerId,
        data,
        sync,
        expectedStatus,
      );
    } catch (error) {
      if (!(error instanceof WorkoutWriteRace)) throw error;
      expectedStatus = error.status;
    }
  }
  throw new Error("Workout changed during save; retry the operation");
}

async function applyWorkoutUpdateForOwner(
  db: D1Database,
  ownerId: string,
  data: UpdateWorkoutInput,
  sync?: SyncContext,
  expectedStatus?: SessionStatus,
) {
  const session = await ownedSession(db, ownerId, data.sessionId);
  if (expectedStatus !== undefined && session.status !== expectedStatus) {
    conflict("Workout status has changed");
  }
  const now = sync?.occurredAt ?? Date.now();

  if (data.action === "adjust-rest" || data.action === "end-rest") {
    if (session.status !== "in-progress")
      conflict("Workout is not in progress");
    if (data.action === "adjust-rest" && session.restEndsAt === null) {
      conflict("No REST timer is active");
    }
    const restEndsAt =
      data.action === "end-rest"
        ? null
        : Math.max(
            now,
            Math.max(now, session.restEndsAt ?? now) +
              (data.restDeltaSeconds ?? 0) * 1000,
          );
    const nextRevision = session.revision + 1;
    const operationId = sync?.operationId ?? crypto.randomUUID();
    const statements = [
      db
        .prepare(
          `UPDATE workout_session SET restEndsAt = ?, revision = ?,
           operationId = ?
           WHERE id = ? AND ownerId = ? AND status = 'in-progress'
             AND revision = ?`,
        )
        .bind(
          restEndsAt,
          nextRevision,
          operationId,
          session.id,
          ownerId,
          session.revision,
        ),
    ];
    if (data.action === "adjust-rest" && session.restEndsAt !== null) {
      statements.push(
        db
          .prepare(
            `UPDATE set_log SET restEndsAt = ?
             WHERE restEndsAt = ? AND sessionExerciseId IN
               (SELECT se.id FROM session_exercise se
                JOIN workout_session ws ON ws.id = se.sessionId
                WHERE se.sessionId = ? AND ws.status = 'in-progress'
                  AND ws.operationId = ?)`,
          )
          .bind(restEndsAt, session.restEndsAt, session.id, operationId),
      );
    }
    const results = await commitWorkoutBatch(db, sync, statements);
    if (!results[0]?.meta.changes) throw new WorkoutWriteRace(session.status);
    return { status: session.status, restEndsAt };
  }

  if (data.action === "pause" || data.action === "resume") {
    const expected = data.action === "pause" ? "in-progress" : "paused";
    const next = data.action === "pause" ? "paused" : "in-progress";
    if (session.status !== expected) conflict("Workout status has changed");
    const [result] = await commitWorkoutBatch(db, sync, [
      db
        .prepare(
          `UPDATE workout_session SET status = ?, restEndsAt = NULL,
         revision = revision + 1, operationId = ?
         WHERE id = ? AND ownerId = ? AND status = ? AND revision = ?`,
        )
        .bind(
          next,
          sync?.operationId ?? crypto.randomUUID(),
          session.id,
          ownerId,
          expected,
          session.revision,
        ),
    ]);
    if (!result?.meta.changes) throw new WorkoutWriteRace(session.status);
    return { status: next, restEndsAt: null };
  }

  if (data.action === "cancel") {
    if (session.status === "cancelled")
      badRequest("Workout is already cancelled");
    if (!data.note) badRequest("A cancellation reason is required");
    const otherActiveCycle = await first<{ id: string }>(
      db,
      `SELECT id FROM cycle
       WHERE ownerId = ? AND status = 'active' AND id <> ? LIMIT 1`,
      ownerId,
      session.cycleId,
    );
    if (otherActiveCycle) {
      conflict("An older cycle cannot be cancelled while another is active");
    }
    const nextRevision = session.revision + 1;
    const operationId = sync?.operationId ?? crypto.randomUUID();
    let results: D1Result[];
    try {
      results = await commitWorkoutBatch(db, sync, [
        db
          .prepare(
            `UPDATE workout_session SET status = 'cancelled', restEndsAt = NULL,
             revision = ?, operationId = ?
             WHERE id = ? AND ownerId = ? AND status = ?
               AND revision = ?`,
          )
          .bind(
            nextRevision,
            operationId,
            session.id,
            ownerId,
            session.status,
            session.revision,
          ),
        db
          .prepare(
            `INSERT INTO tombstone
             (sessionId, previousStatus, cancelledAt, cancelReason, restoredAt)
             SELECT ?, ?, ?, ?, NULL
             WHERE EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND status = 'cancelled'
                 AND operationId = ?
             )
             ON CONFLICT(sessionId) DO UPDATE SET
               previousStatus = excluded.previousStatus,
               cancelledAt = excluded.cancelledAt,
               cancelReason = excluded.cancelReason,
               restoredAt = NULL`,
          )
          .bind(
            session.id,
            session.status,
            now,
            data.note,
            session.id,
            ownerId,
            operationId,
          ),
        recalculateCycleStatement(db, session.cycleId, session.id, operationId),
        db
          .prepare(
            `DELETE FROM session_lease WHERE sessionId = ? AND EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
             )`,
          )
          .bind(session.id, session.id, ownerId, operationId),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("UNIQUE constraint failed")) {
        conflict("The workout cannot be cancelled after a new cycle started");
      }
      throw error;
    }
    if (!results[0]?.meta.changes) throw new WorkoutWriteRace(session.status);
    return { status: "cancelled", restEndsAt: null };
  }

  if (data.action === "restore") {
    if (session.status !== "cancelled") badRequest("Workout is not cancelled");
    const tombstone = await first<{ previousStatus: SessionStatus }>(
      db,
      "SELECT previousStatus FROM tombstone WHERE sessionId = ?",
      session.id,
    );
    if (!tombstone) badRequest("Cancellation record is missing");
    const nextRevision = session.revision + 1;
    const operationId = sync?.operationId ?? crypto.randomUUID();
    try {
      const results = await commitWorkoutBatch(db, sync, [
        db
          .prepare(
            `UPDATE workout_session SET status = ?, revision = ?,
             operationId = ?
             WHERE id = ? AND ownerId = ? AND status = 'cancelled'
               AND revision = ?`,
          )
          .bind(
            tombstone.previousStatus,
            nextRevision,
            operationId,
            session.id,
            ownerId,
            session.revision,
          ),
        db
          .prepare(
            `UPDATE tombstone SET restoredAt = ? WHERE sessionId = ?
             AND EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND status = ?
                 AND operationId = ?
             )`,
          )
          .bind(
            now,
            session.id,
            session.id,
            ownerId,
            tombstone.previousStatus,
            operationId,
          ),
        recalculateCycleStatement(db, session.cycleId, session.id, operationId),
        db
          .prepare(
            `DELETE FROM session_lease WHERE sessionId = ? AND EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
                 AND status IN ('completed', 'partially-completed')
             )`,
          )
          .bind(session.id, session.id, ownerId, operationId),
      ]);
      if (!results[0]?.meta.changes) throw new WorkoutWriteRace(session.status);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("UNIQUE constraint failed")) {
        conflict(
          "The workout cannot be restored after a replacement was started",
        );
      }
      throw error;
    }
    return { status: tombstone.previousStatus, restEndsAt: null };
  }

  if (session.status !== "in-progress") conflict("Workout is not in progress");
  const sets = await all<{ status: SetStatus }>(
    db,
    `SELECT sl.status FROM set_log sl
     JOIN session_exercise se ON se.id = sl.sessionExerciseId
     WHERE se.sessionId = ?`,
    session.id,
  );
  if (
    data.action === "complete" &&
    !isWorkoutComplete(sets.map((set) => set.status))
  ) {
    badRequest("Every prescribed set must be completed or skipped");
  }
  if (data.action === "partial" && !data.reason) {
    badRequest("A reason is required for partial completion");
  }
  const status =
    data.action === "partial" ? "partially-completed" : "completed";
  const nextRevision = session.revision + 1;
  const operationId = sync?.operationId ?? crypto.randomUUID();
  const statements = [
    db
      .prepare(
        `UPDATE workout_session SET status = ?, endedAt = ?, restEndsAt = NULL,
         revision = ?, operationId = ?
         WHERE id = ? AND ownerId = ? AND status = 'in-progress'
           AND revision = ?
           AND (? = 'partially-completed' OR NOT EXISTS (
             SELECT 1 FROM set_log sl
             JOIN session_exercise se ON se.id = sl.sessionExerciseId
             WHERE se.sessionId = workout_session.id AND sl.status = 'pending'
           ))`,
      )
      .bind(
        status,
        now,
        nextRevision,
        operationId,
        session.id,
        ownerId,
        session.revision,
        status,
      ),
  ];
  if (data.action === "partial") {
    statements.push(
      db
        .prepare(
          `UPDATE set_log SET status = 'skipped', completedAt = ?, skipReason = ?,
           skipNote = ? WHERE status = 'pending' AND sessionExerciseId IN
           (SELECT se.id FROM session_exercise se
            JOIN workout_session ws ON ws.id = se.sessionId
            WHERE se.sessionId = ? AND ws.status = 'partially-completed'
              AND ws.operationId = ?)`,
        )
        .bind(now, data.reason, data.note ?? null, session.id, operationId),
      db
        .prepare(
          `UPDATE session_exercise SET status = CASE
             WHEN EXISTS (SELECT 1 FROM set_log
                          WHERE sessionExerciseId = session_exercise.id
                            AND status = 'completed')
             THEN 'completed' ELSE 'skipped' END
           WHERE sessionId = ? AND EXISTS (
             SELECT 1 FROM workout_session
             WHERE id = ? AND status = 'partially-completed'
               AND operationId = ?
           )`,
        )
        .bind(session.id, session.id, operationId),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO session_review (sessionId, quickReview, note)
         SELECT ?, ?, ? WHERE EXISTS (
           SELECT 1 FROM workout_session
           WHERE id = ? AND status = ? AND operationId = ?
         )
         ON CONFLICT(sessionId) DO UPDATE SET
           quickReview = excluded.quickReview, note = excluded.note`,
      )
      .bind(
        session.id,
        data.quickReview ?? null,
        data.note ?? null,
        session.id,
        status,
        operationId,
      ),
    recalculateCycleStatement(db, session.cycleId, session.id, operationId),
    db
      .prepare(
        `DELETE FROM session_lease WHERE sessionId = ? AND EXISTS (
           SELECT 1 FROM workout_session
           WHERE id = ? AND ownerId = ? AND operationId = ?
         )`,
      )
      .bind(session.id, session.id, ownerId, operationId),
  );
  const results = await commitWorkoutBatch(db, sync, statements);
  if (!results[0]?.meta.changes) throw new WorkoutWriteRace(session.status);
  return { status, restEndsAt: null };
}

type HistoryEditSetRow = {
  id: string;
  sessionExerciseId: string;
  sessionId: string;
  kind: "warmup" | "work" | "technique";
  status: string;
  actualWeightGrams: number | null;
  actualRep: number | null;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
  completedAt: number | null;
  skipReason: string | null;
  skipNote: string | null;
  weightMode: WeightMode;
  minIncrementGrams: number;
};

function patchValue<T>(
  value: T | null | undefined,
  current: T | null,
): T | null {
  return value === undefined ? current : value;
}

export async function updateHistoryForOwner(
  db: D1Database,
  ownerId: string,
  data: UpdateHistoryInput,
) {
  const session = await ownedSession(db, ownerId, data.sessionId);
  if (
    session.status !== "completed" &&
    session.status !== "partially-completed"
  ) {
    if (session.status === "cancelled") {
      conflict("Restore the workout before editing it");
    }
    notFound("History session not found");
  }

  const ids = data.sets.map((set) => set.setId);
  if (new Set(ids).size !== ids.length) {
    badRequest("A set cannot be edited twice");
  }

  const rows = ids.length
    ? await all<HistoryEditSetRow>(
        db,
        `SELECT sl.id, sl.sessionExerciseId, se.sessionId, sl.kind, sl.status,
                sl.actualWeightGrams, sl.actualRep, sl.leftRep, sl.rightRep,
                sl.rpe, sl.completedAt, sl.skipReason, sl.skipNote,
                COALESCE(
                  json_extract(se.exerciseSnapshot, '$.weightMode'), e.weightMode
                ) AS weightMode,
                COALESCE(
                  json_extract(se.exerciseSnapshot, '$.minIncrementGrams'),
                  e.minIncrementGrams
                ) AS minIncrementGrams
         FROM set_log sl
         JOIN session_exercise se ON se.id = sl.sessionExerciseId
         JOIN exercise e ON e.id = se.exerciseId
         JOIN workout_session ws ON ws.id = se.sessionId
         WHERE ws.id = ? AND ws.ownerId = ?`,
        data.sessionId,
        ownerId,
      )
    : [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const now = Date.now();
  const operationId = crypto.randomUUID();
  const setStatements: D1PreparedStatement[] = [];

  for (const edit of data.sets) {
    const row = rowById.get(edit.setId);
    if (!row) badRequest("Every edited set must belong to the history session");
    if (edit.status === "missing" && row.status !== "missing") {
      badRequest("A new missing set cannot be created");
    }

    let weightGrams = patchValue(
      edit.weightKg === undefined
        ? undefined
        : edit.weightKg === null
          ? null
          : kgToGrams(edit.weightKg),
      row.actualWeightGrams,
    );
    let actualRep = patchValue(edit.rep, row.actualRep);
    let leftRep = patchValue(edit.leftRep, row.leftRep);
    let rightRep = patchValue(edit.rightRep, row.rightRep);
    let rpe = patchValue(edit.rpe, row.rpe);
    let skipReason = patchValue(edit.skipReason, row.skipReason);
    let skipNote = patchValue(edit.skipNote, row.skipNote);
    let completedAt: number | null =
      edit.status === "completed" && row.status !== "completed"
        ? (row.completedAt ?? now)
        : row.completedAt;

    if (edit.status === "skipped" || edit.status === "missing") {
      if (edit.status === "skipped" && !skipReason) {
        badRequest("A skip reason is required");
      }
      if (edit.status === "skipped" && skipReason === "other" && !skipNote) {
        badRequest("A note is required for the other skip reason");
      }
      weightGrams = null;
      actualRep = null;
      leftRep = null;
      rightRep = null;
      rpe = null;
      completedAt = row.completedAt;
      if (edit.status === "missing") {
        skipReason = null;
        skipNote = null;
        completedAt = null;
      }
    } else {
      skipReason = null;
      skipNote = null;
      if (row.kind !== "work") rpe = null;
      if (weightGrams !== null) {
        if (
          !Number.isSafeInteger(weightGrams) ||
          weightGrams < 0 ||
          weightGrams > MAX_RECOMMENDATION_WEIGHT_GRAMS ||
          weightGrams % row.minIncrementGrams !== 0
        ) {
          badRequest("Weight must match the exercise increment");
        }
      }
      const reps =
        row.weightMode === "unilateral" ? [leftRep, rightRep] : [actualRep];
      if (
        row.kind === "work" &&
        (weightGrams === null || reps.some((rep) => rep === null))
      ) {
        badRequest("Completed work sets need weight and REP");
      }
      if (
        reps.some(
          (rep) =>
            rep !== null &&
            (!Number.isSafeInteger(rep) || rep < 0 || rep > 100),
        )
      ) {
        badRequest("REP must be a non-negative integer");
      }
      if (row.kind === "work" && rpe === null) {
        badRequest("RPE is required for a work set");
      }
    }

    setStatements.push(
      db
        .prepare(
          `UPDATE set_log SET status = ?, actualWeightGrams = ?,
             actualRep = ?, leftRep = ?, rightRep = ?, rpe = ?,
             completedAt = ?, skipReason = ?, skipNote = ?, operationId = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM workout_session
             WHERE id = ? AND ownerId = ? AND operationId = ?
           )`,
        )
        .bind(
          edit.status,
          weightGrams,
          row.weightMode === "unilateral" ? null : actualRep,
          row.weightMode === "unilateral" ? leftRep : null,
          row.weightMode === "unilateral" ? rightRep : null,
          row.kind === "work" ? rpe : null,
          completedAt,
          edit.status === "skipped" ? skipReason : null,
          edit.status === "skipped" ? skipNote : null,
          operationId,
          row.id,
          session.id,
          ownerId,
          operationId,
        ),
    );
  }

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE workout_session SET revision = revision + 1, operationId = ?
         WHERE id = ? AND ownerId = ?
           AND status IN ('completed', 'partially-completed')`,
      )
      .bind(operationId, session.id, ownerId),
    ...setStatements,
    db
      .prepare(
        `UPDATE session_exercise SET status = CASE
           WHEN EXISTS (SELECT 1 FROM set_log
                        WHERE sessionExerciseId = session_exercise.id
                          AND status = 'pending') THEN 'in-progress'
           WHEN EXISTS (SELECT 1 FROM set_log
                        WHERE sessionExerciseId = session_exercise.id
                          AND status = 'completed') THEN 'completed'
           ELSE 'skipped' END
         WHERE sessionId = ? AND EXISTS (
           SELECT 1 FROM workout_session
           WHERE id = ? AND ownerId = ? AND operationId = ?
         )`,
      )
      .bind(session.id, session.id, ownerId, operationId),
  ];

  if (data.readiness !== undefined) {
    if (data.readiness === null) {
      statements.push(
        db
          .prepare(
            `DELETE FROM session_readiness WHERE sessionId = ? AND EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
             )`,
          )
          .bind(session.id, session.id, ownerId, operationId),
      );
    } else {
      const current = await first<{
        bodyWeightGrams: number | null;
        sleep: number | null;
        sleepHours: number | null;
        fatigue: number | null;
      }>(
        db,
        "SELECT bodyWeightGrams, sleep, sleepHours, fatigue FROM session_readiness WHERE sessionId = ?",
        session.id,
      );
      const bodyWeightGrams =
        data.readiness.bodyWeightKg === undefined
          ? (current?.bodyWeightGrams ?? null)
          : data.readiness.bodyWeightKg === null
            ? null
            : kgToGrams(data.readiness.bodyWeightKg);
      const sleep =
        data.readiness.sleep === undefined
          ? (current?.sleep ?? null)
          : data.readiness.sleep;
      const fatigue =
        data.readiness.fatigue === undefined
          ? (current?.fatigue ?? null)
          : data.readiness.fatigue;
      const sleepHours =
        data.readiness.sleepHours === undefined
          ? (current?.sleepHours ?? null)
          : data.readiness.sleepHours;
      statements.push(
        db
          .prepare(
            `INSERT INTO session_readiness
             (sessionId, bodyWeightGrams, sleep, sleepHours, fatigue)
             SELECT ?, ?, ?, ?, ? WHERE EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
             )
             ON CONFLICT(sessionId) DO UPDATE SET
               bodyWeightGrams = excluded.bodyWeightGrams,
               sleep = excluded.sleep,
               sleepHours = excluded.sleepHours,
               fatigue = excluded.fatigue`,
          )
          .bind(
            session.id,
            bodyWeightGrams,
            sleep,
            sleepHours,
            fatigue,
            session.id,
            ownerId,
            operationId,
          ),
      );
    }
  }

  if (data.review !== undefined) {
    if (data.review === null) {
      statements.push(
        db
          .prepare(
            `DELETE FROM session_review WHERE sessionId = ? AND EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
             )`,
          )
          .bind(session.id, session.id, ownerId, operationId),
      );
    } else {
      const current = await first<{
        quickReview: string | null;
        note: string | null;
      }>(
        db,
        "SELECT quickReview, note FROM session_review WHERE sessionId = ?",
        session.id,
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO session_review (sessionId, quickReview, note)
             SELECT ?, ?, ? WHERE EXISTS (
               SELECT 1 FROM workout_session
               WHERE id = ? AND ownerId = ? AND operationId = ?
             )
             ON CONFLICT(sessionId) DO UPDATE SET
               quickReview = excluded.quickReview,
               note = excluded.note`,
          )
          .bind(
            session.id,
            patchValue(data.review.quickReview, current?.quickReview ?? null),
            patchValue(data.review.note, current?.note ?? null),
            session.id,
            ownerId,
            operationId,
          ),
      );
    }
  }

  const results = await db.batch(statements);
  if (!results[0]?.meta.changes) {
    conflict("The history revision has changed");
  }
  const workout = await loadWorkout(db, ownerId, session.id);
  const readiness = await first<{
    bodyWeightGrams: number | null;
    sleep: number | null;
    sleepHours: number | null;
    fatigue: number | null;
  }>(
    db,
    "SELECT bodyWeightGrams, sleep, sleepHours, fatigue FROM session_readiness WHERE sessionId = ?",
    session.id,
  );
  return { ...workout, readiness };
}

export const getWorkoutDashboard = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(workoutDashboardInputSchema)
  .handler(async ({ context }) => {
    const db = await runtimeDb();
    return getWorkoutDashboardForOwner(db, context.ownerId);
  });
