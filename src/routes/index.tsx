import { Button } from "@heroui/react";
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { NumberWheel, numberValues } from "#/components/number-wheel";
import { WorkoutToday } from "#/components/workout";
import { targetAfterExerciseChange, weightModes } from "#/domain/cycles";
import type { Rpe } from "#/domain/workouts";
import { unwrapServerResponse } from "#/lib/server-response";
import {
  type CachedDashboard,
  clearOfflineData,
  getCachedOwnerId,
  getDeviceIdentity,
  loadCachedDashboard,
  saveDashboard,
} from "#/offline/indexed-db";
import { isSyncing, subscribeSync } from "#/offline/sync";
import { getSession } from "#/server/auth-functions";
import {
  confirmCycle,
  createCycleDraft,
  createProgram,
  ensureStarterProgram,
  getWeekOneMenu,
  manageExercise,
  updateWeekOneMenu,
} from "#/server/cycle-functions";
import { getOfflineBootstrap } from "#/server/offline-functions";
import { getWorkoutDashboard } from "#/server/workout-functions";

function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => ({
    programId:
      typeof search.programId === "string" && search.programId.trim()
        ? search.programId
        : undefined,
  }),
  beforeLoad: async () => {
    try {
      const session = await getSession();
      if (!session) {
        await clearOfflineData();
        throw redirect({ to: "/login", search: { error: undefined } });
      }
      return session;
    } catch (error) {
      const ownerId = await getCachedOwnerId();
      if (ownerId && (await loadCachedDashboard(ownerId))) {
        return { user: { id: ownerId, name: "オフライン" } };
      }
      throw error;
    }
  },
  loaderDeps: ({ search }) => ({ programId: search.programId }),
  loader: async ({ deps, context }) => {
    const ownerId = context.user.id;
    const identity = await getDeviceIdentity(ownerId);
    let dashboard: CachedDashboard;
    let offline = false;
    try {
      const bootstrap = identity
        ? unwrapServerResponse(
            await getOfflineBootstrap({
              data: { deviceId: identity.id, deviceName: identity.name },
            }),
          )
        : null;
      dashboard = bootstrap
        ? {
            ...bootstrap.dashboard,
            offlineStartTemplate: bootstrap.startTemplate,
          }
        : unwrapServerResponse(await getWorkoutDashboard({ data: {} }));
      await saveDashboard(dashboard, ownerId);
      dashboard = (await loadCachedDashboard(ownerId)) ?? dashboard;
    } catch (error) {
      const cached = await loadCachedDashboard(ownerId);
      if (!cached) throw error;
      dashboard = cached;
      offline = true;
    }
    const draft =
      dashboard.activeSession || dashboard.cycle || offline
        ? null
        : unwrapServerResponse(await createCycleDraft({ data: deps }));
    return {
      draft,
      dashboard,
    };
  },
  component: Today,
});

type Draft = Awaited<ReturnType<typeof createCycleDraft>>;
type WeekOneMenu = NonNullable<Awaited<ReturnType<typeof getWeekOneMenu>>>;
type Exercise = Draft["exercises"][number];
type Program = NonNullable<Draft["program"]>;
const weightModeLabels = {
  external: "通常の重量",
  "barbell-total": "バーベル（バーを含む総重量）",
  unilateral: "左右別に回数を記録",
  bodyweight: "自重",
  "bodyweight-added": "自重＋追加重量",
  assistance: "補助重量",
};
const setCountValues = numberValues(1, 50, 1);
const repRangeValues = numberValues(1, 100, 1);
const incrementValues = [
  "0.001",
  "0.005",
  "0.01",
  "0.1",
  "0.25",
  "0.5",
  "1",
  "1.25",
  "2.5",
  "5",
  "10",
  "20",
  "25",
  "50",
  "100",
];

type TargetInput = {
  weightKg: string;
  rep: string;
  targetRpe: string;
};

