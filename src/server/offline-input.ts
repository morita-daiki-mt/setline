import { z } from "zod";
import {
  recordSetInputSchema,
  startWorkoutInputSchema,
  updateWorkoutInputSchema,
} from "./workout-input";

export const MAX_SYNC_PAYLOAD_BYTES = 256 * 1024;
export const MAX_SYNC_REQUEST_BYTES = 2 * 1024 * 1024;

function jsonBytes(value: unknown) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const mutationEnvelopeSchema = z
  .object({
    clientMutationId: z.string().uuid(),
    deviceId: z.string().uuid(),
    entityType: z.enum(["workout", "set"]),
    entityId: z.string().min(1).max(1000),
    operation: z.enum(["start-workout", "record-set", "update-workout"]),
    baseRevision: z.number().int().nonnegative(),
    occurredAt: z.string().datetime({ offset: true }),
    payload: z.unknown(),
  })
  .strict()
  .refine(
    (mutation) =>
      mutation.operation !== "start-workout" ||
      z.string().uuid().safeParse(mutation.entityId).success,
    { path: ["entityId"], message: "A new workout ID must be a UUID" },
  );

export const syncMutationsInputSchema = z
  .object({
    deviceId: z.string().uuid(),
    deviceName: z.string().trim().min(1).max(100),
    mutations: z.array(mutationEnvelopeSchema).max(100),
  })
  .strict()
  .superRefine((input, context) => {
    if (jsonBytes(input) > MAX_SYNC_REQUEST_BYTES) {
      context.addIssue({
        code: "too_big",
        maximum: MAX_SYNC_REQUEST_BYTES,
        origin: "string",
        path: ["mutations"],
        inclusive: true,
        message: "Sync request is too large",
      });
    }
    input.mutations.forEach((mutation, index) => {
      if (jsonBytes(mutation.payload) > MAX_SYNC_PAYLOAD_BYTES) {
        context.addIssue({
          code: "too_big",
          maximum: MAX_SYNC_PAYLOAD_BYTES,
          origin: "string",
          path: ["mutations", index, "payload"],
          inclusive: true,
          message: "Sync payload is too large",
        });
      }
    });
  });

export const transferSessionLeaseInputSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    sourceDeviceId: z.string().uuid(),
    targetDeviceId: z.string().uuid(),
    targetDeviceName: z.string().trim().min(1).max(100),
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();

export const offlineBootstrapInputSchema = z
  .object({
    dayId: z.string().trim().min(1).optional(),
    deviceId: z.string().uuid(),
    deviceName: z.string().trim().min(1).max(100),
  })
  .strict();

export const syncPayloadSchemas = {
  "start-workout": startWorkoutInputSchema,
  "record-set": recordSetInputSchema,
  "update-workout": updateWorkoutInputSchema,
} as const;

export type SyncMutationsInput = z.output<typeof syncMutationsInputSchema>;
export type SyncMutation = SyncMutationsInput["mutations"][number];
export type TransferSessionLeaseInput = z.output<
  typeof transferSessionLeaseInputSchema
>;
