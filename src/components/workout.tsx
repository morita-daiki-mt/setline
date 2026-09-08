import { Button } from "@heroui/react";
import {
  IconClock,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { recommendationReasonText } from "#/domain/recommendation";
import { rpeValues, skipReasons } from "#/domain/workouts";
import { unwrapServerResponse } from "#/lib/server-response";
import { type CachedDashboard, getDeviceIdentity } from "#/offline/indexed-db";
import { queueAndFlush, startOfflineWorkout } from "#/offline/sync";
import { getOfflineBootstrap } from "#/server/offline-functions";

type Dashboard = CachedDashboard;
type Workout = NonNullable<Dashboard["activeSession"]>;
type WorkoutSet = Workout["exercises"][number]["sets"][number];

const inputClass =
  "min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[var(--foreground)]";

const skipLabels = {
  time: "時間不足",
  pain: "痛み",
  equipment: "器具都合",
  other: "その他",
} as const;

let restAudioContext: AudioContext | null = null;

function armRestAudio() {
  if (!("AudioContext" in window)) return;
  restAudioContext ??= new AudioContext();
  if (restAudioContext.state === "suspended") void restAudioContext.resume();
}

function playRestSound() {
  if (!restAudioContext || restAudioContext.state !== "running") return;
  const oscillator = restAudioContext.createOscillator();
  const gain = restAudioContext.createGain();
  oscillator.connect(gain).connect(restAudioContext.destination);
  gain.gain.setValueAtTime(0.08, restAudioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(
    0.001,
    restAudioContext.currentTime + 0.25,
  );
  oscillator.start();
  oscillator.stop(restAudioContext.currentTime + 0.25);
}

export function WorkoutToday({
  dashboard,
  ownerId,
  onChanged,
}: {
  dashboard: Dashboard;
  ownerId: string;
  onChanged: () => void;
}) {
  if (dashboard.activeSession) {
    return (
      <WorkoutSession workout={dashboard.activeSession} onChanged={onChanged} />
    );
  }
  if (dashboard.cycle) {
    return (
      <WorkoutStart
        dashboard={dashboard}
        ownerId={ownerId}
        cycle={dashboard.cycle}
        recentSession={dashboard.recentSession}
        onChanged={onChanged}
      />
    );
  }
  return dashboard.recentSession ? (
    <RecentSession session={dashboard.recentSession} onChanged={onChanged} />
  ) : null;
}

function WorkoutStart({
  dashboard,
  ownerId,
  cycle,
  recentSession,
  onChanged,
}: {
  dashboard: Dashboard;
  ownerId: string;
  cycle: NonNullable<Dashboard["cycle"]>;
  recentSession: Dashboard["recentSession"];
  onChanged: () => void;
}) {
  const availableDays = cycle.days.filter((day) => !day.completed);
  const [dayId, setDayId] = useState(
    cycle.suggestedDayId ?? availableDays[0]?.id ?? "",
  );
  const [bodyWeight, setBodyWeight] = useState("");
  const [sleep, setSleep] = useState("");
  const [fatigue, setFatigue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function start() {
    if (!dayId || saving) return;
    setSaving(true);
    setError("");
    try {
      const readiness = {
        bodyWeightKg: bodyWeight ? Number(bodyWeight) : null,
        sleep: sleep ? Number(sleep) : null,
        fatigue: fatigue ? Number(fatigue) : null,
      };
      const identity = await getDeviceIdentity(ownerId);
      if (!identity) throw new Error("Offline storage is unavailable");
      let template = dashboard.offlineStartTemplate;
      if (
        (!template ||
          template.dayId !== dayId ||
          !template.sourceFingerprint) &&
        navigator.onLine
      ) {
        template = unwrapServerResponse(
          await getOfflineBootstrap({
            data: { deviceId: identity.id, deviceName: identity.name, dayId },
          }),
        ).startTemplate;
      }
      if (
        !template ||
        template.dayId !== dayId ||
        !template.sourceFingerprint
      ) {
        throw new Error("Start template is unavailable");
      }
      await startOfflineWorkout(dashboard, template, readiness);
      onChanged();
    } catch {
      setError(
        "セッションを開始できませんでした。最新状態を読み直してください。",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">{cycle.programName}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          Week {cycle.currentWeek} のトレーニング
        </h1>
      </header>
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
        <p className="text-sm text-[var(--muted)]">次のDay</p>
        <label className="mt-2 grid gap-2 text-sm">
          開始するDay
          <select
            className={inputClass}
            value={dayId}
            onChange={(event) => setDayId(event.target.value)}
          >
            {availableDays.map((day) => (
              <option key={day.id} value={day.id}>
                {day.name}
                {day.id === cycle.suggestedDayId ? "（おすすめ）" : ""}
              </option>
            ))}
          </select>
        </label>
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm">
            コンディション（任意）
          </summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <label className="grid gap-2 text-sm">
              体重（kg）
              <input
                className={inputClass}
                type="number"
                min="0"
                step="0.1"
                value={bodyWeight}
                onChange={(event) => setBodyWeight(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              睡眠（1〜5）
              <input
                className={inputClass}
                type="number"
                min="1"
                max="5"
                value={sleep}
                onChange={(event) => setSleep(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              疲労（1〜5）
              <input
                className={inputClass}
                type="number"
                min="1"
                max="5"
                value={fatigue}
                onChange={(event) => setFatigue(event.target.value)}
              />
            </label>
          </div>
        </details>
        {error ? (
          <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          className="mt-5 min-h-12 w-full justify-center font-semibold"
          isDisabled={!dayId || saving}
          onPress={start}
        >
          {saving ? "開始中…" : "トレーニングを開始"}
        </Button>
      </section>
      {recentSession ? (
        <RecentSession session={recentSession} onChanged={onChanged} />
      ) : null}
    </section>
  );
}

function RecentSession({
  session,
  onChanged,
}: {
  session: NonNullable<Dashboard["recentSession"]>;
  onChanged: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  async function change() {
    setError("");
    try {
      const identity = await getDeviceIdentity();
      if (!identity) throw new Error("Offline storage is unavailable");
      await queueAndFlush({
        clientMutationId: crypto.randomUUID(),
        deviceId: identity.id,
        entityType: "workout",
        entityId: session.id,
        operation: "update-workout",
        baseRevision: session.revision,
        occurredAt: new Date().toISOString(),
        payload: {
          sessionId: session.id,
          action: session.status === "cancelled" ? "restore" : "cancel",
          note: session.status === "cancelled" ? null : reason,
        },
      });
      onChanged();
    } catch {
      setError("セッションを更新できませんでした。");
    }
  }
  return (
    <aside className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
      <p className="text-sm text-[var(--muted)]">直近のセッション</p>
      <p className="mt-1 font-medium">
        Week {session.week} / {session.dayName} / {session.status}
      </p>
      {session.status !== "cancelled" ? (
        <label className="mt-3 grid gap-2 text-sm">
          取消理由
          <input
            className={inputClass}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        className="mt-3"
        variant="secondary"
        isDisabled={session.status !== "cancelled" && !reason.trim()}
        onPress={change}
      >
        {session.status === "cancelled"
          ? "セッションを復元"
          : "セッションを取消"}
      </Button>
    </aside>
  );
}

function WorkoutSession({
  workout,
  onChanged,
}: {
  workout: Workout;
  onChanged: () => void;
}) {
  const elapsedMinutes = Math.max(
    0,
    Math.floor((Date.now() - workout.startedAt) / 60000),
  );
  return (
    <section
      className="mx-auto flex w-full max-w-4xl flex-col gap-5"
      data-session-active={
        workout.status === "in-progress" || workout.status === "paused"
          ? "true"
          : "false"
      }
      onKeyDownCapture={armRestAudio}
      onPointerDownCapture={armRestAudio}
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[var(--muted)]">
            Week {workout.week} / {workout.dayName}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">
            セッション
          </h1>
        </div>
        <p className="text-sm text-[var(--muted)]">
          {elapsedMinutes}分 / {workout.status}
        </p>
      </header>
      {workout.status === "paused" ? (
        <output className="block rounded-xl border border-[var(--warning)] p-4 text-sm">
          一時中断中です。再開するとセットを記録できます。
        </output>
      ) : null}
      {workout.restEndsAt ? (
        <RestTimer workout={workout} onChanged={onChanged} />
      ) : null}
      <div className="grid gap-4">
        {workout.exercises.map((exercise) => (
          <article
            key={exercise.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm text-[var(--muted)]">
                  {exercise.slot.name}
                </p>
                <h2 className="mt-1 text-xl font-medium">
                  {exercise.exercise.name}
                </h2>
              </div>
              <span className="rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs">
                {exercise.status}
              </span>
            </div>
            <p className="mt-3 text-sm text-[var(--muted)]">
              推薦 {exercise.recommendation.weightGrams / 1000}kg ×{" "}
              {exercise.recommendation.rep}REP
              {exercise.recommendation.targetRpe
                ? ` / 目標RPE ${exercise.recommendation.targetRpe}`
                : ""}
            </p>
            {exercise.recommendation.reasonCode ? (
              <div className="mt-2 text-sm text-[var(--muted)]">
                <p>
                  理由：
                  {recommendationReasonText(
                    exercise.recommendation.reasonCode,
                    exercise.recommendation.params,
                  )}
                </p>
                {exercise.recommendation.previous ? (
                  <p>
                    前回実績：
                    {exercise.recommendation.previous.weightGrams / 1000}kg /{" "}
                    {exercise.recommendation.previous.leftRep !== null &&
                    exercise.recommendation.previous.rightRep !== null
                      ? `左${exercise.recommendation.previous.leftRep}・右${exercise.recommendation.previous.rightRep}REP`
                      : `${exercise.recommendation.previous.rep}REP`}
                    {exercise.recommendation.previous.rpe !== null
                      ? ` / RPE ${exercise.recommendation.previous.rpe}`
                      : ""}
                  </p>
                ) : null}
                {exercise.recommendation.usedSetIds ? (
                  <p>
                    参照セット {exercise.recommendation.usedSetIds.length}件
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="mt-4 grid gap-3">
              {exercise.sets.map((set) => (
                <SetEditor
                  key={set.id}
                  workout={workout}
                  exercise={exercise}
                  set={set}
                  disabled={workout.status !== "in-progress"}
                  onChanged={onChanged}
                />
              ))}
            </div>
          </article>
        ))}
      </div>
      <WorkoutActions workout={workout} onChanged={onChanged} />
    </section>
  );
}

function SetEditor({
  workout,
  exercise,
  set,
  disabled,
  onChanged,
}: {
  workout: Workout;
  exercise: Workout["exercises"][number];
  set: WorkoutSet;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [weight, setWeight] = useState(
    String((set.actualWeightGrams ?? set.recommendedWeightGrams ?? 0) / 1000),
  );
  const [rep, setRep] = useState(
    String(
      set.actualRep ??
        (set.kind === "work"
          ? exercise.recommendation.reps?.[set.orderIndex]
          : null) ??
        set.recommendedRep ??
        0,
    ),
  );
  const [leftRep, setLeftRep] = useState(
    String(
      set.leftRep ??
        (set.kind === "work"
          ? exercise.recommendation.leftReps?.[set.orderIndex]
          : null) ??
        set.recommendedRep ??
        0,
    ),
  );
  const [rightRep, setRightRep] = useState(
    String(
      set.rightRep ??
        (set.kind === "work"
          ? exercise.recommendation.rightReps?.[set.orderIndex]
          : null) ??
        set.recommendedRep ??
        0,
    ),
  );
  const [skipReason, setSkipReason] =
    useState<(typeof skipReasons)[number]>("time");
  const [skipNote, setSkipNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unilateral = exercise.exercise.weightMode === "unilateral";

  async function save(action: "complete" | "skip" | "undo", rpe?: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const identity = await getDeviceIdentity();
      if (!identity) throw new Error("Offline storage is unavailable");
      await queueAndFlush({
        clientMutationId: crypto.randomUUID(),
        deviceId: identity.id,
        entityType: "set",
        entityId: set.id,
        operation: "record-set",
        baseRevision: workout.revision,
        occurredAt: new Date().toISOString(),
        payload: {
          sessionId: workout.id,
          setId: set.id,
          action,
          weightKg: Number(weight),
          rep: unilateral ? null : Number(rep),
          leftRep: unilateral ? Number(leftRep) : null,
          rightRep: unilateral ? Number(rightRep) : null,
          rpe: (rpe ?? null) as 6 | 7 | 8 | 9 | 9.5 | 10 | null,
          skipReason: action === "skip" ? skipReason : null,
          skipNote: action === "skip" ? skipNote || null : null,
        },
      });
      onChanged();
    } catch {
      setError("セットを保存できませんでした。入力値を確認してください。");
    } finally {
      setBusy(false);
    }
  }

  if (set.status !== "pending") {
    return (
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            {set.kind === "warmup"
              ? "ウォームアップ"
              : `セット ${set.orderIndex + 1}`}{" "}
            / {set.status}
          </p>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={disabled || busy}
            onPress={() => save("undo")}
          >
            Undo
          </Button>
        </div>
        {set.status === "completed" ? (
          <p className="mt-2 text-sm text-[var(--muted)]">
            {(set.actualWeightGrams ?? 0) / 1000}kg /{" "}
            {unilateral
              ? `左${set.leftRep}・右${set.rightRep}REP`
              : `${set.actualRep}REP`}
            {set.rpe ? ` / RPE ${set.rpe}` : ""}
          </p>
        ) : (
          <p className="mt-2 text-sm text-[var(--muted)]">
            {set.skipReason
              ? skipLabels[set.skipReason as keyof typeof skipLabels]
              : "スキップ"}
          </p>
        )}
      </div>
    );
  }

  return (
    <fieldset
      className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4"
      disabled={disabled || busy}
    >
      <legend className="px-1 text-sm font-medium">
        {set.kind === "warmup"
          ? "ウォームアップ"
          : `セット ${set.orderIndex + 1}`}
      </legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">
          重量（kg）
          <input
            className={inputClass}
            type="number"
            min="0"
            step={exercise.exercise.minIncrementGrams / 1000}
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
          />
        </label>
        {unilateral ? (
          <>
            <label className="grid gap-1 text-sm">
              左REP
              <input
                className={inputClass}
                type="number"
                min="0"
                value={leftRep}
                onChange={(event) => setLeftRep(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              右REP
              <input
                className={inputClass}
                type="number"
                min="0"
                value={rightRep}
                onChange={(event) => setRightRep(event.target.value)}
              />
            </label>
          </>
        ) : (
          <label className="grid gap-1 text-sm">
            REP
            <input
              className={inputClass}
              type="number"
              min="0"
              value={rep}
              onChange={(event) => setRep(event.target.value)}
            />
          </label>
        )}
      </div>
      {set.kind === "work" ? (
        <div className="mt-4">
          <p className="text-sm">RPEを選んで完了</p>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {rpeValues.map((rpe) => (
              <Button
                key={rpe}
                className="min-h-12 justify-center"
                aria-label={`${exercise.exercise.name} セット ${set.orderIndex + 1} RPE ${rpe}で完了`}
                onPress={() => save("complete", rpe)}
              >
                {rpe}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <Button
          className="mt-4"
          aria-label={`${exercise.exercise.name} ${exercise.slot.name} ウォームアップ段階 ${set.orderIndex + 1} 重量 ${weight}kg ${rep}REPで完了`}
          onPress={() => save("complete")}
        >
          完了（ウォームアップ {set.orderIndex + 1}）
        </Button>
      )}
      <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <label className="grid gap-1 text-sm">
          スキップ理由
          <select
            className={inputClass}
            value={skipReason}
            onChange={(event) =>
              setSkipReason(event.target.value as typeof skipReason)
            }
          >
            {skipReasons.map((reason) => (
              <option key={reason} value={reason}>
                {skipLabels[reason]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          メモ{skipReason === "other" ? "（必須）" : "（任意）"}
          <input
            className={inputClass}
            value={skipNote}
            onChange={(event) => setSkipNote(event.target.value)}
          />
        </label>
        <Button
          className="self-end"
          variant="secondary"
          isDisabled={skipReason === "other" && !skipNote.trim()}
          onPress={() => save("skip")}
        >
          スキップ
        </Button>
      </div>
      {skipReason === "pain" ? (
        <p className="mt-2 text-sm text-[var(--warning)]">
          痛みが続く場合は無理に再開せず、必要に応じて専門家へ相談してください。
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function RestTimer({
  workout,
  onChanged,
}: {
  workout: Workout;
  onChanged: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const notifiedDeadline = useRef<number | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(
    0,
    Math.ceil(((workout.restEndsAt ?? now) - now) / 1000),
  );
  const next = workout.exercises
    .flatMap((exercise) => exercise.sets.map((set) => ({ exercise, set })))
    .find(({ set }) => set.status === "pending");
  useEffect(() => {
    if (
      !workout.restEndsAt ||
      seconds > 0 ||
      notifiedDeadline.current === workout.restEndsAt
    ) {
      return;
    }
    notifiedDeadline.current = workout.restEndsAt;
    if (!muted) playRestSound();
  }, [muted, seconds, workout.restEndsAt]);
  async function change(
    action: "adjust-rest" | "end-rest",
    restDeltaSeconds?: -30 | 30,
  ) {
    setError("");
    try {
      const identity = await getDeviceIdentity();
      if (!identity) throw new Error("Offline storage is unavailable");
      await queueAndFlush({
        clientMutationId: crypto.randomUUID(),
        deviceId: identity.id,
        entityType: "workout",
        entityId: workout.id,
        operation: "update-workout",
        baseRevision: workout.revision,
        occurredAt: new Date().toISOString(),
        payload: { sessionId: workout.id, action, restDeltaSeconds },
      });
      onChanged();
    } catch {
      setError(
        "休憩時間を更新できませんでした。最新状態を読み直してください。",
      );
    }
  }
  return (
    <aside
      className="sticky top-3 z-10 rounded-xl border border-[var(--foreground)] bg-[var(--surface-2)] p-4"
      aria-label="休憩タイマー"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2">
          <IconClock aria-hidden="true" size={20} /> REST{" "}
          <span className="text-2xl font-semibold" aria-hidden="true">
            {seconds > 0
              ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
              : "休憩終了"}
          </span>
          {seconds === 0 ? <output className="sr-only">休憩終了</output> : null}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() => change("adjust-rest", -30)}
          >
            -30秒
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => change("adjust-rest", 30)}
          >
            +30秒
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={muted}
            onPress={() => setMuted((value) => !value)}
          >
            {muted ? "ミュート中" : "MUTE"}
          </Button>
          <Button size="sm" onPress={() => change("end-rest")}>
            今すぐ開始
          </Button>
        </div>
      </div>
      {next ? (
        <p className="mt-2 text-sm text-[var(--muted)]">
          次: {next.exercise.exercise.name} /{" "}
          {(next.set.recommendedWeightGrams ?? 0) / 1000}kg ×{" "}
          {next.set.recommendedRep ?? 0}REP
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </aside>
  );
}

function WorkoutActions({
  workout,
  onChanged,
}: {
  workout: Workout;
  onChanged: () => void;
}) {
  const allDone = workout.exercises
    .flatMap((exercise) => exercise.sets)
    .every((set) => set.status !== "pending");
  const [reason, setReason] = useState<(typeof skipReasons)[number]>("time");
  const [quickReview, setQuickReview] = useState("");
  const [note, setNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [error, setError] = useState("");
  async function act(
    action: "pause" | "resume" | "complete" | "partial" | "cancel",
  ) {
    setError("");
    try {
      const identity = await getDeviceIdentity();
      if (!identity) throw new Error("Offline storage is unavailable");
      await queueAndFlush({
        clientMutationId: crypto.randomUUID(),
        deviceId: identity.id,
        entityType: "workout",
        entityId: workout.id,
        operation: "update-workout",
        baseRevision: workout.revision,
        occurredAt: new Date().toISOString(),
        payload: {
          sessionId: workout.id,
          action,
          reason: action === "partial" ? reason : null,
          quickReview: quickReview || null,
          note: action === "cancel" ? cancelReason : note || null,
        },
      });
      onChanged();
    } catch {
      setError(
        "セッションを更新できませんでした。セットの状態を確認してください。",
      );
    }
  }
  return (
    <section
      className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
      aria-labelledby="workout-actions"
    >
      <h2 id="workout-actions" className="text-lg font-medium">
        セッション操作
      </h2>
      {workout.status === "paused" ? (
        <Button className="mt-4 gap-2" onPress={() => act("resume")}>
          <IconPlayerPlay aria-hidden="true" size={18} />
          再開
        </Button>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-2 text-sm">
              クイックレビュー（任意）
              <input
                className={inputClass}
                value={quickReview}
                onChange={(event) => setQuickReview(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              メモ（任意）
              <input
                className={inputClass}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              className="gap-2"
              onPress={() => act("pause")}
            >
              <IconPlayerPause aria-hidden="true" size={18} />
              一時中断
            </Button>
            <Button isDisabled={!allDone} onPress={() => act("complete")}>
              完了
            </Button>
          </div>
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <p className="text-sm font-medium">残りをスキップして部分完了</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <select
                className={inputClass}
                value={reason}
                onChange={(event) =>
                  setReason(event.target.value as typeof reason)
                }
              >
                {skipReasons.map((item) => (
                  <option key={item} value={item}>
                    {skipLabels[item]}
                  </option>
                ))}
              </select>
              <Button variant="secondary" onPress={() => act("partial")}>
                部分完了
              </Button>
            </div>
          </div>
        </>
      )}
      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <label className="grid gap-2 text-sm">
          取消理由
          <input
            className={inputClass}
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
          />
        </label>
        <Button
          className="mt-2"
          variant="secondary"
          isDisabled={!cancelReason.trim()}
          onPress={() => act("cancel")}
        >
          セッションを取消
        </Button>
      </div>
      {error ? (
        <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
