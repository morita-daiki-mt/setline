import { describe, expect, it } from "vitest";
import {
  confirmCycleInputSchema,
  createProgramInputSchema,
  manageExerciseInputSchema,
  manageIntensityRuleInputSchema,
} from "./cycle-input";

function programInput(
  daySlotCounts = [1],
  optionsPerSlot = 1,
  slotOverrides: Record<string, unknown> = {},
) {
  return {
    name: "Program",
    weeks: 4,
    days: daySlotCounts.map((slotCount, dayIndex) => ({
      name: `Day ${dayIndex + 1}`,
      slots: Array.from({ length: slotCount }, (_, slotIndex) => ({
        name: `Slot ${slotIndex + 1}`,
        setCount: 3,
        repMin: 5,
        repMax: 8,
        targetRpe: 8,
        restMinSeconds: 120,
        restMaxSeconds: 180,
        ruleId: null,
        ...slotOverrides,
        exerciseIds: Array.from(
          { length: optionsPerSlot },
          (_, optionIndex) =>
            `exercise-${dayIndex}-${slotIndex}-${optionIndex}`,
        ),
      })),
    })),
  };
}

function cycleInput(selectionCount: number) {
  return {
    clientMutationId: "mutation-a",
    programId: "program-a",
    startDate: "2026-09-01",
    selections: Array.from({ length: selectionCount }, (_, index) => ({
      slotId: `slot-${index}`,
      exerciseId: `exercise-${index}`,
      target: { weightKg: 20, rep: 5, targetRpe: 8 },
    })),
  };
}

describe("M3 input validation", () => {
  it("validates weekly REP and per-set RPE targets", () => {
    expect(
      createProgramInputSchema.safeParse(
        programInput([1], 1, {
          targetsByWeek: [
            { repMin: 4, repMax: 9, rpes: [6, { min: 9, max: 10 }] },
          ],
        }),
      ).success,
    ).toBe(true);
    for (const targets of [
      { repMin: 10, repMax: 4, rpes: [8] },
      { repMin: 4, repMax: 9, rpes: [] },
      { repMin: 4, repMax: 9, rpes: [5] },
      { repMin: 4, repMax: 9, rpes: [{ min: 10, max: 9 }] },
    ])
      expect(
        createProgramInputSchema.safeParse(
          programInput([1], 1, { targetsByWeek: [targets] }),
        ).success,
      ).toBe(false);
  });

  it("accepts kg exercises and the documented RPE values only", () => {
    expect(
      manageExerciseInputSchema.safeParse({
        name: "Press",
        weightMode: "external",
        minIncrementKg: 1.25,
        unit: "kg",
      }).success,
    ).toBe(true);
    expect(
      confirmCycleInputSchema.safeParse({
        clientMutationId: "mutation-a",
        programId: "program-a",
        startDate: "2026-09-01",
        selections: [
          {
            slotId: "slot-a",
            exerciseId: "exercise-a",
            target: { weightKg: 20, rep: 5, targetRpe: 9.5 },
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      confirmCycleInputSchema.safeParse({
        clientMutationId: "mutation-a",
        programId: "program-a",
        startDate: "2026-09-01",
        selections: [
          {
            slotId: "slot-a",
            exerciseId: "exercise-a",
            target: { weightKg: 20, rep: 5, targetRpe: 8.5 },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects invalid slot ranges and malformed exercise settings", () => {
    expect(
      createProgramInputSchema.safeParse(
        programInput([1], 1, {
          repMin: 8,
          repMax: 5,
          restMinSeconds: 180,
          restMaxSeconds: 120,
        }),
      ).success,
    ).toBe(false);
    expect(
      manageExerciseInputSchema.safeParse({
        name: "",
        weightMode: "invalid",
        minIncrementKg: 0,
        unit: "lb",
      }).success,
    ).toBe(false);
    expect(
      manageIntensityRuleInputSchema.safeParse({
        name: "Technique",
        weekStart: 4,
        weekEnd: 2,
        inputKind: "custom",
        excludeFromProgression: true,
        definition: "{}",
      }).success,
    ).toBe(false);
    expect(
      manageIntensityRuleInputSchema.safeParse({
        name: "Technique",
        weekStart: 1,
        weekEnd: 4,
        inputKind: "custom",
        excludeFromProgression: false,
        definition: "",
      }).success,
    ).toBe(false);
  });

  it("keeps program and cycle payloads within the D1-sized bounds", () => {
    expect(
      createProgramInputSchema.safeParse(programInput([5, 5, 5, 5])).success,
    ).toBe(true);
    expect(
      createProgramInputSchema.safeParse(programInput([5, 5, 5, 5], 5)).success,
    ).toBe(true);
    expect(
      createProgramInputSchema.safeParse(programInput([6, 5, 5, 5])).success,
    ).toBe(true);
    expect(createProgramInputSchema.safeParse(programInput([24])).success).toBe(
      true,
    );
    expect(
      createProgramInputSchema.safeParse(programInput([6, 6, 6, 6])).success,
    ).toBe(true);
    expect(
      createProgramInputSchema.safeParse(programInput([9, 8, 8, 8])).success,
    ).toBe(false);
    expect(
      createProgramInputSchema.safeParse(programInput([5, 5, 5, 5], 6)).success,
    ).toBe(false);
    expect(confirmCycleInputSchema.safeParse(cycleInput(24)).success).toBe(
      true,
    );
    expect(confirmCycleInputSchema.safeParse(cycleInput(33)).success).toBe(
      false,
    );
  });
});
