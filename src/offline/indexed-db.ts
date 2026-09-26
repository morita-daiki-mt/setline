import Dexie, { type Table } from "dexie";
import type { OfflineStartTemplate } from "#/server/offline-functions";
import type { getWorkoutDashboard } from "#/server/workout-functions";

export type CachedDashboard = Awaited<
  ReturnType<typeof getWorkoutDashboard>
> & {
  offlineStartTemplate?: OfflineStartTemplate | null;
};
export type CachedWorkout = NonNullable<CachedDashboard["activeSession"]>;

export type OfflineMutation = {
  clientMutationId: string;
  deviceId: string;
  entityType: "workout" | "set";
  entityId: string;
  operation: "start-workout" | "record-set" | "update-workout";
  baseRevision: number;
  occurredAt: string;
  payload: unknown;
};

export type OfflineConflict = {
  id: string;
  clientMutationId: string;
  entityId: string;
  message: string;
  serverSnapshot: unknown;
  clientPayload: unknown;
  createdAt: number;
};

type BootstrapRecord = {
  id: "current";
  ownerId: string;
  dashboard: CachedDashboard;
  updatedAt: number;
};

type ActiveSessionRecord = {
  id: string;
  payload: CachedWorkout;
  updatedAt: number;
};

type MetaRecord = { key: string; value: string };
type OutboxRecord = OfflineMutation & { sequence: number };

export class SetlineOfflineDatabase extends Dexie {
  bootstrap!: Table<BootstrapRecord, string>;
  activeSession!: Table<ActiveSessionRecord, string>;
  outbox!: Table<OutboxRecord, string>;
  conflicts!: Table<OfflineConflict, string>;
  meta!: Table<MetaRecord, string>;

  constructor() {
    super("setline-offline");
    this.version(1).stores({
      bootstrap: "id",
      activeSession: "id",
      outbox: "clientMutationId, deviceId, sequence, [deviceId+sequence]",
      conflicts: "id, clientMutationId, createdAt",
      meta: "key",
    });
  }
}

let database: SetlineOfflineDatabase | null = null;

export const DEVICE_SIGNED_OUT_KEY = "setline-device-signed-out";
export const DEVICE_SIGN_OUT_PENDING = "pending";

function assertOfflineAccess() {
  if (localStorage.getItem(DEVICE_SIGNED_OUT_KEY)) {
    throw new Error("Offline storage is locked after sign-out");
  }
}

export function getOfflineDatabase() {
  if (typeof indexedDB === "undefined") return null;
  if (localStorage.getItem(DEVICE_SIGNED_OUT_KEY)) return null;
  if (!database) database = new SetlineOfflineDatabase();
  return database;
}

async function selectOwner(db: SetlineOfflineDatabase, ownerId: string) {
  const current = await db.meta.get("owner");
  if (current?.value === ownerId) return;
  await db.transaction(
    "rw",
    [db.bootstrap, db.activeSession, db.outbox, db.conflicts, db.meta],
    async () => {
      await Promise.all([
        db.bootstrap.clear(),
        db.activeSession.clear(),
        db.outbox.clear(),
        db.conflicts.clear(),
        db.meta.clear(),
      ]);
      await db.meta.put({ key: "owner", value: ownerId });
      assertOfflineAccess();
    },
  );
}

export async function getCachedOwnerId() {
  return (await getOfflineDatabase()?.meta.get("owner"))?.value ?? null;
}

export async function getDeviceIdentity(ownerId?: string) {
  const db = getOfflineDatabase();
  if (!db) return null;
  if (ownerId) await selectOwner(db, ownerId);
  const selectedOwner = ownerId ?? (await getCachedOwnerId());
  if (!selectedOwner) return null;
  const existing = await db.meta.get("device");
  if (existing) {
    const identity = JSON.parse(existing.value) as {
      id: string;
      name: string;
      ownerId: string;
    };
    if (identity.ownerId === selectedOwner) return identity;
  }
  const identity = {
    id: crypto.randomUUID(),
    name:
      typeof navigator !== "undefined" && navigator.userAgent.includes("iPhone")
        ? "iPhone"
        : "ブラウザ",
    ownerId: selectedOwner,
  };
  await db.transaction("rw", db.meta, async () => {
    assertOfflineAccess();
    await db.meta.put({ key: "device", value: JSON.stringify(identity) });
  });
  return identity;
}

