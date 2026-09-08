import type {
  ImportWarningCode,
  NormalizedExercise,
  NormalizedImport,
  NormalizedSession,
} from "./import-model.ts";

export type ImportSlotReference = {
  slotId: string;
  exerciseId: string;
  exerciseSnapshot: string;
  slotSnapshot: string;
};

export type ImportDayReference = {
  dayId: string;
  slots: Record<string, ImportSlotReference>;
};

export type ImportReferences = {
  cycleId: string;
  days: Record<string, ImportDayReference>;
};

export type ImportWriterOptions = {
  db: D1Database;
  ownerId: string;
  input: NormalizedImport;
  references: ImportReferences;
  acceptedWarningCodes?: readonly ImportWarningCode[];
  now?: number;
};

export type ImportRegistrationResult = {
  runId: string;
  status: "completed";
  alreadyCompleted: boolean;
  sessionCount: number;
  exerciseCount: number;
  setCount: number;
  techniqueCount: number;
};

type ExistingRun = {
  id: string;
  status: "processing" | "completed" | "failed";
  cycleId: string | null;
  referenceFingerprint: string | null;
  normalizedFingerprint: string | null;
  sessionCount: number;
  exerciseCount: number;
  setCount: number;
  techniqueCount: number;
};

type ExistingRecord = { entityId: string };

type CycleReference = {
  id: string;
  programId: string;
  status: string;
  weeks: number;
};

type DayRow = { id: string; programId: string };

type SlotRow = {
  slotId: string;
  dayId: string;
  exerciseId: string;
};

type RecordCount = { entityType: string; count: number };

export class ImportWriterError extends Error {
  constructor(
    readonly code:
      | "invalid-input"
      | "warning-approval-required"
      | "invalid-reference"
      | "duplicate-range"
      | "run-processing",
    message: string,
  ) {
    super(message);
    this.name = "ImportWriterError";
  }
}

async function first<T>(db: D1Database, query: string, ...params: unknown[]) {
  return db
    .prepare(query)
    .bind(...params)
    .first<T>();
}

async function all<T>(db: D1Database, query: string, ...params: unknown[]) {
  const result = await db
    .prepare(query)
    .bind(...params)
    .all<T>();
  return result.results;
}

function json(value: unknown) {
  return JSON.stringify(value);
}

function entityId(runId: string, sourceKey: string) {
  return `import:${runId}:${sourceKey}`;
}

function dayKey(session: NormalizedSession) {
  return `${session.week}:${session.day}`;
}

function numberIn(value: string | null) {
  if (!value) return null;
  const match = value.match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  return Number.isFinite(number) ? number : null;
}

function integerIn(value: string | null) {
  const number = numberIn(value);
  return number === null ? null : Math.round(number);
}

function restSecondsIn(value: string | null) {
  const number = numberIn(value);
  if (number === null) return null;
  return /分/.test(value ?? "") ? Math.round(number * 60) : Math.round(number);
}

async function referenceFingerprint(references: ImportReferences) {
  const payload = {
    cycleId: references.cycleId,
    days: Object.entries(references.days)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, day]) => ({
        key,
        dayId: day.dayId,
        slots: Object.entries(day.slots)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([slotKey, slot]) => ({ slotKey, ...slot })),
      })),
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function normalizedFingerprint(input: NormalizedImport) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(input)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function importedRecommendation(exercise: NormalizedExercise) {
  const firstCompleted = exercise.sets.find(
    (set) => set.status === "completed",
  );
  const reps = exercise.sets.map((set) => set.rep ?? 0);
  const leftReps = exercise.sets.map((set) => set.leftRep ?? 0);
  const rightReps = exercise.sets.map((set) => set.rightRep ?? 0);
  const unilateral = exercise.sets.some(
    (set) => set.leftRep !== null || set.rightRep !== null,
  );
  return {
    weightGrams: firstCompleted?.weightGrams ?? 0,
    rep:
      integerIn(exercise.recommendation.repTarget) ??
      firstCompleted?.rep ??
      firstCompleted?.leftRep ??
      0,
    reps,
    leftReps: unilateral ? leftReps : null,
    rightReps: unilateral ? rightReps : null,
    targetRpe: numberIn(exercise.recommendation.targetRpe),
    restSeconds: restSecondsIn(exercise.recommendation.rest),
    reasonCode: "no-comparable-history" as const,
    params: {},
    usedSetIds: [],
    previous: null,
    warmup: [],
    source: "xlsx-import",
  };
}

