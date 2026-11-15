import { unwrapServerResponse } from "#/lib/server-response";
import type { OfflineStartTemplate } from "#/server/offline-functions";
import { syncMutations } from "#/server/offline-functions";
import {
  type CachedDashboard,
  type CachedWorkout,
  getDeviceIdentity,
  getOfflineDatabase,
  listOfflineConflicts,
  listOutbox,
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

export async function queueAndFlush(
  mutation: OfflineMutation,
  seedSession?: CachedWorkout,
) {
  await queueOfflineMutation(mutation, seedSession);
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
    syncError = "";
    notify();
    if (isBrowserOnline()) await flushOutbox();
  } else {
    await queueAndFlush(mutation, session as CachedWorkout);
  }
}

export async function flushOutbox() {
  if (!isBrowserOnline() || flushPromise) return flushPromise ?? undefined;
  flushPromise = (async () => {
    const identity = await getDeviceIdentity();
    if (!identity) return;
    try {
      syncError = "";
      while (true) {
        const mutations = (await listOutbox()).slice(0, 1);
        if (mutations.length === 0) break;
        const response = unwrapServerResponse(
          await syncMutations({
            data: {
              deviceId: identity.id,
              deviceName: identity.name,
              mutations,
            },
          }),
        );
        let blocked = false;
        for (const result of response.results) {
          if (result.status === "applied") {
            await removeOutboxMutation(result.clientMutationId);
          } else if (result.status === "conflict") {
            const conflict: OfflineConflict = {
              id: result.clientMutationId,
              clientMutationId: result.clientMutationId,
              entityId: result.entityId,
              message:
                result.message ?? "この操作をサーバーに保存できませんでした",
              serverSnapshot: result.serverSnapshot ?? null,
              clientPayload:
                mutations.find(
                  (row) => row.clientMutationId === result.clientMutationId,
                )?.payload ?? null,
              createdAt: Date.now(),
            };
            await saveOfflineConflict(conflict);
            syncError =
              "保存できない操作がありました。端末の記録は保持されています。";
            blocked = true;
          } else {
            blocked = true;
          }
        }
        if (blocked) break;
      }
      if ((await listOfflineConflicts()).length > 0) {
        syncError =
          "サーバーに保存できなかった記録があります。保存内容を確認してください。";
      }
    } catch {
      syncError = "同期に失敗しました。通信を確認して再試行してください。";
    } finally {
      notify();
    }
  })().finally(() => {
    flushPromise = null;
    notify();
  });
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

export async function hasOfflineStorage() {
  return getOfflineDatabase() !== null;
}
