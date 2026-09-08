import { Button } from "@heroui/react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { unwrapServerResponse } from "#/lib/server-response";
import { getHistory } from "#/server/history-functions";

function searchText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export const Route = createFileRoute("/history/")({
  validateSearch: (search: Record<string, unknown>) => ({
    from: searchText(search.from),
    to: searchText(search.to),
    cycleId: searchText(search.cycleId),
    exerciseId: searchText(search.exerciseId),
    includeCancelled:
      search.includeCancelled === true || search.includeCancelled === "true",
  }),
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
      return { items: [], nextCursor: null, offline: true };
    }
  },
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

const statusLabels = {
  "in-progress": "進行中",
  paused: "一時中断",
  completed: "完了",
  "partially-completed": "部分完了",
  cancelled: "取消",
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
    search.includeCancelled,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    setItems(data.items);
    setNextCursor(data.nextCursor);
    setLoadError("");
  }, [data]);

  useEffect(() => {
    setFrom(search.from ?? "");
    setTo(search.to ?? "");
    setCycleId(search.cycleId ?? "");
    setExerciseId(search.exerciseId ?? "");
    setIncludeCancelled(search.includeCancelled);
  }, [
    search.from,
    search.to,
    search.cycleId,
    search.exerciseId,
    search.includeCancelled,
  ]);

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

      <form
        className="grid gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={submit}
      >
        <label className="grid gap-2 text-sm">
          開始日
          <input
            className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3"
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          終了日
          <input
            className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3"
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          サイクルID
          <input
            className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3"
            value={cycleId}
            onChange={(event) => setCycleId(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          種目ID
          <input
            className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3"
            value={exerciseId}
            onChange={(event) => setExerciseId(event.target.value)}
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm lg:mt-7">
          <input
            type="checkbox"
            checked={includeCancelled}
            onChange={(event) => setIncludeCancelled(event.target.checked)}
          />
          取消を表示
        </label>
        <Button className="min-h-11 sm:col-span-2 lg:col-span-5" type="submit">
          絞り込む
        </Button>
      </form>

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
          条件に一致する履歴はありません。
        </p>
      ) : null}

      <ul className="grid gap-3 md:hidden">
        {items.map((item) => (
          <li
            key={item.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5"
          >
            <Link
              className="block"
              to="/history/$sessionId"
              params={{ sessionId: item.id }}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-[var(--muted)]">
                    {formatDate(item.startedAt)}
                  </p>
                  <h2 className="mt-1 text-lg font-medium">
                    Week {item.week} / {item.dayName}
                  </h2>
                </div>
                <span className="text-sm">{statusLabels[item.status]}</span>
              </div>
              <p className="mt-3 text-sm text-[var(--muted)]">
                {formatDuration(item.startedAt, item.endedAt)} / 実施
                {item.completedSetCount}セット / スキップ{item.skipCount}セット
              </p>
              <p className="mt-1 text-sm text-[var(--muted)]">
                体重：
                {item.bodyWeightGrams === null
                  ? "未入力"
                  : `${item.bodyWeightGrams / 1000}kg`}
              </p>
              {item.noteExcerpt ? (
                <p className="mt-2 line-clamp-2 text-sm">{item.noteExcerpt}</p>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">トレーニング履歴</caption>
          <thead>
            <tr className="border-b border-[var(--border)] text-[var(--muted)]">
              <th className="px-3 py-3 font-normal">日時</th>
              <th className="px-3 py-3 font-normal">Week / Day</th>
              <th className="px-3 py-3 font-normal">状態</th>
              <th className="px-3 py-3 font-normal">セット</th>
              <th className="px-3 py-3 font-normal">体重</th>
              <th className="px-3 py-3 font-normal">所要時間</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-[var(--border)]">
                <td className="px-3 py-3">
                  <Link
                    className="underline-offset-4 hover:underline"
                    to="/history/$sessionId"
                    params={{ sessionId: item.id }}
                  >
                    {formatDate(item.startedAt)}
                  </Link>
                </td>
                <td className="px-3 py-3">
                  Week {item.week} / {item.dayName}
                </td>
                <td className="px-3 py-3">{statusLabels[item.status]}</td>
                <td className="px-3 py-3">
                  {item.completedSetCount} / skip {item.skipCount}
                </td>
                <td className="px-3 py-3">
                  {item.bodyWeightGrams === null
                    ? "未入力"
                    : `${item.bodyWeightGrams / 1000}kg`}
                </td>
                <td className="px-3 py-3">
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