function startedAt(date: string | null) {
  if (!date) {
    throw new ImportWriterError(
      "invalid-input",
      "Every imported session needs a date",
    );
  }
  const value = Date.parse(`${date}T00:00:00+09:00`);
  if (!Number.isFinite(value)) {
    throw new ImportWriterError("invalid-input", "An imported date is invalid");
  }
  return value;
}

function exerciseStatus(exercise: NormalizedExercise) {
  return exercise.sets.some((set) => set.status === "completed")
    ? "completed"
    : "skipped";
}

function sourceProvenance(session: NormalizedSession) {
  return {
    datePrecision: session.datePrecision,
    sourceReadiness: session.sourceReadiness,
  };
}

function exerciseProvenance(
  session: NormalizedSession,
  exercise: NormalizedExercise,
) {
  return {
    formulaResult: exercise.formulaResult,
    datePrecision: session.datePrecision,
    note: exercise.note,
    recommendationRest: exercise.recommendation.rest,
  };
}

function warningSummary(input: NormalizedImport) {
  const summary: Record<string, number> = {};
  for (const warning of input.warnings) {
    summary[warning.code] = (summary[warning.code] ?? 0) + 1;
  }
  return summary;
}

function expectedRecordCounts(input: NormalizedImport) {
  return {
    session: input.sessions.length,
    exercise: input.sessions.reduce(
      (count, session) => count + session.exercises.length,
      0,
    ),
    set: input.sessions.reduce(
      (count, session) =>
        count +
        session.exercises.reduce((exerciseCount, exercise) => {
          return exerciseCount + exercise.sets.length;
        }, 0),
      0,
    ),
    technique: input.sessions.reduce(
      (count, session) =>
        count +
        session.exercises.reduce(
          (exerciseCount, exercise) =>
            exerciseCount + exercise.techniques.length,
          0,
        ),
      0,
    ),
  };
}

function validateCounts(input: NormalizedImport) {
  const expected = expectedRecordCounts(input);
  if (
    input.counts.sessions !== expected.session ||
    input.counts.exercises !== expected.exercise ||
    input.counts.sets !== expected.set ||
    input.counts.techniques !== expected.technique ||
    input.counts.warnings !== input.warnings.length ||
    input.counts.errors !== input.errors.length
  ) {
    throw new ImportWriterError(
      "invalid-input",
      "Import counts do not match the normalized records",
    );
  }
}

