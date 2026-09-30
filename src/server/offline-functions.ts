import { createServerFn } from "@tanstack/react-start";
import {
  type HistoricalSet,
  type RecommendationSnapshot,
  recommendSet,
} from "#/domain/recommendation";
import { ownerMiddleware } from "./authorization";
import {
  offlineBootstrapInputSchema,
  type SyncMutation,
  syncMutationsInputSchema,
  syncPayloadSchemas,
  type TransferSessionLeaseInput,
  transferSessionLeaseInputSchema,
} from "./offline-input";
import {
  createWorkoutSourceFingerprint,
  getWorkoutDashboardForOwner,
  loadWorkout,
  recordSetForOwner,
  type SelectionSnapshot,
  startWorkoutForOwner,
  updateWorkoutForOwner,
} from "./workout-functions";

type SyncMutationRow = {
  clientMutationId: string;
  ownerId: string;
  deviceId: string;
  entityType: string;
  entityId: string;
  operation: string;
  baseRevision: number;
  occurredAt: number;
  payload: string;
  status: "processing" | "applied" | "conflict";
  result: string | null;
  createdAt: number;
};

type SessionStateRow = {
  id: string;
  ownerId: string;
  revision: number;
  status: string;
  operationId: string | null;
};

const PROCESSING_RETRY_MS = 60_000;

export type OfflineStartTemplate = {
  id: string;
  ownerId: string;
  cycleId: string;
  dayId: string;
  sourceFingerprint: string;
  dayName: string;
  dayOrderIndex: number;
  week: number;
  status: "in-progress";
  startedAt: number;
  endedAt: null;
  restEndsAt: null;
  revision: 0;
  exercises: Array<{
    id: string;
    slotId: string;
    exerciseId: string;
    orderIndex: number;
    status: "pending";
    exercise: SelectionSnapshot["exercise"];
    slot: SelectionSnapshot["slot"];
    recommendation: RecommendationSnapshot;
    sets: Array<{
      id: string;
      sessionExerciseId: string;
      kind: "warmup" | "work";
      orderIndex: number;
      status: "pending";
      recommendedWeightGrams: number;
      recommendedRep: number;
      actualWeightGrams: null;
      actualRep: null;
      leftRep: null;
      rightRep: null;
      targetRpe: number | null;
      rpe: null;
      restSeconds: number;
      restEndsAt: null;
      completedAt: null;
      skipReason: null;
      skipNote: null;
      provenance: null;
    }>;
    techniques: never[];
  }>;
  review: null;
  importSource: null;
};

async function runtimeDb() {
  const { getRuntimeEnv } = await import("./runtime-env");
  return getRuntimeEnv().DB;
}

async function first<T>(db: D1Database, query: string, ...params: unknown[]) {
  return db
    .prepare(query)
    .bind(...params)
    .first<T>();
}

function badRequest(message: string): never {
  throw new Response(message, { status: 400 });
}

function conflict(message: string): never {
  throw new Response(message, { status: 409 });
}

function responseMessage(error: unknown) {
  if (error instanceof Response && error.status === 409) {
    return "同期地点が変わったため競合しました";
  }
  if (
    error instanceof Response &&
    (error.status === 400 || error.status === 404)
  ) {
    return "同期データを適用できませんでした";
  }
  return "同期に失敗しました";
}

