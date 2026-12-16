import type { z } from "zod";
import { badRequest } from "./http-errors";

export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

function parseDayStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, day);
  const date = new Date(utc);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return utc - JST_OFFSET_MS;
}

export function jstDayStart(value: string, source: "history" | "analytics") {
  return parseDayStart(value) ?? badRequest(`Invalid ${source} date`);
}

export function validateDateRange(
  { from, to }: { from?: string; to?: string },
  context: z.RefinementCtx,
) {
  for (const [key, value] of Object.entries({ from, to })) {
    if (value && parseDayStart(value) === null) {
      context.addIssue({
        code: "custom",
        path: [key],
        message: `${key} must be a real calendar date`,
      });
    }
  }
  if (from && to && from > to) {
    context.addIssue({
      code: "custom",
      path: ["to"],
      message: "to must be on or after from",
    });
  }
}
