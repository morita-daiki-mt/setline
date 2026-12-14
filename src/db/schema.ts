import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const user = sqliteTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer({ mode: "boolean" }).notNull(),
  image: text(),
  createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
});

export const session = sqliteTable(
  "session",
  {
    id: text().primaryKey(),
    expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
    token: text().notNull().unique(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    issuer: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: integer({ mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer({ mode: "timestamp_ms" }),
    scope: text(),
    password: text(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("account_userId_idx").on(table.userId),
    uniqueIndex("account_issuer_accountId_uq").on(
      table.issuer,
      table.accountId,
    ),
  ],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const exercise = sqliteTable(
  "exercise",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    weightMode: text().notNull(),
    unit: text().notNull().default("kg"),
    minIncrementGrams: integer().notNull(),
    note: text(),
    referenceUrl: text(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("exercise_ownerId_idx").on(table.ownerId)],
);

export const program = sqliteTable(
  "program",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    weeks: integer().notNull(),
    dayCount: integer().notNull(),
    status: text().notNull().default("active"),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("program_ownerId_idx").on(table.ownerId)],
);

export const intensityRule = sqliteTable(
  "intensity_rule",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    weekStart: integer().notNull().default(1),
    weekEnd: integer().notNull().default(52),
    inputKind: text().notNull().default("none"),
    excludeFromProgression: integer({ mode: "boolean" })
      .notNull()
      .default(false),
    definition: text().notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("intensity_rule_ownerId_idx").on(table.ownerId)],
);

export const programDay = sqliteTable(
  "program_day",
  {
    id: text().primaryKey(),
    programId: text()
      .notNull()
      .references(() => program.id, { onDelete: "cascade" }),
    orderIndex: integer().notNull(),
    name: text().notNull(),
  },
  (table) => [
    uniqueIndex("program_day_program_order_uq").on(
      table.programId,
      table.orderIndex,
    ),
  ],
);

export const exerciseSlot = sqliteTable(
  "exercise_slot",
  {
    id: text().primaryKey(),
    dayId: text()
      .notNull()
      .references(() => programDay.id, { onDelete: "cascade" }),
    orderIndex: integer().notNull(),
    name: text().notNull(),
    setCount: integer().notNull(),
    repMin: integer().notNull(),
    repMax: integer().notNull(),
    targetRpe: real(),
    targetsByWeek: text(),
    restMinSeconds: integer().notNull(),
    restMaxSeconds: integer().notNull(),
    ruleId: text().references(() => intensityRule.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    uniqueIndex("exercise_slot_day_order_uq").on(table.dayId, table.orderIndex),
    index("exercise_slot_dayId_idx").on(table.dayId),
  ],
);

export const slotOption = sqliteTable(
  "slot_option",
  {
    id: text().primaryKey(),
    slotId: text()
      .notNull()
      .references(() => exerciseSlot.id, { onDelete: "cascade" }),
    exerciseId: text()
      .notNull()
      .references(() => exercise.id, { onDelete: "cascade" }),
    orderIndex: integer().notNull(),
  },
  (table) => [
    uniqueIndex("slot_option_slot_exercise_uq").on(
      table.slotId,
      table.exerciseId,
    ),
    index("slot_option_slotId_idx").on(table.slotId),
  ],
);

export const cycle = sqliteTable(
  "cycle",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    programId: text()
      .notNull()
      .references(() => program.id, { onDelete: "restrict" }),
    clientMutationId: text(),
    previousCycleId: text(),
    startDate: text().notNull(),
    currentWeek: integer().notNull().default(1),
    status: text().notNull().default("active"),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("cycle_ownerId_createdAt_idx").on(table.ownerId, table.createdAt),
    index("cycle_ownerId_status_idx").on(table.ownerId, table.status),
    uniqueIndex("cycle_owner_client_mutation_uq").on(
      table.ownerId,
      table.clientMutationId,
    ),
    uniqueIndex("cycle_owner_active_uq")
      .on(table.ownerId)
      .where(sql`${table.status} = 'active'`),
  ],
);

export const cycleSlotSelection = sqliteTable(
  "cycle_slot_selection",
  {
    id: text().primaryKey(),
    cycleId: text()
      .notNull()
      .references(() => cycle.id, { onDelete: "cascade" }),
    slotId: text()
      .notNull()
      .references(() => exerciseSlot.id, { onDelete: "restrict" }),
    exerciseId: text()
      .notNull()
      .references(() => exercise.id, { onDelete: "restrict" }),
    snapshot: text().notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("cycle_slot_selection_cycle_slot_uq").on(
      table.cycleId,
      table.slotId,
    ),
    index("cycle_slot_selection_cycleId_idx").on(table.cycleId),
  ],
);

export const cycleTarget = sqliteTable(
  "cycle_target",
  {
    id: text().primaryKey(),
    cycleId: text()
      .notNull()
      .references(() => cycle.id, { onDelete: "cascade" }),
    slotId: text()
      .notNull()
      .references(() => exerciseSlot.id, { onDelete: "restrict" }),
    week: integer().notNull(),
    weightGrams: integer().notNull(),
    rep: integer().notNull(),
    targetRpe: real(),
    approved: integer({ mode: "boolean" }).notNull().default(false),
    snapshot: text().notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("cycle_target_cycle_week_slot_uq").on(
      table.cycleId,
      table.week,
      table.slotId,
    ),
    index("cycle_target_cycleId_week_idx").on(table.cycleId, table.week),
  ],
);

export const workoutSession = sqliteTable(
  "workout_session",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    cycleId: text()
      .notNull()
      .references(() => cycle.id, { onDelete: "cascade" }),
    dayId: text()
      .notNull()
      .references(() => programDay.id, { onDelete: "restrict" }),
    week: integer().notNull(),
    status: text().notNull().default("in-progress"),
    startedAt: integer({ mode: "timestamp_ms" }).notNull(),
    endedAt: integer({ mode: "timestamp_ms" }),
    restEndsAt: integer({ mode: "timestamp_ms" }),
    revision: integer().notNull().default(0),
    operationId: text(),
  },
  (table) => [
    index("workout_session_owner_started_idx").on(
      table.ownerId,
      table.startedAt,
    ),
    index("workout_session_cycle_week_idx").on(table.cycleId, table.week),
    uniqueIndex("workout_session_owner_active_uq")
      .on(table.ownerId)
      .where(sql`${table.status} IN ('in-progress', 'paused')`),
    uniqueIndex("workout_session_cycle_week_day_uq")
      .on(table.cycleId, table.week, table.dayId)
      .where(sql`${table.status} <> 'cancelled'`),
  ],
);

export const sessionReadiness = sqliteTable("session_readiness", {
  sessionId: text()
    .primaryKey()
    .references(() => workoutSession.id, { onDelete: "cascade" }),
  bodyWeightGrams: integer(),
  sleep: integer(),
  sleepHours: real(),
  fatigue: integer(),
});

export const sessionExercise = sqliteTable(
  "session_exercise",
  {
    id: text().primaryKey(),
    sessionId: text()
      .notNull()
      .references(() => workoutSession.id, { onDelete: "cascade" }),
    slotId: text().notNull(),
    exerciseId: text().notNull(),
    orderIndex: integer().notNull(),
    status: text().notNull().default("pending"),
    exerciseSnapshot: text().notNull(),
    slotSnapshot: text().notNull(),
    recommendationSnapshot: text().notNull(),
  },
  (table) => [
    uniqueIndex("session_exercise_session_slot_uq").on(
      table.sessionId,
      table.slotId,
    ),
    index("session_exercise_session_idx").on(table.sessionId),
  ],
);

export const setLog = sqliteTable(
  "set_log",
  {
    id: text().primaryKey(),
    sessionExerciseId: text()
      .notNull()
      .references(() => sessionExercise.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    orderIndex: integer().notNull(),
    status: text().notNull().default("pending"),
    recommendedWeightGrams: integer(),
    recommendedRep: integer(),
    actualWeightGrams: integer(),
    actualRep: integer(),
    leftRep: integer(),
    rightRep: integer(),
    targetRpe: real(),
    rpe: real(),
    restSeconds: integer().notNull().default(0),
    restEndsAt: integer({ mode: "timestamp_ms" }),
    completedAt: integer({ mode: "timestamp_ms" }),
    skipReason: text(),
    skipNote: text(),
    operationId: text(),
  },
  (table) => [
    uniqueIndex("set_log_exercise_kind_order_uq").on(
      table.sessionExerciseId,
      table.kind,
      table.orderIndex,
    ),
    index("set_log_session_exercise_idx").on(table.sessionExerciseId),
  ],
);

export const sessionReview = sqliteTable("session_review", {
  sessionId: text()
    .primaryKey()
    .references(() => workoutSession.id, { onDelete: "cascade" }),
  quickReview: text(),
  note: text(),
});

export const tombstone = sqliteTable("tombstone", {
  sessionId: text()
    .primaryKey()
    .references(() => workoutSession.id, { onDelete: "cascade" }),
  previousStatus: text().notNull(),
  cancelledAt: integer({ mode: "timestamp_ms" }).notNull(),
  cancelReason: text().notNull(),
  restoredAt: integer({ mode: "timestamp_ms" }),
});

export const importRun = sqliteTable(
  "import_run",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sourceHash: text().notNull(),
    cycleId: text(),
    referenceFingerprint: text(),
    normalizedFingerprint: text(),
    schemaVersion: integer().notNull(),
    status: text().notNull(),
    sessionCount: integer().notNull(),
    exerciseCount: integer().notNull(),
    setCount: integer().notNull(),
    completedSetCount: integer().notNull(),
    missingSetCount: integer().notNull(),
    techniqueCount: integer().notNull(),
    warningSummary: text().notNull(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    completedAt: integer({ mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("import_run_owner_hash_uq").on(table.ownerId, table.sourceHash),
    index("import_run_owner_status_idx").on(table.ownerId, table.status),
  ],
);

export const importRecord = sqliteTable(
  "import_record",
  {
    id: text().primaryKey(),
    runId: text()
      .notNull()
      .references(() => importRun.id, { onDelete: "cascade" }),
    sourceKey: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    sessionId: text()
      .notNull()
      .references(() => workoutSession.id, { onDelete: "cascade" }),
    sourceLocation: text().notNull(),
    provenance: text().notNull(),
  },
  (table) => [
    uniqueIndex("import_record_run_source_uq").on(table.runId, table.sourceKey),
    index("import_record_run_entity_idx").on(table.runId, table.entityType),
    index("import_record_session_idx").on(table.sessionId),
  ],
);

export const techniqueLog = sqliteTable(
  "technique_log",
  {
    id: text().primaryKey(),
    sessionExerciseId: text()
      .notNull()
      .references(() => sessionExercise.id, { onDelete: "cascade" }),
    ruleSnapshot: text().notNull(),
    status: text().notNull(),
    additionalRep: integer(),
    note: text(),
  },
  (table) => [
    index("technique_log_session_exercise_idx").on(table.sessionExerciseId),
  ],
);

export const device = sqliteTable(
  "device",
  {
    id: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    lastSyncedAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("device_ownerId_idx").on(table.ownerId)],
);

export const sessionLease = sqliteTable(
  "session_lease",
  {
    sessionId: text()
      .primaryKey()
      .references(() => workoutSession.id, { onDelete: "cascade" }),
    deviceId: text()
      .notNull()
      .references(() => device.id, { onDelete: "restrict" }),
    revision: integer().notNull(),
    updatedAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("session_lease_device_idx").on(table.deviceId)],
);

export const syncMutation = sqliteTable(
  "sync_mutation",
  {
    clientMutationId: text().primaryKey(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    deviceId: text()
      .notNull()
      .references(() => device.id, { onDelete: "restrict" }),
    entityType: text().notNull(),
    entityId: text().notNull(),
    operation: text().notNull(),
    baseRevision: integer().notNull(),
    occurredAt: integer({ mode: "timestamp_ms" }).notNull(),
    status: text().notNull().default("applied"),
    payload: text().notNull(),
    result: text(),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("sync_mutation_owner_occurred_idx").on(
      table.ownerId,
      table.occurredAt,
    ),
    index("sync_mutation_entity_idx").on(table.entityType, table.entityId),
  ],
);

export const syncConflict = sqliteTable(
  "sync_conflict",
  {
    id: text().primaryKey(),
    clientMutationId: text()
      .notNull()
      .references(() => syncMutation.clientMutationId, { onDelete: "cascade" })
      .unique(),
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    serverSnapshot: text().notNull(),
    clientPayload: text().notNull(),
    status: text().notNull().default("unresolved"),
    createdAt: integer({ mode: "timestamp_ms" }).notNull(),
    resolvedAt: integer({ mode: "timestamp_ms" }),
  },
  (table) => [
    index("sync_conflict_owner_status_idx").on(table.ownerId, table.status),
  ],
);