function targetValidation(
  slot: Program["days"][number]["slots"][number],
  selected: Exercise | undefined,
  target: TargetInput,
) {
  if (!selected) {
    return {
      selection: true,
      weight: false,
      rep: false,
      message: "この行の種目を選択してください。",
    };
  }

  const weightKg = Number(target.weightKg);
  const weightFormatInvalid =
    target.weightKg.trim() === "" || !Number.isFinite(weightKg) || weightKg < 0;
  if (weightFormatInvalid) {
    return {
      selection: false,
      weight: true,
      rep: false,
      message: "重量を0以上の数値で入力してください。",
    };
  }

  const weightGrams = Math.round(weightKg * 1000);
  const weightIncrementInvalid =
    !Number.isSafeInteger(weightGrams) ||
    selected.minIncrementGrams <= 0 ||
    weightGrams % selected.minIncrementGrams !== 0;
  if (weightIncrementInvalid) {
    return {
      selection: false,
      weight: true,
      rep: false,
      message: `重量は${selected.minIncrementKg}kg刻みで入力してください。`,
    };
  }

  const rep = Number(target.rep);
  const repInvalid =
    !Number.isInteger(rep) || rep < slot.repMin || rep > slot.repMax;
  if (repInvalid) {
    return {
      selection: false,
      weight: false,
      rep: true,
      message: `REPは${slot.repMin}〜${slot.repMax}の整数で入力してください。`,
    };
  }

  return {
    selection: false,
    weight: false,
    rep: false,
    message: null,
  };
}

function Today() {
  const { draft, dashboard } = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  const router = useRouter();
  const [weekOneMenu, setWeekOneMenu] = useState<WeekOneMenu | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState("");
  useEffect(() => {
    void router.invalidate();
  }, [router]);
  useEffect(() => {
    let wasSyncing = isSyncing();
    return subscribeSync(() => {
      const syncing = isSyncing();
      if (wasSyncing && !syncing) void router.invalidate();
      wasSyncing = syncing;
    });
  }, [router]);
  const search = Route.useSearch();
  const workout = (
    <WorkoutToday
      dashboard={dashboard}
      ownerId={user.id}
      onChanged={() => router.invalidate()}
    />
  );

  async function loadWeekOneMenu() {
    const menu = unwrapServerResponse(await getWeekOneMenu());
    if (!menu) throw new Error("Week 1 menu is unavailable");
    setWeekOneMenu(menu);
  }

  if (dashboard.activeSession || dashboard.cycle) {
    if (
      weekOneMenu &&
      dashboard.cycle?.id === weekOneMenu.cycleId &&
      dashboard.cycle.currentWeek === 1 &&
      !dashboard.activeSession
    ) {
      return (
        <CycleSetup
          key={`${weekOneMenu.cycleId}:edit`}
          draft={weekOneMenu.draft}
          editCycleId={weekOneMenu.cycleId}
          initialRemovedSlotIds={weekOneMenu.removedSlotIds}
          onProgramChange={() => undefined}
          onRefresh={loadWeekOneMenu}
          onCancel={() => setWeekOneMenu(null)}
          onComplete={async () => {
            await router.invalidate();
            setWeekOneMenu(null);
          }}
        />
      );
    }
    return (
      <>
        {workout}
        {dashboard.cycle?.currentWeek === 1 && !dashboard.activeSession ? (
          <div className="mx-auto mt-3 w-full max-w-3xl">
            <button
              className="min-h-11 text-sm text-[#78e8fa] disabled:opacity-50"
              type="button"
              disabled={editLoading}
              onClick={() => {
                setEditError("");
                setEditLoading(true);
                void loadWeekOneMenu()
                  .catch(() =>
                    setEditError(
                      "メニューを読み込めませんでした。通信を確認してください。",
                    ),
                  )
                  .finally(() => setEditLoading(false));
              }}
            >
              {editLoading ? "読み込み中…" : "W1のメニューを編集"}
            </button>
            {editError ? <p role="alert">{editError}</p> : null}
          </div>
        ) : null}
      </>
    );
  }
  if (!draft) return workout;

  if (!draft.program) {
    return <StarterSetup />;
  }

  return (
    <CycleSetup
      key={`${draft.program.id}:${draft.previousCycleId ?? "initial"}`}
      draft={draft as Draft & { program: Program }}
      programId={search.programId}
      onProgramChange={(programId) =>
        router.navigate({
          to: "/",
          search: { programId: programId || undefined },
        })
      }
    />
  );
}

