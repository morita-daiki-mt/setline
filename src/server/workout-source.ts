import { all } from "#/db/queries";
import { type SelectionSnapshot, slotForWeek } from "#/domain/cycles";
import {
  type HistoricalSet,
  recommendSet,
  usesExternalLoad,
} from "#/domain/recommendation";
import { jsonFingerprint } from "#/lib/json-fingerprint";

type WorkoutSourceSelection = {
  selectionRowId: string;
  slotId: string;
  exerciseId: string;
  snapshot: string;
  targetWeek: number | null;
  weightGrams: number | null;
  rep: number | null;
  targetRpe: number | null;
};

type WorkoutCycle = { id: string; programId: string; currentWeek: number };

function createWorkoutSourceFingerprint(
  cycle: WorkoutCycle,
  dayId: string,
  selections: readonly WorkoutSourceSelection[],
  history: readonly HistoricalSet[],
) {
  const payload = {
    cycleId: cycle.id,
    programId: cycle.programId,
    week: cycle.currentWeek,
    dayId,
    selections: selections.map((selection) => ({
      slotId: selection.slotId,
      exerciseId: selection.exerciseId,
      snapshot: selection.snapshot,
      targetWeek: selection.targetWeek,
      weightGrams: selection.weightGrams,
      rep: selection.rep,
      targetRpe: selection.targetRpe,
    })),
    history: history.map((set) => ({
      id: set.id,
      sessionId: set.sessionId ?? null,
      ownerId: set.ownerId ?? null,
      sessionRevision: set.sessionRevision ?? null,
      exerciseId: set.exerciseId ?? null,
      slotId: set.slotId ?? null,
      sessionStatus: set.sessionStatus ?? null,
      status: set.status ?? null,
      kind: set.kind ?? null,
      orderIndex: set.orderIndex ?? null,
      actualWeightGrams: set.actualWeightGrams ?? null,
      actualRep: set.actualRep ?? null,
      leftRep: set.leftRep ?? null,
      rightRep: set.rightRep ?? null,
      rpe: set.rpe ?? null,
      completedAt: set.completedAt ?? null,
      sessionStartedAt: set.sessionStartedAt ?? null,
      sessionEndedAt: set.sessionEndedAt ?? null,
      excludeFromProgression: set.excludeFromProgression ?? null,
      sessionPainStop: set.sessionPainStop ?? null,
      sessionTerminal: set.sessionTerminal ?? null,
    })),
  };
  return jsonFingerprint(payload);
}

type ApprovedSelection = WorkoutSourceSelection & {
  targetWeek: number;
  weightGrams: number;
  rep: number;
};

function hasApprovedTarget(
  selection: WorkoutSourceSelection,
): selection is ApprovedSelection {
  return (
    selection.targetWeek !== null &&
    selection.weightGrams !== null &&
    selection.rep !== null
  );
}

