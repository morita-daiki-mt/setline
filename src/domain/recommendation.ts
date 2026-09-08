import type { WeightMode } from "./cycles";

export type RecommendationReasonCode =
  | "no-comparable-history"
  | "no-rpe-qualified-set"
  | "increase-after-top-reps"
  | "increase-blocked-after-failures"
  | "weight-limit-reached"
  | "maintain-set-reps"
  | "decrease-after-two-failed-sessions"
  | "cycle-proposal-from-history"
  | "cycle-target-carryover";

export type RecommendationParams = Readonly<Record<string, number | undefined>>;

export type HistoricalSet = {
  id: string;
  sessionId?: string | null;
  ownerId?: string | null;
  exerciseId?: string | null;
  slotId?: string | null;
  sessionStatus?: string | null;
  sessionRevision?: number | null;
  status?: string | null;
  kind?: string | null;
  orderIndex?: number | null;
  actualWeightGrams?: number | null;
  actualRep?: number | null;
  weightGrams?: number | null;
  rep?: number | null;
  leftRep?: number | null;
  rightRep?: number | null;
  rpe?: number | null;
  completedAt?: number | null;
  sessionStartedAt?: number | null;
  sessionEndedAt?: number | null;
  excludeFromProgression?: boolean | number | null;
  sessionPainStop?: boolean | number | null;
  sessionTerminal?: boolean | number | null;
};

export type RecommendationInput = {
  ownerId?: string;
  exerciseId?: string;
  slotId?: string;
  weightGrams: number;
  currentRep?: number;
  repMin: number;
  repMax: number;
  targetRpe: number | null;
  restSeconds?: number | null;
  minIncrementGrams: number;
  weightMode?: WeightMode;
  history: readonly HistoricalSet[];
};

export type RecommendationPrevious = {
  setId: string;
  weightGrams: number;
  rep: number;
  leftRep: number | null;
  rightRep: number | null;
  rpe: number | null;
};

export type WarmupRecommendation = {
  weightGrams: number;
  rep: number;
};

export type Recommendation = {
  weightGrams: number;
  rep: number;
  reps: number[];
  leftReps: number[] | null;
  rightReps: number[] | null;
  targetRpe: number | null;
  restSeconds: number | null;
  reasonCode: RecommendationReasonCode;
  params: RecommendationParams;
  usedSetIds: string[];
  previous: RecommendationPrevious | null;
  warmup: WarmupRecommendation[];
  source?: string;
};

export type RecommendationSnapshot = Pick<
  Recommendation,
  "weightGrams" | "rep" | "targetRpe"
> &
  Partial<Omit<Recommendation, "weightGrams" | "rep" | "targetRpe">>;

type SessionGroup = {
  sessionId: string;
  sets: HistoricalSet[];
  order: number;
  terminal?: boolean;
};

export const MAX_RECOMMENDATION_WEIGHT_GRAMS = 1_000_000;

