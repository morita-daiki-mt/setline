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
  conflicts: [] as OfflineConflict[],
  responseStatus: "applied" as "applied" | "conflict",
}));

vi.mock("./indexed-db", () => ({
  getDeviceIdentity: async () => state.identity,
  listOutbox: async () => state.outbox.slice(),
  listOfflineConflicts: async () => state.conflicts.slice(),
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
  getOfflineDatabase: () => ({}),
}));

vi.mock("#/server/offline-functions", () => ({
  syncMutations: async ({ data }: { data: unknown }) => {
    state.calls++;
    const parsed = syncMutationsInputSchema.parse(data);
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
  state.responseStatus = "applied";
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
