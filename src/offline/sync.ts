import { unwrapServerResponse } from "#/lib/server-response";
import type { OfflineStartTemplate } from "#/server/offline-functions";
import { syncMutations } from "#/server/offline-functions";
import type {
  RecordSetInput,
  UpdateWorkoutInput,
} from "#/server/workout-input";
import {
  type CachedDashboard,
  type CachedWorkout,
  getDeviceIdentity,
  getOfflineDatabase,
  listOfflineConflicts,
  nextOutboxMutation,
  type OfflineConflict,
  type OfflineMutation,
  queueOfflineMutation,
  removeOutboxMutation,
  saveDashboard,
  saveOfflineConflict,
} from "./indexed-db";

type SyncListener = () => void;

let flushPromise: Promise<void> | null = null;
let syncError = "";
const listeners = new Set<SyncListener>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeSync(listener: SyncListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncError() {
  return syncError;
}

export function isSyncing() {
  return flushPromise !== null;
}

export function isBrowserOnline() {
  return typeof navigator !== "undefined" && navigator.onLine;
}

export async function queueWorkoutChange(
  session: Pick<CachedWorkout, "id" | "revision">,
  change:
    | Omit<RecordSetInput, "sessionId" | "expectedRevision">
    | Omit<UpdateWorkoutInput, "sessionId" | "expectedRevision">,
) {
  const identity = await getDeviceIdentity();
  if (!identity) throw new Error("Offline storage is unavailable");
  const isSet = "setId" in change;
  await queueOfflineMutation({
    clientMutationId: crypto.randomUUID(),
    deviceId: identity.id,
    entityType: isSet ? "set" : "workout",
    entityId: isSet ? change.setId : session.id,
    operation: isSet ? "record-set" : "update-workout",
    baseRevision: session.revision,
    occurredAt: new Date().toISOString(),
    payload: { sessionId: session.id, ...change },
  });
  await flushAfterQueue();
}

async function flushAfterQueue() {
  syncError = "";
  notify();
  if (isBrowserOnline()) await flushOutbox();
}

export async function startOfflineWorkout(
  dashboard: CachedDashboard,
  template: OfflineStartTemplate,
  readiness: {
    bodyWeightKg: number | null;
    sleep: number | null;
    sleepHours?: number | null;
    fatigue: number | null;
  },
  skipDay = false,
) {
  const identity = await getDeviceIdentity();
  if (!identity) throw new Error("Offline storage is unavailable");
  await saveDashboard(
    { ...dashboard, offlineStartTemplate: template },
    identity.ownerId,
  );
  const occurredAt = new Date().toISOString();
  const session = { ...template, startedAt: Date.parse(occurredAt) };
  const mutation: OfflineMutation = {
    clientMutationId: crypto.randomUUID(),
    deviceId: identity.id,
    entityType: "workout",
    entityId: template.id,
    operation: "start-workout",
    baseRevision: 0,
    occurredAt,
    payload: {
      dayId: template.dayId,
      sourceFingerprint: template.sourceFingerprint,
      sessionId: template.id,
      sessionExerciseIds: template.exercises.map((exercise) => exercise.id),
      setIds: template.exercises.flatMap((exercise) =>
        exercise.sets.map((set) => set.id),
      ),
      readiness,
    },
  };
  if (skipDay) {
    const db = getOfflineDatabase();
    if (!db) throw new Error("Offline storage is unavailable");
    // Save both operations together so a reload cannot leave a skipped Day active.
    await db.transaction(
      "rw",
      [db.bootstrap, db.activeSession, db.outbox, db.meta],
      async () => {
        await queueOfflineMutation(mutation, session as CachedWorkout);
        await queueOfflineMutation({
          ...mutation,
          clientMutationId: crypto.randomUUID(),
          operation: "update-workout",
          payload: {
            sessionId: template.id,
            action: "partial",
            reason: "other",
            note: "Day全体をスキップ",
          },
        });
      },
    );
  } else {
    await queueOfflineMutation(mutation, session as CachedWorkout);
  }
  await flushAfterQueue();
}

export async function flushOutbox() {
  if (!isBrowserOnline() || flushPromise) return flushPromise ?? undefined;
  flushPromise = (async () => {
    try {
      const identity = await getDeviceIdentity();
      if (!identity) return;
      syncError = "";
      // Keep the empty outbox check as the last await before releasing the flush.
      let hasConflicts = (await listOfflineConflicts()).length > 0;
      while (true) {
        const mutation = await nextOutboxMutation();
        if (!mutation) break;
        const response = unwrapServerResponse(
          await syncMutations({
            data: {
              deviceId: identity.id,
              deviceName: identity.name,
              mutations: [mutation],
            },
          }),
        );
        const [result] = response.results;
        if (
          response.results.length !== 1 ||
          result?.clientMutationId !== mutation.clientMutationId
        ) {
          throw new Error("Unexpected sync response");
        }
        if (result.status === "applied") {
          await removeOutboxMutation(mutation.clientMutationId);
          continue;
        }
        if (result.status === "conflict") {
          const conflict: OfflineConflict = {
            id: result.clientMutationId,
            clientMutationId: result.clientMutationId,
            entityId: result.entityId,
            message:
              result.message ?? "この操作をサーバーに保存できませんでした",
            serverSnapshot: result.serverSnapshot ?? null,
            clientPayload: mutation.payload ?? null,
            createdAt: Date.now(),
          };
          await saveOfflineConflict(conflict);
          hasConflicts = true;
        }
        break;
      }
      if (hasConflicts) {
        syncError =
          "サーバーに保存できなかった記録があります。保存内容を確認してください。";
      }
    } catch {
      syncError = "同期に失敗しました。通信を確認して再試行してください。";
    } finally {
      flushPromise = null;
      notify();
    }
  })();
  notify();
  return flushPromise;
}

export function startSyncListeners() {
  if (typeof window === "undefined") return () => {};
  const flush = () => void flushOutbox();
  const visibility = () => {
    if (document.visibilityState === "visible") flush();
  };
  window.addEventListener("online", flush);
  document.addEventListener("visibilitychange", visibility);
  flush();
  return () => {
    window.removeEventListener("online", flush);
    document.removeEventListener("visibilitychange", visibility);
  };
}
