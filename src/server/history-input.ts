import { z } from "zod";
import { skipReasons } from "#/domain/workouts";

const historyCursorSchema = z.object({
  startedAt: z.number().int(),
  id: z.string().trim().min(1),
});

function isCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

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
  .superRefine((input, context) => {
    if (input.from && !isCalendarDate(input.from)) {
      context.addIssue({
        code: "custom",
        path: ["from"],
        message: "from must be a real calendar date",
      });
    }
    if (input.to && !isCalendarDate(input.to)) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "to must be a real calendar date",
      });
    }
    if (input.from && input.to && input.from > input.to) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "to must be on or after from",
      });
    }
  });

export const getHistoryDetailInputSchema = z.object({
  sessionId: z.string().trim().min(1),
});

const nullableWeight = z.number().min(0).max(1000).nullable().optional();
const nullableRep = z.number().int().min(0).max(100).nullable().optional();
const nullableRpe = z
  .union([
    z.literal(6),
    z.literal(7),
    z.literal(8),
    z.literal(9),
    z.literal(9.5),
    z.literal(10),
  ])
  .nullable()
  .optional();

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
            weightKg: nullableWeight,
            rep: nullableRep,
            leftRep: nullableRep,
            rightRep: nullableRep,
            rpe: nullableRpe,
            skipReason: z.enum(skipReasons).nullable().optional(),
            skipNote: z.string().trim().max(1000).nullable().optional(),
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
