import { describe, expect, it } from "vitest";
import {
  MAX_SYNC_PAYLOAD_BYTES,
  MAX_SYNC_REQUEST_BYTES,
  syncMutationsInputSchema,
} from "./offline-input";

const envelope = {
  clientMutationId: "00000000-0000-4000-8000-000000000001",
  deviceId: "00000000-0000-4000-8000-000000000002",
  entityType: "workout" as const,
  entityId: "00000000-0000-4000-8000-000000000003",
  operation: "update-workout" as const,
  baseRevision: 0,
  occurredAt: "2026-09-09T00:00:00.000Z",
};

describe("sync mutation input limits", () => {
  it("rejects a payload above the server-side byte limit", () => {
    const result = syncMutationsInputSchema.safeParse({
      deviceId: envelope.deviceId,
      deviceName: "test device",
      mutations: [
        {
          ...envelope,
          payload: { note: "x".repeat(MAX_SYNC_PAYLOAD_BYTES) },
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects an oversized batch even when each payload is within its limit", () => {
    const note = "x".repeat(Math.floor(MAX_SYNC_REQUEST_BYTES / 10) + 1);
    const result = syncMutationsInputSchema.safeParse({
      deviceId: envelope.deviceId,
      deviceName: "test device",
      mutations: Array.from({ length: 10 }, () => ({
        ...envelope,
        payload: { note },
      })),
    });

    expect(result.success).toBe(false);
  });
});

it("allows existing import IDs but requires UUIDs for newly created workouts", () => {
  for (const operation of [
    "update-workout",
    "record-set",
    "start-workout",
  ] as const) {
    expect(
      syncMutationsInputSchema.safeParse({
        deviceId: envelope.deviceId,
        deviceName: "Test",
        mutations: [
          {
            ...envelope,
            operation,
            entityId: "import:run:Log1:day-1",
            payload: {},
          },
        ],
      }).success,
    ).toBe(operation !== "start-workout");
  }
});
