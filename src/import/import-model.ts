import { z } from "zod";

const columnSchema = z.string().regex(/^[A-Z]+$/);

export const workbookMappingSchema = z.object({
  schemaVersion: z.literal(1),
  weekSheetPattern: z.string().min(1),
  dayTitlePattern: z.string().min(1),
  columns: z
    .object({
      date: columnSchema,
      bodyWeightKg: columnSchema,
      sleepHours: columnSchema,
      fatigueOutOfTen: columnSchema,
      exercise: columnSchema,
      setCount: columnSchema,
      repTarget: columnSchema,
      targetRpe: columnSchema,
      rest: columnSchema,
      sets: z
        .array(
          z.object({
            weightKg: columnSchema,
            rep: columnSchema,
            rpe: columnSchema,
          }),
        )
        .min(1)
        .max(8),
      technique: columnSchema,
      note: columnSchema,
      memo: columnSchema,
    })
    .strict(),
  labels: z
    .object({
      date: z.string().min(1),
      exerciseHeader: z.string().min(1),
      memo: z.string().min(1),
    })
    .strict(),
  exerciseList: z
    .object({
      sheet: z.string().min(1),
      headerRow: z.number().int().positive(),
      columns: z
        .object({
          slotKey: columnSchema,
          dayName: columnSchema,
          exerciseNames: z.array(columnSchema).min(1),
        })
        .strict(),
    })
    .strict(),
  blankMarkers: z.array(z.string()),
  unilateralExercises: z.array(z.string()),
});

export type WorkbookMapping = z.infer<typeof workbookMappingSchema>;

export const sourceLocationSchema = z
  .object({
    sheet: z.string().min(1),
    range: z.string().min(1),
  })
  .strict();

export type SourceLocation = z.infer<typeof sourceLocationSchema>;

export const provenanceSchema = z
  .object({
    source: sourceLocationSchema,
    formulaResult: z.boolean(),
    sourceUnit: z.string().nullable(),
    datePrecision: z.literal("day").nullable(),
    legacyAssumedEqual: z.boolean(),
  })
  .strict();

export type Provenance = z.infer<typeof provenanceSchema>;

export const importWarningCodes = [
  "formula_result_missing",
  "invalid_date",
  "missing_date",
  "sleep_scale_mismatch",
  "fatigue_scale_mismatch",
  "invalid_readiness_value",
  "invalid_body_weight",
  "invalid_set_count",
  "invalid_target_reps",
  "invalid_set_value",
  "unknown_exercise",
  "ambiguous_exercise",
  "unmapped_day",
  "unmapped_week",
  "unmapped_technique",
] as const;

export type ImportWarningCode = (typeof importWarningCodes)[number];

export type ImportIssue = {
  code: ImportWarningCode;
  location: SourceLocation;
};

export type NormalizedSet = {
  sourceKey: string;
  source: SourceLocation;
  orderIndex: number;
  kind: "work";
  status: "completed" | "missing";
  weightGrams: number | null;
  rep: number | null;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
  provenance: Provenance;
};

export type NormalizedTechnique = {
  sourceKey: string;
  source: SourceLocation;
  ruleSnapshot: string;
  status: "recorded";
  provenance: Provenance;
};

export type NormalizedExercise = {
  sourceKey: string;
  source: SourceLocation;
  formulaResult: boolean;
  slotKey: string | null;
  exerciseName: string;
  orderIndex: number;
  recommendation: {
    setCount: number;
    repTarget: string | null;
    targetRpe: string | null;
    rest: string | null;
  };
  sets: NormalizedSet[];
  techniques: NormalizedTechnique[];
  note: string | null;
};

export type NormalizedSession = {
  sourceKey: string;
  source: SourceLocation;
  sheet: string;
  week: number;
  day: number;
  dayName: string;
  date: string | null;
  datePrecision: "day" | null;
  readiness: {
    bodyWeightGrams: number | null;
    sleep: null;
    fatigue: null;
  };
  sourceReadiness: {
    sleepHours: number | null;
    fatigueOutOfTen: number | null;
  };
  reviewNote: string | null;
  exercises: NormalizedExercise[];
};

export type ImportCounts = {
  sessions: number;
  exercises: number;
  sets: number;
  completedSets: number;
  missingSets: number;
  techniques: number;
  warnings: number;
  errors: number;
};

export type NormalizedImport = {
  schemaVersion: 1;
  sourceHash: string;
  sessions: NormalizedSession[];
  warnings: ImportIssue[];
  errors: ImportIssue[];
  counts: ImportCounts;
  sheetCounts: Record<string, number>;
  weekCounts: Record<string, number>;
};
