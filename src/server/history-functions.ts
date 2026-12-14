import { createServerFn } from "@tanstack/react-start";
import { ownerMiddleware } from "./authorization";
import {
  type GetHistoryInput,
  getHistoryDetailInputSchema,
  getHistoryInputSchema,
  type UpdateHistoryStatusInput,
  updateHistoryInputSchema,
  updateHistoryStatusInputSchema,
} from "./history-input";
import {
  loadWorkout,
  updateHistoryForOwner,
  updateWorkoutForOwner,
} from "./workout-functions";

type HistoryStatus =
  | "in-progress"
  | "paused"
  | "completed"
  | "partially-completed"
  | "cancelled";

type HistoryRow = {
  id: string;
  revision: number;
  startedAt: number;
  endedAt: number | null;
  status: HistoryStatus;
  cycleId: string;
  week: number;
  dayName: string;
  exerciseNames: string | null;
  completedSetCount: number;
  skipCount: number;
  bodyWeightGrams: number | null;
  noteExcerpt: string | null;
};

async function runtimeDb() {
  const { getRuntimeEnv } = await import("./runtime-env");
  return getRuntimeEnv().DB;
}

function notFound(message: string): never {
  throw new Response(message, { status: 404 });
}

async function all<T>(db: D1Database, query: string, ...params: unknown[]) {
  const result = await db
    .prepare(query)
    .bind(...params)
    .all<T>();
  return result.results;
}

async function first<T>(db: D1Database, query: string, ...params: unknown[]) {
  return db
    .prepare(query)
    .bind(...params)
    .first<T>();
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function jstDayStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, day);
  const date = new Date(utc);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Response("Invalid history date", { status: 400 });
  }
  return utc - JST_OFFSET_MS;
}

export async function getHistoryForOwner(
  db: D1Database,
  ownerId: string,
  data: GetHistoryInput,
) {
  const conditions = [
    "ws.ownerId = ?",
    data.includeCancelled
      ? "ws.status IN ('completed', 'partially-completed', 'cancelled')"
      : "ws.status IN ('completed', 'partially-completed')",
  ];
  const params: unknown[] = [ownerId];

  if (data.from) {
    conditions.push("ws.startedAt >= ?");
    params.push(jstDayStart(data.from));
  }
  if (data.to) {
    conditions.push("ws.startedAt < ?");
    params.push(jstDayStart(data.to) + DAY_MS);
  }
  if (data.cycleId) {
    conditions.push("ws.cycleId = ?");
    params.push(data.cycleId);
  }
  if (data.exerciseId) {
    conditions.push(
      `EXISTS (
        SELECT 1 FROM session_exercise filter_se
        WHERE filter_se.sessionId = ws.id
          AND filter_se.exerciseId = ?
      )`,
    );
    params.push(data.exerciseId);
  }
  if (data.cursor) {
    conditions.push("(ws.startedAt < ? OR (ws.startedAt = ? AND ws.id < ?))");
    params.push(data.cursor.startedAt, data.cursor.startedAt, data.cursor.id);
  }

  const rows = await all<HistoryRow>(
    db,
    `WITH page AS (
       SELECT ws.* FROM workout_session ws
       WHERE ${conditions.join(" AND ")}
       ORDER BY ws.startedAt DESC, ws.id DESC
       LIMIT ?
     )
     SELECT ws.id, ws.revision, ws.startedAt, ws.endedAt, ws.status,
            ws.cycleId, ws.week, pd.name AS dayName,
            (SELECT group_concat(COALESCE(json_extract(se.exerciseSnapshot, '$.name'), e.name), ' / ' ORDER BY se.orderIndex)
             FROM session_exercise se
             JOIN exercise e ON e.id = se.exerciseId AND e.ownerId = ws.ownerId
             WHERE se.sessionId = ws.id) AS exerciseNames,
            COALESCE(set_counts.completedSetCount, 0) AS completedSetCount,
            COALESCE(set_counts.skipCount, 0) AS skipCount,
            sr.bodyWeightGrams, substr(rv.note, 1, 100) AS noteExcerpt
     FROM page ws
     JOIN program_day pd ON pd.id = ws.dayId
     LEFT JOIN session_readiness sr ON sr.sessionId = ws.id
     LEFT JOIN session_review rv ON rv.sessionId = ws.id
     LEFT JOIN (
       SELECT se.sessionId,
              SUM(CASE WHEN sl.status = 'completed' THEN 1 ELSE 0 END)
                AS completedSetCount,
              SUM(CASE WHEN sl.status = 'skipped' THEN 1 ELSE 0 END)
                AS skipCount
       FROM session_exercise se
       JOIN set_log sl ON sl.sessionExerciseId = se.id
       WHERE se.sessionId IN (SELECT id FROM page)
       GROUP BY se.sessionId
     ) set_counts ON set_counts.sessionId = ws.id
     ORDER BY ws.startedAt DESC, ws.id DESC`,
    ...params,
    data.limit + 1,
  );

  const exercises = data.cursor
    ? []
    : await all<{ id: string; name: string }>(
        db,
        `SELECT DISTINCT e.id, e.name FROM exercise e
     JOIN session_exercise se ON se.exerciseId = e.id
     JOIN workout_session ws ON ws.id = se.sessionId
     WHERE e.ownerId = ? AND ws.ownerId = ?
       AND ws.status IN ('completed','partially-completed','cancelled')
     ORDER BY e.name, e.id`,
        ownerId,
        ownerId,
      );
  const cycles = data.cursor
    ? []
    : await all<{ id: string; startDate: string; name: string }>(
        db,
        `SELECT c.id, c.startDate, p.name FROM cycle c
     JOIN program p ON p.id = c.programId
     WHERE c.ownerId = ? AND p.ownerId = ?
     ORDER BY c.createdAt DESC, c.id DESC`,
        ownerId,
        ownerId,
      );
  const items = rows.slice(0, data.limit);
  const last = items.at(-1);
  return {
    items,
    exercises,
    cycles,
    nextCursor:
      rows.length > data.limit && last
        ? { startedAt: last.startedAt, id: last.id }
        : null,
  };
}

