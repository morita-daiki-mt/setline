import { createServerFn } from "@tanstack/react-start";
import type { AnalyticsSet } from "#/domain/analytics";
import { buildAnalytics } from "#/domain/analytics";
import {
  type GetAnalyticsInput,
  getAnalyticsInputSchema,
} from "./analytics-input";
import { ownerMiddleware } from "./authorization";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const MAX_SET_ROWS = 10_000;

type AnalyticsRow = {
  id: string;
  sessionId: string;
  exerciseId: string;
  slotId: string;
  cycleId: string;
  week: number;
  dayOrderIndex: number;
  startedAt: number;
  status: string;
  sessionStatus: string;
  kind: string;
  orderIndex: number;
  weightMode: AnalyticsSet["weightMode"];
  actualWeightGrams: number | null;
  actualRep: number | null;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
  sessionPainStop: number;
};

async function runtimeDb() {
  const { getRuntimeEnv } = await import("./runtime-env");
  return getRuntimeEnv().DB;
}

async function all<T>(db: D1Database, query: string, ...params: unknown[]) {
  const result = await db
    .prepare(query)
    .bind(...params)
    .all<T>();
  return result.results;
}

function jstDayStart(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, day);
  const date = new Date(utc);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Response("Invalid analytics date", { status: 400 });
  }
  return utc - JST_OFFSET_MS;
}

