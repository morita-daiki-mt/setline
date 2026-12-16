import { describe, expect, it } from "vitest";
import { getAnalyticsInputSchema } from "./analytics-input";
import { jstDayStart } from "./date-range";
import { getHistoryInputSchema } from "./history-input";

describe.each([
  getHistoryInputSchema,
  getAnalyticsInputSchema,
])("date range %#", (schema) => {
  it("accepts a single leap day and rejects impossible or reversed dates", () => {
    expect(
      schema.safeParse({ from: "2024-02-29", to: "2024-02-29" }).success,
    ).toBe(true);
    expect(schema.safeParse({ from: "2025-02-29" }).success).toBe(false);
    expect(schema.safeParse({ to: "2025-04-31" }).success).toBe(false);
    expect(
      schema.safeParse({ from: "2025-03-01", to: "2025-02-28" }).success,
    ).toBe(false);
  });
});

it("starts a JST day at 15:00 UTC on the previous day", () => {
  expect(jstDayStart("2025-01-01", "history")).toBe(
    Date.parse("2024-12-31T15:00:00Z"),
  );
});