async function validateReferences(
  db: D1Database,
  ownerId: string,
  input: NormalizedImport,
  references: ImportReferences,
) {
  const cycle = await first<CycleReference>(
    db,
    `SELECT c.id, c.programId, c.status, p.weeks
     FROM cycle c JOIN program p ON p.id = c.programId
     WHERE c.id = ? AND c.ownerId = ? AND p.ownerId = ?`,
    references.cycleId,
    ownerId,
    ownerId,
  );
  if (!cycle || cycle.status === "active") {
    throw new ImportWriterError(
      "invalid-reference",
      "Imports must target an existing non-active cycle owned by the user",
    );
  }

  const days = await all<DayRow>(
    db,
    `SELECT id, programId FROM program_day WHERE programId = ?`,
    cycle.programId,
  );
  const dayIds = new Set(days.map((day) => day.id));
  const slots = await all<SlotRow>(
    db,
    `SELECT es.id AS slotId, es.dayId, so.exerciseId
     FROM exercise_slot es
     JOIN program_day pd ON pd.id = es.dayId
     JOIN slot_option so ON so.slotId = es.id
     JOIN exercise e ON e.id = so.exerciseId
     WHERE pd.programId = ? AND e.ownerId = ?`,
    cycle.programId,
    ownerId,
  );
  const validSlots = new Set(
    slots.map(
      (slot) => `${slot.dayId}\u0000${slot.slotId}\u0000${slot.exerciseId}`,
    ),
  );

  for (const [key, day] of Object.entries(references.days)) {
    if (!dayIds.has(day.dayId)) {
      throw new ImportWriterError(
        "invalid-reference",
        `Day reference is invalid: ${key}`,
      );
    }
    for (const slot of Object.values(day.slots)) {
      if (
        !validSlots.has(
          `${day.dayId}\u0000${slot.slotId}\u0000${slot.exerciseId}`,
        )
      ) {
        throw new ImportWriterError(
          "invalid-reference",
          `Slot reference is invalid: ${key}`,
        );
      }
      try {
        JSON.parse(slot.exerciseSnapshot);
        JSON.parse(slot.slotSnapshot);
      } catch {
        throw new ImportWriterError(
          "invalid-reference",
          `Slot snapshot is invalid: ${key}`,
        );
      }
    }
  }

  const sessionKeys = new Set<string>();
  for (const session of input.sessions) {
    if (session.week < 1 || session.week > cycle.weeks) {
      throw new ImportWriterError(
        "invalid-reference",
        "Session week is outside the cycle",
      );
    }
    const key = dayKey(session);
    if (sessionKeys.has(key)) {
      throw new ImportWriterError(
        "invalid-input",
        "The import contains the same Week and Day twice",
      );
    }
    sessionKeys.add(key);
    const day = references.days[key];
    if (!day) {
      throw new ImportWriterError(
        "invalid-reference",
        `No day reference exists for ${key}`,
      );
    }
    const seenSlots = new Set<string>();
    for (const exercise of session.exercises) {
      if (!exercise.slotKey) {
        throw new ImportWriterError(
          "invalid-reference",
          "An exercise has no slot reference",
        );
      }
      const slot = day.slots[exercise.slotKey];
      if (!slot) {
        throw new ImportWriterError(
          "invalid-reference",
          `No slot reference exists for ${exercise.slotKey}`,
        );
      }
      if (seenSlots.has(slot.slotId)) {
        throw new ImportWriterError(
          "invalid-input",
          "A session contains the same slot twice",
        );
      }
      seenSlots.add(slot.slotId);
    }
  }

  const overlap = await first<{ sourceHash: string }>(
    db,
    `SELECT irun.sourceHash
     FROM import_record ir
     JOIN import_run irun ON irun.id = ir.runId
     JOIN workout_session ws ON ws.id = ir.entityId
     WHERE ir.entityType = 'session' AND irun.ownerId = ?
       AND irun.sourceHash <> ? AND ws.cycleId = ?
       AND EXISTS (
         SELECT 1 FROM json_each(?) requested
         WHERE json_extract(requested.value, '$.week') = ws.week
           AND json_extract(requested.value, '$.dayId') = ws.dayId
       )
     LIMIT 1`,
    ownerId,
    input.sourceHash,
    references.cycleId,
    json(
      input.sessions.map((session) => ({
        week: session.week,
        dayId: references.days[dayKey(session)]?.dayId,
      })),
    ),
  );
  if (overlap) {
    throw new ImportWriterError(
      "duplicate-range",
      `The import overlaps an existing source hash ${overlap.sourceHash}`,
    );
  }
  return cycle;
}

async function runForHash(db: D1Database, ownerId: string, sourceHash: string) {
  return first<ExistingRun>(
    db,
    `SELECT id, status, cycleId, referenceFingerprint, normalizedFingerprint,
            sessionCount, exerciseCount, setCount, techniqueCount
     FROM import_run WHERE ownerId = ? AND sourceHash = ?`,
    ownerId,
    sourceHash,
  );
}