function formatJstDate(timestamp: number) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(timestamp);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(value: string, days: number) {
  const date = new Date(jstDayStart(value) + JST_OFFSET_MS);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function resolvedRange(data: GetAnalyticsInput) {
  const today = formatJstDate(Date.now());
  const to = data.to ?? today;
  const from = data.from ?? shiftDate(to, -89);
  const fromMs = jstDayStart(from);
  const toMs = jstDayStart(to) + DAY_MS;
  if (toMs - fromMs > MAX_RANGE_DAYS * DAY_MS) {
    throw new Response("Analytics range must be 366 days or less", {
      status: 400,
    });
  }
  return { from, to, fromMs, toMs };
}

function cycleClause(cycleIds: readonly string[]) {
  return cycleIds.length
    ? ` AND ws.cycleId IN (${cycleIds.map(() => "?").join(", ")})`
    : "";
}

function mapAnalyticsRow(row: AnalyticsRow): AnalyticsSet {
  return {
    ...row,
    sessionPainStop: Boolean(row.sessionPainStop),
  };
}

function badRequest(message: string): never {
  throw new Response(message, { status: 400 });
}

export async function getAnalyticsForOwner(
  db: D1Database,
  ownerId: string,
  data: GetAnalyticsInput,
) {
  const range = resolvedRange(data);
  const exercises = await all<{
    id: string;
    name: string;
    weightMode: AnalyticsSet["weightMode"];
  }>(
    db,
    "SELECT id, name, weightMode FROM exercise WHERE ownerId = ? ORDER BY name, id",
    ownerId,
  );
  if (
    data.exerciseId &&
    !exercises.some((exercise) => exercise.id === data.exerciseId)
  ) {
    badRequest("Exercise is not available");
  }
  const cycles = await all<{
    id: string;
    startDate: string;
    status: string;
  }>(
    db,
    `SELECT id, startDate, status FROM cycle
     WHERE ownerId = ? ORDER BY createdAt DESC, id DESC`,
    ownerId,
  );
  if (data.cycleIds.some((id) => !cycles.some((cycle) => cycle.id === id))) {
    badRequest("Cycle is not available");
  }

  const exerciseCondition = data.exerciseId ? " AND se.exerciseId = ?" : "";
  const cycleCondition = cycleClause(data.cycleIds);
  const currentRows = await all<AnalyticsRow>(
    db,
    `SELECT sl.id, ws.id AS sessionId, se.exerciseId, se.slotId,
            ws.cycleId, ws.week, pd.orderIndex AS dayOrderIndex, ws.startedAt,
            sl.status, ws.status AS sessionStatus, sl.kind, sl.orderIndex,
            COALESCE(
              json_extract(se.exerciseSnapshot, '$.weightMode'), e.weightMode
            ) AS weightMode,
            sl.actualWeightGrams, sl.actualRep, sl.leftRep, sl.rightRep,
            sl.rpe,
            CASE WHEN ws.status = 'partially-completed' AND EXISTS (
              SELECT 1 FROM set_log pain
              JOIN session_exercise stopped ON stopped.id = pain.sessionExerciseId
              WHERE stopped.sessionId = ws.id
                AND pain.status = 'skipped' AND pain.skipReason = 'pain'
            ) THEN 1 ELSE 0 END AS sessionPainStop
     FROM set_log sl
     JOIN session_exercise se ON se.id = sl.sessionExerciseId
     JOIN workout_session ws ON ws.id = se.sessionId
     JOIN program_day pd ON pd.id = ws.dayId
     JOIN exercise e ON e.id = se.exerciseId
     WHERE ws.ownerId = ?
       AND ws.startedAt >= ? AND ws.startedAt < ?
       AND ws.status IN ('completed', 'partially-completed')
       AND sl.kind = 'work' AND sl.status = 'completed'
       ${exerciseCondition}${cycleCondition}
     ORDER BY ws.startedAt, ws.id, sl.orderIndex, sl.id
     LIMIT ?`,
    ownerId,
    range.fromMs,
    range.toMs,
    ...(data.exerciseId ? [data.exerciseId] : []),
    ...data.cycleIds,
    MAX_SET_ROWS + 1,
  );
  if (currentRows.length > MAX_SET_ROWS) {
    badRequest("Too many sets; narrow the analytics range");
  }
  const currentSets = currentRows.map(mapAnalyticsRow);

  let priorSets: AnalyticsSet[] = [];
  if (data.exerciseId) {
    const exerciseId = data.exerciseId;
    const baselineRows = await all<{
      weightMode: AnalyticsSet["weightMode"];
      actualWeightGrams: number | null;
      rep: number | null;
    }>(
      db,
      `SELECT weightMode, actualWeightGrams,
              MAX(
                CASE WHEN weightMode = 'unilateral'
                  THEN MIN(leftRep, rightRep)
                  ELSE actualRep
                END
              ) AS rep
       FROM (
         SELECT COALESCE(
                  json_extract(se.exerciseSnapshot, '$.weightMode'), e.weightMode
                ) AS weightMode,
                sl.actualWeightGrams, sl.actualRep, sl.leftRep, sl.rightRep
         FROM set_log sl
         JOIN session_exercise se ON se.id = sl.sessionExerciseId
         JOIN workout_session ws ON ws.id = se.sessionId
         JOIN exercise e ON e.id = se.exerciseId
         WHERE ws.ownerId = ? AND ws.startedAt < ?
           AND ws.status IN ('completed', 'partially-completed')
           AND sl.kind = 'work' AND sl.status = 'completed'
           AND se.exerciseId = ?
       )
       WHERE actualWeightGrams IS NOT NULL
       GROUP BY weightMode, actualWeightGrams`,
      ownerId,
      range.fromMs,
      data.exerciseId,
    );
    priorSets = baselineRows.flatMap((row) => {
      if (row.actualWeightGrams === null || row.rep === null) return [];
      const unilateral = row.weightMode === "unilateral";
      const id = [
        "prior",
        data.exerciseId,
        row.weightMode,
        row.actualWeightGrams,
      ].join(":");
      return [
        {
          id,
          sessionId: id,
          exerciseId,
          slotId: "prior",
          cycleId: "prior",
          week: 0,
          dayOrderIndex: 0,
          startedAt: range.fromMs - 1,
          status: "completed",
          sessionStatus: "completed",
          kind: "work",
          orderIndex: 0,
          weightMode: row.weightMode,
          actualWeightGrams: row.actualWeightGrams,
          actualRep: unilateral ? null : row.rep,
          leftRep: unilateral ? row.rep : null,
          rightRep: unilateral ? row.rep : null,
          rpe: null,
          sessionPainStop: false,
        },
      ];
    });

    if (data.cycleIds.length) {
      const unselectedRows = await all<AnalyticsRow>(
        db,
        `SELECT sl.id, ws.id AS sessionId, se.exerciseId, se.slotId,
                ws.cycleId, ws.week, pd.orderIndex AS dayOrderIndex, ws.startedAt,
                sl.status, ws.status AS sessionStatus, sl.kind, sl.orderIndex,
                COALESCE(
                  json_extract(se.exerciseSnapshot, '$.weightMode'), e.weightMode
                ) AS weightMode,
                sl.actualWeightGrams, sl.actualRep, sl.leftRep, sl.rightRep,
                sl.rpe,
                CASE WHEN ws.status = 'partially-completed' AND EXISTS (
                  SELECT 1 FROM set_log pain
                  JOIN session_exercise stopped ON stopped.id = pain.sessionExerciseId
                  WHERE stopped.sessionId = ws.id
                    AND pain.status = 'skipped' AND pain.skipReason = 'pain'
                ) THEN 1 ELSE 0 END AS sessionPainStop
         FROM set_log sl
         JOIN session_exercise se ON se.id = sl.sessionExerciseId
         JOIN workout_session ws ON ws.id = se.sessionId
         JOIN program_day pd ON pd.id = ws.dayId
         JOIN exercise e ON e.id = se.exerciseId
         WHERE ws.ownerId = ?
           AND ws.startedAt >= ? AND ws.startedAt < ?
           AND ws.status IN ('completed', 'partially-completed')
           AND sl.kind = 'work' AND sl.status = 'completed'
           AND se.exerciseId = ?
           AND ws.cycleId NOT IN (${data.cycleIds.map(() => "?").join(", ")})
         ORDER BY ws.startedAt, ws.id, sl.orderIndex, sl.id
         LIMIT ?`,
        ownerId,
        range.fromMs,
        range.toMs,
        data.exerciseId,
        ...data.cycleIds,
        MAX_SET_ROWS + 1,
      );
      if (unselectedRows.length > MAX_SET_ROWS) {
        badRequest("Too many sets; narrow the analytics range");
      }
      priorSets.push(...unselectedRows.map(mapAnalyticsRow));
    }
  }

  const bodyWeightRows = await all<{
    id: string;
    sessionId: string;
    startedAt: number;
    bodyWeightGrams: number | null;
  }>(
    db,
    `SELECT ws.id, ws.id AS sessionId, ws.startedAt, sr.bodyWeightGrams
     FROM workout_session ws
     JOIN session_readiness sr ON sr.sessionId = ws.id
     WHERE ws.ownerId = ? AND ws.startedAt >= ? AND ws.startedAt < ?
       AND ws.status IN ('completed', 'partially-completed')
       AND sr.bodyWeightGrams IS NOT NULL${cycleCondition}
     ORDER BY ws.startedAt, ws.id`,
    ownerId,
    range.fromMs,
    range.toMs,
    ...data.cycleIds,
  );

  const charts = buildAnalytics(currentSets, priorSets, bodyWeightRows);
  const recordedExerciseIds = data.exerciseId
    ? (
        await all<{ exerciseId: string }>(
          db,
          `SELECT DISTINCT se.exerciseId
           FROM set_log sl
           JOIN session_exercise se ON se.id = sl.sessionExerciseId
           JOIN workout_session ws ON ws.id = se.sessionId
           WHERE ws.ownerId = ?
             AND ws.startedAt >= ? AND ws.startedAt < ?
             AND ws.status IN ('completed', 'partially-completed')
             AND sl.kind = 'work' AND sl.status = 'completed'
             AND sl.actualWeightGrams IS NOT NULL
             AND (sl.actualRep IS NOT NULL OR
                  (sl.leftRep IS NOT NULL AND sl.rightRep IS NOT NULL))
             ${cycleCondition}`,
          ownerId,
          range.fromMs,
          range.toMs,
          ...data.cycleIds,
        )
      ).map((row) => row.exerciseId)
    : [...new Set(charts.weightRep.map((point) => point.exerciseId))];

  return {
    from: range.from,
    to: range.to,
    selectedExerciseId: data.exerciseId ?? null,
    selectedCycleIds: data.cycleIds,
    exercises,
    recordedExerciseIds,
    cycles,
    charts,
    rules: {
      e1rm: "e1RM = 重量 × (1 + REP / 30)、REP 1〜10。対象外の重量形式は表示しない。",
      repPr:
        "同じ種目、重量形式、重量で、それ以前の最大REPを超えた記録をPRとする。",
      unilateral:
        "左右種目の比較REPは少ない側を使い、左右の実績は個別に保持する。",
    },
  };
}

export const getAnalytics = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(getAnalyticsInputSchema)
  .handler(async ({ data, context }) =>
    getAnalyticsForOwner(await runtimeDb(), context.ownerId, data),
  );
