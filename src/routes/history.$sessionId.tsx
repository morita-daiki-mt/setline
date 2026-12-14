import { Button } from "@heroui/react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { NumberWheel, numberValues } from "#/components/number-wheel";
import { recordStatusLabels, statusLabels } from "#/components/workout-labels";
import { skipReasons } from "#/domain/workouts";
import { unwrapServerResponse } from "#/lib/server-response";
import {
  getHistoryDetail,
  updateHistory,
  updateHistoryStatus,
} from "#/server/history-functions";
import type { UpdateHistoryInput } from "#/server/history-input";

export const Route = createFileRoute("/history/$sessionId")({
  loader: async ({ params }) => {
    try {
      return {
        detail: unwrapServerResponse(
          await getHistoryDetail({ data: { sessionId: params.sessionId } }),
        ),
        offline: false,
      };
    } catch (error) {
      if (error instanceof Response) throw error;
      return { detail: null, offline: true };
    }
  },
  component: HistoryDetail,
});

const setKindLabels = {
  warmup: "ウォームアップ",
  work: "ワーク",
  technique: "テクニック",
} as const;

const skipLabels = {
  time: "時間",
  pain: "痛み",
  equipment: "器具",
  other: "その他",
} as const;
const historyBodyWeightValues = ["", ...numberValues(30, 200, 0.1)];
const historyWeightValues = ["", ...numberValues(0, 300, 0.5)];
const historySleepValues = ["", ...numberValues(0, 24, 0.5)];
const historyRepValues = ["", ...numberValues(0, 100, 1)];
const historySleepScoreValues = ["", ...numberValues(1, 5, 1)];
const historyFatigueValues = ["", ...numberValues(1, 10, 1)];
const historyRpeValues = ["", "6", "7", "8", "9", "9.5", "10"];

type DraftSet = UpdateHistoryInput["sets"][number];
type HistoryDetailData = NonNullable<
  Awaited<ReturnType<typeof getHistoryDetail>>
>;

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Tokyo",
  }).format(timestamp);
}

function formatDuration(startedAt: number, endedAt: number | null) {
  if (endedAt === null) return "未完了";
  return `${Math.floor(Math.max(0, endedAt - startedAt) / 60000)}分`;
}

function valueOrMissing(value: number | null | undefined, suffix = "") {
  return value === null || value === undefined ? "未入力" : `${value}${suffix}`;
}