function recordStatement(
  db: D1Database,
  runId: string,
  sourceKey: string,
  entityType: string,
  entityIdValue: string,
  sessionId: string,
  sourceLocation: unknown,
  provenance: unknown,
) {
  return db
    .prepare(
      `INSERT INTO import_record
       (id, runId, sourceKey, entityType, entityId, sessionId,
        sourceLocation, provenance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entityId(runId, `record:${sourceKey}`),
      runId,
      sourceKey,
      entityType,
      entityIdValue,
      sessionId,
      json(sourceLocation),
      json(provenance),
    );
}

function setStatements(
  db: D1Database,
  runId: string,
  session: NormalizedSession,
  exercise: NormalizedExercise,
  exerciseId: string,
) {
  const statements: D1PreparedStatement[] = [];
  const targetRpe = numberIn(exercise.recommendation.targetRpe);
  const restSeconds = restSecondsIn(exercise.recommendation.rest) ?? 0;
  for (const set of exercise.sets) {
    const id = entityId(runId, set.sourceKey);
    statements.push(
      db
        .prepare(
          `INSERT INTO set_log
           (id, sessionExerciseId, kind, orderIndex, status,
            recommendedWeightGrams, recommendedRep, actualWeightGrams,
            actualRep, leftRep, rightRep, targetRpe, rpe, restSeconds,
            completedAt, skipReason, skipNote)
           VALUES (?, ?, 'work', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        )
        .bind(
          id,
          exerciseId,
          set.orderIndex,
          set.status,
          integerIn(exercise.recommendation.repTarget),
          set.weightGrams,
          set.rep,
          set.leftRep,
          set.rightRep,
          targetRpe,
          set.rpe,
          restSeconds,
          null,
        ),
      recordStatement(
        db,
        runId,
        set.sourceKey,
        "set",
        id,
        entityId(runId, session.sourceKey),
        set.source,
        set.provenance,
      ),
    );
  }
  return statements;
}

function techniqueStatements(
  db: D1Database,
  runId: string,
  session: NormalizedSession,
  exercise: NormalizedExercise,
  exerciseId: string,
) {
  const statements: D1PreparedStatement[] = [];
  for (const [index, technique] of exercise.techniques.entries()) {
    const id = entityId(runId, technique.sourceKey);
    statements.push(
      db
        .prepare(
          `INSERT INTO technique_log
           (id, sessionExerciseId, ruleSnapshot, status, additionalRep, note)
           VALUES (?, ?, ?, ?, NULL, ?)`,
        )
        .bind(
          id,
          exerciseId,
          technique.ruleSnapshot,
          technique.status,
          index === 0 ? exercise.note : null,
        ),
      recordStatement(
        db,
        runId,
        technique.sourceKey,
        "technique",
        id,
        entityId(runId, session.sourceKey),
        technique.source,
        technique.provenance,
      ),
    );
  }
  return statements;
}

