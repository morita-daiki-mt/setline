import { Button } from "@heroui/react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { statusLabels } from "#/components/workout-labels";
import { unwrapServerResponse } from "#/lib/server-response";
import { getHistory } from "#/server/history-functions";

export const Route = createFileRoute("/history/")({
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    try {
      const history = unwrapServerResponse(
        await getHistory({
          data: { ...deps, cursor: null, limit: 20 },
        }),
      );
      return { ...history, offline: false };
    } catch (error) {
      if (error instanceof Response) throw error;
      return {
        items: [],
        exercises: [],
        cycles: [],
        nextCursor: null,
        offline: true,
      };
    }
  },
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: () => (
    <output className="text-sm text-[var(--muted)]">
      履歴を読み込んでいます…
    </output>
  ),
  component: HistoryPage,
});

function HistoryPage() {
  const search = Route.useSearch();
  return <HistoryIndex key={JSON.stringify(search)} />;
}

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

function historySearch(search: ReturnType<typeof Route.useSearch>) {
  return {
    from: search.from,
    to: search.to,
    cycleId: search.cycleId,
    exerciseId: search.exerciseId,
    includeCancelled: search.includeCancelled,
  };
}

function HistoryIndex() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const [items, setItems] = useState(data.items);
  const [nextCursor, setNextCursor] = useState(data.nextCursor);
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [cycleId, setCycleId] = useState(search.cycleId ?? "");
  const [exerciseId, setExerciseId] = useState(search.exerciseId ?? "");
  const [includeCancelled, setIncludeCancelled] = useState(
    search.includeCancelled ?? false,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    setItems(data.items);
    setNextCursor(data.nextCursor);
    setLoadError("");
  }, [data]);

  const filters = [
    search.from && `${search.from}から`,
    search.to && `${search.to}まで`,
    search.exerciseId &&
      (data.exercises.find((item) => item.id === search.exerciseId)?.name ??
        "指定の種目"),
    search.cycleId &&
      (data.cycles.find((item) => item.id === search.cycleId)?.startDate ??
        "指定のサイクル"),
    search.includeCancelled && "取消を含む",
  ].filter(Boolean);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadError("");
    try {
      const response = unwrapServerResponse(
        await getHistory({
          data: {
            ...historySearch(search),
            cursor: nextCursor,
            limit: 20,
          },
        }),
      );
      setItems((current) => [...current, ...response.items]);
      setNextCursor(response.nextCursor);
    } catch {
      setLoadError("履歴を追加取得できませんでした。再試行してください。");
    } finally {
      setLoadingMore(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void router.navigate({
      to: "/history",
      search: {
        from: from || undefined,
        to: to || undefined,
        cycleId: cycleId || undefined,
        exerciseId: exerciseId || undefined,
        includeCancelled,
      },
    });
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">トレーニング記録</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">履歴</h1>
      </header>

      {!data.offline && (
        <details className="filter-panel">
          <summary>
            絞り込み<span>{filters.join(" / ") || "すべての記録"}</span>
          </summary>
          <form
            className="grid grid-cols-1 gap-4 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={submit}
          >
            <label className="grid gap-2 text-sm">
              開始日
              <input
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              終了日
              <input
                type="date"
                min={from || undefined}
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm">
              サイクル
              <select
                value={cycleId}
                onChange={(event) => setCycleId(event.target.value)}
              >
                <option value="">すべてのサイクル</option>
                {cycleId &&
                  !data.cycles.some((cycle) => cycle.id === cycleId) && (
                    <option value={cycleId}>指定のサイクル</option>
                  )}
                {data.cycles.map((cycle) => (
                  <option key={cycle.id} value={cycle.id}>
                    {cycle.startDate} 開始 / {cycle.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2 text-sm">
              種目
              <select
                value={exerciseId}
                onChange={(event) => setExerciseId(event.target.value)}
              >
                <option value="">すべての種目</option>
                {exerciseId &&
                  !data.exercises.some(
                    (exercise) => exercise.id === exerciseId,
                  ) && <option value={exerciseId}>指定の種目</option>}
                {data.exercises.map((exercise) => (
                  <option key={exercise.id} value={exercise.id}>
                    {exercise.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeCancelled}
                onChange={(event) => setIncludeCancelled(event.target.checked)}
              />
              取消を表示
            </label>
            <Button className="min-h-11 lg:col-span-3" type="submit">
              絞り込む
            </Button>
          </form>
        </details>
      )}
      {filters.length > 0 && (
        <Link
          className="-mt-4 inline-flex min-h-11 items-center self-end text-sm text-[var(--accent)]"
          to="/history"
          search={{
            from: undefined,
            to: undefined,
            cycleId: undefined,
            exerciseId: undefined,
            includeCancelled: false,
          }}
        >
          絞り込みを解除
        </Link>
      )}

      {data.offline ? (
        <div className="rounded-xl border border-[var(--warning)] p-5 text-sm">
          <p>履歴の閲覧には通信が必要です。</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              onPress={() => void router.invalidate()}
            >
              再試行
            </Button>
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] px-4"
              to="/"
              search={{ programId: undefined }}
            >
              今日へ戻る
            </Link>
          </div>
        </div>
      ) : null}

      {loadError ? (
        <p className="text-sm text-[var(--danger)]" role="alert">
          {loadError}
        </p>
      ) : null}

      {items.length === 0 && !data.offline ? (
        <p className="rounded-xl border border-[var(--border)] p-5 text-sm text-[var(--muted)]">
          {filters.length
            ? "条件に一致する履歴はありません。"
            : "トレーニングを完了すると、ここに記録が並びます。"}
        </p>
      ) : null}

      <ul className="grid min-w-0 gap-3 lg:hidden">
        {items.map((item) => (
          <li
            key={item.id}
            className="min-w-0 rounded-xl bg-[var(--surface-1)]"
          >
            <Link
              className="block rounded-xl p-4 [overflow-wrap:anywhere] hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              to="/history/$sessionId"
              params={{ sessionId: item.id }}
              search={search}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--muted)]">
                <time dateTime={new Date(item.startedAt).toISOString()}>
                  {formatDate(item.startedAt)}
                </time>
                <span>{statusLabels[item.status]}</span>
              </div>
              <h2 className="mt-2 text-lg font-semibold">
                Week {item.week} / {item.dayName}
              </h2>
              {item.exerciseNames && (
                <p className="mt-1 line-clamp-2 text-sm text-[var(--muted)]">
                  {item.exerciseNames}
                </p>
              )}
              <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border)] pt-3 text-sm [&_dt]:text-xs [&_dt]:text-[var(--muted)] [&_dd]:mt-1 [&_dd]:font-medium">
                <div>
                  <dt>実施</dt>
                  <dd>{item.completedSetCount}セット</dd>
                </div>
                <div>
                  <dt>所要時間</dt>
                  <dd>{formatDuration(item.startedAt, item.endedAt)}</dd>
                </div>
                <div>
                  <dt>体重</dt>
                  <dd>
                    {item.bodyWeightGrams === null
                      ? "未入力"
                      : `${item.bodyWeightGrams / 1000}kg`}
                  </dd>
                </div>
              </dl>
              {item.skipCount > 0 && (
                <p className="mt-2 text-sm text-[var(--muted)]">
                  スキップ{item.skipCount}セット
                </p>
              )}
              {item.noteExcerpt ? (
                <p className="mt-2 line-clamp-2 text-sm">{item.noteExcerpt}</p>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">トレーニング履歴</caption>
          <thead>
            <tr className="border-b border-[var(--border)] text-[var(--muted)]">
              <th className="px-3 py-3 font-normal">日時</th>
              <th className="px-3 py-3 font-normal">Week / Day</th>
              <th className="px-3 py-3 font-normal">状態</th>
              <th className="px-3 py-3 text-right whitespace-nowrap font-normal">
                実施セット
              </th>
              <th className="px-3 py-3 text-right whitespace-nowrap font-normal">
                スキップ
              </th>
              <th className="px-3 py-3 text-right whitespace-nowrap font-normal">
                体重
              </th>
              <th className="px-3 py-3 text-right whitespace-nowrap font-normal">
                所要時間
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.id}
                className="relative border-b border-[var(--border)] hover:bg-[var(--surface-2)] focus-within:bg-[var(--surface-2)]"
              >
                <td className="px-3 py-3">
                  <Link
                    className="underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:after:outline-2 focus-visible:after:outline-[var(--accent)]"
                    to="/history/$sessionId"
                    params={{ sessionId: item.id }}
                    search={search}
                  >
                    {formatDate(item.startedAt)}
                  </Link>
                </td>
                <td className="px-3 py-3">
                  <span>
                    Week {item.week} / {item.dayName}
                  </span>
                  {item.exerciseNames && (
                    <span className="mt-1 block max-w-64 truncate text-xs text-[var(--muted)]">
                      {item.exerciseNames}
                    </span>
                  )}
                </td>
                <td className="px-3 py-3">{statusLabels[item.status]}</td>
                <td className="px-3 py-3 text-right whitespace-nowrap font-medium">
                  {item.completedSetCount}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap">
                  {item.skipCount}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap">
                  {item.bodyWeightGrams === null
                    ? "未入力"
                    : `${item.bodyWeightGrams / 1000}kg`}
                </td>
                <td className="px-3 py-3 text-right whitespace-nowrap">
                  {formatDuration(item.startedAt, item.endedAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {nextCursor ? (
        <Button
          variant="secondary"
          isDisabled={loadingMore}
          onPress={() => void loadMore()}
        >
          {loadingMore ? "読み込み中…" : "さらに表示"}
        </Button>
      ) : null}
    </section>
  );
}
