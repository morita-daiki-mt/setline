import { createServerFn } from "@tanstack/react-start";
import { first } from "#/db/queries";
import type { SelectionSnapshot } from "#/domain/cycles";
import type { RecommendationSnapshot } from "#/domain/recommendation";
import { badRequest, conflict } from "#/server/http-errors";
import { runtimeDb } from "#/server/runtime-db";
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
  getWorkoutDashboardForOwner,
  loadWorkout,
  recordSetForOwner,
  startWorkoutForOwner,
  syncMutationGuard,
  updateWorkoutForOwner,
} from "./workout-functions";
import { loadWorkoutSource } from "./workout-source";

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

function responseMessage(error: unknown) {
  if (error instanceof Response && error.status === 409) {
    return "記録の状態が変わったため、この操作を保存できませんでした";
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
  const now = Date.now();
  const device = await first<{
    id: string;
    name: string;
    lastSyncedAt: number | null;
  }>(
    db,
    `INSERT INTO device (id, ownerId, name, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, updatedAt = excluded.updatedAt
     WHERE device.ownerId = excluded.ownerId
     RETURNING id, name, lastSyncedAt`,
    deviceId,
    ownerId,
    deviceName,
    now,
    now,
  );
  if (!device) badRequest("Device is not available");
  return device;
}

async function unresolvedConflictCount(db: D1Database, ownerId: string) {
  const conflicts = await first<{ count: number }>(
    db,
    `SELECT COUNT(*) AS count FROM sync_conflict
     WHERE ownerId = ? AND status = 'unresolved'`,
    ownerId,
  );
  return conflicts?.count ?? 0;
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
  const source = await loadWorkoutSource(db, ownerId, cycle, dayId);
  if (source.error !== undefined) return null;
  const sourceFingerprint = await source.fingerprint();

  const sessionId = crypto.randomUUID();
  const startedAt = Date.now();
  const exercises: OfflineStartTemplate["exercises"] = [];
  for (const [index, selection] of source.selections.entries()) {
    const { snapshot, slot, recommendation, workSets } = source.planExercise(
      selection,
      index,
    );
    const sessionExerciseId = crypto.randomUUID();
    const sets = workSets.map((set) => ({
      id: crypto.randomUUID(),
      sessionExerciseId,
      ...set,
      status: "pending" as const,
      actualWeightGrams: null,
      actualRep: null,
      leftRep: null,
      rightRep: null,
      rpe: null,
      restEndsAt: null,
      completedAt: null,
      skipReason: null,
      skipNote: null,
      provenance: null,
    }));
    exercises.push({
      id: sessionExerciseId,
      slotId: selection.slotId,
      exerciseId: selection.exerciseId,
      orderIndex: index,
      status: "pending",
      exercise: snapshot.exercise,
      slot,
      recommendation,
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
  processingStartedAt: number,
) {
  const now = Date.now();
  const snapshot = JSON.stringify(await syncSnapshot(db, ownerId, sessionId));
  const message = responseMessage(error);
  const result = JSON.stringify({
    message,
    serverSnapshot: JSON.parse(snapshot),
  });
  await db.batch([
    syncMutationGuard(db, mutation.clientMutationId, processingStartedAt),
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
  let processingStartedAt = Date.now();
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
    processingStartedAt = Math.max(Date.now(), existing.createdAt + 1);
    const claimed = await db
      .prepare(
        `UPDATE sync_mutation SET createdAt = ?
         WHERE clientMutationId = ? AND ownerId = ? AND status = 'processing'
           AND createdAt = ?`,
      )
      .bind(
        processingStartedAt,
        mutation.clientMutationId,
        ownerId,
        existing.createdAt,
      )
      .run();
    if (!claimed.meta.changes)
      return applyMutation(db, ownerId, mutation, deviceId);
  }

  const now = processingStartedAt;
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
        processingStartedAt,
      });
      const started = await ownedSession(db, ownerId, sessionId);
      if (!started) badRequest("The workout could not be created");
    } else {
      if (parsed.kind === "record-set") {
        await recordSetForOwner(db, ownerId, parsed.data, {
          deviceId,
          operationId: mutation.clientMutationId,
          occurredAt: Date.parse(mutation.occurredAt),
          processingStartedAt,
        });
      } else {
        await updateWorkoutForOwner(db, ownerId, parsed.data, {
          deviceId,
          operationId: mutation.clientMutationId,
          occurredAt: Date.parse(mutation.occurredAt),
          processingStartedAt,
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
  } catch (caught) {
    let error = caught;
    if (
      error instanceof Response &&
      (error.status === 400 || error.status === 404 || error.status === 409)
    ) {
      try {
        return await storeConflict(
          db,
          ownerId,
          mutation,
          sessionId,
          error,
          processingStartedAt,
        );
      } catch (failure) {
        error = failure;
      }
    }
    if (
      error instanceof Error &&
      error.message.includes("NOT NULL constraint failed: sync_mutation.status")
    ) {
      return applyMutation(db, ownerId, mutation, deviceId);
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
  const device = await ensureDevice(db, ownerId, deviceId, deviceName);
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
  return {
    dashboard,
    startTemplate,
    device,
    lease,
    unresolvedConflictCount: await unresolvedConflictCount(db, ownerId),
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
  // Process one operation per response to stay within the D1 query budget.
  const [mutation] = data.mutations;
  const results = mutation
    ? [await applyMutation(db, ownerId, mutation, data.deviceId)]
    : [];
  return {
    results,
    unresolvedConflictCount: await unresolvedConflictCount(db, ownerId),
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