async function insertSession(
  db: D1Database,
  runId: string,
  ownerId: string,
  cycleId: string,
  session: NormalizedSession,
  day: ImportDayReference,
) {
  const sessionId = entityId(runId, session.sourceKey);
  const started = startedAt(session.date);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
         VALUES (?, ?, ?, ?, ?, 'importing', ?, NULL, 0)`,
      )
      .bind(sessionId, ownerId, cycleId, day.dayId, session.week, started),
    recordStatement(
      db,
      runId,
      session.sourceKey,
      "session",
      sessionId,
      sessionId,
      session.source,
      sourceProvenance(session),
    ),
  ];
  if (session.readiness.bodyWeightGrams !== null) {
    statements.push(
      db
        .prepare(
          `INSERT INTO session_readiness
           (sessionId, bodyWeightGrams, sleep, fatigue) VALUES (?, ?, NULL, NULL)`,
        )
        .bind(sessionId, session.readiness.bodyWeightGrams),
    );
  }
  if (session.reviewNote !== null) {
    statements.push(
      db
        .prepare(
          `INSERT INTO session_review (sessionId, quickReview, note)
           VALUES (?, NULL, ?)`,
        )
        .bind(sessionId, session.reviewNote),
    );
  }
  for (const exercise of session.exercises) {
    if (!exercise.slotKey) continue;
    const reference = day.slots[exercise.slotKey];
    if (!reference) continue;
    const exerciseId = entityId(runId, exercise.sourceKey);
    statements.push(
      db
        .prepare(
          `INSERT INTO session_exercise
           (id, sessionId, slotId, exerciseId, orderIndex, status,
            exerciseSnapshot, slotSnapshot, recommendationSnapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          exerciseId,
          sessionId,
          reference.slotId,
          reference.exerciseId,
          exercise.orderIndex,
          exerciseStatus(exercise),
          reference.exerciseSnapshot,
          reference.slotSnapshot,
          json(importedRecommendation(exercise)),
        ),
      recordStatement(
        db,
        runId,
        exercise.sourceKey,
        "exercise",
        exerciseId,
        sessionId,
        exercise.source,
        exerciseProvenance(session, exercise),
      ),
      ...setStatements(db, runId, session, exercise, exerciseId),
      ...techniqueStatements(db, runId, session, exercise, exerciseId),
    );
  }
  await db.batch(statements);
}

async function recordCounts(db: D1Database, runId: string) {
  const rows = await all<RecordCount>(
    db,
    `SELECT entityType, COUNT(*) AS count
     FROM import_record WHERE runId = ? GROUP BY entityType`,
    runId,
  );
  return Object.fromEntries(rows.map((row) => [row.entityType, row.count]));
}

async function finishRun(
  db: D1Database,
  runId: string,
  ownerId: string,
  input: NormalizedImport,
  now: number,
) {
  const expected = expectedRecordCounts(input);
  const counts = await recordCounts(db, runId);
  if (
    (counts.session ?? 0) !== expected.session ||
    (counts.exercise ?? 0) !== expected.exercise ||
    (counts.set ?? 0) !== expected.set ||
    (counts.technique ?? 0) !== expected.technique
  ) {
    throw new ImportWriterError(
      "invalid-input",
      "Imported record counts do not match the source",
    );
  }
  await db.batch([
    db
      .prepare(
        `UPDATE workout_session SET status = CASE
           WHEN EXISTS (
             SELECT 1 FROM import_record ir
             JOIN set_log sl ON sl.id = ir.entityId
             WHERE ir.runId = ? AND ir.entityType = 'set'
               AND ir.sessionId = workout_session.id AND sl.status = 'missing'
           ) THEN 'partially-completed'
           ELSE 'completed' END
         WHERE ownerId = ? AND status = 'importing'
           AND id IN (
             SELECT entityId FROM import_record
             WHERE runId = ? AND entityType = 'session'
           )`,
      )
      .bind(runId, ownerId, runId),
    db
      .prepare(
        `UPDATE import_run SET status = 'completed', completedAt = ?
         WHERE id = ? AND ownerId = ? AND status IN ('processing', 'failed')`,
      )
      .bind(now, runId, ownerId),
  ]);
}

async function markFailed(db: D1Database, runId: string, ownerId: string) {
  await db
    .prepare(
      `UPDATE import_run SET status = 'failed'
       WHERE id = ? AND ownerId = ? AND status = 'processing'`,
    )
    .bind(runId, ownerId)
    .run();
}