export async function getHistoryDetailForOwner(
  db: D1Database,
  ownerId: string,
  sessionId: string,
) {
  const workout = await loadWorkout(db, ownerId, sessionId);
  if (
    workout.status !== "completed" &&
    workout.status !== "partially-completed" &&
    workout.status !== "cancelled"
  ) {
    notFound("History session not found");
  }
  const [readiness, tombstone] = await Promise.all([
    first<{
      bodyWeightGrams: number | null;
      sleep: number | null;
      sleepHours: number | null;
      fatigue: number | null;
    }>(
      db,
      "SELECT bodyWeightGrams, sleep, sleepHours, fatigue FROM session_readiness WHERE sessionId = ?",
      sessionId,
    ),
    first<{
      sessionId: string;
      previousStatus: string;
      cancelledAt: number;
      cancelReason: string;
      restoredAt: number | null;
    }>(
      db,
      "SELECT sessionId, previousStatus, cancelledAt, cancelReason, restoredAt FROM tombstone WHERE sessionId = ?",
      sessionId,
    ),
  ]);
  return { ...workout, readiness, tombstone };
}

export const getHistory = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(getHistoryInputSchema)
  .handler(async ({ data, context }) =>
    getHistoryForOwner(await runtimeDb(), context.ownerId, data),
  );

export const getHistoryDetail = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(getHistoryDetailInputSchema)
  .handler(async ({ data, context }) =>
    getHistoryDetailForOwner(
      await runtimeDb(),
      context.ownerId,
      data.sessionId,
    ),
  );

export const updateHistory = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(updateHistoryInputSchema)
  .handler(async ({ data, context }) =>
    updateHistoryForOwner(await runtimeDb(), context.ownerId, data),
  );

export const updateHistoryStatus = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(updateHistoryStatusInputSchema)
  .handler(async ({ data, context }) => {
    const statusData: UpdateHistoryStatusInput = data;
    return updateWorkoutForOwner(await runtimeDb(), context.ownerId, {
      sessionId: statusData.sessionId,
      expectedRevision: statusData.expectedRevision,
      action: statusData.action,
      note: statusData.note,
      reason: null,
      quickReview: null,
      restDeltaSeconds: undefined,
    });
  });
