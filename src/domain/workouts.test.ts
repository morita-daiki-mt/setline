import { describe, expect, it } from "vitest";
import { exerciseStatus, isWorkoutComplete, nextDayOrder } from "./workouts";

describe("online workout progression", () => {
  it("suggests the next incomplete day after the latest completion", () => {
    expect(nextDayOrder([0, 1, 2, 3], [])).toBe(0);
    expect(nextDayOrder([0, 1, 2, 3], [0, 2])).toBe(3);
    expect(nextDayOrder([0, 1, 2, 3], [2, 3])).toBe(0);
    expect(nextDayOrder([0, 1], [1, 0])).toBeNull();
  });

  it("derives exercise and workout completion from set states", () => {
    expect(exerciseStatus(["pending", "pending"])).toBe("pending");
    expect(exerciseStatus(["completed", "pending"])).toBe("in-progress");
    expect(exerciseStatus(["skipped", "skipped"])).toBe("skipped");
    expect(exerciseStatus(["completed", "skipped"])).toBe("completed");
    expect(isWorkoutComplete(["completed", "skipped"])).toBe(true);
    expect(isWorkoutComplete(["completed", "pending"])).toBe(false);
  });
});
