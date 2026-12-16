import { beforeEach, expect, it, vi } from "vitest";
import { syncMutationsInputSchema } from "#/server/offline-input";
import type { OfflineConflict, OfflineMutation } from "./indexed-db";

const state = vi.hoisted(() => ({
  identity: {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Review device",
    ownerId: "owner-a",
  },
  outbox: [] as OfflineMutation[],
  calls: 0,
  loseResponse: true,
  unexpectedResults: null as
    | { clientMutationId: string; status: string }[]
    | null,
  conflicts: [] as OfflineConflict[],
  responseStatus: "applied" as "applied" | "conflict",
  transactions: 0,
}));

vi.mock("./indexed-db", () => ({
  getDeviceIdentity: vi.fn(async () => state.identity),
  nextOutboxMutation: async () => state.outbox[0] ?? null,
  listOfflineConflicts: vi.fn(async () => state.conflicts.slice()),
  queueOfflineMutation: async (mutation: OfflineMutation) => {
    state.outbox.push(mutation);
  },
  removeOutboxMutation: async (id: string) => {
    state.outbox = state.outbox.filter(
      (mutation) => mutation.clientMutationId !== id,
    );
  },
  saveOfflineConflict: async (conflict: OfflineConflict) => {
    state.conflicts.push(conflict);
    state.outbox = state.outbox.filter(
      (row) => row.clientMutationId !== conflict.clientMutationId,
    );
  },
  saveDashboard: vi.fn(),
  getOfflineDatabase: () => ({
    transaction: async (
      _mode: string,
      _tables: unknown[],
      save: () => Promise<void>,
    ) => {
      state.transactions++;
      await save();
    },
  }),
}));

vi.mock("#/server/offline-functions", () => ({
  syncMutations: async ({ data }: { data: unknown }) => {
    state.calls++;
    const parsed = syncMutationsInputSchema.parse(data);
    if (state.unexpectedResults) {
      const results = state.unexpectedResults;
      state.unexpectedResults = null;
      return { results };
    }
    if (state.loseResponse) {
      state.loseResponse = false;
      throw new Error("Response lost");
    }
    return {
      results: parsed.mutations.map((mutation) => ({
        ...mutation,
        status: state.responseStatus,
      })),
    };
  },
}));

beforeEach(() => {
  state.outbox = [];
  state.conflicts = [];
  state.calls = 0;
  state.loseResponse = true;
  state.unexpectedResults = null;
  state.responseStatus = "applied";
  state.transactions = 0;
});

it("reports device lookup failures and notifies once per sync transition", async () => {
  const { getDeviceIdentity } = await import("./indexed-db");
  const { flushOutbox, getSyncError, isSyncing, subscribeSync } = await import(
    "./sync"
  );
  const transitions: boolean[] = [];
  const unsubscribe = subscribeSync(() => transitions.push(isSyncing()));
  vi.stubGlobal("navigator", { onLine: true });
  try {
    vi.mocked(getDeviceIdentity).mockRejectedValueOnce(
      new Error("IndexedDB unavailable"),
    );
    await flushOutbox();
    expect(getSyncError()).not.toBe("");
    expect(state.calls).toBe(0);
    await flushOutbox();
    expect(getSyncError()).toBe("");
    expect(transitions).toEqual([true, false, true, false]);
  } finally {
    unsubscribe();
    vi.unstubAllGlobals();
  }
});

