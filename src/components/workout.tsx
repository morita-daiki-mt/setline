import { Button } from "@heroui/react";
import {
  IconClock,
  IconPlayerPause,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { NumberWheel, numberValues } from "#/components/number-wheel";
import { recordStatusLabels, statusLabels } from "#/components/workout-labels";
import { recommendationReasonText } from "#/domain/recommendation";
import { rpeValues, skipReasons } from "#/domain/workouts";
import { unwrapServerResponse } from "#/lib/server-response";
import { type CachedDashboard, getDeviceIdentity } from "#/offline/indexed-db";
import { queueAndFlush, startOfflineWorkout } from "#/offline/sync";
import { getOfflineBootstrap } from "#/server/offline-functions";

type Dashboard = CachedDashboard;
type Workout = NonNullable<Dashboard["activeSession"]>;
type RestSound = { muted: boolean; toggle: () => void };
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

function SetTarget({
  exercise,
  set,
}: {
  exercise: Workout["exercises"][number];
  set: WorkoutSet;
}) {
  const targetRpe =
    set.targetRpe ??
    exercise.recommendation.targetRpe ??
    exercise.slot.targetRpe;
  const targetRpeMax = exercise.slot.setTargetRpeMaxes?.[set.orderIndex];
  const range =
    set.kind === "work"
      ? `${exercise.slot.repMin}〜${exercise.slot.repMax}${exercise.slot.repMaxPlus ? "+" : ""}`
      : String(set.recommendedRep ?? 0);
  return (
    <small className="block text-center">
      目標 {range} REP
      {set.kind === "work" && targetRpe != null
        ? ` / RPE ${targetRpe}${targetRpeMax != null && targetRpeMax !== targetRpe ? `〜${targetRpeMax}` : ""}`
        : ""}
    </small>
  );
}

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
  onChanged: () => Promise<void>;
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
  onChanged: () => Promise<void>;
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

  const [alternate, setAlternate] =
    useState<Dashboard["offlineStartTemplate"]>(null);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const template =
    dashboard.offlineStartTemplate?.dayId === dayId
      ? dashboard.offlineStartTemplate
      : alternate;
  const selectedTemplate =
    template?.dayId === dayId &&
    template.ownerId === ownerId &&
    template.week === cycle.currentWeek &&
    template.cycleId === cycle.id &&
    template.sourceFingerprint
      ? template
      : null;
  const menu = selectedTemplate?.exercises;

  async function loadMenu(
    identity: Awaited<ReturnType<typeof getDeviceIdentity>>,
  ) {
    if (!identity) throw new Error("Offline storage is unavailable");
    return unwrapServerResponse(
      await getOfflineBootstrap({
        data: { deviceId: identity.id, deviceName: identity.name, dayId },
      }),
    ).startTemplate;
  }

  const preview = !dayId ? (
    <p className="mt-4 text-center text-sm text-[var(--muted)]">
      今週の未実施のDAYはありません。
    </p>
  ) : !menu ? (
    <button
      type="button"
      disabled={loadingMenu || saving}
      className="mt-3 min-h-11 w-full rounded-xl border border-[var(--border)] text-sm"
      onClick={async () => {
        setLoadingMenu(true);
        setError("");
        try {
          const next = await loadMenu(await getDeviceIdentity(ownerId));
          if (!next) throw new Error("Menu unavailable");
          setAlternate(next);
        } catch {
          setError(
            "メニューを取得できませんでした。通信状態を確認してください。",
          );
        } finally {
          setLoadingMenu(false);
        }
      }}
    >
      {loadingMenu ? "読み込み中…" : "今日のメニューを取得"}
    </button>
  ) : (
    <details
      key={dayId}
      open={template === alternate}
      className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] px-4 text-sm"
    >
      <summary className="cursor-pointer py-3">
        今日のメニュー{" "}
        <span className="float-right text-[var(--muted)]">
          {menu.length}種目 /{" "}
          {menu.reduce(
            (total, exercise) =>
              total + exercise.sets.filter((set) => set.kind === "work").length,
            0,
          )}
          セット
        </span>
      </summary>
      <ol className="border-t border-[var(--border)] py-1">
        {menu.map(({ id, exercise, sets }) => (
          <li key={id} className="flex justify-between gap-2 py-2">
            <span>{exercise.name}</span>
            <span className="shrink-0 text-[var(--muted)]">
              {sets.filter((set) => set.kind === "work").length}セット
            </span>
          </li>
        ))}
      </ol>
    </details>
  );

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
      const template =
        selectedTemplate ??
        (navigator.onLine ? await loadMenu(identity) : null);
      if (
        !template ||
        template.ownerId !== ownerId ||
        template.cycleId !== cycle.id ||
        template.week !== cycle.currentWeek ||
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
            今日に戻る
          </button>
        </div>
      ) : null}
      <div
        className={`sp-workout-screen md:hidden ${showCompletion ? "hidden" : ""}`}
      >
        <header className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm text-[var(--muted)]">
              {cycle.programName}
            </p>
            <h1 className="mt-1 text-xl font-semibold">今日のトレーニング</h1>
          </div>
          <span className="shrink-0 text-sm text-[var(--muted)]">
            W{cycle.currentWeek} / {cycle.weeks}
          </span>
        </header>
        <label className="mt-4 flex items-center gap-4 text-sm">
          <span className="shrink-0 text-[var(--muted)]">
            DAY / W{cycle.currentWeek}
          </span>
          <select
            className={inputClass}
            value={dayId}
            disabled={loadingMenu || saving || !dayId}
            onChange={(event) => {
              setError("");
              setDayId(event.target.value);
            }}
          >
            {availableDays.map((day) => (
              <option key={day.id} value={day.id}>
                {day.name}
              </option>
            ))}
          </select>
        </label>
        {preview}
        <button
          className="sp-timer-ring sp-timer-start"
          type="button"
          disabled={!dayId || saving || loadingMenu || !readinessLoaded}
          onClick={() => start()}
        >
          {saving ? "…" : "START"}
          <small>{saving ? "保存中" : "トレーニングを始める"}</small>
        </button>
        {readinessLoaded ? (
          <div className="grid grid-cols-3 gap-2 pt-5">
            <div className="grid gap-1 text-center text-xs">
              体重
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
              睡眠時間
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
              disabled={loadingMenu || saving || !dayId}
              onChange={(event) => {
                setError("");
                setDayId(event.target.value);
              }}
            >
              {availableDays.map((day) => (
                <option key={day.id} value={day.id}>
                  {day.name}
                  {day.id === cycle.suggestedDayId ? "（おすすめ）" : ""}
                </option>
              ))}
            </select>
          </label>
          {preview}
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
            isDisabled={!dayId || saving || loadingMenu}
            onPress={() => start()}
          >
            {saving ? "開始中…" : "トレーニングを開始"}
          </Button>
        </section>
        {recentSession ? (
          <RecentSession
            session={recentSession}
            onChanged={onChanged}
            showMobileSummary={false}
          />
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
            isDisabled={!dayId || saving || loadingMenu}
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
  onChanged: () => Promise<void>;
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
        <section className="mb-6 flex flex-col items-center text-center md:hidden">
          <h1 className="mt-12 text-3xl font-semibold">お疲れ様でした</h1>
          <span className="mt-8 grid size-20 place-items-center rounded-full border-4 border-[var(--success)] text-4xl text-[var(--success)]">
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
      <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] px-4 pt-4">
        <p className="font-medium">
          Week {session.week} / {session.dayName} /{" "}
          {statusLabels[session.status]}
        </p>
        <details open={!showMobileSummary}>
          <summary className="min-h-11 py-3 text-sm text-[var(--muted)]">
            {session.status === "cancelled" ? "復元する" : "取消の手続き"}
          </summary>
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
            className="my-3"
            variant="secondary"
            isDisabled={session.status !== "cancelled" && !reason.trim()}
            onPress={change}
          >
            {session.status === "cancelled"
              ? "セッションを復元"
              : "セッションを取消"}
          </Button>
        </details>
      </div>
    </>
  );
}

function WorkoutSession({
  workout,
  onChanged,
}: {
  workout: Workout;
  onChanged: () => Promise<void>;
}) {
  const [muted, setMuted] = useState(false);
  const sound = { muted, toggle: () => setMuted((value) => !value) };
  // Both layouts stay mounted, so only the session should schedule audio.
  useEffect(() => {
    if (muted || !workout.restEndsAt) return;
    const delay = workout.restEndsAt - Date.now();
    if (delay <= 0) return;
    const timeout = window.setTimeout(playRestSound, delay);
    return () => window.clearTimeout(timeout);
  }, [muted, workout.restEndsAt]);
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
        <MobileWorkoutSession
          sound={sound}
          workout={workout}
          onChanged={onChanged}
        />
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
            {elapsedMinutes}分 / {statusLabels[workout.status]}
          </p>
        </header>
        {workout.status === "paused" ? (
          <output className="block rounded-xl border border-[var(--warning)] p-4 text-sm">
            一時中断中です。再開するとセットを記録できます。
          </output>
        ) : null}
        {workout.restEndsAt ? (
          <RestTimer sound={sound} workout={workout} onChanged={onChanged} />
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
                <span className="py-1 text-sm text-[var(--muted)]">
                  {recordStatusLabels[exercise.status] ?? exercise.status}
                </span>
              </div>
              <p className="mt-3 text-sm text-[var(--muted)]">
                推薦{" "}
                <strong className="text-xl font-semibold text-[var(--foreground)]">
                  {exercise.recommendation.weightGrams / 1000}kg ×{" "}
                  {exercise.recommendation.rep}REP
                </strong>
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
                  {exercise.recommendation.usedSetIds?.length ? (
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
  sound,
}: {
  sound: RestSound;
  workout: Workout;
  onChanged: () => Promise<void>;
}) {
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [preparingSetId, setPreparingSetId] = useState<string | null>(null);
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
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const available = workout.exercises.filter((exercise) =>
    exercise.sets.some((set) => set.status === "pending"),
  );
  const workSets = workout.exercises.flatMap((exercise) =>
    exercise.sets.filter((set) => set.kind === "work"),
  );
  const remaining = workSets.filter((set) => set.status === "pending").length;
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
  const [editingResult, setEditingResult] = useState(false);
  const candidate =
    available.find((exercise) => exercise.id === candidateId) ?? available[0];
  const candidatePending = candidate?.sets.find(
    (set) => set.status === "pending",
  );
  const candidateIndex = available.findIndex(
    (exercise) => exercise.id === candidate?.id,
  );
  const elapsed =
    startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
  const timerText = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  function startSet() {
    const start = Date.now();
    setNow(start);
    setStartedAt(start);
    setPreparingSetId(null);
    window.sessionStorage.setItem(
      `setline-set-start-${workout.id}`,
      String(start),
    );
  }

  if (workout.status === "paused") {
    return <WorkoutActions workout={workout} onChanged={onChanged} />;
  }
  if (
    !selected ||
    !pending ||
    (startedAt === null && !selectedHasRest && preparingSetId !== pending.id)
  ) {
    return (
      <div className="sp-workout-screen">
        <header className="text-center">
          <div className="mb-5 text-sm text-[var(--muted)]">
            <p className="flex justify-between gap-2">
              <span>
                W{workout.week} / {workout.dayName}
              </span>
              <span className="shrink-0">
                残り {remaining} / {workSets.length} セット
              </span>
            </p>
            <progress
              className="mt-2 block h-1 w-full"
              aria-label="ワークセットの進み具合"
              value={workSets.length - remaining}
              max={workSets.length || 1}
            />
          </div>
          <h1 className="text-2xl font-semibold">
            {allDone
              ? "すべてのセットが終了しました"
              : selected && !pending
                ? "セット実績と次の種目"
                : "今から行う種目"}
          </h1>
          {!allDone && (
            <p className="mt-2 text-sm text-[var(--muted)]">
              {available.length > 1
                ? "タップまたは上下のスワイプで選択"
                : "残り1種目"}
            </p>
          )}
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
              onEditingResult={setEditingResult}
              disabled={false}
              onChanged={onChanged}
              mobile
            />
          </section>
        ) : null}
        {allDone ? (
          <WorkoutActions
            workout={workout}
            onChanged={onChanged}
            mobileFinish
            editingResult={editingResult}
          />
        ) : (
          <>
            <div className="sp-exercise-picker min-h-48 text-center">
              {available.length === 1 ? (
                <h2 className="text-2xl font-semibold">
                  {candidate.exercise.name}
                </h2>
              ) : (
                <div className="number-wheel-frame w-full">
                  <div className="number-wheel-selection" aria-hidden="true" />
                  <div
                    key={workout.id}
                    className="number-wheel-list"
                    role="listbox"
                    aria-label="今から行う種目"
                    aria-activedescendant={`candidate-${candidateIndex}`}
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
                    {available.map((exercise, index) => (
                      <button
                        key={exercise.id}
                        type="button"
                        role="option"
                        id={`candidate-${index}`}
                        tabIndex={-1}
                        aria-selected={candidate?.id === exercise.id}
                        className="number-wheel-option"
                        onClick={(event) => {
                          setCandidateId(exercise.id);
                          event.currentTarget.parentElement?.scrollTo({
                            top: index * 48,
                          });
                        }}
                      >
                        {exercise.exercise.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {candidatePending && (
                <div className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-4">
                  <p className="text-sm text-[var(--muted)]">
                    {candidatePending.kind === "warmup"
                      ? "ウォームアップ"
                      : "ワークセット"}{" "}
                    {candidatePending.orderIndex + 1} /{" "}
                    {
                      candidate.sets.filter(
                        (set) => set.kind === candidatePending.kind,
                      ).length
                    }
                    {candidatePending.restSeconds > 0 &&
                      `　休憩 ${candidatePending.restSeconds}秒`}
                  </p>
                  <p className="mt-2 text-2xl font-semibold">
                    推奨 {(candidatePending.recommendedWeightGrams ?? 0) / 1000}{" "}
                    kg × {candidatePending.recommendedRep} REP
                  </p>
                  {candidate.recommendation.previous && (
                    <p className="mt-2 text-sm text-[var(--muted)]">
                      前回{" "}
                      {candidate.recommendation.previous.weightGrams / 1000} kg
                      × {candidate.recommendation.previous.rep} REP
                    </p>
                  )}
                </div>
              )}
            </div>
            <button
              className="sp-primary-button"
              type="button"
              disabled={editingResult}
              onClick={() => {
                setExerciseId(candidate.id);
                window.sessionStorage.setItem(
                  `setline-exercise-${workout.id}`,
                  candidate.id,
                );
                setPreparingSetId(candidatePending?.id ?? null);
                setStartedAt(null);
                window.sessionStorage.removeItem(
                  `setline-set-start-${workout.id}`,
                );
              }}
            >
              この種目を始める
              {candidatePending ? (
                <SetTarget exercise={candidate} set={candidatePending} />
              ) : null}
            </button>
          </>
        )}
        {!allDone && !editingResult && (
          <details className="mt-4 text-sm text-[var(--muted)]">
            <summary className="min-h-11 cursor-pointer py-3">
              セッション操作
            </summary>
            <WorkoutActions workout={workout} onChanged={onChanged} />
          </details>
        )}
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
          sound={sound}
          workout={workout}
          onChanged={(action) => {
            if (action === "end-rest") startSet();
            onChanged();
          }}
          mobile
          editingResult={editingResult}
          nextSet={{ exercise: selected, set: pending }}
        />
        <div className="mt-4 text-center">
          <p className="text-lg">
            <span className="mr-2 text-sm text-[var(--muted)]">記録済み</span>
            {(completed.actualWeightGrams ?? 0) / 1000} kg ×{" "}
            {completed.actualRep ??
              `左${completed.leftRep}・右${completed.rightRep}`}{" "}
            REP {completed.rpe != null && `/ RPE ${completed.rpe}`}
          </p>
          <SetEditor
            workout={workout}
            exercise={selected}
            set={completed}
            onEditingResult={setEditingResult}
            disabled={false}
            onChanged={onChanged}
            mobile
          />
        </div>
      </div>
    );
  }
  return (
    <div className="sp-workout-screen">
      <header className="text-center [overflow-wrap:anywhere]">
        <h1 className="text-2xl font-semibold">{selected.exercise.name}</h1>
        <div className="flex min-h-11 flex-wrap items-center justify-center gap-x-4 text-sm">
          <p>
            {pending.kind === "warmup" ? "ウォームアップ" : "ワークセット"}{" "}
            {pending.orderIndex + 1} /{" "}
            {selected.sets.filter((set) => set.kind === pending.kind).length}
          </p>
          {startedAt === null ? (
            <button
              type="button"
              className="min-h-11 text-[var(--muted)] underline underline-offset-4"
              onClick={() => setPreparingSetId(null)}
            >
              種目選択に戻る
            </button>
          ) : (
            <span className="text-[var(--accent)]">計測中</span>
          )}
        </div>
        <p className="text-sm text-[var(--muted)]">
          推奨 {(pending.recommendedWeightGrams ?? 0) / 1000} kg ×{" "}
          {pending.recommendedRep ?? 0} REP
        </p>
      </header>
      <SetEditor
        key={pending.id}
        workout={workout}
        exercise={selected}
        set={pending}
        disabled={false}
        onChanged={async () => {
          window.sessionStorage.removeItem(`setline-set-start-${workout.id}`);
          await onChanged();
          setStartedAt(null);
        }}
        mobile
        onStart={startedAt === null ? startSet : undefined}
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
  onStart,
  onEditingResult,
}: {
  onEditingResult?: (editing: boolean) => void;
  workout: Workout;
  exercise: Workout["exercises"][number];
  set: WorkoutSet;
  disabled: boolean;
  onChanged: () => Promise<void>;
  mobile?: boolean;
  timerText?: string;
  onStart?: () => void;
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
  const initialRpe =
    set.rpe ??
    set.targetRpe ??
    exercise.recommendation.targetRpe ??
    exercise.slot.targetRpe ??
    7;
  const [selectedRpe, setSelectedRpe] = useState<number>(initialRpe);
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
      await onChanged();
    } catch {
      setError("セットを保存できませんでした。入力値を確認してください。");
    } finally {
      setBusy(false);
    }
  }

  const work = set.kind === "work";
  const dirty =
    set.status === "completed" &&
    (Math.round(Number(weight) * 1000) !== (set.actualWeightGrams ?? 0) ||
      (unilateral
        ? Number(leftRep) !== set.leftRep || Number(rightRep) !== set.rightRep
        : Number(rep) !== set.actualRep) ||
      (work && selectedRpe !== initialRpe));
  useEffect(() => {
    if (!onEditingResult) return;
    onEditingResult(dirty || busy);
    return () => onEditingResult(false);
  }, [dirty, busy, onEditingResult]);

  if (set.status !== "pending" && !(mobile && set.status === "completed")) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 rounded-lg bg-[var(--surface-2)] px-4 py-1 text-sm">
        <p className="text-[var(--muted)]">
          {set.kind === "warmup" ? "ウォームアップ" : "セット"}{" "}
          {set.orderIndex + 1} / {recordStatusLabels[set.status]}
        </p>
        {set.status === "completed" ? (
          <p>
            {(set.actualWeightGrams ?? 0) / 1000}kg ×{" "}
            {unilateral
              ? `左${set.leftRep}・右${set.rightRep}REP`
              : `${set.actualRep}REP`}
            {set.rpe ? ` / RPE ${set.rpe}` : ""}
          </p>
        ) : (
          <p>
            {set.skipReason
              ? skipLabels[set.skipReason as keyof typeof skipLabels]
              : "スキップ"}
          </p>
        )}
        <Button
          className="ml-auto min-h-11"
          variant="ghost"
          isDisabled={disabled || busy}
          onPress={() => save("undo")}
        >
          記録を戻す
        </Button>
        {error && (
          <p role="alert" className="w-full text-[var(--danger)]">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (mobile) {
    const finishLabel = !work
      ? "ウォームアップ完了"
      : exercise.sets.some(
            (other) => other.id !== set.id && other.status === "pending",
          )
        ? "REST"
        : "種目完了";
    const timerButton = (
      <button
        className="sp-timer-ring sp-timer-start"
        type="button"
        aria-label={
          onStart
            ? "START"
            : `セット経過 ${timerText}。タップして${finishLabel}`
        }
        onClick={
          onStart ?? (() => save("complete", work ? selectedRpe : undefined))
        }
      >
        {onStart ? "START" : timerText}
        <SetTarget exercise={exercise} set={set} />
        {!onStart && <small>タップして{finishLabel}</small>}
      </button>
    );
    const fields = (
      <div
        className={`mt-3 grid gap-2 text-center ${work && !unilateral ? "grid-cols-3" : "grid-cols-2"}`}
      >
        <div className="grid gap-1">
          重量
          <NumberWheel
            inline={weightStep >= 0.25}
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
        {work && (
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
        )}
      </div>
    );
    if (set.status === "completed") {
      return (
        <fieldset
          className="mt-3 border-t border-[var(--border)] text-center"
          disabled={disabled || busy}
        >
          <legend className="sr-only">このセットの結果を修正</legend>
          {fields}
          <div className="my-3 flex items-center gap-3 text-sm">
            {dirty ? (
              <>
                <span className="sr-only">未保存の変更</span>
                <button
                  type="button"
                  className="min-h-11 shrink-0 px-2 underline"
                  onClick={() => {
                    setWeight(String((set.actualWeightGrams ?? 0) / 1000));
                    setRep(String(set.actualRep ?? 0));
                    setLeftRep(String(set.leftRep ?? 0));
                    setRightRep(String(set.rightRep ?? 0));
                    setSelectedRpe(initialRpe);
                    setError("");
                  }}
                >
                  変更を戻す
                </button>
                <button
                  type="button"
                  className="min-h-11 flex-1 rounded-xl bg-[var(--accent)] font-semibold text-[var(--accent-foreground)]"
                  onClick={() => save("edit", work ? selectedRpe : undefined)}
                >
                  {busy ? "保存中…" : "結果を保存"}
                </button>
              </>
            ) : (
              <output className="w-full py-3 text-center text-[var(--muted)]">
                保存済み
              </output>
            )}
          </div>
          {error && (
            <p className="text-sm text-[var(--danger)]" role="alert">
              {error}
            </p>
          )}
        </fieldset>
      );
    }
    return (
      <fieldset
        className="flex flex-1 flex-col border-0 p-0"
        disabled={disabled || busy}
      >
        <legend className="sr-only">セット {set.orderIndex + 1}</legend>
        {timerButton}
        <details className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-3 text-sm">
          <summary className="cursor-pointer text-center">
            <span className="text-[var(--muted)]">
              {work ? "重量・REP・RPEを調整" : "重量・REPを調整"}
            </span>
            <span className="mt-1 block text-xl font-semibold">
              <span className="sr-only">記録予定 </span>
              {exercise.exercise.weightMode === "assistance" ? "補助 " : ""}
              {weight} kg × {unilateral ? `左${leftRep}・右${rightRep}` : rep}{" "}
              REP{work && ` / RPE ${selectedRpe}`}
            </span>
          </summary>
          {fields}
        </details>
        <details className="mt-4 text-sm text-[var(--muted)]">
          <summary className="min-h-11 cursor-pointer py-3">
            このセットをスキップ
          </summary>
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
      className="min-w-0 border-t border-[var(--border)] py-3"
      disabled={disabled || busy}
    >
      <legend className="px-1 text-sm font-medium">
        {set.kind === "warmup"
          ? "ウォームアップ"
          : `セット ${set.orderIndex + 1}`}
      </legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1 text-sm">
          重量（kg）
          <input
            aria-label="重量（kg）"
            className={inputClass}
            type="number"
            min="0"
            step={weightStep}
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
          />
        </div>
        {unilateral ? (
          <>
            <div className="grid gap-1 text-sm">
              左REP
              <input
                aria-label="左REP"
                className={inputClass}
                type="number"
                min="0"
                value={leftRep}
                onChange={(event) => setLeftRep(event.target.value)}
              />
            </div>
            <div className="grid gap-1 text-sm">
              右REP
              <input
                aria-label="右REP"
                className={inputClass}
                type="number"
                min="0"
                value={rightRep}
                onChange={(event) => setRightRep(event.target.value)}
              />
            </div>
          </>
        ) : (
          <div className="grid gap-1 text-sm">
            REP
            <input
              aria-label="REP"
              className={inputClass}
              type="number"
              min="0"
              value={rep}
              onChange={(event) => setRep(event.target.value)}
            />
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
                variant={rpe === selectedRpe ? "primary" : "secondary"}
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
  sound,
  onChanged,
  mobile = false,
  nextSet,
  editingResult,
}: {
  editingResult?: boolean;
  sound: RestSound;
  workout: Workout;
  onChanged: (action: "adjust-rest" | "end-rest") => void;
  mobile?: boolean;
  nextSet?: { exercise: Workout["exercises"][number]; set: WorkoutSet };
}) {
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(
    0,
    Math.ceil(((workout.restEndsAt ?? now) - now) / 1000),
  );
  const next =
    nextSet ??
    workout.exercises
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
      onChanged(action);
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
          ? "mt-2 text-center"
          : "sticky top-3 z-10 rounded-xl border border-[var(--foreground)] bg-[var(--surface-2)] p-4"
      }
      aria-label="休憩タイマー"
    >
      {mobile ? (
        <>
          <div className="flex flex-wrap items-center justify-center gap-x-3">
            <output className="font-semibold">
              {seconds > 0 ? "休憩中" : "休憩終了"}
            </output>
            <p className="text-sm text-[var(--muted)]">
              {seconds > 0 && next
                ? `次はセット ${next.set.orderIndex + 1}`
                : `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")} 経過`}
            </p>
          </div>
          <button
            className="sp-timer-ring sp-timer-start sp-rest-ring"
            type="button"
            style={{
              background: `conic-gradient(var(--accent) ${restProgress}%, var(--surface-2) ${restProgress}%)`,
            }}
            disabled={editingResult}
            aria-label={`休憩残り ${seconds}秒。${editingResult ? "結果を保存してください" : "タップして次のセットへ"}`}
            onClick={() => change("end-rest")}
          >
            <span>
              {seconds === 0
                ? "START"
                : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
            </span>
            {next ? (
              <SetTarget exercise={next.exercise} set={next.set} />
            ) : null}
            <small>
              {editingResult
                ? "結果を保存してください"
                : "タップして次のセットへ"}
            </small>
          </button>
          <div className="grid grid-cols-3 gap-2 text-sm [&>button]:min-h-12 [&>button]:rounded-xl [&>button]:bg-[var(--surface-2)]">
            <button type="button" onClick={() => change("adjust-rest", -30)}>
              −30秒
            </button>
            <button type="button" onClick={() => change("adjust-rest", 30)}>
              ＋30秒
            </button>
            <button
              type="button"
              aria-pressed={sound.muted}
              onClick={sound.toggle}
            >
              {sound.muted ? "音を出す" : "消音"}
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
                aria-pressed={sound.muted}
                onPress={sound.toggle}
              >
                {sound.muted ? "音を出す" : "消音"}
              </Button>
              <Button
                size="sm"
                className="h-auto flex-col py-2"
                onPress={() => change("end-rest")}
              >
                今すぐ開始
                {next ? (
                  <SetTarget exercise={next.exercise} set={next.set} />
                ) : null}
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
  mobileFinish = false,
  editingResult,
}: {
  mobileFinish?: boolean;
  editingResult?: boolean;
  workout: Workout;
  onChanged: () => Promise<void>;
}) {
  const sets = workout.exercises.flatMap((exercise) => exercise.sets);
  const allDone = sets.every((set) => set.status !== "pending");
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState<(typeof skipReasons)[number]>("time");
  const [quickReview, setQuickReview] = useState("");
  const [note, setNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [error, setError] = useState("");
  async function act(
    action: "pause" | "resume" | "complete" | "partial" | "cancel",
  ) {
    if (saving || editingResult) return;
    setSaving(true);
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
      if (mobileFinish && action === "complete") {
        window.sessionStorage.setItem("setline-just-completed", workout.id);
        window.sessionStorage.removeItem(`setline-exercise-${workout.id}`);
        window.sessionStorage.removeItem(`setline-set-start-${workout.id}`);
      }
      onChanged();
    } catch {
      setError(
        "セッションを更新できませんでした。セットの状態を確認してください。",
      );
    } finally {
      setSaving(false);
    }
  }
  const review = (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="grid gap-2 text-sm">
        クイックレビュー（任意）
        <input
          className={inputClass}
          maxLength={120}
          value={quickReview}
          onChange={(event) => setQuickReview(event.target.value)}
        />
      </label>
      <label className="grid gap-2 text-sm">
        メモ（任意）
        <input
          className={inputClass}
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
    </div>
  );
  const controls = (
    <fieldset className="min-w-0" disabled={saving || editingResult}>
      {workout.status === "paused" ? (
        <Button className="mt-4 gap-2" onPress={() => act("resume")}>
          <IconPlayerPlay aria-hidden="true" size={18} />
          再開
        </Button>
      ) : (
        <>
          {!mobileFinish && review}
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              className="gap-2"
              onPress={() => act("pause")}
            >
              <IconPlayerPause aria-hidden="true" size={18} />
              一時中断
            </Button>
            {!mobileFinish && (
              <Button isDisabled={!allDone} onPress={() => act("complete")}>
                完了
              </Button>
            )}
          </div>
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <p className="text-sm font-medium">残りをスキップして部分完了</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <select
                aria-label="部分完了の理由"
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
    </fieldset>
  );
  if (mobileFinish) {
    const work = sets.filter((set) => set.kind === "work");
    const done = work.filter((set) => set.status === "completed").length;
    return (
      <div className="mt-auto">
        <p className="mt-4 text-center text-sm text-[var(--muted)]">
          ワークセット　実施 {done} / スキップ {work.length - done}
        </p>
        <details className="my-3 rounded-xl border border-[var(--border)] px-3 open:pb-3">
          <summary className="py-3 text-sm">レビューとメモ（任意）</summary>
          {review}
        </details>
        {error && (
          <p className="mb-3 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="sp-primary-button"
          disabled={!allDone || saving || editingResult}
          onClick={() => act("complete")}
        >
          {saving ? "保存中…" : "トレーニングを完了"}
        </button>
        <details className="mt-2 text-sm text-[var(--muted)]">
          <summary className="min-h-11 py-3">セッション操作</summary>
          {controls}
        </details>
      </div>
    );
  }
  return (
    <section
      className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
      aria-label="セッション操作"
    >
      <h2 className="text-lg font-medium">セッション操作</h2>
      {controls}
      {error ? (
        <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
