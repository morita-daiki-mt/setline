import { z } from "zod";
import { validateDateRange } from "./date-range";

export const getAnalyticsInputSchema = z
  .object({
    exerciseId: z.string().trim().min(1).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    cycleIds: z.array(z.string().trim().min(1)).max(3).default([]),
  })
  .strict()
  .superRefine(validateDateRange);

export type GetAnalyticsInput = z.output<typeof getAnalyticsInputSchema>;