async function ensureDevice(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  deviceName: string,
) {
  const existing = await first<{ ownerId: string }>(
    db,
    "SELECT ownerId FROM device WHERE id = ?",
    deviceId,
  );
  if (existing && existing.ownerId !== ownerId) {
    badRequest("Device is not available");
  }
  const now = Date.now();
  if (existing) {
    await db
      .prepare(
        "UPDATE device SET name = ?, updatedAt = ? WHERE id = ? AND ownerId = ?",
      )
      .bind(deviceName, now, deviceId, ownerId)
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO device (id, ownerId, name, lastSyncedAt, createdAt, updatedAt)
         VALUES (?, ?, ?, NULL, ?, ?)`,
      )
      .bind(deviceId, ownerId, deviceName, now, now)
      .run();
  }
}

async function buildOfflineStartTemplate(
  db: D1Database,
  ownerId: string,
  cycle: { id: string; programId: string; currentWeek: number },
  dayId: string,
) {
  const day = await first<{ name: string; orderIndex: number }>(
    db,
    `SELECT pd.name, pd.orderIndex FROM program_day pd
     JOIN program p ON p.id = pd.programId
     WHERE pd.id = ? AND p.id = ? AND p.ownerId = ?`,
    dayId,
    cycle.programId,
    ownerId,
  );
  if (!day) return null;
  const selections = await db
    .prepare(
      `SELECT css.slotId, css.exerciseId, css.snapshot, ct.week AS targetWeek,
              ct.weightGrams, ct.rep, ct.targetRpe
       FROM cycle_slot_selection css
       JOIN exercise_slot es ON es.id = css.slotId
       LEFT JOIN cycle_target ct ON ct.cycleId = css.cycleId
         AND ct.slotId = css.slotId AND ct.approved = 1
         AND ct.week = (
           SELECT MAX(candidate.week) FROM cycle_target candidate
           WHERE candidate.cycleId = css.cycleId
             AND candidate.slotId = css.slotId AND candidate.approved = 1
             AND candidate.week IN (?, 1)
         )
       WHERE css.cycleId = ? AND es.dayId = ?
       ORDER BY es.orderIndex`,
    )
    .bind(cycle.currentWeek, cycle.id, dayId)
    .all<{
      slotId: string;
      exerciseId: string;
      snapshot: string;
      targetWeek: number | null;
      weightGrams: number | null;
      rep: number | null;
      targetRpe: number | null;
    }>();
  if (
    selections.results.length === 0 ||
    selections.results.some(
      (selection) =>
        selection.targetWeek === null ||
        selection.weightGrams === null ||
        selection.rep === null,
    )
  ) {
    return null;
  }

  const exerciseIds = [
    ...new Set(selections.results.map((selection) => selection.exerciseId)),
  ];
  const slotIds = [
    ...new Set(selections.results.map((selection) => selection.slotId)),
  ];
  const comparableHistory = await db
    .prepare(
      `SELECT sl.id, ws.id AS sessionId, ws.ownerId, se.exerciseId, se.slotId,
              ws.status AS sessionStatus, ws.endedAt AS sessionEndedAt,
              ws.startedAt AS sessionStartedAt, ws.revision AS sessionRevision,
              sl.kind, sl.status,
              sl.orderIndex, sl.actualWeightGrams, sl.actualRep, sl.leftRep,
              sl.rightRep, sl.rpe, sl.completedAt,
              CASE WHEN ws.status = 'partially-completed' AND EXISTS (
                SELECT 1 FROM set_log pain
                JOIN session_exercise stopped ON stopped.id = pain.sessionExerciseId
                WHERE stopped.sessionId = ws.id AND pain.status = 'skipped'
                  AND pain.skipReason = 'pain'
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
    )
    .bind(ownerId, ...exerciseIds, ...slotIds)
    .all<HistoricalSet>();

  const sourceFingerprint = await createWorkoutSourceFingerprint({
    cycleId: cycle.id,
    programId: cycle.programId,
    week: cycle.currentWeek,
    dayId,
    selections: selections.results,
    history: comparableHistory.results,
  });

  const sessionId = crypto.randomUUID();
  const startedAt = Date.now();
  const exercises: OfflineStartTemplate["exercises"] = [];
  for (const [index, selection] of selections.results.entries()) {
    const snapshot = JSON.parse(selection.snapshot) as SelectionSnapshot;
    const recommendationInput = {
      ownerId,
      exerciseId: selection.exerciseId,
      slotId: selection.slotId,
      weightGrams: selection.weightGrams ?? 0,
      currentRep: selection.rep ?? 0,
      repMin: snapshot.slot.repMin,
      repMax: snapshot.slot.repMax,
      targetRpe: selection.targetRpe,
      restSeconds: snapshot.slot.restMaxSeconds,
      minIncrementGrams: snapshot.exercise.minIncrementGrams,
      weightMode: snapshot.exercise.weightMode,
      history: comparableHistory.results,
      setCount: snapshot.slot.setCount,
      isPrimary: index === 0,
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
    const sessionExerciseId = crypto.randomUUID();
    const sets: OfflineStartTemplate["exercises"][number]["sets"] = [];
    recommendation.warmup.forEach((warmup, orderIndex) => {
      sets.push({
        id: crypto.randomUUID(),
        sessionExerciseId,
        kind: "warmup",
        orderIndex,
        status: "pending",
        recommendedWeightGrams: warmup.weightGrams,
        recommendedRep: warmup.rep,
        actualWeightGrams: null,
        actualRep: null,
        leftRep: null,
        rightRep: null,
        targetRpe: null,
        rpe: null,
        restSeconds: 0,
        restEndsAt: null,
        completedAt: null,
        skipReason: null,
        skipNote: null,
        provenance: null,
      });
    });
    for (
      let orderIndex = 0;
      orderIndex < snapshot.slot.setCount;
      orderIndex += 1
    ) {
      sets.push({
        id: crypto.randomUUID(),
        sessionExerciseId,
        kind: "work",
        orderIndex,
        status: "pending",
        recommendedWeightGrams: recommendation.weightGrams,
        recommendedRep: recommendation.reps[orderIndex] ?? recommendation.rep,
        actualWeightGrams: null,
        actualRep: null,
        leftRep: null,
        rightRep: null,
        targetRpe: selection.targetRpe,
        rpe: null,
        restSeconds: snapshot.slot.restMaxSeconds,
        restEndsAt: null,
        completedAt: null,
        skipReason: null,
        skipNote: null,
        provenance: null,
      });
    }
    exercises.push({
      id: sessionExerciseId,
      slotId: selection.slotId,
      exerciseId: selection.exerciseId,
      orderIndex: index,
      status: "pending",
      exercise: snapshot.exercise,
      slot: snapshot.slot,
      recommendation: {
        ...recommendation,
        source:
          cycle.currentWeek === 1
            ? "approved-target"
            : selection.targetWeek === 1
              ? "week-1-carryover"
              : "m5-recommendation",
      },
      sets,
      techniques: [],
    });
  }
  return {
    id: sessionId,
    ownerId,
    cycleId: cycle.id,
    dayId,
    sourceFingerprint,
    dayName: day.name,
    dayOrderIndex: day.orderIndex,
    week: cycle.currentWeek,
    status: "in-progress" as const,
    startedAt,
    endedAt: null,
    restEndsAt: null,
    revision: 0 as const,
    exercises,
    review: null,
    importSource: null,
  } satisfies OfflineStartTemplate;
}

async function ownedSession(
  db: D1Database,
  ownerId: string,
  sessionId: string,
) {
  return first<SessionStateRow>(
    db,
    `SELECT id, ownerId, revision, status, operationId FROM workout_session
     WHERE id = ? AND ownerId = ? AND status <> 'importing'`,
    sessionId,
    ownerId,
  );
}

async function claimLease(
  db: D1Database,
  ownerId: string,
  sessionId: string,
  deviceId: string,
  expectedRevision: number,
) {
  const session = await ownedSession(db, ownerId, sessionId);
  if (!session) badRequest("Workout session is not available");
  if (session.revision !== expectedRevision) {
    conflict("The workout revision has changed");
  }
  const lease = await first<{ deviceId: string; revision: number }>(
    db,
    `SELECT sl.deviceId, sl.revision FROM session_lease sl
     JOIN workout_session ws ON ws.id = sl.sessionId
     WHERE sl.sessionId = ? AND ws.ownerId = ?`,
    sessionId,
    ownerId,
  );
  if (lease && lease.deviceId !== deviceId) {
    conflict("The workout is being edited on another device");
  }
  if (lease) {
    if (lease.revision !== expectedRevision) {
      conflict("The workout lease revision has changed");
    }
    return false;
  }
  const inserted = await db
    .prepare(
      `INSERT INTO session_lease (sessionId, deviceId, revision, updatedAt)
         SELECT id, ?, revision, ? FROM workout_session
         WHERE id = ? AND ownerId = ? AND revision = ?
         ON CONFLICT(sessionId) DO NOTHING`,
    )
    .bind(deviceId, Date.now(), sessionId, ownerId, expectedRevision)
    .run();
  {
    const current = await first<{ deviceId: string }>(
      db,
      "SELECT deviceId FROM session_lease WHERE sessionId = ?",
      sessionId,
    );
    if (!current || current.deviceId !== deviceId) {
      conflict("The workout is being edited on another device");
    }
  }
  return Boolean(inserted.meta.changes);
}

function parsePayload(mutation: SyncMutation) {
  if (mutation.operation === "start-workout") {
    if (mutation.entityType !== "workout") badRequest("Invalid sync target");
    const parsed = syncPayloadSchemas["start-workout"].safeParse(
      mutation.payload,
    );
    if (!parsed.success) badRequest("Invalid start mutation");
    return {
      kind: "start-workout" as const,
      data: { ...parsed.data, sessionId: mutation.entityId },
      sessionId: mutation.entityId,
    };
  }
  if (mutation.operation === "record-set") {
    if (mutation.entityType !== "set") badRequest("Invalid sync target");
    const parsed = syncPayloadSchemas["record-set"].safeParse(mutation.payload);
    if (!parsed.success) badRequest("Invalid set mutation");
    if (parsed.data.setId !== mutation.entityId)
      badRequest("Invalid sync target");
    return {
      kind: "record-set" as const,
      data: { ...parsed.data, expectedRevision: mutation.baseRevision },
      sessionId: parsed.data.sessionId,
    };
  }
  if (mutation.entityType !== "workout") badRequest("Invalid sync target");
  const parsed = syncPayloadSchemas["update-workout"].safeParse(
    mutation.payload,
  );
  if (!parsed.success) badRequest("Invalid workout mutation");
  if (parsed.data.sessionId !== mutation.entityId)
    badRequest("Invalid sync target");
  return {
    kind: "update-workout" as const,
    data: { ...parsed.data, expectedRevision: mutation.baseRevision },
    sessionId: mutation.entityId,
  };
}

async function syncSnapshot(
  db: D1Database,
  ownerId: string,
  sessionId: string | null,
) {
  if (!sessionId) return { session: null };
  const session = await ownedSession(db, ownerId, sessionId);
  return {
    session: session ? await loadWorkout(db, ownerId, sessionId) : null,
  };
}

async function storeConflict(
  db: D1Database,
  ownerId: string,
  mutation: SyncMutation,
  sessionId: string | null,
  error: unknown,
) {
  const now = Date.now();
  const snapshot = JSON.stringify(await syncSnapshot(db, ownerId, sessionId));
  const message = responseMessage(error);
  const result = JSON.stringify({
    message,
    serverSnapshot: JSON.parse(snapshot),
  });
  await db.batch([
    db
      .prepare(
        `UPDATE sync_mutation SET status = 'conflict', result = ?
         WHERE clientMutationId = ? AND ownerId = ?`,
      )
      .bind(result, mutation.clientMutationId, ownerId),
    db
      .prepare(
        `INSERT INTO sync_conflict
         (id, clientMutationId, ownerId, serverSnapshot, clientPayload,
          status, createdAt, resolvedAt)
         VALUES (?, ?, ?, ?, ?, 'unresolved', ?, NULL)
         ON CONFLICT(clientMutationId) DO NOTHING`,
      )
      .bind(
        crypto.randomUUID(),
        mutation.clientMutationId,
        ownerId,
        snapshot,
        JSON.stringify(mutation.payload),
        now,
      ),
  ]);
  return {
    clientMutationId: mutation.clientMutationId,
    entityId: mutation.entityId,
    status: "conflict" as const,
    message,
    serverSnapshot: JSON.parse(snapshot),
  };
}

async function finalizeAppliedMutation(
  db: D1Database,
  ownerId: string,
  mutation: SyncMutation,
  deviceId: string,
  sessionId: string,
) {
  const committed = await first<{ result: string }>(
    db,
    "SELECT result FROM sync_mutation WHERE clientMutationId = ? AND ownerId = ? AND status = 'applied'",
    mutation.clientMutationId,
    ownerId,
  );
  if (committed)
    return {
      clientMutationId: mutation.clientMutationId,
      entityId: mutation.entityId,
      status: "applied" as const,
      ...JSON.parse(committed.result),
    };
  const current = await ownedSession(db, ownerId, sessionId);
  if (!current || current.operationId !== mutation.clientMutationId)
    return null;
  const now = Date.now();
  const result = { revision: current.revision };
  await db.batch([
    db
      .prepare(
        `UPDATE sync_mutation SET status = 'applied', result = ?
         WHERE clientMutationId = ? AND ownerId = ? AND status = 'processing'`,
      )
      .bind(JSON.stringify(result), mutation.clientMutationId, ownerId),
    db
      .prepare(
        `UPDATE session_lease SET revision = ?, updatedAt = ?
         WHERE sessionId = ? AND deviceId = ?`,
      )
      .bind(current.revision, now, sessionId, deviceId),
    db
      .prepare(
        "UPDATE device SET lastSyncedAt = ?, updatedAt = ? WHERE id = ? AND ownerId = ?",
      )
      .bind(now, now, deviceId, ownerId),
  ]);
  return {
    clientMutationId: mutation.clientMutationId,
    entityId: mutation.entityId,
    status: "applied" as const,
    ...result,
  };
}

async function applyMutation(
  db: D1Database,
  ownerId: string,
  mutation: SyncMutation,
  deviceId: string,
) {
  const existing = await first<SyncMutationRow>(
    db,
    `SELECT clientMutationId, ownerId, deviceId, entityType, entityId,
            operation, baseRevision, occurredAt, payload, status, result, createdAt
     FROM sync_mutation WHERE clientMutationId = ?`,
    mutation.clientMutationId,
  );
  if (existing) {
    if (
      existing.ownerId !== ownerId ||
      existing.deviceId !== deviceId ||
      existing.entityType !== mutation.entityType ||
      existing.entityId !== mutation.entityId ||
      existing.operation !== mutation.operation ||
      existing.baseRevision !== mutation.baseRevision ||
      existing.occurredAt !== Date.parse(mutation.occurredAt) ||
      existing.payload !== JSON.stringify(mutation.payload)
    ) {
      badRequest("Mutation is not available");
    }
    if (existing.status === "applied") {
      return {
        clientMutationId: mutation.clientMutationId,
        entityId: existing.entityId,
        status: "applied" as const,
        ...(existing.result ? JSON.parse(existing.result) : {}),
      };
    }
    if (existing.status === "conflict") {
      return {
        clientMutationId: mutation.clientMutationId,
        entityId: existing.entityId,
        status: "conflict" as const,
        ...(existing.result ? JSON.parse(existing.result) : {}),
      };
    }
    const parsed = parsePayload(mutation);
    const recovered = await finalizeAppliedMutation(
      db,
      ownerId,
      mutation,
      deviceId,
      parsed.sessionId,
    );
    if (recovered) return recovered;
    if (Date.now() - existing.createdAt < PROCESSING_RETRY_MS) {
      return {
        clientMutationId: mutation.clientMutationId,
        entityId: existing.entityId,
        status: "processing" as const,
      };
    }
    const claimed = await db
      .prepare(
        `UPDATE sync_mutation SET createdAt = ?
         WHERE clientMutationId = ? AND ownerId = ? AND status = 'processing'
           AND createdAt = ?`,
      )
      .bind(Date.now(), mutation.clientMutationId, ownerId, existing.createdAt)
      .run();
    if (!claimed.meta.changes)
      return applyMutation(db, ownerId, mutation, deviceId);
  }

  const now = Date.now();
  if (!existing) {
    const inserted = await db
      .prepare(
        `INSERT INTO sync_mutation
           (clientMutationId, ownerId, deviceId, entityType, entityId,
            operation, baseRevision, occurredAt, status, payload, result, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, NULL, ?)
           ON CONFLICT(clientMutationId) DO NOTHING`,
      )
      .bind(
        mutation.clientMutationId,
        ownerId,
        deviceId,
        mutation.entityType,
        mutation.entityId,
        mutation.operation,
        mutation.baseRevision,
        Date.parse(mutation.occurredAt),
        JSON.stringify(mutation.payload),
        now,
      )
      .run();
    if (!inserted.meta.changes)
      return applyMutation(db, ownerId, mutation, deviceId);
  }

  let sessionId: string | null = null;
  let claimedLease = false;
  try {
    const parsed = parsePayload(mutation);
    sessionId = parsed.sessionId;
    if (parsed.kind === "start-workout") {
      if (mutation.baseRevision !== 0) {
        conflict("A new workout must start from revision zero");
      }
      if (!parsed.data.sourceFingerprint) {
        conflict("The workout proposal must be refreshed");
      }
      if (await ownedSession(db, ownerId, sessionId)) {
        conflict("The workout already exists");
      }
      await startWorkoutForOwner(db, ownerId, parsed.data, {
        deviceId,
        operationId: mutation.clientMutationId,
        occurredAt: Date.parse(mutation.occurredAt),
      });
      const started = await ownedSession(db, ownerId, sessionId);
      if (!started) badRequest("The workout could not be created");
    } else {
      claimedLease = await claimLease(
        db,
        ownerId,
        sessionId,
        deviceId,
        mutation.baseRevision,
      );
      if (parsed.kind === "record-set") {
        await recordSetForOwner(db, ownerId, parsed.data, {
          deviceId,
          operationId: mutation.clientMutationId,
          occurredAt: Date.parse(mutation.occurredAt),
        });
      } else {
        await updateWorkoutForOwner(db, ownerId, parsed.data, {
          deviceId,
          operationId: mutation.clientMutationId,
          occurredAt: Date.parse(mutation.occurredAt),
        });
      }
    }
    const applied = await finalizeAppliedMutation(
      db,
      ownerId,
      mutation,
      deviceId,
      sessionId,
    );
    if (!applied) throw new Error("Applied mutation state is missing");
    return applied;
  } catch (error) {
    if (claimedLease) {
      await db
        .prepare(
          `DELETE FROM session_lease WHERE sessionId = ? AND deviceId = ?
           AND revision = ?`,
        )
        .bind(sessionId, deviceId, mutation.baseRevision)
        .run();
    }
    if (
      error instanceof Response &&
      (error.status === 400 || error.status === 404 || error.status === 409)
    ) {
      return storeConflict(db, ownerId, mutation, sessionId, error);
    }
    throw error;
  }
}

export async function getOfflineBootstrapForOwner(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  deviceName: string,
  dayId?: string,
) {
  await ensureDevice(db, ownerId, deviceId, deviceName);
  const dashboard = await getWorkoutDashboardForOwner(db, ownerId);
  const startTemplate =
    dashboard.cycle &&
    !dashboard.activeSession &&
    dashboard.cycle.suggestedDayId
      ? await buildOfflineStartTemplate(
          db,
          ownerId,
          dashboard.cycle,
          dayId ?? dashboard.cycle.suggestedDayId,
        )
      : null;
  const lease = dashboard.activeSession
    ? await first<{ deviceId: string; revision: number; updatedAt: number }>(
        db,
        "SELECT deviceId, revision, updatedAt FROM session_lease WHERE sessionId = ?",
        dashboard.activeSession.id,
      )
    : null;
  const conflicts = await first<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sync_conflict
     WHERE ownerId = ? AND status = 'unresolved'`,
    ownerId,
  );
  const device = await first<{
    id: string;
    name: string;
    lastSyncedAt: number | null;
  }>(
    db,
    "SELECT id, name, lastSyncedAt FROM device WHERE id = ? AND ownerId = ?",
    deviceId,
    ownerId,
  );
  return {
    dashboard,
    startTemplate,
    device,
    lease,
    unresolvedConflictCount: conflicts?.count ?? 0,
  };
}

export async function syncMutationsForOwner(
  db: D1Database,
  ownerId: string,
  data: {
    deviceId: string;
    deviceName: string;
    mutations: SyncMutation[];
  },
) {
  if (data.mutations.some((mutation) => mutation.deviceId !== data.deviceId)) {
    badRequest("Mutation device does not match the sync device");
  }
  await ensureDevice(db, ownerId, data.deviceId, data.deviceName);
  const results = [];
  // ponytail: one operation per response bounds cumulative query cost; batch only with a measured query budget.
  for (const mutation of data.mutations.slice(0, 1)) {
    const result = await applyMutation(db, ownerId, mutation, data.deviceId);
    results.push(result);
    if (result.status !== "applied") break;
  }
  const conflicts = await first<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sync_conflict
     WHERE ownerId = ? AND status = 'unresolved'`,
    ownerId,
  );
  return {
    results,
    unresolvedConflictCount: conflicts?.count ?? 0,
    syncedAt: Date.now(),
  };
}

export async function transferSessionLeaseForOwner(
  db: D1Database,
  ownerId: string,
  data: TransferSessionLeaseInput,
) {
  const session = await ownedSession(db, ownerId, data.sessionId);
  if (!session) badRequest("Workout session is not available");
  if (session.revision !== data.expectedRevision) {
    conflict("The workout revision has changed");
  }
  await ensureDevice(db, ownerId, data.targetDeviceId, data.targetDeviceName);
  const source = await first<{ ownerId: string }>(
    db,
    "SELECT ownerId FROM device WHERE id = ?",
    data.sourceDeviceId,
  );
  if (!source || source.ownerId !== ownerId)
    badRequest("Device is not available");
  const operationId = crypto.randomUUID();
  const results = await db.batch([
    db
      .prepare(`UPDATE workout_session SET revision = revision + 1, operationId = ?
      WHERE id = ? AND ownerId = ? AND revision = ? AND EXISTS (
        SELECT 1 FROM session_lease WHERE sessionId = workout_session.id
          AND deviceId = ? AND revision = ?
      )`)
      .bind(
        operationId,
        data.sessionId,
        ownerId,
        data.expectedRevision,
        data.sourceDeviceId,
        data.expectedRevision,
      ),
    db
      .prepare(
        `UPDATE session_lease SET deviceId = ?, updatedAt = ?, revision = revision + 1
       WHERE sessionId = ? AND deviceId = ? AND revision = ?
         AND EXISTS (
           SELECT 1 FROM workout_session
           WHERE id = ? AND ownerId = ? AND operationId = ?
         )`,
      )
      .bind(
        data.targetDeviceId,
        Date.now(),
        data.sessionId,
        data.sourceDeviceId,
        data.expectedRevision,
        data.sessionId,
        ownerId,
        operationId,
      ),
  ]);
  if (!results[0]?.meta.changes) conflict("The workout lease has changed");
  return { sessionId: data.sessionId, revision: data.expectedRevision + 1 };
}

export const getOfflineBootstrap = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(offlineBootstrapInputSchema)
  .handler(async ({ data, context }) =>
    getOfflineBootstrapForOwner(
      await runtimeDb(),
      context.ownerId,
      data.deviceId,
      data.deviceName,
      data.dayId,
    ),
  );

export const syncMutations = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(syncMutationsInputSchema)
  .handler(async ({ data, context }) =>
    syncMutationsForOwner(await runtimeDb(), context.ownerId, data),
  );

export const transferSessionLease = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(transferSessionLeaseInputSchema)
  .handler(async ({ data, context }) =>
    transferSessionLeaseForOwner(await runtimeDb(), context.ownerId, data),
  );