export async function loadWorkoutSource(
  db: D1Database,
  ownerId: string,
  cycle: WorkoutCycle,
  dayId: string,
) {
  const selections = await all<WorkoutSourceSelection>(
    db,
    `SELECT css.id AS selectionRowId, css.slotId, css.exerciseId,
            css.snapshot, ct.week AS targetWeek,
            ct.weightGrams, ct.rep, ct.targetRpe
     FROM cycle_slot_selection css
     JOIN exercise_slot es ON es.id = css.slotId
     LEFT JOIN cycle_target ct ON ct.cycleId = css.cycleId
       AND ct.slotId = css.slotId
       AND ct.approved = 1
       AND ct.week = (
         SELECT MAX(candidate.week) FROM cycle_target candidate
         WHERE candidate.cycleId = css.cycleId
           AND candidate.slotId = css.slotId
           AND candidate.approved = 1
           AND candidate.week IN (?, 1)
       )
     WHERE css.cycleId = ? AND es.dayId = ?
     ORDER BY es.orderIndex`,
    cycle.currentWeek,
    cycle.id,
    dayId,
  );
  if (!selections.length) return { error: "The selected day has no exercises" };
  if (!selections.every(hasApprovedTarget))
    return { error: "The selected day has no approved target" };

  const exerciseIds = [
    ...new Set(selections.map((selection) => selection.exerciseId)),
  ];
  const slotIds = [...new Set(selections.map((selection) => selection.slotId))];
  const comparableHistory = await all<HistoricalSet>(
    db,
    `SELECT sl.id, ws.id AS sessionId, ws.ownerId, se.exerciseId, se.slotId,
            ws.status AS sessionStatus, ws.startedAt AS sessionStartedAt,
            ws.revision AS sessionRevision,
            ws.endedAt AS sessionEndedAt,
            sl.kind, sl.status, sl.orderIndex, sl.actualWeightGrams, sl.actualRep,
            sl.leftRep, sl.rightRep, sl.rpe, sl.completedAt,
            CASE WHEN ws.status = 'partially-completed' AND EXISTS (
              SELECT 1 FROM set_log pain
              JOIN session_exercise stopped
                ON stopped.id = pain.sessionExerciseId
              WHERE stopped.sessionId = ws.id
                AND pain.status = 'skipped' AND pain.skipReason = 'pain'
            ) THEN 1 ELSE 0 END AS sessionPainStop,
            COALESCE(
              json_extract(se.slotSnapshot, '$.rule.excludeFromProgression'),
              json_extract(css.snapshot, '$.rule.excludeFromProgression')
            ) AS excludeFromProgression
     FROM set_log sl
     JOIN session_exercise se ON se.id = sl.sessionExerciseId
     JOIN workout_session ws ON ws.id = se.sessionId
     LEFT JOIN cycle_slot_selection css
       ON css.cycleId = ws.cycleId AND css.slotId = se.slotId
     WHERE ws.ownerId = ?
       AND ws.status IN ('completed', 'partially-completed')
       AND sl.status IN ('completed', 'skipped', 'missing')
       AND sl.kind = 'work'
       AND se.exerciseId IN (${exerciseIds.map(() => "?").join(", ")})
       AND se.slotId IN (${slotIds.map(() => "?").join(", ")})
     ORDER BY COALESCE(ws.endedAt, ws.startedAt) DESC, ws.id DESC,
              sl.orderIndex DESC, sl.id DESC`,
    ownerId,
    ...exerciseIds,
    ...slotIds,
  );

  function planExercise(selection: ApprovedSelection, selectionIndex: number) {
    const snapshot = JSON.parse(selection.snapshot) as SelectionSnapshot;
    const slot = slotForWeek(
      snapshot.slot,
      cycle.currentWeek,
      selection.targetRpe,
    );
    const recommendationInput = {
      ownerId,
      exerciseId: selection.exerciseId,
      slotId: selection.slotId,
      weightGrams: selection.weightGrams,
      currentRep: selection.rep,
      repMin: slot.repMin,
      repMax: slot.repMax,
      targetRpe: selection.targetRpe,
      restSeconds: snapshot.slot.restMaxSeconds,
      minIncrementGrams: snapshot.exercise.minIncrementGrams,
      weightMode: snapshot.exercise.weightMode,
      history: comparableHistory,
      setCount: slot.setCount,
      isPrimary: selectionIndex === 0,
    } as const;
    const calculatedRecommendation = recommendSet(recommendationInput);
    const useApprovedTarget =
      cycle.currentWeek === 1 &&
      !(
        selection.weightGrams === 0 &&
        calculatedRecommendation.weightGrams > 0 &&
        usesExternalLoad(snapshot.exercise.weightMode)
      );
    const target = useApprovedTarget
      ? {
          ...recommendSet({ ...recommendationInput, history: [] }),
          reasonCode: calculatedRecommendation.reasonCode,
          params: calculatedRecommendation.params,
          usedSetIds: calculatedRecommendation.usedSetIds,
          previous: calculatedRecommendation.previous,
        }
      : calculatedRecommendation;
    const recommendation = {
      ...target,
      source: useApprovedTarget
        ? "approved-target"
        : selection.targetWeek === 1 && cycle.currentWeek > 1
          ? "week-1-carryover"
          : "m5-recommendation",
    };
    const workSets = Array.from({ length: slot.setCount }, (_, orderIndex) => ({
      kind: "work" as const,
      orderIndex,
      recommendedWeightGrams: recommendation.weightGrams,
      recommendedRep: recommendation.reps[orderIndex] ?? recommendation.rep,
      targetRpe: slot.setTargetRpes?.[orderIndex] ?? slot.targetRpe,
      restSeconds: slot.restMaxSeconds,
    }));
    return { snapshot, slot, recommendation, workSets };
  }

  return {
    selections,
    exerciseIds,
    slotIds,
    comparableHistory,
    planExercise,
    fingerprint: () =>
      createWorkoutSourceFingerprint(
        cycle,
        dayId,
        selections,
        comparableHistory,
      ),
  };
}