function StarterSetup() {
  const router = useRouter();
  const [error, setError] = useState(false);

  useEffect(() => {
    void ensureStarterProgram()
      .then(() => router.invalidate())
      .catch(() => setError(true));
  }, [router]);

  return (
    <section
      className="sp-cycle-menu mx-auto w-full max-w-4xl"
      aria-live="polite"
    >
      <h1 className="text-2xl font-semibold">DAY 1 のメニュー</h1>
      <p className="mt-4 text-sm text-[var(--muted)]">
        {error ? "メニューを準備できませんでした。" : "メニューを準備中…"}
      </p>
      {error ? (
        <button
          className="sp-primary-button mt-6"
          type="button"
          onClick={() => window.location.reload()}
        >
          再試行
        </button>
      ) : null}
    </section>
  );
}

function ExerciseForm({
  exercise,
  dayId,
  onSaved,
}: {
  exercise?: Exercise;
  dayId?: string;
  onSaved: () => void;
}) {
  const [name, setName] = useState(exercise?.name ?? "");
  const [weightMode, setWeightMode] = useState<Exercise["weightMode"]>(
    exercise?.weightMode ?? "external",
  );
  const [minIncrementKg, setMinIncrementKg] = useState(
    String(exercise?.minIncrementKg ?? 1.25),
  );
  const [note, setNote] = useState(exercise?.note ?? "");
  const [referenceUrl, setReferenceUrl] = useState(
    exercise?.referenceUrl ?? "",
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    setError("");
    setSaved(false);
    setSaving(true);
    try {
      unwrapServerResponse(
        await manageExercise({
          data: {
            ...(exercise ? { id: exercise.id } : {}),
            ...(dayId ? { dayId } : {}),
            name,
            weightMode,
            unit: "kg",
            minIncrementKg: Number(minIncrementKg),
            note: note || null,
            referenceUrl: referenceUrl || null,
          },
        }),
      );
      setSaved(true);
      onSaved();
    } catch {
      setError("種目を保存できませんでした。入力値を確認してください。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset
      className={
        dayId
          ? "min-w-0"
          : "rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
      }
    >
      <legend className={dayId ? "sr-only" : "px-1 text-lg font-medium"}>
        {exercise ? "種目設定を編集" : "種目を追加"}
      </legend>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm sm:col-span-2">
          種目名
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          重量形式
          <select
            className={inputClass}
            value={weightMode}
            onChange={(event) =>
              setWeightMode(event.target.value as Exercise["weightMode"])
            }
          >
            {weightModes.map((mode) => (
              <option key={mode} value={mode}>
                {weightModeLabels[mode]}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-2 text-sm">
          最小刻み（kg）
          <NumberWheel
            label="最小刻み"
            value={minIncrementKg}
            values={incrementValues}
            onChange={setMinIncrementKg}
            unit="kg"
            directInput={{ min: 0.001, max: 100, step: 0.001 }}
          />
        </div>
        <label className="grid gap-2 text-sm sm:col-span-2">
          メモ
          <textarea
            className={inputClass}
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm sm:col-span-2">
          参照URL（任意）
          <input
            className={inputClass}
            type="url"
            value={referenceUrl}
            onChange={(event) => setReferenceUrl(event.target.value)}
          />
        </label>
      </div>
      {error ? (
        <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
      {saved ? (
        <output
          className="mt-3 block text-sm text-[var(--success)]"
          aria-live="polite"
        >
          保存しました。
        </output>
      ) : null}
      <Button
        className="mt-4 min-h-11 w-full"
        isDisabled={saving || !name.trim()}
        onPress={save}
      >
        {saving ? "保存中…" : exercise ? "設定を保存" : "種目を追加"}
      </Button>
    </fieldset>
  );
}

function ProgramForm({
  exercises,
  disabled,
  hasPrograms,
  onSaved,
}: {
  exercises: Exercise[];
  disabled: boolean;
  hasPrograms: boolean;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [dayName, setDayName] = useState("Day 1");
  const [slotName, setSlotName] = useState("Main lift");
  const [setCount, setSetCount] = useState("3");
  const [repMin, setRepMin] = useState("5");
  const [repMax, setRepMax] = useState("8");
  const [selectedExercises, setSelectedExercises] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function toggleExercise(id: string) {
    setSelectedExercises((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
    );
  }

  async function save() {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      unwrapServerResponse(
        await createProgram({
          data: {
            name,
            weeks: 4,
            days: [
              {
                name: dayName,
                slots: [
                  {
                    name: slotName,
                    setCount: Number(setCount),
                    repMin: Number(repMin),
                    repMax: Number(repMax),
                    targetRpe: 8,
                    restMinSeconds: 120,
                    restMaxSeconds: 180,
                    ruleId: null,
                    exerciseIds: selectedExercises,
                  },
                ],
              },
            ],
          },
        }),
      );
      onSaved();
    } catch {
      setError(
        "プログラムを保存できませんでした。各枠に種目を1つ以上選んでください。",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset
      className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
      disabled={disabled}
    >
      <legend className="px-1 text-lg font-medium">
        {hasPrograms ? "プログラムを追加" : "プログラムを登録"}
      </legend>
      {disabled ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          先に種目を1つ追加してください。
        </p>
      ) : null}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm sm:col-span-2">
          プログラム名
          <input
            className={inputClass}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          Day名
          <input
            className={inputClass}
            value={dayName}
            onChange={(event) => setDayName(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          枠名
          <input
            className={inputClass}
            value={slotName}
            onChange={(event) => setSlotName(event.target.value)}
          />
        </label>
        <div className="grid gap-2 text-sm">
          セット数
          <NumberWheel
            label="セット数"
            value={setCount}
            values={setCountValues}
            onChange={setSetCount}
          />
        </div>
        <div className="grid gap-2 text-sm">
          REP下限
          <NumberWheel
            label="REP下限"
            value={repMin}
            values={repRangeValues}
            onChange={setRepMin}
          />
        </div>
        <div className="grid gap-2 text-sm">
          REP上限
          <NumberWheel
            label="REP上限"
            value={repMax}
            values={repRangeValues}
            onChange={setRepMax}
          />
        </div>
      </div>
      <p className="mt-4 text-sm">この枠の選択候補</p>
      <div className="mt-2 grid gap-2">
        {exercises.map((exercise) => (
          <label
            key={exercise.id}
            className="flex min-h-11 items-center gap-3 rounded-lg border border-[var(--border)] px-3 text-sm"
          >
            <input
              type="checkbox"
              checked={selectedExercises.includes(exercise.id)}
              onChange={() => toggleExercise(exercise.id)}
            />
            <span>{exercise.name}</span>
          </label>
        ))}
      </div>
      {error ? (
        <p className="mt-3 text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        className="mt-4 min-h-11 w-full"
        isDisabled={saving || !name.trim()}
        onPress={save}
      >
        {saving ? "保存中…" : "プログラムを保存"}
      </Button>
    </fieldset>
  );
}

function CycleSetup({
  draft,
  programId,
  onProgramChange,
  editCycleId,
  initialRemovedSlotIds = [],
  onRefresh,
  onCancel,
  onComplete,
}: {
  draft: Draft & { program: Program };
  programId?: string;
  onProgramChange: (programId: string) => void;
  editCycleId?: string;
  initialRemovedSlotIds?: string[];
  onRefresh?: () => void | Promise<void>;
  onCancel?: () => void;
  onComplete?: () => void | Promise<void>;
}) {
  const program = draft.program;
  const router = useRouter();
  const slots = program.days.flatMap((day) => day.slots);
  const [selections, setSelections] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      slots.map((slot) => [
        slot.id,
        slot.selectedExerciseId ?? slot.options[0]?.id ?? "",
      ]),
    ),
  );
  const [targets, setTargets] = useState<
    Record<string, { weightKg: string; rep: string; targetRpe: string }>
  >(() =>
    Object.fromEntries(
      slots.map((slot) => [
        slot.id,
        {
          weightKg: String(slot.target.weightKg),
          rep: String(slot.target.rep),
          targetRpe: slot.target.targetRpe ? String(slot.target.targetRpe) : "",
        },
      ]),
    ),
  );
  const [startDate, setStartDate] = useState(() => localDate());
  const [clientMutationId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showExerciseForm, setShowExerciseForm] = useState(false);
  const [mobileDayId, setMobileDayId] = useState(program.days[0]?.id ?? "");
  const [exerciseQuery, setExerciseQuery] = useState("");
  const [mobileSlotId, setMobileSlotId] = useState<string | null>(null);
  const [removedSlotIds, setRemovedSlotIds] = useState<string[]>(
    () => initialRemovedSlotIds,
  );
  const selectionsBySlot: Record<string, string> = Object.fromEntries(
    slots.map((slot) => [
      slot.id,
      selections[slot.id] ??
        slot.selectedExerciseId ??
        slot.options[0]?.id ??
        "",
    ]),
  );
  const targetsBySlot: Record<string, TargetInput> = Object.fromEntries(
    slots.map((slot) => [
      slot.id,
      targets[slot.id] ?? {
        weightKg: String(slot.target.weightKg),
        rep: String(slot.target.rep),
        targetRpe: slot.target.targetRpe ? String(slot.target.targetRpe) : "",
      },
    ]),
  );
  const mobileDay = program.days.find((day) => day.id === mobileDayId);
  const mobileSlot = mobileDay?.slots.find((slot) => slot.id === mobileSlotId);
  const mobileExercise = mobileSlot?.options.find(
    (exercise) => exercise.id === selectionsBySlot[mobileSlot.id],
  );

  const visibleSlots =
    mobileDay?.slots.filter((slot) => !removedSlotIds.includes(slot.id)) ?? [];
  const query = exerciseQuery.trim().normalize("NFKC").toLowerCase();
  const choices =
    mobileSlot?.options.filter((exercise) =>
      exercise.name.normalize("NFKC").toLowerCase().includes(query),
    ) ?? [];
  function closeSheet() {
    setMobileSlotId(null);
    setShowExerciseForm(false);
    setExerciseQuery("");
  }

  async function submit() {
    if (submitting) return;
    setError("");
    setConfirmed("");
    const invalidSlot = slots.find((slot) => {
      if (removedSlotIds.includes(slot.id)) return false;
      const selected = slot.options.find(
        (exercise) => exercise.id === selectionsBySlot[slot.id],
      );
      return (
        targetValidation(slot, selected, targetsBySlot[slot.id]).message !==
        null
      );
    });
    if (invalidSlot) {
      const selected = invalidSlot.options.find(
        (exercise) => exercise.id === selectionsBySlot[invalidSlot.id],
      );
      const validation = targetValidation(
        invalidSlot,
        selected,
        targetsBySlot[invalidSlot.id],
      );
      setError(
        `「${invalidSlot.name}」を確認してください。${validation.message}`,
      );
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        removedSlotIds,
        selections: slots
          .filter((slot) => !removedSlotIds.includes(slot.id))
          .map((slot) => {
            const target = targetsBySlot[slot.id];
            return {
              slotId: slot.id,
              exerciseId: selectionsBySlot[slot.id],
              target: {
                weightKg: Number(target.weightKg),
                rep: Number(target.rep),
                targetRpe: target.targetRpe
                  ? (Number(target.targetRpe) as Rpe)
                  : null,
              },
            };
          }),
      };
      const result = unwrapServerResponse(
        editCycleId
          ? await updateWeekOneMenu({
              data: { cycleId: editCycleId, ...payload },
            })
          : await confirmCycle({
              data: {
                clientMutationId,
                programId: program.id,
                startDate,
                ...payload,
              },
            }),
      );
      if (editCycleId) {
        await onComplete?.();
      } else {
        setConfirmed(`サイクルを確定しました（${result.cycleId}）。`);
        await router.invalidate();
      }
    } catch (error) {
      const status =
        error instanceof Response
          ? error.status
          : error &&
              typeof error === "object" &&
              "status" in error &&
              typeof error.status === "number"
            ? error.status
            : undefined;
      setError(
        status === 409
          ? editCycleId
            ? "メニューを変更できる状態ではありません。画面を再読み込みしてください。"
            : "別の操作でサイクルが確定しました。画面を再読み込みして最新状態を確認してください。"
          : editCycleId
            ? "メニューを保存できませんでした。種目を確認してください。"
            : "サイクルを確定できませんでした。種目を確認してください。",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <div className="sp-cycle-menu">
        {editCycleId ? (
          <button
            className="mb-4 min-h-11 text-sm text-[var(--muted)]"
            type="button"
            onClick={onCancel}
          >
            ← 今日に戻る
          </button>
        ) : null}
        <h1 className="text-2xl font-semibold">
          DAY {mobileDay ? mobileDay.orderIndex + 1 : 1} のメニュー
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          {editCycleId
            ? "W1中はメニューを変更できます。記録済みの内容は変わりません。"
            : draft.previousCycleId
              ? "新しいサイクルの種目を確認してください。"
              : "種目を確認してサイクルを始めましょう。"}
        </p>
        {!editCycleId && draft.programs.length > 1 ? (
          <label className="mt-5 grid gap-2 text-sm">
            プログラム
            <select
              className={inputClass}
              value={programId ?? program.id}
              onChange={(event) => onProgramChange(event.target.value)}
            >
              {draft.programs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="mt-5 grid gap-2 text-sm">
          DAY
          <select
            className={inputClass}
            value={mobileDayId}
            onChange={(event) => setMobileDayId(event.target.value)}
          >
            {program.days.map((day) => (
              <option key={day.id} value={day.id}>
                DAY {day.orderIndex + 1}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-5 text-sm text-[var(--muted)]">
          {visibleSlots.length}種目 /{" "}
          {visibleSlots.reduce((sum, slot) => sum + slot.setCount, 0)}セット
        </p>
        <div className="mt-2 grid gap-3">
          {visibleSlots.map((slot) => {
            const exercise = slot.options.find(
              (item) => item.id === selectionsBySlot[slot.id],
            );
            return (
              <div
                key={slot.id}
                className="flex min-h-16 items-center rounded-xl border border-[var(--border)] bg-[var(--surface-1)]"
              >
                <button
                  className="flex min-h-16 min-w-0 flex-1 items-center justify-between gap-2 px-3 py-2 text-left"
                  type="button"
                  onClick={() => setMobileSlotId(slot.id)}
                >
                  <span className="min-w-0 break-words">
                    {exercise?.name ?? slot.name}
                    <span
                      aria-hidden="true"
                      className="mt-1 block text-xs text-[var(--muted)]"
                    >
                      {slot.setCount}セット × {slot.repMin}〜{slot.repMax} REP
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-sm text-[var(--accent)]"
                  >
                    変更 ›
                  </span>
                </button>
                <button
                  className="min-h-11 shrink-0 px-3 text-sm text-[var(--danger)] disabled:opacity-40"
                  type="button"
                  aria-label={`${exercise?.name ?? slot.name}を削除`}
                  disabled={visibleSlots.length <= 1}
                  onClick={() =>
                    setRemovedSlotIds((current) => [...current, slot.id])
                  }
                >
                  削除
                </button>
              </div>
            );
          })}
        </div>
        {mobileDay?.slots
          .filter((slot) => removedSlotIds.includes(slot.id))
          .map((slot) => (
            <button
              key={slot.id}
              className="mt-3 min-h-11 text-sm text-[var(--muted)]"
              type="button"
              onClick={() =>
                setRemovedSlotIds((current) =>
                  current.filter((id) => id !== slot.id),
                )
              }
            >
              ＋ {slot.name}を戻す
            </button>
          ))}
        <button
          type="button"
          className="mt-5 min-h-11 text-[#78e8fa]"
          onClick={() => setShowExerciseForm(true)}
        >
          ＋ 種目を追加
        </button>
        {!editCycleId ? (
          <label className="mt-5 grid gap-2 text-sm">
            開始日
            <input
              className={inputClass}
              type="date"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
        ) : null}
        {error ? (
          <p className="mt-4 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
        <button
          className="sp-primary-button mt-6"
          type="button"
          disabled={submitting || !!confirmed}
          onClick={submit}
        >
          {submitting
            ? "保存中…"
            : editCycleId
              ? "変更を保存"
              : "メニューを確定する"}
        </button>
        {!editCycleId ? (
          <details className="mt-6 text-sm">
            <summary className="cursor-pointer">別のプログラムを作成</summary>
            <div className="mt-4">
              <ProgramForm
                exercises={draft.exercises}
                disabled={false}
                hasPrograms={draft.programs.length > 0}
                onSaved={() => void router.invalidate()}
              />
            </div>
          </details>
        ) : null}
        {mobileSlot || showExerciseForm ? (
          <dialog
            className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent text-[var(--foreground)] backdrop:bg-black/70 open:flex open:items-end sm:open:items-center sm:open:justify-center"
            ref={(node) => {
              if (node && !node.open) node.showModal();
            }}
            onCancel={closeSheet}
            aria-label={showExerciseForm ? "種目を追加" : "種目を変更"}
          >
            <button
              className="absolute inset-0"
              type="button"
              tabIndex={-1}
              aria-label="シートを閉じる"
              onClick={closeSheet}
            />
            <section className="relative max-h-[85dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-2xl">
              <div className="sticky top-0 z-10 mb-3 flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-2)] py-2">
                <h2 className="text-lg font-semibold">
                  {showExerciseForm ? "種目を追加" : "種目を変更"}
                </h2>
                <button
                  className="min-h-11 px-2 text-sm text-[var(--accent)]"
                  type="button"
                  onClick={closeSheet}
                >
                  閉じる
                </button>
              </div>
              {showExerciseForm ? (
                <ExerciseForm
                  dayId={mobileDayId}
                  onSaved={() => {
                    setShowExerciseForm(false);
                    void (onRefresh ? onRefresh() : router.invalidate());
                  }}
                />
              ) : mobileSlot ? (
                <>
                  {mobileSlot.options.length > 1 && (
                    <input
                      aria-label="種目を検索"
                      placeholder="種目名で検索"
                      className={`${inputClass} mb-3`}
                      type="search"
                      value={exerciseQuery}
                      onChange={(event) => setExerciseQuery(event.target.value)}
                    />
                  )}
                  {!choices.length && (
                    <p className="py-4 text-sm text-[var(--muted)]">
                      一致する種目がありません。
                    </p>
                  )}
                  <div className="grid gap-2">
                    {choices.map((exercise) => (
                      <button
                        key={exercise.id}
                        aria-pressed={exercise.id === mobileExercise?.id}
                        className="min-h-14 rounded-xl border border-[var(--border)] px-4 text-left aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--surface-1)]"
                        type="button"
                        onClick={() => {
                          setSelections((current) => ({
                            ...current,
                            [mobileSlot.id]: exercise.id,
                          }));
                          const nextTarget = targetAfterExerciseChange({
                            currentExerciseId: selectionsBySlot[mobileSlot.id],
                            nextExerciseId: exercise.id,
                            originalExerciseId: mobileSlot.selectedExerciseId,
                            originalTarget: {
                              weightGrams: Math.round(
                                mobileSlot.target.weightKg * 1000,
                              ),
                              rep: mobileSlot.target.rep,
                              targetRpe: mobileSlot.target.targetRpe,
                            },
                            repMin: mobileSlot.repMin,
                            defaultTargetRpe: mobileSlot.targetRpe,
                          });
                          if (nextTarget)
                            setTargets((current) => ({
                              ...current,
                              [mobileSlot.id]: {
                                weightKg: String(nextTarget.weightGrams / 1000),
                                rep: String(nextTarget.rep),
                                targetRpe: nextTarget.targetRpe
                                  ? String(nextTarget.targetRpe)
                                  : "",
                              },
                            }));
                          closeSheet();
                        }}
                      >
                        {exercise.name}
                        {exercise.id === mobileExercise?.id && (
                          <span
                            className="float-right text-sm text-[var(--accent)]"
                            aria-hidden="true"
                          >
                            選択中
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {mobileExercise ? (
                    <ExerciseEditor
                      key={mobileExercise.id}
                      exercise={mobileExercise}
                    />
                  ) : null}
                  <button
                    className="mt-5 min-h-11 text-[var(--danger)]"
                    type="button"
                    disabled={visibleSlots.length <= 1}
                    onClick={() => {
                      setRemovedSlotIds((current) => [
                        ...current,
                        mobileSlot.id,
                      ]);
                      closeSheet();
                    }}
                  >
                    種目を削除
                  </button>
                </>
              ) : null}
            </section>
          </dialog>
        ) : null}
      </div>
    </section>
  );
}

function ExerciseEditor({ exercise }: { exercise: Exercise }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button
        className="mt-3 min-h-10"
        variant="secondary"
        onPress={() => setOpen(true)}
      >
        種目設定を確認・編集
      </Button>
    );
  }
  return (
    <div className="mt-3">
      <ExerciseForm
        exercise={exercise}
        onSaved={() => {
          void router.invalidate();
        }}
      />
    </div>
  );
}

const inputClass =
  "min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 text-[var(--foreground)]";
