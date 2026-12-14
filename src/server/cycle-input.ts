import { z } from "zod";
import { weightModes } from "#/domain/cycles";

const rpe = z.union([
  z.literal(6),
  z.literal(7),
  z.literal(8),
  z.literal(9),
  z.literal(9.5),
  z.literal(10),
]);
const nullableRpe = rpe.nullable().default(null);
const weeklySlotTargetsSchema = z
  .object({
    repMin: z.number().int().min(1).max(100),
    repMax: z.number().int().min(1).max(100),
    repMaxPlus: z.boolean().optional(),
    rpes: z
      .array(
        z
          .union([
            rpe,
            z
              .object({ min: rpe, max: rpe })
              .refine((range) => range.min <= range.max, {
                message: "RPE range must be ascending",
              }),
          ])
          .nullable(),
      )
      .min(1)
      .max(50),
  })
  .refine((targets) => targets.repMin <= targets.repMax, {
    path: ["repMax"],
    message: "repMax must be at least repMin",
  });
export const MAX_PROGRAM_SLOTS = 32;
export const MAX_PROGRAM_OPTIONS = 100;

export const manageExerciseInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  dayId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  weightMode: z.enum(weightModes),
  unit: z.literal("kg").default("kg"),
  minIncrementKg: z.number().min(0.001).max(100),
  note: z.string().trim().max(2000).nullable().default(null),
  referenceUrl: z
    .union([z.url(), z.literal("")])
    .transform((value) => (value ? value : null))
    .nullable()
    .default(null),
});

export const createProgramInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    weeks: z.number().int().min(1).max(52),
    days: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          slots: z
            .array(
              z
                .object({
                  name: z.string().trim().min(1).max(120),
                  setCount: z.number().int().min(1).max(50),
                  repMin: z.number().int().min(1).max(100),
                  repMax: z.number().int().min(1).max(100),
                  targetRpe: nullableRpe,
                  targetsByWeek: z
                    .array(weeklySlotTargetsSchema)
                    .min(1)
                    .max(52)
                    .optional(),
                  restMinSeconds: z.number().int().min(0).max(3600),
                  restMaxSeconds: z.number().int().min(0).max(3600),
                  ruleId: z.string().trim().min(1).nullable().default(null),
                  exerciseIds: z.array(z.string().trim().min(1)).min(1).max(50),
                })
                .superRefine((slot, context) => {
                  if (slot.repMin > slot.repMax) {
                    context.addIssue({
                      code: "custom",
                      path: ["repMax"],
                      message: "repMax must be at least repMin",
                    });
                  }
                  if (slot.restMinSeconds > slot.restMaxSeconds) {
                    context.addIssue({
                      code: "custom",
                      path: ["restMaxSeconds"],
                      message: "restMaxSeconds must be at least restMinSeconds",
                    });
                  }
                }),
            )
            .min(1)
            .max(MAX_PROGRAM_SLOTS),
        }),
      )
      .min(1)
      .max(14),
  })
  .superRefine((program, context) => {
    const slotCount = program.days.reduce(
      (total, day) => total + day.slots.length,
      0,
    );
    if (slotCount > MAX_PROGRAM_SLOTS) {
      context.addIssue({
        code: "custom",
        path: ["days"],
        message: `A program can contain at most ${MAX_PROGRAM_SLOTS} slots`,
      });
    }

    const optionCount = program.days.reduce(
      (total, day) =>
        total +
        day.slots.reduce(
          (dayTotal, slot) => dayTotal + slot.exerciseIds.length,
          0,
        ),
      0,
    );
    if (optionCount > MAX_PROGRAM_OPTIONS) {
      context.addIssue({
        code: "custom",
        path: ["days"],
        message: `A program can contain at most ${MAX_PROGRAM_OPTIONS} exercise options`,
      });
    }
  });

export const createCycleDraftInputSchema = z.object({
  programId: z.string().trim().min(1).optional(),
});

export const manageIntensityRuleInputSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).max(120),
    weekStart: z.number().int().min(1).max(52),
    weekEnd: z.number().int().min(1).max(52),
    inputKind: z.enum(["none", "reps", "weight", "rpe", "custom"]),
    excludeFromProgression: z.boolean().default(false),
    definition: z.string().trim().min(1).max(10000),
  })
  .superRefine((rule, context) => {
    if (rule.weekStart > rule.weekEnd) {
      context.addIssue({
        code: "custom",
        path: ["weekEnd"],
        message: "weekEnd must be at least weekStart",
      });
    }
  });

export const confirmCycleInputSchema = z.object({
  clientMutationId: z.string().trim().min(1).max(120),
  programId: z.string().trim().min(1),
  startDate: z.iso.date(),
  removedSlotIds: z
    .array(z.string().trim().min(1))
    .max(MAX_PROGRAM_SLOTS)
    .optional(),
  selections: z
    .array(
      z.object({
        slotId: z.string().trim().min(1),
        exerciseId: z.string().trim().min(1),
        target: z.object({
          weightKg: z.number().min(0).max(1000),
          rep: z.number().int().min(1).max(100),
          targetRpe: nullableRpe,
        }),
      }),
    )
    .min(1)
    .max(MAX_PROGRAM_SLOTS),
});

export const updateWeekOneMenuInputSchema = confirmCycleInputSchema
  .pick({ removedSlotIds: true, selections: true })
  .extend({ cycleId: z.string().trim().min(1) });

export type ManageExerciseInput = z.output<typeof manageExerciseInputSchema>;
export type CreateProgramInput = z.output<typeof createProgramInputSchema>;
export type ConfirmCycleInput = z.output<typeof confirmCycleInputSchema>;
export type UpdateWeekOneMenuInput = z.output<
  typeof updateWeekOneMenuInputSchema
>;
export type ManageIntensityRuleInput = z.output<
  typeof manageIntensityRuleInputSchema
>;

export function kgToGrams(value: number) {
  const grams = Math.round(value * 1000);
  if (!Number.isSafeInteger(grams)) throw new Error("weight is out of range");
  return grams;
}
