import { z } from "zod";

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

export type GetHistoryInput = z.output<typeof getHistoryInputSchema>;
