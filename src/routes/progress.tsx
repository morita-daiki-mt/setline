import { Button } from "@heroui/react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { unwrapServerResponse } from "#/lib/server-response";
import { getAnalytics } from "#/server/analytics-functions";

function searchText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function searchList(value: unknown) {
  if (Array.isArray(value))
    return value.filter((item): item is string => typeof item === "string");
  const text = searchText(value);
  return text ? [text] : [];
}

export const Route = createFileRoute("/progress")({
  validateSearch: (search: Record<string, unknown>) => ({
    from: searchText(search.from),
    to: searchText(search.to),
    exerciseId: searchText(search.exerciseId),
    cycleIds: searchList(search.cycleIds).slice(0, 3),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    try {
      return {
        analytics: unwrapServerResponse(await getAnalytics({ data: deps })),
        offline: false,
      };
    } catch (error) {
      if (error instanceof Response) throw error;
      return { analytics: null, offline: true };
    }
  },
  pendingComponent: () => (
    <output className="text-sm text-[var(--muted)]">
      進捗を読み込んでいます…
    </output>
  ),
  component: ProgressPage,
});

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeZone: "Asia/Tokyo",
  }).format(timestamp);
}

function Chart({
  title,
  points,
  valueLabel,
}: {
  title: string;
  points: readonly {
    id: string;
    startedAt: number;
    value: number;
    label: string;
  }[];
  valueLabel: string;
}) {
  const width = 640;
  const height = 180;
  const padding = 20;
  const values = points.map((point) => point.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || 1;
  const coords = points.map((point, index) => ({
    x:
      points.length === 1
        ? width / 2
        : padding + (index / (points.length - 1)) * (width - padding * 2),
    y: height - padding - ((point.value - min) / span) * (height - padding * 2),
  }));
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
      <h2 className="font-medium">{title}</h2>
      {points.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          表示できる記録がありません。
        </p>
      ) : (
        <>
          <svg
            className="mt-4 h-44 w-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${title}。${points.length}件`}
          >
            <polyline
              fill="none"
              stroke="var(--accent)"
              strokeWidth="3"
              points={coords.map((point) => `${point.x},${point.y}`).join(" ")}
            />
            {coords.map((point) => (
              <circle
                key={`${point.x}-${point.y}`}
                cx={point.x}
                cy={point.y}
                r="4"
                fill="var(--foreground)"
              />
            ))}
          </svg>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{title}の数値</caption>
              <thead className="text-[var(--muted)]">
                <tr>
                  <th className="px-2 py-2 font-normal">日時</th>
                  <th className="px-2 py-2 font-normal">値</th>
                  <th className="px-2 py-2 font-normal">詳細</th>
                  <th className="px-2 py-2 font-normal">補足</th>
                </tr>
              </thead>
              <tbody>
                {points.map((point) => (
                  <tr
                    key={point.id}
                    className="border-t border-[var(--border)]"
                  >
                    <td className="px-2 py-2">{formatDate(point.startedAt)}</td>
                    <td className="px-2 py-2">
                      {point.value.toFixed(2)}
                      {valueLabel}
                    </td>
                    <td className="px-2 py-2">
                      <Link
                        className="text-[var(--accent)] underline"
                        to="/history/$sessionId"
                        params={{
                          sessionId: point.id.startsWith("prior:")
                            ? ""
                            : point.id,
                        }}
                      >
                        記録
                      </Link>
                    </td>
                    <td className="px-2 py-2">{point.label || "－"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function OverlayChart({
  points,
}: {
  points: readonly {
    id: string;
    sessionId: string;
    cycleId: string;
    slotId: string;
    x: string;
    startedAt: number;
    value: number;
    rep: number;
  }[];
}) {
  const width = 640;
  const height = 220;
  const padding = 28;
  const observedPositions = points.flatMap((point) => {
    const match = point.x.match(/^W(\d+) D(\d+)$/);
    return match ? [{ week: Number(match[1]), day: Number(match[2]) }] : [];
  });
  const maxWeek = Math.max(...observedPositions.map((point) => point.week), 0);
  const maxDay = Math.max(...observedPositions.map((point) => point.day), 0);
  const xValues =
    maxWeek > 0 && maxDay > 0
      ? Array.from({ length: maxWeek }, (_, weekIndex) =>
          Array.from(
            { length: maxDay },
            (_, dayIndex) => `W${weekIndex + 1} D${dayIndex + 1}`,
          ),
        ).flat()
      : [...new Set(points.map((point) => point.x))].sort((left, right) =>
          left.localeCompare(right, undefined, { numeric: true }),
        );
  const series = [
    ...new Map(
      points.map((point) => [
        [point.cycleId, point.slotId].join(":"),
        { cycleId: point.cycleId, slotId: point.slotId },
      ]),
    ).values(),
  ];
  const values = points.map((point) => point.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || 1;
  const x = (value: string) =>
    xValues.length === 1
      ? width / 2
      : padding +
        (xValues.indexOf(value) / (xValues.length - 1)) * (width - padding * 2);
  const y = (value: number) =>
    height - padding - ((value - min) / span) * (height - padding * 2);
  const colors = ["var(--accent)", "#d97706", "#0f766e"];

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 xl:col-span-2">
      <h2 className="font-medium">サイクル比較</h2>
      {points.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          比較できる記録がありません。
        </p>
      ) : (
        <>
          <svg
            className="mt-4 h-52 w-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`サイクル比較。${points.length}件`}
          >
            {series.flatMap(({ cycleId, slotId }, seriesIndex) => {
              const seriesPoints = points
                .filter(
                  (point) =>
                    point.cycleId === cycleId && point.slotId === slotId,
                )
                .sort(
                  (left, right) =>
                    xValues.indexOf(left.x) - xValues.indexOf(right.x) ||
                    left.startedAt - right.startedAt ||
                    left.id.localeCompare(right.id),
                );
              const segments: (typeof seriesPoints)[] = [];
              let segment: typeof seriesPoints = [];
              let previousIndex = -2;
              for (const point of seriesPoints) {
                const pointIndex = xValues.indexOf(point.x);
                if (segment.length && pointIndex !== previousIndex + 1) {
                  segments.push(segment);
                  segment = [];
                }
                segment.push(point);
                previousIndex = pointIndex;
              }
              if (segment.length) segments.push(segment);
              return segments.map((segmentPoints, segmentIndex) => (
                <polyline
                  key={[cycleId, slotId, segmentIndex].join(":")}
                  fill="none"
                  stroke={colors[seriesIndex] ?? colors[0]}
                  strokeWidth="3"
                  points={segmentPoints
                    .map((point) => [x(point.x), y(point.value)].join(","))
                    .join(" ")}
                />
              ));
            })}
            {points.map((point) => (
              <circle
                key={point.id}
                cx={x(point.x)}
                cy={y(point.value)}
                r="4"
                fill="var(--foreground)"
              >
                <title>
                  {point.cycleId} {point.slotId} {point.x}:{" "}
                  {point.value.toFixed(2)}kg / {point.rep}REP
                </title>
              </circle>
            ))}
          </svg>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">サイクル比較の数値</caption>
              <thead className="text-[var(--muted)]">
                <tr>
                  <th className="px-2 py-2 font-normal">サイクル</th>
                  <th className="px-2 py-2 font-normal">スロット</th>
                  <th className="px-2 py-2 font-normal">Week / Day</th>
                  <th className="px-2 py-2 font-normal">値</th>
                  <th className="px-2 py-2 font-normal">日時</th>
                  <th className="px-2 py-2 font-normal">詳細</th>
                </tr>
              </thead>
              <tbody>
                {points.map((point) => (
                  <tr
                    key={`${point.id}-row`}
                    className="border-t border-[var(--border)]"
                  >
                    <td className="px-2 py-2">{point.cycleId}</td>
                    <td className="px-2 py-2">{point.slotId}</td>
                    <td className="px-2 py-2">{point.x}</td>
                    <td className="px-2 py-2">
                      {point.value.toFixed(2)}kg / {point.rep}REP
                    </td>
                    <td className="px-2 py-2">{formatDate(point.startedAt)}</td>
                    <td className="px-2 py-2">
                      <Link
                        className="text-[var(--accent)] underline"
                        to="/history/$sessionId"
                        params={{ sessionId: point.sessionId }}
                      >
                        記録
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function ProgressPage() {
  const { analytics, offline } = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [exerciseId, setExerciseId] = useState(search.exerciseId ?? "");
  const [cycleIds, setCycleIds] = useState(search.cycleIds);

  if (offline || !analytics) {
    return (
      <section className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <h1 className="text-3xl font-semibold tracking-tight">進捗</h1>
        <div className="rounded-xl border border-[var(--warning)] p-5 text-sm">
          <p>進捗の閲覧には通信が必要です。</p>
          <Button
            className="mt-3"
            variant="secondary"
            onPress={() => void router.invalidate()}
          >
            再試行
          </Button>
        </div>
      </section>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void router.navigate({
      to: "/progress",
      search: {
        from: from || undefined,
        to: to || undefined,
        exerciseId: exerciseId || undefined,
        cycleIds,
      },
    });
  }

  const weightRep = analytics.charts.weightRep.map((point) => ({
    id: point.sessionId,
    startedAt: point.startedAt,
    value: point.weightKg,
    label: `${point.rep}REP / RPE ${point.rpe ?? "未入力"}`,
  }));
  const e1rm = analytics.charts.e1rm.map((point) => ({
    id: point.sessionId,
    startedAt: point.startedAt,
    value: point.e1rmKg,
    label: `${point.rep}REP`,
  }));
  const repPr = analytics.charts.repPr.map((point) => ({
    id: point.sessionId,
    startedAt: point.startedAt,
    value: point.rep,
    label: `${point.isPr ? "PR" : point.isBaseline ? "基準" : ""} / ${point.weightKg}kg`,
  }));
  const bodyWeight = analytics.charts.bodyWeight.map((point) => ({
    id: point.sessionId,
    startedAt: point.startedAt,
    value: point.weightKg,
    label: "",
  }));
  const overlay = analytics.charts.overlay.map((point) => ({
    id: point.id,
    sessionId: point.sessionId,
    cycleId: point.cycleId,
    slotId: point.slotId,
    x: point.x,
    startedAt: point.startedAt,
    value: point.weightKg,
    rep: point.rep,
  }));

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">記録の推移</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">進捗</h1>
      </header>

      <form
        className="grid gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 sm:grid-cols-2 lg:grid-cols-4"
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
          種目
          <select
            className="min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3"
            value={exerciseId}
            onChange={(event) => setExerciseId(event.target.value)}
          >
            <option value="">体重のみ</option>
            {analytics.exercises.map((exercise) => (
              <option key={exercise.id} value={exercise.id}>
                {exercise.name}
              </option>
            ))}
          </select>
        </label>
        <Button className="self-end" type="submit">
          適用
        </Button>
        <fieldset className="grid gap-2 text-sm sm:col-span-2 lg:col-span-4">
          <legend>サイクル（最大3件）</legend>
          <div className="flex flex-wrap gap-3">
            {analytics.cycles.map((cycle) => (
              <label
                key={cycle.id}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] px-3"
              >
                <input
                  type="checkbox"
                  checked={cycleIds.includes(cycle.id)}
                  onChange={(event) =>
                    setCycleIds((current) =>
                      event.target.checked
                        ? [...current, cycle.id].slice(-3)
                        : current.filter((id) => id !== cycle.id),
                    )
                  }
                />
                {cycle.id}
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      <p className="text-sm text-[var(--muted)]">
        {analytics.from}〜{analytics.to}。{analytics.rules.e1rm}
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {exerciseId ? (
          <Chart title="重量とREP" points={weightRep} valueLabel="kg" />
        ) : null}
        {exerciseId ? (
          <Chart title="e1RM" points={e1rm} valueLabel="kg" />
        ) : null}
        {exerciseId ? (
          <Chart title="REP PR" points={repPr} valueLabel="REP" />
        ) : null}
        {exerciseId ? <OverlayChart points={overlay} /> : null}
        <Chart title="体重" points={bodyWeight} valueLabel="kg" />
      </div>
      {exerciseId && analytics.charts.sameRpe.length > 0 ? (
        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
          <h2 className="font-medium">同RPE比較</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-[var(--muted)]">
                <tr>
                  <th className="px-2 py-2 font-normal">日時</th>
                  <th className="px-2 py-2 font-normal">RPE</th>
                  <th className="px-2 py-2 font-normal">重量</th>
                  <th className="px-2 py-2 font-normal">REP</th>
                </tr>
              </thead>
              <tbody>
                {analytics.charts.sameRpe.map((point) => (
                  <tr
                    key={point.id}
                    className="border-t border-[var(--border)]"
                  >
                    <td className="px-2 py-2">{formatDate(point.startedAt)}</td>
                    <td className="px-2 py-2">{point.rpe}</td>
                    <td className="px-2 py-2">{point.weightKg}kg</td>
                    <td className="px-2 py-2">{point.rep}REP</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </section>
  );
}