export async function saveDashboard(
  dashboard: CachedDashboard,
  ownerId: string,
) {
  const db = getOfflineDatabase();
  if (!db) return;
  await selectOwner(db, ownerId);
  await db.transaction(
    "rw",
    [db.bootstrap, db.activeSession, db.outbox],
    async () => {
      if (await db.outbox.count()) return;
      await db.bootstrap.put({
        id: "current",
        ownerId,
        dashboard,
        updatedAt: Date.now(),
      });
      if (dashboard.activeSession) {
        await db.activeSession.put({
          id: dashboard.activeSession.id,
          payload: dashboard.activeSession,
          updatedAt: Date.now(),
        });
      } else {
        await db.activeSession.clear();
      }
      assertOfflineAccess();
    },
  );
}

export async function loadCachedDashboard(ownerId?: string | null) {
  const db = getOfflineDatabase();
  if (!db) return null;
  const selectedOwner = await getCachedOwnerId();
  const record = await db.bootstrap.get("current");
  if (
    !record ||
    !selectedOwner ||
    record.ownerId !== selectedOwner ||
    (ownerId && record.ownerId !== ownerId)
  ) {
    return null;
  }
  return record.dashboard;
}

export async function getCachedActiveSession(sessionId: string) {
  const db = getOfflineDatabase();
  if (!db) return null;
  return (await db.activeSession.get(sessionId))?.payload ?? null;
}

