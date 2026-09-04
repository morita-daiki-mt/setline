import { describe, expect, it } from "vitest";
import { recordSetInputSchema } from "./workout-input";

describe("workout input", () => {
  it("bounds workout measurements at the server boundary", () => {
    const input = {
      sessionId: "session",
      setId: "set",
      action: "complete",
      rpe: 8,
    } as const;

    expect(
      recordSetInputSchema.safeParse({ ...input, weightKg: 1000 }).success,
    ).toBe(true);
    expect(
      recordSetInputSchema.safeParse({ ...input, weightKg: 1000.1 }).success,
    ).toBe(false);
    expect(recordSetInputSchema.safeParse({ ...input, rep: 100 }).success).toBe(
      true,
    );
    expect(recordSetInputSchema.safeParse({ ...input, rep: 101 }).success).toBe(
      false,
    );
    expect(recordSetInputSchema.safeParse({ ...input, rep: 1.5 }).success).toBe(
      false,
    );
    for (const rpe of [6, 7, 8, 9, 9.5, 10]) {
      expect(
        recordSetInputSchema.safeParse({ ...input, weightKg: 1000, rpe })
          .success,
      ).toBe(true);
    }
  });
});
