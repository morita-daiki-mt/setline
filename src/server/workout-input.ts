import { z } from "zod";
import { skipReasons } from "#/domain/workouts";

const nullableWeight = z.number().min(0).max(1000).nullable().optional();
const nullableRep = z.number().int().min(0).max(100).nullable().optional();
const skipReason = z.enum(skipReasons);

export const startWorkoutInputSchema = z.object({
  dayId: z.string().trim().min(1),
  sourceFingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  sessionId: z.string().uuid().optional(),
  sessionExerciseIds: z.array(z.string().uuid()).optional(),
  setIds: z.array(z.string().uuid()).optional(),
  readiness: z
    .object({
      bodyWeightKg: z.number().min(0).max(1000).nullable().default(null),
      sleep: z.number().int().min(1).max(5).nullable().default(null),
      sleepHours: z
        .number()
        .min(0)
        .max(24)
        .multipleOf(0.5)
        .nullable()
        .optional(),
      fatigue: z.number().int().min(1).max(10).nullable().default(null),
    })
    .default({ bodyWeightKg: null, sleep: null, fatigue: null }),
});

export const recordSetInputSchema = z.object({
  sessionId: z.string().trim().min(1),
  setId: z.string().trim().min(1),
  expectedRevision: z.number().int().nonnegative().optional(),
  action: z.enum(["complete", "skip", "undo", "edit"]),
  weightKg: nullableWeight,
  rep: nullableRep,
  leftRep: nullableRep,
  rightRep: nullableRep,
  rpe: z
    .union([
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
      z.literal(9.5),
      z.literal(10),
    ])
    .nullable()
    .optional(),
  skipReason: skipReason.nullable().optional(),
  skipNote: z.string().trim().max(1000).nullable().optional(),
});

export const updateWorkoutInputSchema = z.object({
  sessionId: z.string().trim().min(1),
  expectedRevision: z.number().int().nonnegative().optional(),
  action: z.enum([
    "pause",
    "resume",
    "complete",
    "partial",
    "cancel",
    "restore",
    "adjust-rest",
    "end-rest",
  ]),
  reason: skipReason.nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  quickReview: z.string().trim().max(120).nullable().optional(),
  restDeltaSeconds: z.union([z.literal(-30), z.literal(30)]).optional(),
});

export const workoutDashboardInputSchema = z.object({});

export type StartWorkoutInput = z.output<typeof startWorkoutInputSchema>;
export type RecordSetInput = z.output<typeof recordSetInputSchema>;
export type UpdateWorkoutInput = z.output<typeof updateWorkoutInputSchema>;
