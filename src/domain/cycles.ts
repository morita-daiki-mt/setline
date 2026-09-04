export const weightModes = [
  "external",
  "barbell-total",
  "unilateral",
  "bodyweight",
  "bodyweight-added",
  "assistance",
] as const;

export type WeightMode = (typeof weightModes)[number];

export interface ExerciseSnapshot {
  id: string;
  name: string;
  weightMode: WeightMode;
  unit: "kg";
  minIncrementGrams: number;
  note: string | null;
  referenceUrl: string | null;
}

export interface SlotSnapshot {
  id: string;
  name: string;
  orderIndex: number;
  setCount: number;
  repMin: number;
  repMax: number;
  targetRpe: number | null;
  restMinSeconds: number;
  restMaxSeconds: number;
}

export interface RuleSnapshot {
  id: string;
  name: string;
  weekStart: number;
  weekEnd: number;
  inputKind: string;
  excludeFromProgression: boolean;
  definition: string;
}

export interface SelectionSnapshot {
  exercise: ExerciseSnapshot;
  slot: SlotSnapshot;
  rule: RuleSnapshot | null;
}

export interface CycleTarget {
  weightGrams: number;
  rep: number;
  targetRpe: number | null;
}

export function targetAfterExerciseChange({
  currentExerciseId,
  nextExerciseId,
  originalExerciseId,
  originalTarget,
  repMin,
  defaultTargetRpe,
}: {
  currentExerciseId: string;
  nextExerciseId: string;
  originalExerciseId: string | null;
  originalTarget: CycleTarget;
  repMin: number;
  defaultTargetRpe: number | null;
}): CycleTarget | null {
  if (nextExerciseId === currentExerciseId) return null;
  if (nextExerciseId === originalExerciseId) return { ...originalTarget };
  return { weightGrams: 0, rep: repMin, targetRpe: defaultTargetRpe };
}

export function inheritCycleSelection(
  options: readonly Pick<ExerciseSnapshot, "id">[],
  previousExerciseId: string | null | undefined,
) {
  const selectedExerciseId =
    previousExerciseId &&
    options.some((option) => option.id === previousExerciseId)
      ? previousExerciseId
      : null;
  return {
    selectedExerciseId,
    inherited: selectedExerciseId !== null,
  };
}

export function createSelectionSnapshot(
  exercise: ExerciseSnapshot,
  slot: SlotSnapshot,
  rule: RuleSnapshot | null,
): SelectionSnapshot {
  return {
    exercise: { ...exercise },
    slot: { ...slot },
    rule: rule ? { ...rule } : null,
  };
}

export function createTargetSnapshot(
  selection: SelectionSnapshot,
  target: CycleTarget,
): string {
  return JSON.stringify({
    week: 1,
    selection,
    target: { ...target },
  });
}

export function validateTarget(
  target: CycleTarget,
  slot: Pick<SlotSnapshot, "repMin" | "repMax">,
  minIncrementGrams: number,
) {
  if (!Number.isInteger(target.weightGrams) || target.weightGrams < 0) {
    throw new Error("weight must be a non-negative integer in grams");
  }
  if (
    !Number.isInteger(target.rep) ||
    target.rep < slot.repMin ||
    target.rep > slot.repMax
  ) {
    throw new Error("rep is outside the slot range");
  }
  if (
    !Number.isInteger(minIncrementGrams) ||
    minIncrementGrams <= 0 ||
    target.weightGrams % minIncrementGrams !== 0
  ) {
    throw new Error("weight does not match the exercise increment");
  }
}
