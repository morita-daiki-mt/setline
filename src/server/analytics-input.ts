import { z } from "zod";

function isCalendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const getAnalyticsInputSchema = z
  .object({
    exerciseId: z.string().trim().min(1).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    cycleIds: z.array(z.string().trim().min(1)).max(3).default([]),
  })
  .strict()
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

export type GetAnalyticsInput = z.output<typeof getAnalyticsInputSchema>;
