import { Button } from "@heroui/react";
import {
  IconClock,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NumberWheel, numberValues } from "#/components/number-wheel";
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
const repOptions = Array.from({ length: 101 }, (_, value) => value);
const repValues = repOptions.map(String);
const bodyWeightValues = numberValues(30, 200, 0.5);
const sleepHourValues = numberValues(0, 24, 0.5);
const fatigueValues = numberValues(1, 10, 1);
const rpeOptions = rpeValues.map(String);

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
        key={`${dashboard.cycle.id}:${dashboard.cycle.currentWeek}:${dashboard.cycle.suggestedDayId}`}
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
  const [selectedDayId, setDayId] = useState(
    cycle.suggestedDayId ?? availableDays[0]?.id ?? "",
  );
  const dayId = availableDays.some((day) => day.id === selectedDayId)
    ? selectedDayId
    : (cycle.suggestedDayId ?? availableDays[0]?.id ?? "");
  const [bodyWeight, setBodyWeight] = useState("");
  const [sleep, setSleep] = useState("");
  const [fatigue, setFatigue] = useState("");
  const [mobileBodyWeight, setMobileBodyWeight] = useState("");
  const [sleepHours, setSleepHours] = useState("");
  const [mobileFatigue, setMobileFatigue] = useState("5");
  const [readinessLoaded, setReadinessLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showCompletion, setShowCompletion] = useState(false);
  useEffect(() => {
    setShowCompletion(
      recentSession?.id ===
        window.sessionStorage.getItem("setline-just-completed"),
    );
  }, [recentSession?.id]);
  useEffect(() => {
    try {
      const previous = window.localStorage.getItem(
        `setline-readiness-${ownerId}`,
      );
      if (!previous) return;
      const values = JSON.parse(previous) as {
        bodyWeight?: string;
        sleepHours?: string;
      };
      const previousWeight = values.bodyWeight
        ? bodyWeightValues.find(
            (option) => Number(option) === Number(values.bodyWeight),
          )
        : null;
      const previousSleep = values.sleepHours
        ? sleepHourValues.find(
            (option) => Number(option) === Number(values.sleepHours),
          )
        : null;
      if (previousWeight) setMobileBodyWeight(previousWeight);
      if (previousSleep) setSleepHours(previousSleep);
    } catch {
      // Ignore an invalid local preference and use the visible defaults.
    } finally {
      setReadinessLoaded(true);
    }
  }, [ownerId]);

  async function start(skipDay = false) {
    if (!dayId || saving) return;
    setSaving(true);
    setError("");
    try {
      const mobile = window.matchMedia("(max-width: 767px)").matches;
      const readiness = {
        bodyWeightKg: mobile
          ? Number(mobileBodyWeight || "68.5")
          : bodyWeight
            ? Number(bodyWeight)
            : null,
        sleep: mobile ? null : sleep ? Number(sleep) : null,
        sleepHours: mobile ? Number(sleepHours || "7.0") : null,
        fatigue: mobile
          ? Number(mobileFatigue)
          : fatigue
            ? Number(fatigue)
            : null,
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
      await startOfflineWorkout(
        dashboard,
        template,
        skipDay
          ? { bodyWeightKg: null, sleep: null, fatigue: null }
          : readiness,
        skipDay,
      );
      try {
        if (!skipDay) {
          window.localStorage.setItem(
            `setline-readiness-${ownerId}`,
            JSON.stringify({ bodyWeight: mobileBodyWeight, sleepHours }),
          );
        }
      } catch {
        // The workout is already saved; remembering defaults is optional.
      }
      onChanged();
    } catch {
      setError(
        skipDay
          ? "Dayをスキップできませんでした。最新状態を読み直してください。"
          : "セッションを開始できませんでした。最新状態を読み直してください。",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      {showCompletion && recentSession ? (
        <div className="md:hidden">
          <RecentSession session={recentSession} onChanged={onChanged} />
          <button
            className="sp-primary-button"
            type="button"
            onClick={() => {
              window.sessionStorage.removeItem("setline-just-completed");
              setShowCompletion(false);
            }}
          >
            また今度にする
          </button>
        </div>
      ) : null}
      <div
        className={`sp-workout-screen md:hidden ${showCompletion ? "hidden" : ""}`}
      >
        <header className="text-center">
          <h1 className="text-2xl font-semibold">今日のトレーニング</h1>
          <p className="mt-2 text-sm text-[var(--muted)]">
            継続が、変化をつくる。
          </p>
        </header>
        <label className="mx-auto mt-3 grid w-40 gap-1 text-center">
          DAY / W{cycle.currentWeek}
          <select
            className={inputClass}
            value={dayId}
            onChange={(event) => setDayId(event.target.value)}
          >
            {availableDays.map((day) => (
              <option key={day.id} value={day.id}>
                {day.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="sp-timer-ring sp-timer-start"
          type="button"
          disabled={!dayId || saving || !readinessLoaded}
          onClick={() => start()}
        >
          START
          <small>トレーニングを始める</small>
        </button>
        {readinessLoaded ? (
          <div className="grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-5">
            <div className="grid gap-1 text-center text-xs">
              体重 (kg)
              <NumberWheel
                inline
                label="体重"
                value={mobileBodyWeight || "68.5"}
                values={bodyWeightValues}
                onChange={setMobileBodyWeight}
                unit="kg"
              />
            </div>
            <div className="grid gap-1 text-center text-xs">
              睡眠 (h)
              <NumberWheel
                inline
                label="睡眠時間"
                value={sleepHours || "7.0"}
                values={sleepHourValues}
                onChange={setSleepHours}
                unit="h"
              />
            </div>
            <div className="grid gap-1 text-center text-xs">
              倦怠度
              <NumberWheel
                inline
                label="倦怠度"
                value={mobileFatigue}
                values={fatigueValues}
                onChange={setMobileFatigue}
              />
            </div>
          </div>
        ) : null}
        {error ? (
          <p className="text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      {!showCompletion && recentSession ? (
        <details className="md:hidden">
          <summary className="min-h-11 text-sm text-[var(--muted)]">
            直近の記録を管理
          </summary>
          <RecentSession
            session={recentSession}
            onChanged={onChanged}
            showMobileSummary={false}
          />
        </details>
      ) : null}
      <div className="hidden md:contents">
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
            onPress={() => start()}
          >
            {saving ? "開始中…" : "トレーニングを開始"}
          </Button>
        </section>
        {recentSession ? (
          <RecentSession session={recentSession} onChanged={onChanged} />
        ) : null}
      </div>
      {!showCompletion ? (
        <details className="rounded-xl border border-[var(--border)] p-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm">
            このDayをスキップ
          </summary>
          <p className="text-sm text-[var(--muted)]">
            W{cycle.currentWeek}{" "}
            {availableDays.find((day) => day.id === dayId)?.name}
            を全セットスキップして次へ進みます。今週の残りがなくなると次週へ進みます。
          </p>
          <Button
            className="mt-3 min-h-11 w-full"
            isDisabled={!dayId || saving}
            onPress={() => start(true)}
          >
            {saving ? "保存中…" : "選択したDayをスキップする"}
          </Button>
        </details>
      ) : null}
    </section>
  );
}

function RecentSession({
  session,
  onChanged,
  showMobileSummary = true,
}: {
  session: NonNullable<Dashboard["recentSession"]>;
  onChanged: () => void;
  showMobileSummary?: boolean;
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
    <>
      {showMobileSummary ? (
        <section className="sp-workout-screen items-center text-center md:hidden">
          <h1 className="mt-12 text-3xl font-semibold">お疲れ様でした</h1>
          <span className="mt-8 grid size-20 place-items-center rounded-full border-4 border-[#78e8fa] text-4xl text-[#78e8fa]">
            ✓
          </span>
          <p className="mt-8 text-xl">
            Week {session.week} / {session.dayName}
          </p>
          <p className="mt-3 text-sm text-[var(--muted)]">
            今日のトレーニングを記録しました。
          </p>
        </section>
      ) : null}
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
    </>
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
      <div className="md:hidden">
        <MobileWorkoutSession workout={workout} onChanged={onChanged} />
      </div>
      <div className="hidden md:contents">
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
      </div>
    </section>
  );
}

function MobileWorkoutSession({
  workout,
  onChanged,
}: {
  workout: Workout;
  onChanged: () => void;
}) {
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const savedExercise = window.sessionStorage.getItem(
      `setline-exercise-${workout.id}`,
    );
    const savedStart = window.sessionStorage.getItem(
      `setline-set-start-${workout.id}`,
    );
    if (savedExercise) setExerciseId(savedExercise);
    if (savedStart) setStartedAt(Number(savedStart));
  }, [workout.id]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const available = workout.exercises.filter((exercise) =>
    exercise.sets.some((set) => set.status === "pending"),
  );
  const selected = workout.exercises.find(
    (exercise) => exercise.id === exerciseId,
  );
  const pending = selected?.sets.find((set) => set.status === "pending");
  const completed = selected?.sets
    .filter((set) => set.status === "completed")
    .at(-1);
  const selectedHasRest = Boolean(
    completed &&
      pending &&
      workout.restEndsAt !== null &&
      workout.restEndsAt === completed.restEndsAt,
  );
  const allDone = available.length === 0;
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState("");
  const candidate =
    available.find((exercise) => exercise.id === candidateId) ?? available[0];
  const candidateIndex = available.findIndex(
    (exercise) => exercise.id === candidate?.id,
  );
  const elapsed =
    startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
  const timerText = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  async function finish() {
    if (finishing) return;
    setFinishing(true);
    setFinishError("");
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
          action: "complete",
          quickReview: null,
          note: null,
        },
      });
      window.sessionStorage.setItem("setline-just-completed", workout.id);
      window.sessionStorage.removeItem(`setline-exercise-${workout.id}`);
      window.sessionStorage.removeItem(`setline-set-start-${workout.id}`);
      onChanged();
    } catch {
      setFinishError(
        "セッションを完了できませんでした。最新状態を確認してください。",
      );
    } finally {
      setFinishing(false);
    }
  }

  if (workout.status === "paused") {
    return <WorkoutActions workout={workout} onChanged={onChanged} />;
  }
  if (allDone && !selected) {
    return (
      <div className="sp-workout-screen text-center">
        <h1 className="text-3xl font-semibold">すべてのセットが終了しました</h1>
        <p className="mt-4 text-[var(--muted)]">記録を保存して終了します。</p>
        {finishError ? (
          <p className="mt-4 text-[var(--danger)]" role="alert">
            {finishError}
          </p>
        ) : null}
        <button
          className="sp-primary-button"
          type="button"
          disabled={finishing}
          onClick={finish}
        >
          トレーニングを完了
        </button>
      </div>
    );
  }
  if (!selected || !pending || (!startedAt && !selectedHasRest)) {
    return (
      <div className="sp-workout-screen">
        <header className="text-center">
          <h1 className="text-2xl font-semibold">
            {selected && !pending ? "セット実績と次の種目" : "今から行う種目"}
          </h1>
          <p className="mt-2 text-sm text-[var(--muted)]">
            上下にスワイプして種目を選択します。
          </p>
        </header>
        {selected && !pending && completed ? (
          <section>
            <h2 className="text-center text-lg font-medium">
              {selected.exercise.name} の結果
            </h2>
            <SetEditor
              key={completed.id}
              workout={workout}
              exercise={selected}
              set={completed}
              disabled={false}
              onChanged={onChanged}
              mobile
            />
          </section>
        ) : null}
        {finishError ? (
          <p className="text-sm text-[var(--danger)]" role="alert">
            {finishError}
          </p>
        ) : null}
        {allDone ? (
          <button
            className="sp-primary-button"
            type="button"
            disabled={finishing}
            onClick={finish}
          >
            トレーニングを完了
          </button>
        ) : (
          <>
            <div className="sp-exercise-picker">
              <div className="number-wheel-frame w-full">
                <div className="number-wheel-selection" aria-hidden="true" />
                <div
                  key={workout.id}
                  className="number-wheel-list"
                  role="listbox"
                  aria-label="今から行う種目"
                  tabIndex={0}
                  ref={(node) => {
                    if (node && !node.dataset.initialized) {
                      node.scrollTop = candidateIndex * 48;
                      node.dataset.initialized = "true";
                    }
                  }}
                  onScroll={(event) => {
                    const index = Math.max(
                      0,
                      Math.min(
                        available.length - 1,
                        Math.round(event.currentTarget.scrollTop / 48),
                      ),
                    );
                    setCandidateId(available[index]?.id ?? null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                      return;
                    event.preventDefault();
                    const index = Math.max(
                      0,
                      Math.min(
                        available.length - 1,
                        candidateIndex + (event.key === "ArrowDown" ? 1 : -1),
                      ),
                    );
                    setCandidateId(available[index]?.id ?? null);
                    event.currentTarget.scrollTop = index * 48;
                  }}
                >
                  {available.map((exercise) => (
                    <button
                      key={exercise.id}
                      type="button"
                      role="option"
                      aria-selected={candidate?.id === exercise.id}
                      className="number-wheel-option"
                      onClick={(event) => {
                        setCandidateId(exercise.id);
                        event.currentTarget.parentElement?.scrollTo({
                          top: available.indexOf(exercise) * 48,
                          behavior: "smooth",
                        });
                      }}
                    >
                      {exercise.exercise.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <button
              className="sp-primary-button"
              type="button"
              onClick={() => {
                setExerciseId(candidate.id);
                window.sessionStorage.setItem(
                  `setline-exercise-${workout.id}`,
                  candidate.id,
                );
                const now = Date.now();
                setStartedAt(now);
                window.sessionStorage.setItem(
                  `setline-set-start-${workout.id}`,
                  String(now),
                );
              }}
            >
              この種目を始める
            </button>
          </>
        )}
        <details className="mt-4 text-sm text-[var(--muted)]">
          <summary>セッション操作</summary>
          <WorkoutActions workout={workout} onChanged={onChanged} />
        </details>
      </div>
    );
  }
  if (selectedHasRest && completed) {
    return (
      <div className="sp-workout-screen">
        <h1 className="text-center text-xl font-semibold">
          {selected.exercise.name}
        </h1>
        <RestTimer
          workout={workout}
          onChanged={() => {
            const now = Date.now();
            setStartedAt(now);
            window.sessionStorage.setItem(
              `setline-set-start-${workout.id}`,
              String(now),
            );
            onChanged();
          }}
          mobile
        />
        <div className="mt-6 text-center">
          <p className="text-sm text-[var(--muted)]">このセットの結果</p>
          <p className="mt-2 text-xl">
            {completed.actualRep ??
              `左${completed.leftRep}・右${completed.rightRep}`}{" "}
            REP / RPE {completed.rpe}
          </p>
          <SetEditor
            workout={workout}
            exercise={selected}
            set={completed}
            disabled={false}
            onChanged={() => {
              const now = Date.now();
              setStartedAt(now);
              window.sessionStorage.setItem(
                `setline-set-start-${workout.id}`,
                String(now),
              );
              onChanged();
            }}
            mobile
          />
        </div>
      </div>
    );
  }
  return (
    <div className="sp-workout-screen">
      <header className="text-center">
        <h1 className="text-2xl font-semibold">{selected.exercise.name}</h1>
        <p className="mt-2">
          SET {pending.orderIndex + 1} /{" "}
          {selected.sets.filter((set) => set.kind === pending.kind).length}
        </p>
      </header>
      <p className="text-center text-sm text-[var(--muted)]">推奨重量・回数</p>
      <p className="sp-recommendation">
        {(pending.recommendedWeightGrams ?? 0) / 1000} kg ×{" "}
        {pending.recommendedRep ?? 0} REP
      </p>
      <SetEditor
        key={pending.id}
        workout={workout}
        exercise={selected}
        set={pending}
        disabled={false}
        onChanged={() => {
          setStartedAt(null);
          window.sessionStorage.removeItem(`setline-set-start-${workout.id}`);
          onChanged();
        }}
        mobile
        timerText={timerText}
      />
    </div>
  );
}

function SetEditor({
  workout,
  exercise,
  set,
  disabled,
  onChanged,
  mobile = false,
  timerText,
}: {
  workout: Workout;
  exercise: Workout["exercises"][number];
  set: WorkoutSet;
  disabled: boolean;
  onChanged: () => void;
  mobile?: boolean;
  timerText?: string;
}) {
  const previous = exercise.recommendation.previous;
  const bestCurrent = exercise.sets
    .filter((item) => item.kind === "work" && item.status === "completed")
    .sort(
      (a, b) =>
        (b.actualWeightGrams ?? 0) - (a.actualWeightGrams ?? 0) ||
        (b.actualRep ?? Math.min(b.leftRep ?? 0, b.rightRep ?? 0)) -
          (a.actualRep ?? Math.min(a.leftRep ?? 0, a.rightRep ?? 0)),
    )[0];
  const useCurrent =
    bestCurrent &&
    (!previous ||
      (bestCurrent.actualWeightGrams ?? 0) > previous.weightGrams ||
      ((bestCurrent.actualWeightGrams ?? 0) === previous.weightGrams &&
        (bestCurrent.actualRep ??
          Math.min(bestCurrent.leftRep ?? 0, bestCurrent.rightRep ?? 0)) >=
          previous.rep));
  const inheritedWeight = useCurrent
    ? bestCurrent.actualWeightGrams
    : previous?.weightGrams;
  const inheritedRep = useCurrent ? bestCurrent.actualRep : previous?.rep;
  const inheritedLeftRep = useCurrent ? bestCurrent.leftRep : previous?.leftRep;
  const inheritedRightRep = useCurrent
    ? bestCurrent.rightRep
    : previous?.rightRep;
  const [weight, setWeight] = useState(
    String(
      (set.actualWeightGrams ??
        (set.kind === "work" ? inheritedWeight : null) ??
        set.recommendedWeightGrams ??
        0) / 1000,
    ),
  );
  const [rep, setRep] = useState(
    String(
      set.actualRep ??
        (set.kind === "work" ? inheritedRep : null) ??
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
        (set.kind === "work" ? inheritedLeftRep : null) ??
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
        (set.kind === "work" ? inheritedRightRep : null) ??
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
  const [selectedRpe, setSelectedRpe] = useState<number>(
    set.rpe ?? set.targetRpe ?? 7,
  );
  const unilateral = exercise.exercise.weightMode === "unilateral";
  const weightStep = exercise.exercise.minIncrementGrams / 1000;
  const weightStart =
    weightStep < 0.25 ? Math.max(0, Number(weight) - weightStep * 500) : 0;
  const weightEnd =
    weightStep < 0.25
      ? Math.min(1000, Number(weight) + weightStep * 500)
      : Math.min(1000, Math.max(300, Number(weight) + 50));
  const weightValues = useMemo(
    () => numberValues(weightStart, weightEnd, weightStep),
    [weightStart, weightEnd, weightStep],
  );

  async function save(
    action: "complete" | "skip" | "undo" | "edit",
    rpe?: number,
  ) {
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

  if (mobile && set.status === "completed") {
    return (
      <fieldset
        className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border)] pt-4"
        disabled={disabled || busy}
      >
        <legend className="sr-only">このセットの結果を修正</legend>
        <div className="grid gap-1 text-sm">
          重量 kg
          <NumberWheel
            label="重量"
            value={weight}
            values={weightValues}
            onChange={setWeight}
            unit="kg"
            directInput={
              weightStep < 0.25
                ? { min: 0, max: 1000, step: weightStep }
                : undefined
            }
          />
        </div>
        {unilateral ? (
          <>
            <div className="grid gap-1 text-sm">
              左REP
              <NumberWheel
                inline
                label="左REP"
                value={leftRep}
                values={repValues}
                onChange={setLeftRep}
              />
            </div>
            <div className="grid gap-1 text-sm">
              右REP
              <NumberWheel
                inline
                label="右REP"
                value={rightRep}
                values={repValues}
                onChange={setRightRep}
              />
            </div>
          </>
        ) : (
          <div className="grid gap-1 text-sm">
            REP
            <NumberWheel
              inline
              label="REP"
              value={rep}
              values={repValues}
              onChange={setRep}
            />
          </div>
        )}
        <div className="grid gap-1 text-sm">
          RPE
          <NumberWheel
            inline
            label="RPE"
            value={String(selectedRpe)}
            values={rpeOptions}
            onChange={(value) => setSelectedRpe(Number(value))}
          />
        </div>
        <button
          className="col-span-2 min-h-11 rounded-xl border border-[var(--border)]"
          type="button"
          onClick={() => save("edit", selectedRpe)}
        >
          結果を保存
        </button>
        {error ? (
          <p className="col-span-2 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
      </fieldset>
    );
  }

  if (set.status !== "pending") {
    return (
      <div
        className={
          mobile
            ? "mt-4"
            : "rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4"
        }
      >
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
            {mobile ? "このセットを修正" : "Undo"}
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

  if (mobile && set.kind === "work") {
    return (
      <fieldset
        className="flex flex-1 flex-col border-0 p-0"
        disabled={disabled || busy}
      >
        <legend className="sr-only">セット {set.orderIndex + 1}</legend>
        <button
          className="sp-timer-ring sp-timer-start"
          type="button"
          aria-label={`セット経過 ${timerText}。タップしてREST`}
          onClick={() => save("complete", selectedRpe)}
        >
          {timerText}
          <small>タップしてREST</small>
        </button>
        <details className="mt-4 rounded-xl border border-[var(--border)] p-3 text-sm">
          <summary className="cursor-pointer">重量・REP・RPEを調整</summary>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              重量 kg
              <NumberWheel
                inline
                label="重量"
                value={weight}
                values={weightValues}
                onChange={setWeight}
                unit="kg"
                directInput={
                  weightStep < 0.25
                    ? { min: 0, max: 1000, step: weightStep }
                    : undefined
                }
              />
            </div>
            {unilateral ? (
              <>
                <div className="grid gap-1">
                  左REP
                  <NumberWheel
                    inline
                    label="左REP"
                    value={leftRep}
                    values={repValues}
                    onChange={setLeftRep}
                  />
                </div>
                <div className="grid gap-1">
                  右REP
                  <NumberWheel
                    inline
                    label="右REP"
                    value={rightRep}
                    values={repValues}
                    onChange={setRightRep}
                  />
                </div>
              </>
            ) : (
              <div className="grid gap-1">
                REP
                <NumberWheel
                  inline
                  label="REP"
                  value={rep}
                  values={repValues}
                  onChange={setRep}
                />
              </div>
            )}
            <div className="grid gap-1">
              RPE
              <NumberWheel
                inline
                label="RPE"
                value={String(selectedRpe)}
                values={rpeOptions}
                onChange={(value) => setSelectedRpe(Number(value))}
              />
            </div>
          </div>
        </details>
        <details className="mt-4 text-sm text-[var(--muted)]">
          <summary>このセットをスキップ</summary>
          <label className="mt-3 grid gap-1">
            理由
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
          <label className="mt-3 grid gap-1">
            メモ{skipReason === "other" ? "（必須）" : "（任意）"}
            <input
              className={inputClass}
              value={skipNote}
              onChange={(event) => setSkipNote(event.target.value)}
            />
          </label>
          <button
            className="mt-3 min-h-11 rounded-xl border border-[var(--border)] px-4"
            type="button"
            disabled={skipReason === "other" && !skipNote.trim()}
            onClick={() => save("skip")}
          >
            スキップ
          </button>
          {skipReason === "pain" ? (
            <p className="mt-2 text-[var(--warning)]">
              痛みが続く場合は無理に再開せず、必要に応じて専門家へ相談してください。
            </p>
          ) : null}
        </details>
        {error ? (
          <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
      </fieldset>
    );
  }

  return (
    <fieldset
      className={
        mobile
          ? "mt-4 border-0 p-0"
          : "rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-4"
      }
      disabled={disabled || busy}
    >
      <legend className="px-1 text-sm font-medium">
        {set.kind === "warmup"
          ? "ウォームアップ"
          : `セット ${set.orderIndex + 1}`}
      </legend>
      <div
        className={
          mobile ? "grid grid-cols-2 gap-3" : "mt-2 grid gap-3 sm:grid-cols-3"
        }
      >
        <div className="grid gap-1 text-sm">
          重量（kg）
          {mobile ? (
            <NumberWheel
              label="重量"
              value={weight}
              values={weightValues}
              onChange={setWeight}
              unit="kg"
              directInput={
                weightStep < 0.25
                  ? { min: 0, max: 1000, step: weightStep }
                  : undefined
              }
            />
          ) : (
            <input
              aria-label="重量（kg）"
              className={inputClass}
              type="number"
              min="0"
              step={weightStep}
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
            />
          )}
        </div>
        {unilateral ? (
          <>
            <div className="grid gap-1 text-sm">
              左REP
              {mobile ? (
                <NumberWheel
                  inline
                  label="左REP"
                  value={leftRep}
                  values={repValues}
                  onChange={setLeftRep}
                />
              ) : (
                <input
                  aria-label="左REP"
                  className={inputClass}
                  type="number"
                  min="0"
                  value={leftRep}
                  onChange={(event) => setLeftRep(event.target.value)}
                />
              )}
            </div>
            <div className="grid gap-1 text-sm">
              右REP
              {mobile ? (
                <NumberWheel
                  inline
                  label="右REP"
                  value={rightRep}
                  values={repValues}
                  onChange={setRightRep}
                />
              ) : (
                <input
                  aria-label="右REP"
                  className={inputClass}
                  type="number"
                  min="0"
                  value={rightRep}
                  onChange={(event) => setRightRep(event.target.value)}
                />
              )}
            </div>
          </>
        ) : (
          <div className="grid gap-1 text-sm">
            REP
            {mobile ? (
              <NumberWheel
                inline
                label="REP"
                value={rep}
                values={repValues}
                onChange={setRep}
              />
            ) : (
              <input
                aria-label="REP"
                className={inputClass}
                type="number"
                min="0"
                value={rep}
                onChange={(event) => setRep(event.target.value)}
              />
            )}
          </div>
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
      ) : mobile ? (
        <button
          className="sp-timer-ring sp-timer-start"
          type="button"
          aria-label={`セット経過 ${timerText}。タップしてウォームアップ完了`}
          onClick={() => save("complete")}
        >
          {timerText}
          <small>タップしてセット完了</small>
        </button>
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
  mobile = false,
}: {
  workout: Workout;
  onChanged: () => void;
  mobile?: boolean;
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
  const restingSet = workout.exercises
    .flatMap((exercise) => exercise.sets)
    .find((set) => set.restEndsAt === workout.restEndsAt && set.completedAt);
  const elapsedSeconds = restingSet?.completedAt
    ? Math.max(0, Math.floor((now - restingSet.completedAt) / 1000))
    : 0;
  const restDuration = restingSet?.completedAt
    ? ((restingSet.restEndsAt ?? now) - restingSet.completedAt) / 1000
    : 0;
  const restProgress =
    restDuration > 0 ? Math.min(100, (seconds / restDuration) * 100) : 0;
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
      className={
        mobile
          ? "mt-6 text-center"
          : "sticky top-3 z-10 rounded-xl border border-[var(--foreground)] bg-[var(--surface-2)] p-4"
      }
      aria-label="休憩タイマー"
    >
      {mobile ? (
        <>
          <p className="text-2xl font-semibold">
            {seconds > 0 ? "休憩中" : "休憩終了"}
          </p>
          {seconds > 0 ? (
            <p className="mt-1 text-sm text-[var(--muted)]">
              残り {Math.floor(seconds / 60)}:
              {String(seconds % 60).padStart(2, "0")}
            </p>
          ) : (
            <p className="mt-1 text-sm text-[var(--muted)]">
              {Math.floor(elapsedSeconds / 60)}:
              {String(elapsedSeconds % 60).padStart(2, "0")} 経過
            </p>
          )}
          <button
            className="sp-timer-ring sp-timer-start sp-rest-ring"
            type="button"
            style={{
              background: `conic-gradient(#78e8fa ${restProgress}%, var(--surface-2) ${restProgress}%)`,
            }}
            aria-label={`休憩残り ${seconds}秒。タップして次のセットへ`}
            onClick={() => change("end-rest")}
          >
            <span>
              {seconds === 0
                ? "START"
                : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
            </span>
            <small>タップして次のセットへ</small>
          </button>
          <div className="mt-3 flex justify-center gap-3 text-sm">
            <button type="button" onClick={() => change("adjust-rest", -30)}>
              −30秒
            </button>
            <button type="button" onClick={() => change("adjust-rest", 30)}>
              ＋30秒
            </button>
            <button
              type="button"
              aria-pressed={muted}
              onClick={() => setMuted((value) => !value)}
            >
              {muted ? "音を出す" : "消音"}
            </button>
          </div>
          {error ? (
            <p className="mt-2 text-[var(--danger)]" role="alert">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2">
              <IconClock aria-hidden="true" size={20} /> REST{" "}
              <span className="text-2xl font-semibold" aria-hidden="true">
                {seconds > 0
                  ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
                  : "休憩終了"}
              </span>
              {seconds === 0 ? (
                <output className="sr-only">休憩終了</output>
              ) : null}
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
        </>
      )}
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
