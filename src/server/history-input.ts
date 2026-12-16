import { z } from "zod";
import { validateDateRange } from "./date-range";
import { setRecordFields } from "./workout-input";

const historyCursorSchema = z.object({
  startedAt: z.number().int(),
  id: z.string().trim().min(1),
});

export const getHistoryInputSchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    cycleId: z.string().trim().min(1).optional(),
    exerciseId: z.string().trim().min(1).optional(),
    includeCancelled: z.boolean().default(false),
    cursor: historyCursorSchema.nullable().default(null),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .superRefine(validateDateRange);

export const getHistoryDetailInputSchema = z.object({
  sessionId: z.string().trim().min(1),
});

export const updateHistoryInputSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    expectedRevision: z.number().int().nonnegative(),
    sets: z
      .array(
        z
          .object({
            setId: z.string().trim().min(1),
            status: z.enum(["completed", "skipped", "missing"]),
            ...setRecordFields,
          })
          .strict(),
      )
      .max(100),
    readiness: z
      .object({
        bodyWeightKg: z.number().min(0).max(1000).nullable().optional(),
        sleep: z.number().int().min(1).max(5).nullable().optional(),
        sleepHours: z
          .number()
          .min(0)
          .max(24)
          .multipleOf(0.5)
          .nullable()
          .optional(),
        fatigue: z.number().int().min(1).max(10).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    review: z
      .object({
        quickReview: z.string().trim().max(120).nullable().optional(),
        note: z.string().trim().max(2000).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export const updateHistoryStatusInputSchema = z
  .object({
    sessionId: z.string().trim().min(1),
    expectedRevision: z.number().int().nonnegative(),
    action: z.enum(["cancel", "restore"]),
    note: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export type GetHistoryInput = z.output<typeof getHistoryInputSchema>;
export type UpdateHistoryInput = z.output<typeof updateHistoryInputSchema>;
export type UpdateHistoryStatusInput = z.output<
  typeof updateHistoryStatusInputSchema
>;