function mutateWorkout(
  workout: CachedWorkout,
  mutation: OfflineMutation,
): CachedWorkout {
  const now = Date.parse(mutation.occurredAt);
  const payload = mutation.payload as Record<string, unknown>;
  const sessionId =
    typeof payload.sessionId === "string" ? payload.sessionId : workout.id;
  if (sessionId !== workout.id) return workout;

  if (mutation.operation === "record-set") {
    const setId = typeof payload.setId === "string" ? payload.setId : "";
    const action = payload.action;
    const originalSet = workout.exercises
      .flatMap((exercise) => exercise.sets)
      .find((set) => set.id === setId);
    const exercises = workout.exercises.map((exercise) => {
      const hasSet = exercise.sets.some((set) => set.id === setId);
      if (!hasSet) return exercise;
      const hasNextPending = exercise.sets.some(
        (set) =>
          set.kind === "work" &&
          set.orderIndex > (originalSet?.orderIndex ?? -1) &&
          set.status === "pending",
      );
      const sets = exercise.sets.map((set) => {
        if (set.id !== setId) return set;
        if (action === "undo") {
          return {
            ...set,
            status: "pending" as const,
            actualWeightGrams: null,
            actualRep: null,
            leftRep: null,
            rightRep: null,
            rpe: null,
            completedAt: null,
            restEndsAt: null,
            skipReason: null,
            skipNote: null,
          };
        }
        const weightKg =
          typeof payload.weightKg === "number"
            ? payload.weightKg
            : ((action === "edit"
                ? set.actualWeightGrams
                : set.recommendedWeightGrams) ?? 0) / 1000;
        const restEndsAt =
          action === "edit"
            ? set.restEndsAt
            : action === "complete" &&
                set.kind === "work" &&
                hasNextPending &&
                set.restSeconds > 0
              ? now + set.restSeconds * 1000
              : null;
        return {
          ...set,
          status:
            action === "skip" ? ("skipped" as const) : ("completed" as const),
          actualWeightGrams: Math.round(weightKg * 1000),
          actualRep:
            typeof payload.rep === "number" ? payload.rep : set.recommendedRep,
          leftRep: typeof payload.leftRep === "number" ? payload.leftRep : null,
          rightRep:
            typeof payload.rightRep === "number" ? payload.rightRep : null,
          rpe: typeof payload.rpe === "number" ? payload.rpe : null,
          restEndsAt,
          completedAt: action === "edit" ? set.completedAt : now,
          skipReason:
            typeof payload.skipReason === "string" ? payload.skipReason : null,
          skipNote:
            typeof payload.skipNote === "string" ? payload.skipNote : null,
        };
      });
      return {
        ...exercise,
        status: sets.some((set) => set.status === "pending")
          ? "in-progress"
          : sets.some((set) => set.status === "completed")
            ? "completed"
            : "skipped",
        sets,
      };
    });
    const changedSet = exercises
      .flatMap((exercise) => exercise.sets)
      .find((set) => set.id === setId);
    const restEndsAt =
      action === "complete" && originalSet?.kind === "work"
        ? (changedSet?.restEndsAt ?? null)
        : action === "undo" && workout.restEndsAt === originalSet?.restEndsAt
          ? null
          : workout.restEndsAt;
    return {
      ...workout,
      revision: workout.revision + 1,
      restEndsAt,
      exercises,
    };
  }

  if (mutation.operation === "update-workout") {
    const action = payload.action;
    let status = workout.status;
    let restEndsAt = workout.restEndsAt;
    let exercises = workout.exercises;
    if (action === "pause") {
      status = "paused";
      restEndsAt = null;
    } else if (action === "resume") {
      status = "in-progress";
      restEndsAt = null;
    } else if (action === "end-rest") {
      restEndsAt = null;
    } else if (action === "adjust-rest") {
      const delta = payload.restDeltaSeconds === -30 ? -30 : 30;
      restEndsAt = Math.max(
        now,
        Math.max(now, workout.restEndsAt ?? now) + delta * 1000,
      );
      exercises = exercises.map((exercise) => ({
        ...exercise,
        sets: exercise.sets.map((set) =>
          set.restEndsAt === workout.restEndsAt ? { ...set, restEndsAt } : set,
        ),
      }));
    } else if (action === "complete" || action === "partial") {
      status = action === "partial" ? "partially-completed" : "completed";
      restEndsAt = null;
      if (action === "partial") {
        exercises = exercises.map((exercise) => ({
          ...exercise,
          status: exercise.sets.some((set) => set.status === "completed")
            ? "completed"
            : "skipped",
          sets: exercise.sets.map((set) =>
            set.status === "pending"
              ? {
                  ...set,
                  status: "skipped" as const,
                  completedAt: now,
                  skipReason:
                    typeof payload.reason === "string" ? payload.reason : null,
                  skipNote:
                    typeof payload.note === "string" ? payload.note : null,
                }
              : set,
          ),
        }));
      }
    } else if (action === "cancel") {
      status = "cancelled";
      restEndsAt = null;
    } else if (action === "restore") {
      status = "in-progress";
    }
    return {
      ...workout,
      status,
      endedAt:
        status === "completed" ||
        status === "partially-completed" ||
        status === "cancelled"
          ? now
          : workout.endedAt,
      restEndsAt,
      exercises,
      revision: workout.revision + 1,
    };
  }

  return workout;
}