function numberOrNull(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function actualWeight(set: HistoricalSet) {
  return numberOrNull(
    set.actualWeightGrams === null
      ? null
      : (set.actualWeightGrams ?? set.weightGrams),
  );
}

function actualRep(set: HistoricalSet) {
  return numberOrNull(
    set.actualRep === null ? null : (set.actualRep ?? set.rep),
  );
}

function unilateralRep(set: HistoricalSet) {
  const left = numberOrNull(set.leftRep);
  const right = numberOrNull(set.rightRep);
  if (left === null || right === null) return null;
  return Math.min(left, right);
}

function effectiveRep(set: HistoricalSet, weightMode?: WeightMode) {
  return weightMode === "unilateral" ||
    numberOrNull(set.leftRep) !== null ||
    numberOrNull(set.rightRep) !== null
    ? unilateralRep(set)
    : actualRep(set);
}

function sessionOrder(set: HistoricalSet) {
  return set.sessionEndedAt ?? set.sessionStartedAt ?? set.completedAt ?? 0;
}

function isExcluded(set: HistoricalSet) {
  return (
    set.kind === "warmup" ||
    set.kind === "technique" ||
    set.status === "skipped" ||
    set.status === "pending" ||
    set.status === "missing" ||
    set.status === "cancelled" ||
    set.sessionStatus === "cancelled" ||
    set.sessionStatus === "in-progress" ||
    set.sessionStatus === "paused" ||
    (set.status !== null &&
      set.status !== undefined &&
      set.status !== "completed") ||
    (set.sessionStatus !== null &&
      set.sessionStatus !== undefined &&
      set.sessionStatus !== "completed" &&
      set.sessionStatus !== "partially-completed") ||
    Boolean(set.excludeFromProgression) ||
    Boolean(set.sessionPainStop) ||
    Boolean(set.sessionTerminal)
  );
}

/** Return only completed, normal work sets in the requested slot and exercise. */
export function filterComparableSets(
  sets: readonly HistoricalSet[],
  criteria: Pick<
    RecommendationInput,
    "ownerId" | "exerciseId" | "slotId" | "weightMode"
  > = {},
) {
  return sets
    .filter((set) => {
      if (isExcluded(set)) return false;
      if (set.kind !== "work") return false;
      if (criteria.ownerId && set.ownerId !== criteria.ownerId) return false;
      if (criteria.exerciseId && set.exerciseId !== criteria.exerciseId) {
        return false;
      }
      if (criteria.slotId && set.slotId !== criteria.slotId) return false;
      return (
        actualWeight(set) !== null &&
        effectiveRep(set, criteria.weightMode) !== null
      );
    })
    .slice()
    .sort((left, right) => {
      const order = sessionOrder(right) - sessionOrder(left);
      if (order !== 0) return order;
      const session = String(right.sessionId ?? "").localeCompare(
        String(left.sessionId ?? ""),
      );
      if (session !== 0) return session;
      const index = (right.orderIndex ?? 0) - (left.orderIndex ?? 0);
      return index || right.id.localeCompare(left.id);
    });
}

/** Select a single set by weight, REP, then lower RPE. */
export function selectBestSet(
  sets: readonly HistoricalSet[],
  targetRpe: number | null,
  weightMode?: WeightMode,
) {
  const qualified = sets.filter((set) => {
    if (isExcluded(set) || set.kind !== "work") return false;
    const rpe = numberOrNull(set.rpe);
    return (
      actualWeight(set) !== null &&
      effectiveRep(set, weightMode) !== null &&
      (targetRpe === null || (rpe !== null && rpe <= targetRpe))
    );
  });
  return (
    qualified.slice().sort((left, right) => {
      const weight = (actualWeight(right) ?? 0) - (actualWeight(left) ?? 0);
      if (weight !== 0) return weight;
      const rep =
        (effectiveRep(right, weightMode) ?? 0) -
        (effectiveRep(left, weightMode) ?? 0);
      if (rep !== 0) return rep;
      const rpe =
        (numberOrNull(left.rpe) ?? Number.POSITIVE_INFINITY) -
        (numberOrNull(right.rpe) ?? Number.POSITIVE_INFINITY);
      return rpe || right.id.localeCompare(left.id);
    })[0] ?? null
  );
}

function groupedSessions(
  sets: readonly HistoricalSet[],
  criteria: Pick<
    RecommendationInput,
    "ownerId" | "exerciseId" | "slotId" | "weightMode"
  >,
) {
  const groups = new Map<string, SessionGroup>();
  for (const set of sets) {
    if (set.kind !== "work") continue;
    if (set.sessionStatus === "cancelled") continue;
    if (criteria.ownerId && set.ownerId !== criteria.ownerId) continue;
    if (criteria.exerciseId && set.exerciseId !== criteria.exerciseId) {
      continue;
    }
    if (criteria.slotId && set.slotId !== criteria.slotId) continue;
    const sessionId = set.sessionId ?? "__single-session__";
    const group = groups.get(sessionId);
    if (group) {
      group.sets.push(set);
      group.order = Math.max(group.order, sessionOrder(set));
    } else {
      groups.set(sessionId, {
        sessionId,
        sets: [set],
        order: sessionOrder(set),
      });
    }
  }
  return [...groups.values()]
    .map((group) => {
      const comparable = filterComparableSets(group.sets, criteria);
      return {
        ...group,
        sets: comparable,
        terminal:
          comparable.length === 0 ||
          group.sets.some(
            (set) =>
              Boolean(set.sessionPainStop) || Boolean(set.sessionTerminal),
          ),
      };
    })
    .sort(
      (left, right) =>
        right.order - left.order ||
        right.sessionId.localeCompare(left.sessionId),
    );
}

function uniqueSetIds(...groups: ReadonlyArray<HistoricalSet>[]) {
  return [...new Set(groups.flatMap((group) => group.map((set) => set.id)))];
}

export function roundWeightToIncrement(
  weightGrams: number,
  minIncrementGrams: number,
) {
  if (!Number.isFinite(weightGrams) || weightGrams <= 0) return 0;
  if (!Number.isSafeInteger(minIncrementGrams) || minIncrementGrams <= 0) {
    return Math.min(
      MAX_RECOMMENDATION_WEIGHT_GRAMS,
      Math.max(0, Math.round(weightGrams)),
    );
  }
  const maxWeightGrams =
    Math.floor(MAX_RECOMMENDATION_WEIGHT_GRAMS / minIncrementGrams) *
    minIncrementGrams;
  return Math.max(
    0,
    Math.min(
      maxWeightGrams,
      Math.round(
        Math.min(weightGrams, MAX_RECOMMENDATION_WEIGHT_GRAMS) /
          minIncrementGrams,
      ) * minIncrementGrams,
    ),
  );
}

function clampRep(rep: number, repMin: number, repMax: number) {
  return Math.min(
    repMax,
    Math.max(repMin, Number.isFinite(rep) ? Math.trunc(rep) : repMin),
  );
}

function sessionFailed(
  sets: readonly HistoricalSet[],
  repMin: number,
  weightMode?: WeightMode,
) {
  const normal = sets.filter((set) => effectiveRep(set, weightMode) !== null);
  if (normal.length === 0) return false;
  const below = normal.filter(
    (set) => (effectiveRep(set, weightMode) ?? repMin) < repMin,
  ).length;
  return below > normal.length / 2;
}

function sessionSuccessful(
  sets: readonly HistoricalSet[],
  repMin: number,
  weightMode?: WeightMode,
) {
  const normal = sets.filter((set) => effectiveRep(set, weightMode) !== null);
  if (normal.length === 0) return false;
  const reached = normal.filter(
    (set) => (effectiveRep(set, weightMode) ?? 0) >= repMin,
  ).length;
  return reached > normal.length / 2;
}

function hasTwoRecentFailures(
  sessions: readonly SessionGroup[],
  repMin: number,
  weightMode?: WeightMode,
) {
  const [latest, previous] = sessions;
  return Boolean(
    latest &&
      previous &&
      !latest.terminal &&
      !previous.terminal &&
      latest.sets.length > 0 &&
      previous.sets.length > 0 &&
      sessionFailed(latest.sets, repMin, weightMode) &&
      sessionFailed(previous.sets, repMin, weightMode),
  );
}

function latestSuccessfulSet(
  sets: readonly HistoricalSet[],
  repMin: number,
  weightMode?: WeightMode,
) {
  return (
    sets
      .filter((set) => (effectiveRep(set, weightMode) ?? 0) >= repMin)
      .slice()
      .sort(
        (left, right) =>
          (right.completedAt ?? 0) - (left.completedAt ?? 0) ||
          (right.orderIndex ?? 0) - (left.orderIndex ?? 0) ||
          right.id.localeCompare(left.id),
      )[0] ?? null
  );
}

function repsForSession(
  sets: readonly HistoricalSet[],
  setCount: number,
  repMin: number,
  repMax: number,
  weightMode?: WeightMode,
) {
  const reps = Array.from({ length: setCount }, () => repMin);
  const leftReps =
    weightMode === "unilateral"
      ? Array.from({ length: setCount }, () => repMin)
      : null;
  const rightReps =
    weightMode === "unilateral"
      ? Array.from({ length: setCount }, () => repMin)
      : null;
  for (const set of sets) {
    const index = set.orderIndex ?? 0;
    if (index < 0 || index >= setCount) continue;
    const rep = effectiveRep(set, weightMode);
    if (rep !== null) reps[index] = clampRep(rep + 1, repMin, repMax);
    if (leftReps && rightReps) {
      leftReps[index] = clampRep(
        (numberOrNull(set.leftRep) ?? repMin) + 1,
        repMin,
        repMax,
      );
      rightReps[index] = clampRep(
        (numberOrNull(set.rightRep) ?? repMin) + 1,
        repMin,
        repMax,
      );
    }
  }
  return { reps, leftReps, rightReps };
}

export function generateWarmupSets({
  workingWeightGrams,
  minIncrementGrams,
  repMin,
  isPrimary,
}: {
  workingWeightGrams: number;
  minIncrementGrams: number;
  repMin: number;
  isPrimary: boolean;
}) {
  if (
    !Number.isFinite(workingWeightGrams) ||
    workingWeightGrams <= 0 ||
    !Number.isFinite(minIncrementGrams) ||
    minIncrementGrams <= 0
  ) {
    return [];
  }
  const stages = isPrimary
    ? [
        { ratio: 0.4, rep: 5 },
        { ratio: 0.6, rep: 3 },
        { ratio: 0.8, rep: 1 },
      ]
    : [{ ratio: 0.6, rep: 5 }];
  const result: WarmupRecommendation[] = [];
  for (const stage of stages) {
    const weightGrams = Math.min(
      workingWeightGrams,
      roundWeightToIncrement(
        workingWeightGrams * stage.ratio,
        minIncrementGrams,
      ),
    );
    if (
      weightGrams <= 0 ||
      result.some((warmup) => warmup.weightGrams === weightGrams)
    ) {
      continue;
    }
    result.push({
      weightGrams,
      rep: Math.max(1, Math.min(repMin, stage.rep)),
    });
  }
  return result;
}

function previousFromSet(set: HistoricalSet, weightMode?: WeightMode) {
  return {
    setId: set.id,
    weightGrams: actualWeight(set) ?? 0,
    rep: effectiveRep(set, weightMode) ?? 0,
    leftRep: numberOrNull(set.leftRep),
    rightRep: numberOrNull(set.rightRep),
    rpe: numberOrNull(set.rpe),
  } satisfies RecommendationPrevious;
}

export function recommendSet({
  weightGrams,
  repMin,
  repMax,
  targetRpe,
  minIncrementGrams,
  weightMode,
  history,
  ownerId,
  exerciseId,
  slotId,
  setCount = 1,
  isPrimary = false,
  currentRep = repMin,
  restSeconds = null,
}: RecommendationInput & { setCount?: number; isPrimary?: boolean }) {
  const normalizedSetCount = Number.isFinite(setCount)
    ? Math.max(0, Math.trunc(setCount))
    : 0;
  const criteria = {
    ownerId,
    exerciseId,
    slotId,
    weightMode,
  } satisfies Pick<
    RecommendationInput,
    "ownerId" | "exerciseId" | "slotId" | "weightMode"
  >;
  const sessions = groupedSessions(history, criteria);
  const latest =
    sessions[0] && !sessions[0].terminal && sessions[0].sets.length
      ? sessions[0]
      : null;
  const best = latest
    ? selectBestSet(latest.sets, targetRpe, weightMode)
    : null;
  const initialRep = clampRep(currentRep, repMin, repMax);
  const baseReps = Array.from({ length: normalizedSetCount }, () => initialRep);
  const emptySides = weightMode === "unilateral" ? baseReps.slice() : null;
  const emptyRightSides = weightMode === "unilateral" ? baseReps.slice() : null;
  const initialWeight = roundWeightToIncrement(weightGrams, minIncrementGrams);
  const initialWarmup = generateWarmupSets({
    workingWeightGrams: initialWeight,
    minIncrementGrams,
    repMin,
    isPrimary,
  });

  if (!latest) {
    return {
      weightGrams: initialWeight,
      rep: initialRep,
      reps: baseReps,
      leftReps: emptySides,
      rightReps: emptyRightSides,
      targetRpe,
      restSeconds,
      reasonCode: "no-comparable-history",
      params: { repMin, repMax },
      usedSetIds: [],
      previous: null,
      warmup: initialWarmup,
    } satisfies Recommendation;
  }

  const failures = hasTwoRecentFailures(sessions, repMin, weightMode);
  const latestSuccess = sessions.find(
    (session) =>
      !session.terminal &&
      session.sets.length > 0 &&
      sessionSuccessful(session.sets, repMin, weightMode),
  );
  if (failures && latestSuccess) {
    const successSet = latestSuccessfulSet(
      latestSuccess.sets,
      repMin,
      weightMode,
    );
    const successWeight = actualWeight(successSet);
    if (successWeight !== null) {
      return {
        weightGrams: roundWeightToIncrement(successWeight, minIncrementGrams),
        rep: repMin,
        reps: Array.from({ length: normalizedSetCount }, () => repMin),
        leftReps:
          weightMode === "unilateral"
            ? Array.from({ length: normalizedSetCount }, () => repMin)
            : null,
        rightReps:
          weightMode === "unilateral"
            ? Array.from({ length: normalizedSetCount }, () => repMin)
            : null,
        targetRpe,
        restSeconds,
        reasonCode: "decrease-after-two-failed-sessions",
        params: {
          repMin,
          failedSessions: 2,
          successWeightGrams: successWeight,
        },
        usedSetIds: uniqueSetIds(
          latest.sets,
          sessions[1]?.sets ?? [],
          latestSuccess.sets,
        ),
        previous: previousFromSet(best ?? latest.sets[0], weightMode),
        warmup: generateWarmupSets({
          workingWeightGrams: roundWeightToIncrement(
            successWeight,
            minIncrementGrams,
          ),
          minIncrementGrams,
          repMin,
          isPrimary,
        }),
      } satisfies Recommendation;
    }
  }

  if (!best) {
    return {
      weightGrams: initialWeight,
      rep: initialRep,
      reps: baseReps,
      leftReps: emptySides,
      rightReps: emptyRightSides,
      targetRpe,
      restSeconds,
      reasonCode: "no-rpe-qualified-set",
      params: { repMin, repMax },
      usedSetIds: uniqueSetIds(latest.sets),
      previous: latest.sets[0]
        ? previousFromSet(latest.sets[0], weightMode)
        : null,
      warmup: initialWarmup,
    } satisfies Recommendation;
  }

  const bestRep = effectiveRep(best, weightMode) ?? repMin;
  const previous = previousFromSet(best, weightMode);
  if (failures && !latestSuccess) {
    const bestWeight = roundWeightToIncrement(
      actualWeight(best) ?? weightGrams,
      minIncrementGrams,
    );
    const nextReps = repsForSession(
      latest.sets,
      normalizedSetCount,
      repMin,
      repMax,
      weightMode,
    );
    return {
      weightGrams: bestWeight,
      rep: nextReps.reps[0] ?? repMin,
      reps: nextReps.reps,
      leftReps: nextReps.leftReps,
      rightReps: nextReps.rightReps,
      targetRpe,
      restSeconds,
      reasonCode: "increase-blocked-after-failures",
      params: { repMin, failedSessions: 2 },
      usedSetIds: uniqueSetIds(latest.sets, sessions[1]?.sets ?? []),
      previous,
      warmup: generateWarmupSets({
        workingWeightGrams: bestWeight,
        minIncrementGrams,
        repMin,
        isPrimary,
      }),
    } satisfies Recommendation;
  }
  if (bestRep >= repMax) {
    const bestWeight = roundWeightToIncrement(
      actualWeight(best) ?? weightGrams,
      minIncrementGrams,
    );
    const nextWeight = roundWeightToIncrement(
      bestWeight + minIncrementGrams,
      minIncrementGrams,
    );
    if (nextWeight <= bestWeight) {
      const nextReps = repsForSession(
        latest.sets,
        normalizedSetCount,
        repMin,
        repMax,
        weightMode,
      );
      return {
        weightGrams: bestWeight,
        rep: nextReps.reps[0] ?? repMin,
        reps: nextReps.reps,
        leftReps: nextReps.leftReps,
        rightReps: nextReps.rightReps,
        targetRpe,
        restSeconds,
        reasonCode: "weight-limit-reached",
        params: {
          repMax,
          incrementGrams: minIncrementGrams,
          maxWeightGrams: MAX_RECOMMENDATION_WEIGHT_GRAMS,
        },
        usedSetIds: uniqueSetIds(latest.sets),
        previous,
        warmup: generateWarmupSets({
          workingWeightGrams: bestWeight,
          minIncrementGrams,
          repMin,
          isPrimary,
        }),
      } satisfies Recommendation;
    }
    return {
      weightGrams: nextWeight,
      rep: repMin,
      reps: Array.from({ length: normalizedSetCount }, () => repMin),
      leftReps:
        weightMode === "unilateral"
          ? Array.from({ length: normalizedSetCount }, () => repMin)
          : null,
      rightReps:
        weightMode === "unilateral"
          ? Array.from({ length: normalizedSetCount }, () => repMin)
          : null,
      targetRpe,
      restSeconds,
      reasonCode: "increase-after-top-reps",
      params: { repMax, incrementGrams: minIncrementGrams },
      usedSetIds: [best.id],
      previous,
      warmup: generateWarmupSets({
        workingWeightGrams: nextWeight,
        minIncrementGrams,
        repMin,
        isPrimary,
      }),
    } satisfies Recommendation;
  }

  const nextReps = repsForSession(
    latest.sets,
    normalizedSetCount,
    repMin,
    repMax,
    weightMode,
  );
  return {
    weightGrams: roundWeightToIncrement(
      actualWeight(best) ?? weightGrams,
      minIncrementGrams,
    ),
    rep: nextReps.reps[0] ?? repMin,
    reps: nextReps.reps,
    leftReps: nextReps.leftReps,
    rightReps: nextReps.rightReps,
    targetRpe,
    restSeconds,
    reasonCode: "maintain-set-reps",
    params: { repMin, repMax, repIncrement: 1 },
    usedSetIds: uniqueSetIds(latest.sets),
    previous,
    warmup: generateWarmupSets({
      workingWeightGrams: roundWeightToIncrement(
        actualWeight(best) ?? weightGrams,
        minIncrementGrams,
      ),
      minIncrementGrams,
      repMin,
      isPrimary,
    }),
  } satisfies Recommendation;
}

export function recommendNextCycleTarget({
  current,
  exerciseId,
  history,
  ...input
}: Omit<
  RecommendationInput,
  "weightGrams" | "history" | "exerciseId" | "targetRpe"
> & {
  current: { weightGrams: number; rep: number; targetRpe: number | null };
  exerciseId: string;
  history: readonly HistoricalSet[];
  setCount?: number;
  isPrimary?: boolean;
}) {
  const result = recommendSet({
    ...input,
    exerciseId,
    weightGrams: current.weightGrams,
    currentRep: current.rep,
    targetRpe: current.targetRpe,
    history,
  });
  const reasonCode: "cycle-proposal-from-history" | "cycle-target-carryover" =
    result.reasonCode === "no-comparable-history"
      ? "cycle-target-carryover"
      : "cycle-proposal-from-history";
  return {
    ...result,
    reasonCode,
  } satisfies Recommendation;
}

export function recommendationReasonText(
  reasonCode: RecommendationReasonCode,
  params: RecommendationParams = {},
) {
  switch (reasonCode) {
    case "increase-after-top-reps":
      return `前回の最良セットがREP上限（${params.repMax ?? ""}）に達したため、${(params.incrementGrams ?? 0) / 1000}kg増量`;
    case "weight-limit-reached":
      return `重量上限（${(params.maxWeightGrams ?? MAX_RECOMMENDATION_WEIGHT_GRAMS) / 1000}kg）に達したため、重量を維持`;
    case "increase-blocked-after-failures":
      return "REP下限未達が2セッション続き、直近成功重量がないため増量しない";
    case "maintain-set-reps":
      return "重量を維持し、セット番号ごとにREPを1増量";
    case "decrease-after-two-failed-sessions":
      return "REP下限未達が2セッション続いたため、直近成功重量へ戻す";
    case "no-rpe-qualified-set":
      return "目標RPE内の比較可能なセットがないため、重量を増やさない";
    case "cycle-proposal-from-history":
      return "前サイクル終盤の比較可能な実績から提案";
    case "cycle-target-carryover":
      return "比較可能な実績がないため、前回のWeek 1目標を継承";
    default:
      return "比較可能な前回実績がないため、現在の目標を維持";
  }
}
