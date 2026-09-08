import { Button } from "@heroui/react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { unwrapServerResponse } from "#/lib/server-response";
import { getHistoryDetail } from "#/server/history-functions";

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

const statusLabels = {
  "in-progress": "進行中",
  paused: "一時中断",
  completed: "完了",
  "partially-completed": "部分完了",
  cancelled: "取消",
} as const;

const setKindLabels = {
  warmup: "ウォームアップ",
  work: "ワーク",
  technique: "テクニック",
} as const;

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
  return value === null ? "未入力" : `${value}${suffix}`;
}

function HistoryDetail() {
  const { detail, offline } = Route.useLoaderData();
  const router = useRouter();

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
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] px-4"
              to="/history"
              search={{
                from: undefined,
                to: undefined,
                cycleId: undefined,
                exerciseId: undefined,
                includeCancelled: false,
              }}
            >
              履歴へ戻る
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <Link
        className="text-sm text-[var(--muted)]"
        to="/history"
        search={{
          from: undefined,
          to: undefined,
          cycleId: undefined,
          exerciseId: undefined,
          includeCancelled: false,
        }}
      >
        ← 履歴へ戻る
      </Link>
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
        <p className="text-sm text-[var(--muted)]">
          {statusLabels[detail.status]} /{" "}
          {formatDuration(detail.startedAt, detail.endedAt)}
        </p>
      </header>

      {detail.tombstone ? (
        <aside className="rounded-xl border border-[var(--warning)] p-4 text-sm">
          取消理由：{detail.tombstone.cancelReason}
          {detail.tombstone.restoredAt ? "（復元済み）" : ""}
        </aside>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">コンディション</h2>
          <dl className="mt-3 grid gap-2 text-sm text-[var(--muted)]">
            <div className="flex justify-between gap-3">
              <dt>体重</dt>
              <dd>
                {valueOrMissing(detail.readiness?.bodyWeightGrams ?? null)}
                {detail.readiness?.bodyWeightGrams !== null &&
                detail.readiness?.bodyWeightGrams !== undefined
                  ? "g"
                  : ""}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>睡眠</dt>
              <dd>{valueOrMissing(detail.readiness?.sleep)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>疲労</dt>
              <dd>{valueOrMissing(detail.readiness?.fatigue)}</dd>
            </div>
          </dl>
        </section>
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">レビュー</h2>
          <p className="mt-3 text-sm text-[var(--muted)]">
            {detail.review?.quickReview || "クイックレビュー未入力"}
          </p>
          {detail.review?.note ? (
            <p className="mt-2 whitespace-pre-wrap text-sm">
              {detail.review.note}
            </p>
          ) : null}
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
              <span className="text-sm text-[var(--muted)]">
                {exercise.status}
              </span>
            </header>
            <p className="mt-3 text-sm text-[var(--muted)]">
              処方 {exercise.recommendation.weightGrams / 1000}kg ×{" "}
              {exercise.recommendation.rep}REP
            </p>
            <div className="mt-4 overflow-x-auto">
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
                      ? `左${valueOrMissing(set.leftRep)} / 右${valueOrMissing(set.rightRep)}REP`
                      : `${valueOrMissing(
                          set.actualWeightGrams === null
                            ? null
                            : set.actualWeightGrams / 1000,
                        )}kg × ${valueOrMissing(set.actualRep)}REP`;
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
                        <td className="px-2 py-2">{valueOrMissing(set.rpe)}</td>
                        <td className="px-2 py-2">
                          {set.status}
                          {set.skipReason ? `（${set.skipReason}）` : ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