export async function applyNormalizedImport({
  db,
  ownerId,
  input,
  references,
  acceptedWarningCodes = [],
  now = Date.now(),
}: ImportWriterOptions): Promise<ImportRegistrationResult> {
  if (input.errors.length > 0) {
    throw new ImportWriterError(
      "invalid-input",
      "The normalized import contains errors",
    );
  }
  const accepted = new Set(acceptedWarningCodes);
  const unapproved = input.warnings.find(
    (warning) => !accepted.has(warning.code),
  );
  if (unapproved) {
    throw new ImportWriterError(
      "warning-approval-required",
      `Warning approval is required for ${unapproved.code}`,
    );
  }
  validateCounts(input);
  await validateReferences(db, ownerId, input, references);
  const targetFingerprint = await referenceFingerprint(references);
  const inputFingerprint = await normalizedFingerprint(input);

  let run = await runForHash(db, ownerId, input.sourceHash);
  if (run?.status === "completed") {
    return {
      runId: run.id,
      status: "completed",
      alreadyCompleted: true,
      sessionCount: run.sessionCount,
      exerciseCount: run.exerciseCount,
      setCount: run.setCount,
      techniqueCount: run.techniqueCount,
    };
  }

  if (!run) {
    const runId = crypto.randomUUID();
    try {
      await db
        .prepare(
          `INSERT INTO import_run
            (id, ownerId, sourceHash, schemaVersion, status,
            cycleId, referenceFingerprint, normalizedFingerprint,
            sessionCount, exerciseCount, setCount, completedSetCount,
            missingSetCount, techniqueCount, warningSummary, createdAt)
           VALUES (?, ?, ?, ?, 'processing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          runId,
          ownerId,
          input.sourceHash,
          input.schemaVersion,
          references.cycleId,
          targetFingerprint,
          inputFingerprint,
          input.counts.sessions,
          input.counts.exercises,
          input.counts.sets,
          input.counts.completedSets,
          input.counts.missingSets,
          input.counts.techniques,
          json(warningSummary(input)),
          now,
        )
        .run();
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          /UNIQUE constraint failed/i.test(error.message)
        )
      ) {
        throw error;
      }
    }
    run = await runForHash(db, ownerId, input.sourceHash);
  } else if (run.status === "failed") {
    await db
      .prepare(
        `UPDATE import_run SET status = 'processing', completedAt = NULL
         WHERE id = ? AND ownerId = ? AND status = 'failed'`,
      )
      .bind(run.id, ownerId)
      .run();
    run = await runForHash(db, ownerId, input.sourceHash);
  }

  if (!run)
    throw new ImportWriterError(
      "run-processing",
      "Import run could not be created",
    );
  if (
    run.status !== "completed" &&
    (run.cycleId !== references.cycleId ||
      run.referenceFingerprint !== targetFingerprint ||
      run.normalizedFingerprint !== inputFingerprint)
  ) {
    throw new ImportWriterError(
      "invalid-reference",
      "A failed import cannot resume with different references",
    );
  }
  if (run.status === "completed") {
    return {
      runId: run.id,
      status: "completed",
      alreadyCompleted: true,
      sessionCount: run.sessionCount,
      exerciseCount: run.exerciseCount,
      setCount: run.setCount,
      techniqueCount: run.techniqueCount,
    };
  }

  try {
    for (const session of input.sessions) {
      const existing = await first<ExistingRecord>(
        db,
        `SELECT entityId FROM import_record
         WHERE runId = ? AND sourceKey = ? AND entityType = 'session'`,
        run.id,
        session.sourceKey,
      );
      if (existing) continue;
      const day = references.days[dayKey(session)];
      if (!day) {
        throw new ImportWriterError(
          "invalid-reference",
          "Session day reference disappeared",
        );
      }
      await insertSession(
        db,
        run.id,
        ownerId,
        references.cycleId,
        session,
        day,
      );
    }
    await finishRun(db, run.id, ownerId, input, now);
  } catch (error) {
    await markFailed(db, run.id, ownerId);
    throw error;
  }

  return {
    runId: run.id,
    status: "completed",
    alreadyCompleted: false,
    sessionCount: input.counts.sessions,
    exerciseCount: input.counts.exercises,
    setCount: input.counts.sets,
    techniqueCount: input.counts.techniques,
  };
}
