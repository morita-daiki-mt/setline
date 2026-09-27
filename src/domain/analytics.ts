import type { WeightMode } from "./cycles";

export type AnalyticsSet = {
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
  weightMode: WeightMode;
  actualWeightGrams: number | null;
  actualRep: number | null;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
  sessionPainStop?: boolean | number | null;
};

export type AnalyticsPoint = {
  id: string;
  sessionId: string;
  exerciseId: string;
  slotId: string;
  startedAt: number;
  cycleId: string;
  week: number;
  dayOrderIndex: number;
  weightMode: WeightMode;
  weightKg: number;
  rep: number;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
  pain: boolean;
};

export type E1rmPoint = AnalyticsPoint & { e1rmKg: number };
export type RepPrPoint = AnalyticsPoint & {
  isPr: boolean;
  isBaseline: boolean;
};
export type SameRpePoint = AnalyticsPoint & { rpe: number };
export type OverlayPoint = AnalyticsPoint & { x: string };
type OverlaySeriesPoint = Pick<
  OverlayPoint,
  "id" | "cycleId" | "slotId" | "x" | "startedAt"
>;
export type BodyWeightPoint = {
  id: string;
  sessionId: string;
  startedAt: number;
  weightKg: number;
};

function numberOrNull(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function compareChronological(left: AnalyticsSet, right: AnalyticsSet) {
  return (
    left.startedAt - right.startedAt ||
    left.sessionId.localeCompare(right.sessionId) ||
    left.orderIndex - right.orderIndex ||
    left.id.localeCompare(right.id)
  );
}

function compareRepresentative(left: AnalyticsSet, right: AnalyticsSet) {
  const leftWeight = numberOrNull(left.actualWeightGrams) ?? -1;
  const rightWeight = numberOrNull(right.actualWeightGrams) ?? -1;
  const leftRep = comparableRep(left) ?? -1;
  const rightRep = comparableRep(right) ?? -1;
  return (
    rightWeight - leftWeight ||
    rightRep - leftRep ||
    (numberOrNull(left.rpe) ?? Number.POSITIVE_INFINITY) -
      (numberOrNull(right.rpe) ?? Number.POSITIVE_INFINITY) ||
    left.orderIndex - right.orderIndex ||
    left.id.localeCompare(right.id)
  );
}

function comparableRep(set: AnalyticsSet) {
  if (set.weightMode === "unilateral") {
    const left = numberOrNull(set.leftRep);
    const right = numberOrNull(set.rightRep);
    return left === null || right === null ? null : Math.min(left, right);
  }
  return numberOrNull(set.actualRep);
}

function isNormalWorkSet(set: AnalyticsSet) {
  return (
    set.kind === "work" &&
    set.status === "completed" &&
    (set.sessionStatus === "completed" ||
      set.sessionStatus === "partially-completed")
  );
}

function toPoint(set: AnalyticsSet): AnalyticsPoint | null {
  const weight = numberOrNull(set.actualWeightGrams);
  const rep = comparableRep(set);
  if (weight === null || rep === null) return null;
  return {
    id: set.id,
    sessionId: set.sessionId,
    exerciseId: set.exerciseId,
    slotId: set.slotId,
    startedAt: set.startedAt,
    cycleId: set.cycleId,
    week: set.week,
    dayOrderIndex: set.dayOrderIndex,
    weightMode: set.weightMode,
    weightKg: weight / 1000,
    rep,
    leftRep: numberOrNull(set.leftRep),
    rightRep: numberOrNull(set.rightRep),
    rpe: numberOrNull(set.rpe),
    pain: Boolean(set.sessionPainStop),
  };
}

export function e1rmKg(weightKg: number, rep: number) {
  if (
    !Number.isFinite(weightKg) ||
    !Number.isFinite(rep) ||
    rep < 1 ||
    rep > 10
  ) {
    return null;
  }
  return rep === 1 ? weightKg : weightKg * (1 + rep / 30);
}

export function analyticsSets(sets: readonly AnalyticsSet[]) {
  return sets.filter(isNormalWorkSet).slice().sort(compareChronological);
}

function representativePoints(sets: readonly AnalyticsSet[]) {
  const bySession = new Map<string, AnalyticsSet>();
  for (const set of sets) {
    const key = `${set.sessionId}:${set.exerciseId}`;
    const current = bySession.get(key);
    if (!current || compareRepresentative(set, current) < 0) {
      bySession.set(key, set);
    }
  }
  return [...bySession.values()]
    .sort(compareChronological)
    .map(toPoint)
    .filter((point): point is AnalyticsPoint => point !== null);
}

export function weightRepPoints(sets: readonly AnalyticsSet[]) {
  return representativePoints(analyticsSets(sets));
}

export function e1rmPoints(sets: readonly AnalyticsSet[]) {
  return weightRepPoints(sets).flatMap((point) => {
    if (
      point.weightMode !== "external" &&
      point.weightMode !== "barbell-total"
    ) {
      return [];
    }
    const e1rm = e1rmKg(point.weightKg, point.rep);
    return e1rm === null ? [] : [{ ...point, e1rmKg: e1rm }];
  });
}

export function repPrPoints(
  currentSets: readonly AnalyticsSet[],
  priorSets: readonly AnalyticsSet[] = [],
) {
  const current = analyticsSets(currentSets);
  const all = [...analyticsSets(priorSets), ...current].sort(
    compareChronological,
  );
  const maximum = new Map<string, number>();
  const currentIds = new Set(current.map((set) => set.id));
  const points: RepPrPoint[] = [];
  for (const set of all) {
    const point = toPoint(set);
    if (!point) continue;
    const key = `${set.exerciseId}:${set.weightMode}:${set.actualWeightGrams}`;
    const previous = maximum.get(key);
    const isBaseline = previous === undefined;
    const isPr = !isBaseline && point.rep > previous;
    maximum.set(key, Math.max(previous ?? point.rep, point.rep));
    if (currentIds.has(set.id)) points.push({ ...point, isPr, isBaseline });
  }
  return points;
}

export function sameRpePoints(sets: readonly AnalyticsSet[]) {
  return analyticsSets(sets).flatMap((set) => {
    const point = toPoint(set);
    return point && point.rpe !== null ? [{ ...point, rpe: point.rpe }] : [];
  }) as SameRpePoint[];
}

export function cycleOverlayPoints(sets: readonly AnalyticsSet[]) {
  const filtered = analyticsSets(sets);
  const byPosition = new Map<string, AnalyticsSet>();
  for (const set of filtered) {
    const key = `${set.exerciseId}:${set.slotId}:${set.cycleId}:${set.week}:${set.dayOrderIndex}`;
    const current = byPosition.get(key);
    if (!current || compareRepresentative(set, current) < 0) {
      byPosition.set(key, set);
    }
  }
  return [...byPosition.values()]
    .sort(
      (left, right) =>
        left.cycleId.localeCompare(right.cycleId) ||
        left.week - right.week ||
        left.dayOrderIndex - right.dayOrderIndex,
    )
    .flatMap((set) => {
      const point = toPoint(set);
      return point
        ? [{ ...point, x: `W${set.week} D${set.dayOrderIndex + 1}` }]
        : [];
    });
}

export function overlaySeriesSegments<T extends OverlaySeriesPoint>(
  points: readonly T[],
  xValues: readonly string[],
) {
  const slotDays = new Map<string, Set<number>>();
  for (const point of points) {
    const match = point.x.match(/^W\d+ D(\d+)$/);
    if (!match) continue;
    const days = slotDays.get(point.slotId) ?? new Set<number>();
    days.add(Number(match[1]));
    slotDays.set(point.slotId, days);
  }
  const series = [
    ...new Map(
      points.map((point) => [
        [point.cycleId, point.slotId].join(":"),
        { cycleId: point.cycleId, slotId: point.slotId },
      ]),
    ).values(),
  ];

  return series.flatMap(({ cycleId, slotId }, seriesIndex) => {
    const expectedXValues = xValues.filter((value) => {
      const match = value.match(/^W\d+ D(\d+)$/);
      return match !== null && slotDays.get(slotId)?.has(Number(match[1]));
    });
    const seriesPoints = points
      .filter((point) => point.cycleId === cycleId && point.slotId === slotId)
      .slice()
      .sort(
        (left, right) =>
          expectedXValues.indexOf(left.x) - expectedXValues.indexOf(right.x) ||
          left.startedAt - right.startedAt ||
          left.id.localeCompare(right.id),
      );
    const segments: T[][] = [];
    let segment: T[] = [];
    let previousIndex = -2;
    for (const point of seriesPoints) {
      const pointIndex = expectedXValues.indexOf(point.x);
      if (segment.length && pointIndex !== previousIndex + 1) {
        segments.push(segment);
        segment = [];
      }
      segment.push(point);
      previousIndex = pointIndex;
    }
    if (segment.length) segments.push(segment);
    return segments.map((segmentPoints, segmentIndex) => ({
      cycleId,
      slotId,
      seriesIndex,
      segmentIndex,
      points: segmentPoints,
    }));
  });
}

export function bodyWeightPoints(
  records: readonly {
    id: string;
    sessionId: string;
    startedAt: number;
    bodyWeightGrams: number | null;
  }[],
) {
  return records
    .filter((record) => record.bodyWeightGrams !== null)
    .slice()
    .sort(
      (left, right) =>
        left.startedAt - right.startedAt || left.id.localeCompare(right.id),
    )
    .map((record) => ({
      id: record.id,
      sessionId: record.sessionId,
      startedAt: record.startedAt,
      weightKg: (record.bodyWeightGrams ?? 0) / 1000,
    }));
}

export function buildAnalytics(
  sets: readonly AnalyticsSet[],
  priorSets: readonly AnalyticsSet[] = [],
  bodyWeights: Parameters<typeof bodyWeightPoints>[0] = [],
) {
  return {
    weightRep: weightRepPoints(sets),
    e1rm: e1rmPoints(sets),
    repPr: repPrPoints(sets, priorSets),
    sameRpe: sameRpePoints(sets),
    overlay: cycleOverlayPoints(sets),
    bodyWeight: bodyWeightPoints(bodyWeights),
  };
}