it("sends an operation queued while the active sync checks conflicts", async () => {
  const { listOfflineConflicts } = await import("./indexed-db");
  const { flushOutbox, queueWorkoutChange } = await import("./sync");
  let change: Promise<void> | undefined;
  vi.mocked(listOfflineConflicts).mockImplementationOnce(async () => {
    change = queueWorkoutChange(
      { id: "session", revision: 1 },
      { action: "pause" },
    );
    await vi.waitFor(() => expect(state.outbox).toHaveLength(1));
    return [];
  });
  state.loseResponse = false;
  vi.stubGlobal("navigator", { onLine: true });
  try {
    await flushOutbox();
    await change;
    expect(state.calls).toBe(1);
    expect(state.outbox).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  "empty",
  "mismatched",
])("keeps the queue intact on an %s response", async (kind) => {
  vi.stubGlobal("navigator", { onLine: false });
  try {
    const { queueWorkoutChange, flushOutbox, getSyncError } = await import(
      "./sync"
    );
    const session = { id: "session", revision: 1 };
    await queueWorkoutChange(session, { action: "pause" });
    await queueWorkoutChange(session, { action: "resume" });
    state.unexpectedResults =
      kind === "empty"
        ? []
        : [
            {
              clientMutationId: state.outbox[1].clientMutationId,
              status: "applied",
            },
          ];
    vi.stubGlobal("navigator", { onLine: true });
    await flushOutbox();
    expect(state.calls).toBe(1);
    expect(state.outbox).toHaveLength(2);
    expect(getSyncError()).not.toBe("");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("queues set and rest changes against the same session revision", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  try {
    const { queueWorkoutChange } = await import("./sync");
    const session = { id: "session", revision: 4 };
    await queueWorkoutChange(session, {
      setId: "set",
      action: "complete",
      rep: 8,
    });
    await queueWorkoutChange(session, { action: "end-rest" });
    expect(state.outbox).toMatchObject([
      {
        entityType: "set",
        entityId: "set",
        operation: "record-set",
        baseRevision: 4,
        payload: {
          sessionId: "session",
          setId: "set",
          action: "complete",
          rep: 8,
        },
      },
      {
        entityType: "workout",
        entityId: "session",
        operation: "update-workout",
        baseRevision: 4,
        payload: { sessionId: "session", action: "end-rest" },
      },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("queues a whole Day skip together offline and retries without duplicating it", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  try {
    const { startOfflineWorkout, flushOutbox } = await import("./sync");
    const template = {
      id: crypto.randomUUID(),
      ownerId: "owner-a",
      cycleId: "cycle-a",
      dayId: "lower-2",
      dayName: "LOWER2",
      dayOrderIndex: 3,
      week: 2,
      status: "in-progress" as const,
      startedAt: 0,
      endedAt: null,
      restEndsAt: null,
      revision: 0 as const,
      review: null,
      importSource: null,
      sourceFingerprint: "a".repeat(64),
      exercises: [],
    };
    await startOfflineWorkout(
      {} as Parameters<typeof startOfflineWorkout>[0],
      template,
      { bodyWeightKg: null, sleep: null, fatigue: null },
      true,
    );
    expect(state.transactions).toBe(1);
    expect(state.calls).toBe(0);
    expect(state.outbox.map((mutation) => mutation.operation)).toEqual([
      "start-workout",
      "update-workout",
    ]);
    expect(state.outbox[1].payload).toEqual({
      sessionId: template.id,
      action: "partial",
      reason: "other",
      note: "Day全体をスキップ",
    });
    expect(state.outbox[0].clientMutationId).not.toBe(
      state.outbox[1].clientMutationId,
    );
    vi.stubGlobal("navigator", { onLine: true });
    await flushOutbox();
    expect(state.outbox).toHaveLength(2);
    await flushOutbox();
    expect(state.outbox).toHaveLength(0);
    expect(state.transactions).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("drains existing imported IDs and 60 following operations after a lost response", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  try {
    const { flushOutbox, getSyncError } = await import("./sync");
    const mutation: OfflineMutation = {
      clientMutationId: crypto.randomUUID(),
      deviceId: state.identity.id,
      entityType: "workout",
      entityId: "import:review:Log1:day-1",
      operation: "update-workout",
      baseRevision: 0,
      occurredAt: new Date().toISOString(),
      payload: {
        sessionId: "import:review:Log1:day-1",
        action: "cancel",
        note: "Review cancellation",
      },
    };
    state.outbox.push(mutation);
    await flushOutbox();
    expect(state.outbox).toHaveLength(1);
    const nextId = crypto.randomUUID();
    for (let index = 0; index < 60; index++)
      state.outbox.push({
        ...mutation,
        clientMutationId: crypto.randomUUID(),
        entityId: nextId,
        payload: { sessionId: nextId, action: "pause" },
      });
    await flushOutbox();
    expect(state.calls).toBe(62);
    expect(state.outbox).toHaveLength(0);
    expect(getSyncError()).toBe("");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps rejected records visible after retry and reloading the sync module", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  try {
    state.loseResponse = false;
    state.responseStatus = "conflict";
    const sessionId = crypto.randomUUID();
    const mutation: OfflineMutation = {
      clientMutationId: crypto.randomUUID(),
      deviceId: state.identity.id,
      entityType: "workout",
      entityId: sessionId,
      operation: "update-workout",
      baseRevision: 0,
      occurredAt: new Date().toISOString(),
      payload: { sessionId, action: "pause" },
    };
    state.outbox.push(mutation);
    const sync = await import("./sync");
    await sync.flushOutbox();
    expect(state.outbox).toHaveLength(0);
    expect(state.conflicts[0].clientPayload).toEqual(mutation.payload);
    expect(sync.getSyncError()).not.toBe("");
    await sync.flushOutbox();
    expect(sync.getSyncError()).not.toBe("");
    expect(state.calls).toBe(1);
    vi.resetModules();
    const reloaded = await import("./sync");
    await reloaded.flushOutbox();
    expect(reloaded.getSyncError()).not.toBe("");
    expect(state.calls).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