export async function queueOfflineMutation(
  mutation: OfflineMutation,
  seedSession?: CachedWorkout,
) {
  const db = getOfflineDatabase();
  if (!db) throw new Error("Offline storage is unavailable");
  await db.transaction(
    "rw",
    [db.bootstrap, db.activeSession, db.outbox, db.meta],
    async () => {
      assertOfflineAccess();
      const previousSequence = Number(
        (await db.meta.get("outboxSequence"))?.value ?? "0",
      );
      const sequence = Math.max(Date.now(), previousSequence + 1);
      await db.meta.put({ key: "outboxSequence", value: String(sequence) });
      const sessionId =
        seedSession?.id ??
        ((mutation.payload as { sessionId?: unknown }).sessionId as
          | string
          | undefined) ??
        (mutation.operation === "start-workout"
          ? mutation.entityId
          : undefined);
      if (!sessionId) return;
      if (seedSession) {
        await db.activeSession.put({
          id: seedSession.id,
          payload: seedSession,
          updatedAt: Date.now(),
        });
      }
      const cached = await db.activeSession.get(sessionId);
      const queuedMutation = {
        ...mutation,
        baseRevision:
          mutation.operation === "start-workout"
            ? 0
            : (cached?.payload.revision ?? mutation.baseRevision),
      };
      await db.outbox.put({ ...queuedMutation, sequence });
      if (!cached) return;
      if (mutation.operation === "start-workout") {
        const bootstrap = await db.bootstrap.get("current");
        if (bootstrap?.dashboard) {
          await db.bootstrap.put({
            ...bootstrap,
            dashboard: {
              ...bootstrap.dashboard,
              activeSession: cached.payload,
            },
            updatedAt: Date.now(),
          });
        }
        return;
      }
      const next = mutateWorkout(cached.payload, queuedMutation);
      const terminal = [
        "completed",
        "partially-completed",
        "cancelled",
      ].includes(next.status);
      if (terminal) await db.activeSession.delete(sessionId);
      else {
        await db.activeSession.put({
          ...cached,
          payload: next,
          updatedAt: Date.now(),
        });
      }
      const bootstrap = await db.bootstrap.get("current");
      if (bootstrap?.dashboard) {
        await db.bootstrap.put({
          ...bootstrap,
          dashboard: terminal
            ? {
                ...bootstrap.dashboard,
                cycle: null,
                activeSession: null,
                offlineStartTemplate: null,
                recentSession: {
                  id: next.id,
                  revision: next.revision,
                  status: next.status,
                  dayName: next.dayName,
                  week: next.week,
                  endedAt: next.endedAt,
                },
              }
            : { ...bootstrap.dashboard, activeSession: next },
          updatedAt: Date.now(),
        });
      }
    },
  );
}

export async function listOutbox() {
  const db = getOfflineDatabase();
  if (!db) return [];
  return (await db.outbox.orderBy("sequence").toArray()).map(
    ({ sequence: _, ...mutation }) => mutation,
  );
}

export async function getOutboxCount() {
  const db = getOfflineDatabase();
  return db ? db.outbox.count() : 0;
}

export async function listOfflineConflicts() {
  const db = getOfflineDatabase();
  return db ? db.conflicts.orderBy("createdAt").toArray() : [];
}

export async function getSignOutCounts() {
  if (!database) database = new SetlineOfflineDatabase();
  const db = database;
  return db.transaction("r", [db.outbox, db.conflicts], async () => ({
    pending: await db.outbox.count(),
    conflicts: await db.conflicts.count(),
  }));
}

export async function removeOutboxMutation(clientMutationId: string) {
  const db = getOfflineDatabase();
  if (db) await db.outbox.delete(clientMutationId);
}

export async function saveOfflineConflict(conflict: OfflineConflict) {
  const db = getOfflineDatabase();
  if (!db) return;
  await db.transaction("rw", [db.conflicts, db.outbox], async () => {
    assertOfflineAccess();
    await db.conflicts.put(conflict);
    await db.outbox.delete(conflict.clientMutationId);
  });
}

export async function clearOfflineData() {
  if (typeof indexedDB === "undefined") return;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("setline-readiness-")) localStorage.removeItem(key);
  }
  for (const key of Object.keys(sessionStorage)) {
    if (
      key.startsWith("setline-exercise-") ||
      key.startsWith("setline-set-start-") ||
      key === "setline-just-completed"
    )
      sessionStorage.removeItem(key);
  }
  // Cleanup must also work after offline access has been disabled by sign-out.
  if (!database) database = new SetlineOfflineDatabase();
  const db = database;
  await db.transaction(
    "rw",
    [db.bootstrap, db.activeSession, db.outbox, db.conflicts, db.meta],
    async () => {
      await Promise.all([
        db.bootstrap.clear(),
        db.activeSession.clear(),
        db.outbox.clear(),
        db.conflicts.clear(),
        db.meta.clear(),
      ]);
    },
  );
}