function numberOrNull(value: string) {
  if (!value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function rpeOrNull(value: string): DraftSet["rpe"] {
  if (!value) return null;
  return Number(value) as DraftSet["rpe"];
}

function draftSets(detail: HistoryDetailData) {
  return detail.exercises.flatMap((exercise) =>
    exercise.sets.map((set) => {
      const status = set.status as string;
      return {
        setId: set.id,
        status: (status === "missing"
          ? "missing"
          : status === "skipped"
            ? "skipped"
            : "completed") as DraftSet["status"],
        weightKg:
          set.actualWeightGrams === null ? null : set.actualWeightGrams / 1000,
        rep: set.actualRep,
        leftRep: set.leftRep,
        rightRep: set.rightRep,
        rpe: set.rpe as DraftSet["rpe"],
        skipReason: set.skipReason as DraftSet["skipReason"],
        skipNote: set.skipNote,
      } satisfies DraftSet;
    }),
  );
}

function HistoryDetail() {
  const { detail, offline } = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(
    null,
  );
  const [sets, setSets] = useState<DraftSet[]>([]);
  const [initialSets, setInitialSets] = useState<DraftSet[]>([]);
  const [bodyWeight, setBodyWeight] = useState("");
  const [sleep, setSleep] = useState("");
  const [sleepHours, setSleepHours] = useState("");
  const [fatigue, setFatigue] = useState("");
  const [quickReview, setQuickReview] = useState("");
  const [note, setNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  if (offline || !detail) {
    return (
      <section className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <h1 className="text-3xl font-semibold tracking-tight">履歴詳細</h1>
        <div className="rounded-xl border border-[var(--warning)] p-5 text-sm">
          <p>履歴詳細の閲覧には通信が必要です。</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              onPress={() => void router.invalidate()}
            >
              再試行
            </Button>
            <HistoryBackLink />
          </div>
        </div>
      </section>
    );
  }

  const history = detail;

  function beginEdit(exerciseId: string | null = null) {
    const nextSets = draftSets(history);
    setSets(nextSets);
    setInitialSets(nextSets);
    setBodyWeight(
      history.readiness?.bodyWeightGrams == null
        ? ""
        : String(history.readiness.bodyWeightGrams / 1000),
    );
    setSleep(
      history.readiness?.sleep == null ? "" : String(history.readiness.sleep),
    );
    setSleepHours(
      history.readiness?.sleepHours == null
        ? ""
        : String(history.readiness.sleepHours),
    );
    setFatigue(
      history.readiness?.fatigue == null
        ? ""
        : String(history.readiness.fatigue),
    );
    setQuickReview(history.review?.quickReview ?? "");
    setNote(history.review?.note ?? "");
    setError("");
    setEditingExerciseId(exerciseId);
    setEditing(true);
  }

  function changeSet(setId: string, patch: Partial<DraftSet>) {
    setSets((current) =>
      current.map((set) => (set.setId === setId ? { ...set, ...patch } : set)),
    );
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const initialById = new Map(
        initialSets.map((set) => [set.setId, JSON.stringify(set)]),
      );
      const changedSets = sets.filter(
        (set) => initialById.get(set.setId) !== JSON.stringify(set),
      );
      unwrapServerResponse(
        await updateHistory({
          data: {
            sessionId: history.id,
            expectedRevision: history.revision,
            sets: changedSets,
            ...(editingExerciseId === null
              ? {
                  readiness: {
                    bodyWeightKg: numberOrNull(bodyWeight),
                    sleep: numberOrNull(sleep),
                    sleepHours: numberOrNull(sleepHours),
                    fatigue: numberOrNull(fatigue),
                  },
                  review: {
                    quickReview: quickReview.trim() || null,
                    note: note.trim() || null,
                  },
                }
              : {}),
          },
        }),
      );
      setEditing(false);
      await router.invalidate();
    } catch (cause) {
      setError(
        cause instanceof Response && cause.status === 409
          ? "別の画面で更新されています。入力を残したまま再読み込みして比較してください。"
          : "履歴を保存できませんでした。入力値を確認してください。",
      );
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(action: "cancel" | "restore") {
    if (saving) return;
    if (action === "cancel" && !cancelReason.trim()) {
      setError("取消理由を入力してください。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      unwrapServerResponse(
        await updateHistoryStatus({
          data: {
            sessionId: history.id,
            expectedRevision: history.revision,
            action,
            note: action === "cancel" ? cancelReason.trim() : null,
          },
        }),
      );
      setCancelReason("");
      await router.invalidate();
    } catch (cause) {
      setError(
        cause instanceof Response && cause.status === 409
          ? "履歴のrevisionが変わっています。再読み込みしてから操作してください。"
          : "履歴の状態を変更できませんでした。",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <HistoryBackLink />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[var(--muted)]">
            {formatDate(detail.startedAt)} / Week {detail.week} /{" "}
            {detail.dayName}
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">
            履歴詳細
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {editing && editingExerciseId === null ? (
            <>
              <Button onPress={() => void save()} isDisabled={saving}>
                保存
              </Button>
              <Button
                variant="secondary"
                onPress={() => setEditing(false)}
                isDisabled={saving}
              >
                キャンセル
              </Button>
            </>
          ) : editing ? (
            <p className="text-sm text-[var(--muted)]">種目の記録を編集中</p>
          ) : (
            <>
              <p className="text-sm text-[var(--muted)]">
                {statusLabels[detail.status]} /{" "}
                {formatDuration(detail.startedAt, detail.endedAt)}
              </p>
              {detail.status !== "cancelled" ? (
                <Button variant="secondary" onPress={() => beginEdit()}>
                  編集
                </Button>
              ) : null}
            </>
          )}
        </div>
      </header>

      {error ? (
        <p className="text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}

      {detail.tombstone ? (
        <aside className="rounded-xl border border-[var(--warning)] p-4 text-sm">
          取消理由：{detail.tombstone.cancelReason}
          {detail.tombstone.restoredAt ? "（復元済み）" : ""}
        </aside>
      ) : null}

      {editing ? (
        <p className="rounded-lg border border-[var(--accent)] p-3 text-sm">
          重量、回数、RPE、実施状態を修正できます。変更は次回の重量や回数の提案に反映されます。
        </p>
      ) : null}

      {detail.importSource ? (
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">取込由来</h2>
          <dl className="mt-3 grid gap-2 text-sm text-[var(--muted)] sm:grid-cols-2">
            <div>
              <dt>元シート</dt>
              <dd>
                {detail.importSource.sourceLocation.sheet}{" "}
                {detail.importSource.sourceLocation.range}
              </dd>
            </div>
            <div>
              <dt>日付精度</dt>
              <dd>
                {detail.importSource.provenance.datePrecision ?? "未確認"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt>source hash</dt>
              <dd className="break-all">{detail.importSource.sourceHash}</dd>
            </div>
            <div>
              <dt>睡眠（元ファイル）</dt>
              <dd>
                {valueOrMissing(
                  detail.importSource.provenance.sourceReadiness?.sleepHours,
                  "時間",
                )}
              </dd>
            </div>
            <div>
              <dt>疲労（元ファイル・10段階）</dt>
              <dd>
                {valueOrMissing(
                  detail.importSource.provenance.sourceReadiness
                    ?.fatigueOutOfTen,
                )}
              </dd>
            </div>
          </dl>
        </section>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">コンディション</h2>
          {editing && editingExerciseId === null ? (
            <div className="mt-3 grid gap-3 text-sm">
              <div className="grid gap-1">
                体重（kg）
                <NumberWheel
                  label="体重"
                  value={bodyWeight}
                  values={historyBodyWeightValues}
                  onChange={setBodyWeight}
                  unit="kg"
                  directInput={{ min: 0, max: 1000, step: 0.001 }}
                />
              </div>
              <div className="grid gap-1">
                睡眠時間（h）
                <NumberWheel
                  label="睡眠時間"
                  value={sleepHours}
                  values={historySleepValues}
                  onChange={setSleepHours}
                  unit="h"
                />
              </div>
              {history.readiness?.sleep != null ? (
                <div className="grid gap-1">
                  睡眠評価（旧記録・1〜5）
                  <NumberWheel
                    label="睡眠評価"
                    value={sleep}
                    values={historySleepScoreValues}
                    onChange={setSleep}
                  />
                </div>
              ) : null}
              <div className="grid gap-1">
                疲労（1〜10）
                <NumberWheel
                  label="疲労"
                  value={fatigue}
                  values={historyFatigueValues}
                  onChange={setFatigue}
                />
              </div>
            </div>
          ) : (
            <dl className="mt-3 grid gap-2 text-sm text-[var(--muted)]">
              <div className="flex justify-between gap-3">
                <dt>体重</dt>
                <dd>
                  {valueOrMissing(
                    detail.readiness?.bodyWeightGrams == null
                      ? null
                      : detail.readiness.bodyWeightGrams / 1000,
                    "kg",
                  )}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>睡眠</dt>
                <dd>
                  {detail.readiness?.sleepHours != null
                    ? valueOrMissing(detail.readiness.sleepHours, "h")
                    : detail.readiness?.sleep != null
                      ? `${detail.readiness.sleep}（旧評価）`
                      : "未入力"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>疲労</dt>
                <dd>{valueOrMissing(detail.readiness?.fatigue)}</dd>
              </div>
            </dl>
          )}
        </section>
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">レビュー</h2>
          {editing && editingExerciseId === null ? (
            <div className="mt-3 grid gap-3 text-sm">
              <label className="grid gap-1">
                クイックレビュー
                <input
                  className={inputClass}
                  value={quickReview}
                  onChange={(event) => setQuickReview(event.target.value)}
                />
              </label>
              <label className="grid gap-1">
                メモ
                <textarea
                  className={inputClass}
                  rows={3}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <>
              <p className="mt-3 text-sm text-[var(--muted)]">
                {detail.review?.quickReview || "クイックレビュー未入力"}
              </p>
              {detail.review?.note ? (
                <p className="mt-2 whitespace-pre-wrap text-sm">
                  {detail.review.note}
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>

      <div className="grid gap-4">
        {detail.exercises.map((exercise) => (
          <article
            key={exercise.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
          >
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm text-[var(--muted)]">
                  {exercise.slot.name}
                </p>
                <h2 className="mt-1 text-xl font-medium">
                  {exercise.exercise.name}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-[var(--muted)]">
                  {recordStatusLabels[exercise.status] ?? exercise.status}
                </span>
                {editing && editingExerciseId === exercise.id ? (
                  <>
                    <Button onPress={() => void save()} isDisabled={saving}>
                      記録を保存
                    </Button>
                    <Button
                      variant="secondary"
                      onPress={() => setEditing(false)}
                      isDisabled={saving}
                    >
                      キャンセル
                    </Button>
                  </>
                ) : !editing && detail.status !== "cancelled" ? (
                  <Button
                    variant="secondary"
                    onPress={() => beginEdit(exercise.id)}
                  >
                    記録を編集
                  </Button>
                ) : null}
              </div>
            </header>
            <p className="mt-3 text-sm text-[var(--muted)]">
              処方 {exercise.recommendation.weightGrams / 1000}kg ×{" "}
              {exercise.recommendation.rep}REP
            </p>
            {exercise.techniques.length ? (
              <div className="mt-3 rounded-lg border border-[var(--border)] p-3 text-sm">
                <p className="font-medium">強度テクニック</p>
                {exercise.techniques.map((technique) => (
                  <p key={technique.id} className="mt-1 text-[var(--muted)]">
                    {technique.ruleSnapshot}
                    {technique.provenance?.sourceLocation
                      ? "(" +
                        technique.provenance.sourceLocation.sheet +
                        " " +
                        technique.provenance.sourceLocation.range +
                        ")"
                      : ""}
                  </p>
                ))}
              </div>
            ) : null}
            <div className="mt-4 overflow-x-auto">
              {editing &&
              (editingExerciseId === null ||
                editingExerciseId === exercise.id) ? (
                <table className="block w-full text-left text-sm md:table">
                  <caption className="sr-only">
                    {exercise.exercise.name}のセット編集
                  </caption>
                  <thead className="hidden text-[var(--muted)] md:table-header-group">
                    <tr>
                      <th className="px-2 py-2 font-normal">種別</th>
                      <th className="px-2 py-2 font-normal">重量</th>
                      <th className="px-2 py-2 font-normal">REP</th>
                      <th className="px-2 py-2 font-normal">RPE</th>
                      <th className="px-2 py-2 font-normal">状態</th>
                      <th className="px-2 py-2 font-normal">理由</th>
                    </tr>
                  </thead>
                  <tbody className="grid gap-3 md:table-row-group">
                    {exercise.sets.map((set) => {
                      const draft = sets.find((item) => item.setId === set.id);
                      if (!draft) return null;
                      const unilateral =
                        exercise.exercise.weightMode === "unilateral";
                      const statuses =
                        draft.status === "missing"
                          ? ["completed", "skipped", "missing"]
                          : ["completed", "skipped"];
                      return (
                        <tr
                          key={set.id}
                          className="grid grid-cols-2 gap-2 border-t border-[var(--border)] py-3 align-top md:table-row md:py-0"
                        >
                          <td className="col-span-2 px-2 py-2">
                            {setKindLabels[set.kind] ?? set.kind}{" "}
                            {set.orderIndex + 1}
                          </td>
                          <td className={editCellClass} data-label="重量（kg）">
                            <NumberWheel
                              label="重量"
                              value={String(draft.weightKg ?? "")}
                              values={historyWeightValues}
                              unit="kg"
                              directInput={{ min: 0, max: 1000, step: 0.001 }}
                              onChange={(value) =>
                                changeSet(set.id, {
                                  weightKg: numberOrNull(value),
                                })
                              }
                            />
                          </td>
                          <td className={editCellClass} data-label="REP">
                            {unilateral ? (
                              <div className="grid gap-1">
                                <NumberWheel
                                  label="左REP"
                                  value={String(draft.leftRep ?? "")}
                                  values={historyRepValues}
                                  onChange={(value) =>
                                    changeSet(set.id, {
                                      leftRep: numberOrNull(value),
                                    })
                                  }
                                />
                                <NumberWheel
                                  label="右REP"
                                  value={String(draft.rightRep ?? "")}
                                  values={historyRepValues}
                                  onChange={(value) =>
                                    changeSet(set.id, {
                                      rightRep: numberOrNull(value),
                                    })
                                  }
                                />
                              </div>
                            ) : (
                              <NumberWheel
                                label="REP"
                                value={String(draft.rep ?? "")}
                                values={historyRepValues}
                                onChange={(value) =>
                                  changeSet(set.id, {
                                    rep: numberOrNull(value),
                                  })
                                }
                              />
                            )}
                          </td>
                          <td className={editCellClass} data-label="RPE">
                            {set.kind === "work" ? (
                              <NumberWheel
                                label="RPE"
                                value={String(draft.rpe ?? "")}
                                values={historyRpeValues}
                                onChange={(value) =>
                                  changeSet(set.id, { rpe: rpeOrNull(value) })
                                }
                              />
                            ) : (
                              "－"
                            )}
                          </td>
                          <td className={editCellClass} data-label="状態">
                            <select
                              aria-label="セットの状態"
                              className={smallInputClass}
                              value={draft.status}
                              onChange={(event) => {
                                const status = event.target
                                  .value as DraftSet["status"];
                                changeSet(set.id, {
                                  status,
                                  skipReason:
                                    status === "skipped"
                                      ? (draft.skipReason ?? "time")
                                      : null,
                                  skipNote:
                                    status === "skipped"
                                      ? draft.skipNote
                                      : null,
                                });
                              }}
                            >
                              {statuses.map((status) => (
                                <option key={status} value={status}>
                                  {recordStatusLabels[status] ?? status}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td
                            className={editCellClass}
                            data-label="スキップ理由"
                          >
                            {draft.status === "skipped" ? (
                              <div className="grid gap-1">
                                <select
                                  aria-label="スキップ理由"
                                  className={smallInputClass}
                                  value={draft.skipReason ?? ""}
                                  onChange={(event) => {
                                    const value = event.target.value;
                                    changeSet(set.id, {
                                      skipReason: value
                                        ? (value as DraftSet["skipReason"])
                                        : null,
                                    });
                                  }}
                                >
                                  <option value="">選択してください</option>
                                  {skipReasons.map((reason) => (
                                    <option key={reason} value={reason}>
                                      {skipLabels[reason]}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  aria-label="スキップのメモ"
                                  className={smallInputClass}
                                  value={draft.skipNote ?? ""}
                                  onChange={(event) =>
                                    changeSet(set.id, {
                                      skipNote: event.target.value || null,
                                    })
                                  }
                                />
                              </div>
                            ) : (
                              "－"
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    {exercise.exercise.name}のセット記録
                  </caption>
                  <thead className="text-[var(--muted)]">
                    <tr>
                      <th className="px-2 py-2 font-normal">種別</th>
                      <th className="px-2 py-2 font-normal">実績</th>
                      <th className="px-2 py-2 font-normal">RPE</th>
                      <th className="px-2 py-2 font-normal">状態</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exercise.sets.map((set) => {
                      const unilateral =
                        exercise.exercise.weightMode === "unilateral";
                      const actual = unilateral
                        ? `${valueOrMissing(set.actualWeightGrams === null ? null : set.actualWeightGrams / 1000)}kg × 左${valueOrMissing(set.leftRep)} / 右${valueOrMissing(set.rightRep)}REP`
                        : `${valueOrMissing(set.actualWeightGrams === null ? null : set.actualWeightGrams / 1000)}kg × ${valueOrMissing(set.actualRep)}REP`;
                      return (
                        <tr
                          key={set.id}
                          className="border-t border-[var(--border)]"
                        >
                          <td className="px-2 py-2">
                            {setKindLabels[set.kind] ?? set.kind}{" "}
                            {set.orderIndex + 1}
                          </td>
                          <td className="px-2 py-2">{actual}</td>
                          <td className="px-2 py-2">
                            {valueOrMissing(set.rpe)}
                          </td>
                          <td className="px-2 py-2">
                            {recordStatusLabels[set.status] ?? set.status}
                            {set.provenance?.legacyAssumedEqual
                              ? "（左右同値補完）"
                              : ""}
                            {set.skipReason
                              ? `（${skipLabels[set.skipReason as keyof typeof skipLabels] ?? set.skipReason}）`
                              : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </article>
        ))}
      </div>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
        <h2 className="font-medium">履歴の状態</h2>
        {detail.status === "cancelled" ? (
          <Button
            className="mt-3"
            variant="secondary"
            onPress={() => void changeStatus("restore")}
            isDisabled={saving}
          >
            セッションを復元
          </Button>
        ) : (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              取消理由
              <input
                className={inputClass}
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </label>
            <Button
              variant="secondary"
              onPress={() => void changeStatus("cancel")}
              isDisabled={saving || editing || !cancelReason.trim()}
            >
              セッションを取消
            </Button>
          </div>
        )}
      </section>
    </section>
  );
}

const inputClass =
  "min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3";
const editCellClass =
  "px-2 py-2 before:mb-1 before:block before:text-[var(--muted)] before:content-[attr(data-label)] md:before:hidden";
const smallInputClass =
  "min-h-10 w-24 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2";

function HistoryBackLink() {
  return (
    <Link
      className="text-sm text-[var(--muted)]"
      to="/history"
      search={Route.useSearch()}
    >
      ← 履歴へ戻る
    </Link>
  );
}
