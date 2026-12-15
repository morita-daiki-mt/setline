import { Button } from "@heroui/react";
import { IconChevronRight } from "@tabler/icons-react";
import {
  createFileRoute,
  Link,
  redirect,
  useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { overlaySeriesSegments } from "#/domain/analytics";
import {
  type BodyPart,
  bodyPartGrowthSeries,
} from "#/domain/body-part-progress";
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
    const result = await (async () => {
      try {
        return {
          analytics: unwrapServerResponse(await getAnalytics({ data: deps })),
          offline: false,
        };
      } catch (error) {
        if (error instanceof Response) throw error;
        return { analytics: null, offline: true };
      }
    })();
    if (
      deps.exerciseId &&
      result.analytics &&
      !result.analytics.recordedExerciseIds.includes(deps.exerciseId)
    ) {
      throw redirect({
        to: "/progress",
        search: { ...deps, exerciseId: undefined },
        replace: true,
      });
    }
    return result;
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

function performanceLabel(point: {
  weightMode: string;
  weightKg: number;
  rep: number;
}) {
  if (point.weightMode === "bodyweight") return `${point.rep}REP`;
  const prefix = point.weightMode === "assistance" ? "補助 " : "";
  return `${prefix}${point.weightKg}kg × ${point.rep}REP`;
}

function Chart({
  title,
  points,
  valueLabel,
}: {
  title: string;
  points: readonly {
    id: string;
    sessionId: string;
    startedAt: number;
    value: number;
    label: string;
  }[];
  valueLabel: string;
}) {
  const [offset, setOffset] = useState(0);
  const index = Math.max(0, points.length - 1 - offset);
  const current = points[index];
  const width = 640;
  const height = 180;
  const padding = 20;
  const values = points.map((point) => point.value);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const span = max - min || 1;
  const coords = points.map((point, index) => ({
    x:
      padding +
      (index / Math.max(1, points.length - 1)) * (width - padding * 2),
    y:
      max === min
        ? height / 2
        : height -
          padding -
          ((point.value - min) / span) * (height - padding * 2),
  }));
  return (
    <section className="min-w-0 border-t border-[var(--border)] py-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        {current && (
          <span className="text-xs text-[var(--muted)]">
            {index + 1} / {points.length}件
          </span>
        )}
      </div>
      {!current ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          表示できる記録がありません。
        </p>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <output className="text-sm">
              <span className="block text-[var(--muted)]">
                {formatDate(current.startedAt)}
              </span>
              <strong className="block text-3xl font-semibold tracking-tight">
                {Number(current.value.toFixed(2))}
                <span className="ml-1 text-base font-medium">{valueLabel}</span>
              </strong>
              {current.label}
            </output>
            <Link
              className="grid min-h-11 shrink-0 place-items-center text-sm text-[var(--accent)]"
              to="/history/$sessionId"
              params={{ sessionId: current.sessionId }}
            >
              記録を開く
            </Link>
          </div>
          {points.length > 1 && (
            <>
              <svg
                className="mt-3 h-auto w-full overflow-visible"
                viewBox={`0 0 ${width} ${height}`}
                role="img"
                aria-label={`${title}。${points.length}件`}
              >
                <line
                  x1={coords[index].x}
                  x2={coords[index].x}
                  y1={0}
                  y2={height}
                  stroke="var(--muted)"
                  strokeDasharray="5 5"
                />
                <polyline
                  fill="none"
                  stroke="var(--muted)"
                  strokeWidth="3"
                  points={coords
                    .map((point) => `${point.x},${point.y}`)
                    .join(" ")}
                />
                {coords.map((point, i) => (
                  <circle
                    key={`${point.x}-${point.y}`}
                    cx={point.x}
                    cy={point.y}
                    r={i === index ? 10 : 4}
                    fill={i === index ? "var(--accent)" : "var(--foreground)"}
                  />
                ))}
              </svg>
              <input
                type="range"
                aria-label={`${title}の記録を選択`}
                aria-valuetext={`${formatDate(current.startedAt)} ${current.value.toFixed(2)}${valueLabel} ${current.label}`}
                min={0}
                max={points.length - 1}
                value={index}
                onChange={(event) =>
                  setOffset(points.length - 1 - event.target.valueAsNumber)
                }
                className="block min-h-11 w-full accent-[var(--accent)]"
              />
            </>
          )}
          <details>
            <summary className="py-3 text-sm text-[var(--muted)]">
              数値一覧（{points.length}件）
            </summary>
            <div className="overflow-x-auto">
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
                      <td className="px-2 py-2">
                        {formatDate(point.startedAt)}
                      </td>
                      <td className="px-2 py-2">
                        {point.value.toFixed(2)}
                        {valueLabel}
                      </td>
                      <td className="px-2 py-2">
                        <Link
                          className="text-[var(--accent)] underline"
                          to="/history/$sessionId"
                          params={{
                            sessionId: point.sessionId,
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
          </details>
        </>
      )}
    </section>
  );
}

const partColors: Record<BodyPart, string> = {
  胸: "#78e8fa",
  背中: "#f4b266",
  肩: "#b2d979",
  腕: "#d49dfa",
  脚: "#f582a7",
  体幹: "#7fb7ff",
};

function BodyPartChart({
  series,
}: {
  series: ReturnType<typeof bodyPartGrowthSeries>;
}) {
  const [focusPart, setFocusPart] = useState<BodyPart | null>(null);
  const width = 640;
  const height = 240;
  const padding = 48;
  const dates = [
    ...new Set(
      series.flatMap(({ points }) => points.map((point) => point.date)),
    ),
  ].sort();
  const times = dates.map((date) => Date.parse(`${date}T00:00:00Z`));
  const earliest = times[0] ?? 0;
  const span = (times.at(-1) ?? earliest) - earliest || 1;
  const values = series.flatMap(({ points }) =>
    points.map((point) => point.value),
  );
  const low = Math.min(100, ...values) - 5;
  const high = Math.max(100, ...values) + 5;
  const x = (date: string) =>
    padding +
    ((Date.parse(`${date}T00:00:00Z`) - earliest) / span) *
      (width - padding * 2);
  const y = (value: number) =>
    height - padding - ((value - low) / (high - low)) * (height - padding * 2);

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
      <h2 className="text-lg font-semibold">部位別の成長</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">
        各種目の初回の推定1RMを100とした指数。同じ部位の種目の平均です。
      </p>
      {series.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--muted)]">
          この期間にグラフへ表示できる記録はありません。
        </p>
      ) : dates.length === 1 ? (
        <>
          <p className="mt-4 text-sm">{dates[0]} の指数</p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
            {series.map(({ part, points }) => (
              <div className="flex items-baseline gap-2" key={part}>
                <dt className="text-sm text-[var(--muted)]">{part}</dt>
                <dd className="font-semibold tabular-nums">
                  {points[0].value.toFixed(1)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-sm text-[var(--muted)]">
            期間内に2日分の記録がそろうと、グラフで変化を確認できます。
          </p>
        </>
      ) : (
        <>
          <svg
            className="mx-auto mt-4 w-full max-w-[40rem]"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`部位別の成長。 ${series.map(({ part }) => part).join("、")}の${series.length}本の線`}
          >
            <line
              x1={padding}
              x2={width - padding}
              y1={y(100)}
              y2={y(100)}
              stroke="var(--muted)"
              strokeDasharray="4 4"
            />
            <text x={0} y={y(100) + 4} fill="var(--muted)" fontSize="20">
              100
            </text>
            {series.map(({ part, points }, index) => (
              <g
                key={part}
                opacity={focusPart && focusPart !== part ? 0.12 : 1}
              >
                <polyline
                  fill="none"
                  stroke={partColors[part]}
                  strokeDasharray={index % 2 ? "12 8" : undefined}
                  strokeWidth="3"
                  points={points
                    .map((point) => `${x(point.date)},${y(point.value)}`)
                    .join(" ")}
                />
                {points.map((point) => (
                  <circle
                    key={point.date}
                    cx={x(point.date)}
                    cy={y(point.value)}
                    r="4"
                    fill={partColors[part]}
                  >
                    <title>
                      {part} {point.date}：{point.value.toFixed(1)}
                    </title>
                  </circle>
                ))}
              </g>
            ))}
          </svg>
          <div className="mx-auto flex max-w-[40rem] justify-between text-xs text-[var(--muted)]">
            <span>{dates[0]}</span>
            <span>{dates.at(-1)}</span>
          </div>

          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            {series.map(({ part, points }, index) => (
              <button
                type="button"
                key={part}
                aria-pressed={focusPart === part}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] px-3 aria-pressed:border-[var(--foreground)] aria-pressed:bg-[var(--surface-2)]"
                onClick={() => setFocusPart(focusPart === part ? null : part)}
              >
                <span
                  className="w-5 border-t-2"
                  style={{
                    borderColor: partColors[part],
                    borderTopStyle: index % 2 ? "dashed" : "solid",
                  }}
                />
                {part} {points.at(-1)?.value.toFixed(1)}
              </button>
            ))}
          </div>
          <details>
            <summary className="mt-2 py-3 text-sm text-[var(--muted)]">
              日別の指数（{dates.length}日）
            </summary>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">部位別成長指数の数値</caption>
                <thead>
                  <tr>
                    <th className="px-2 py-2 font-normal">日付</th>
                    {series.map(({ part }) => (
                      <th key={part} className="px-2 py-2 font-normal">
                        {part}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dates.map((date) => (
                    <tr key={date} className="border-t border-[var(--border)]">
                      <td className="px-2 py-2">{date}</td>
                      {series.map(({ part, points }) => (
                        <td key={part} className="px-2 py-2">
                          {points
                            .find((point) => point.date === date)
                            ?.value.toFixed(1) ?? "－"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      <p className="mt-3 text-xs text-[var(--muted)]">
        推定1RMを計算できる重量形式・REPの記録を対象にします。部位は種目名から判定します。
      </p>
    </section>
  );
}

function OverlayChart({
  points,
  cycles,
}: {
  cycles: { id: string; startDate: string }[];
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
  const lineSegments = overlaySeriesSegments(points, xValues);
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
  const colors = ["var(--accent)", "#f4b266", "#b2d979"];
  const labels = new Map(cycles.map((cycle) => [cycle.id, cycle.startDate]));
  const slots = [...new Set(points.map((point) => point.slotId))];
  const legend = lineSegments.filter((segment) => segment.segmentIndex === 0);

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5 xl:col-span-2">
      <h2 className="font-medium">サイクル比較</h2>
      {points.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">
          比較できる記録がありません。
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            {legend.map(({ cycleId, slotId, seriesIndex }) => (
              <span
                key={`${cycleId}:${slotId}`}
                className="inline-flex items-center gap-2"
              >
                <span
                  className="size-2 rounded-full"
                  style={{
                    backgroundColor: colors[seriesIndex % colors.length],
                  }}
                />
                {labels.get(cycleId)} / 枠{slots.indexOf(slotId) + 1}
              </span>
            ))}
          </div>
          <svg
            className="mt-4 max-h-52 w-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`サイクル比較。${points.length}件`}
          >
            {lineSegments.map(
              ({ cycleId, slotId, seriesIndex, segmentIndex, points }) => (
                <polyline
                  key={[cycleId, slotId, segmentIndex].join(":")}
                  fill="none"
                  stroke={colors[seriesIndex % colors.length]}
                  strokeWidth="3"
                  points={points
                    .map((point) => [x(point.x), y(point.value)].join(","))
                    .join(" ")}
                />
              ),
            )}
            {points.map((point) => (
              <circle
                key={point.id}
                cx={x(point.x)}
                cy={y(point.value)}
                r="4"
                fill="var(--foreground)"
              >
                <title>
                  {labels.get(point.cycleId)} 枠
                  {slots.indexOf(point.slotId) + 1} {point.x}:{" "}
                  {point.value.toFixed(2)}kg / {point.rep}REP
                </title>
              </circle>
            ))}
          </svg>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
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
                    <td className="px-2 py-2">{labels.get(point.cycleId)}</td>
                    <td className="px-2 py-2">
                      枠{slots.indexOf(point.slotId) + 1}
                    </td>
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
  const cycleIdsKey = JSON.stringify(search.cycleIds);

  useEffect(() => {
    setFrom(search.from ?? "");
    setTo(search.to ?? "");
    setExerciseId(search.exerciseId ?? "");
  }, [search.from, search.to, search.exerciseId]);
  useEffect(() => {
    setCycleIds(JSON.parse(cycleIdsKey) as string[]);
  }, [cycleIdsKey]);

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
    event.currentTarget.closest("details")?.removeAttribute("open");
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
    id: point.id,
    sessionId: point.sessionId,
    startedAt: point.startedAt,
    value: point.weightKg,
    label: `${point.rep}REP / RPE ${point.rpe ?? "未入力"}`,
  }));
  const e1rm = analytics.charts.e1rm.map((point) => ({
    id: point.id,
    sessionId: point.sessionId,
    startedAt: point.startedAt,
    value: point.e1rmKg,
    label: `${point.rep}REP`,
  }));
  const repPr = analytics.charts.repPr.map((point) => ({
    id: point.id,
    sessionId: point.sessionId,
    startedAt: point.startedAt,
    value: point.rep,
    label: `${point.isPr ? "PR / " : point.isBaseline ? "基準 / " : ""}${point.weightKg}kg`,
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
  const selectedExercise = analytics.exercises.find(
    (exercise) => exercise.id === search.exerciseId,
  );
  const recordedExercises = analytics.exercises.filter((exercise) =>
    analytics.recordedExerciseIds.includes(exercise.id),
  );
  const pointsByExercise = Map.groupBy(
    analytics.charts.weightRep,
    (point) => point.exerciseId,
  );
  const e1rmByExercise = Map.groupBy(
    analytics.charts.e1rm,
    (point) => point.exerciseId,
  );
  const partSeries = bodyPartGrowthSeries(
    analytics.exercises,
    analytics.charts.e1rm,
  );

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">種目ごとの記録</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">進捗</h1>
      </header>

      <details className="filter-panel">
        <summary>
          表示条件
          <span>
            {selectedExercise?.name ?? "すべての種目"}{" "}
            <span className="inline-block">
              {analytics.from} 〜 {analytics.to}
            </span>
            {search.cycleIds.length
              ? ` / ${search.cycleIds.length}サイクル`
              : ""}
          </span>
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
            種目
            <select
              value={exerciseId}
              onChange={(event) => setExerciseId(event.target.value)}
            >
              <option value="">すべての種目</option>
              {recordedExercises.map((exercise) => (
                <option key={exercise.id} value={exercise.id}>
                  {exercise.name}
                </option>
              ))}
            </select>
          </label>
          <Button className="min-h-11 self-end" type="submit">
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
                  {cycle.startDate} 開始
                </label>
              ))}
            </div>
          </fieldset>
        </form>
        {(search.from ||
          search.to ||
          search.exerciseId ||
          search.cycleIds.length > 0) && (
          <Link
            className="mx-4 mb-2 inline-flex min-h-11 items-center text-sm text-[var(--accent)]"
            to="/progress"
            search={{
              from: undefined,
              to: undefined,
              exerciseId: undefined,
              cycleIds: [],
            }}
          >
            表示条件をリセット
          </Link>
        )}
      </details>
      {!selectedExercise ? (
        <section>
          <BodyPartChart key={JSON.stringify(search)} series={partSeries} />
          <h2 className="mb-3 mt-6 text-lg font-semibold">種目別の進捗</h2>
          {recordedExercises.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">
              この期間の記録はありません。
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {recordedExercises.map((exercise) => {
                const points = pointsByExercise.get(exercise.id) ?? [];
                const first = points[0];
                const latest = points.at(-1);
                const estimates = e1rmByExercise.get(exercise.id) ?? [];
                const change =
                  estimates.length > 1
                    ? (estimates.at(-1)?.e1rmKg ?? 0) - estimates[0].e1rmKg
                    : null;
                return (
                  <Link
                    key={exercise.id}
                    to="/progress"
                    search={{
                      from: search.from,
                      to: search.to,
                      exerciseId: exercise.id,
                      cycleIds: search.cycleIds,
                    }}
                    className="grid grid-cols-2 items-center gap-x-3 gap-y-2 py-4 [overflow-wrap:anywhere] hover:bg-[var(--surface-1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] lg:grid-cols-[2fr_1.5fr_1.5fr_1fr] lg:px-3"
                  >
                    <h3 className="col-span-2 flex items-center justify-between gap-2 font-semibold lg:col-span-1">
                      {exercise.name}
                      <IconChevronRight
                        aria-hidden="true"
                        size={18}
                        stroke={1.75}
                        className="shrink-0 text-[var(--muted)]"
                      />
                    </h3>
                    {first && latest ? (
                      <>
                        <p className="text-sm text-[var(--muted)] only-of-type:col-span-2 lg:only-of-type:col-span-1">
                          {points.length === 1 ? "初回・直近" : "直近"}{" "}
                          {formatDate(latest.startedAt)}
                          <strong className="block text-lg font-semibold text-[var(--foreground)]">
                            {performanceLabel(latest)}
                          </strong>
                        </p>
                        {points.length > 1 && (
                          <p className="text-sm text-[var(--muted)]">
                            初回 {formatDate(first.startedAt)}
                            <span className="block text-base leading-7">
                              {performanceLabel(first)}
                            </span>
                          </p>
                        )}
                        {change !== null ? (
                          <p className="col-span-2 flex items-baseline gap-2 text-sm text-[var(--muted)] lg:col-span-1 lg:block lg:text-right">
                            推定1RMの変化
                            <span className="block text-base font-medium text-[var(--foreground)]">
                              {change > 0 ? "+" : ""}
                              {change.toFixed(1)}kg
                            </span>
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <div
          key={JSON.stringify(search)}
          className="grid grid-cols-1 gap-4 xl:grid-cols-2"
        >
          <Link
            className="inline-flex min-h-11 items-center justify-self-start text-sm text-[var(--accent)] xl:col-span-2"
            to="/progress"
            search={{ ...search, exerciseId: undefined }}
          >
            ← 種目一覧へ戻る
          </Link>
          <h2 className="text-xl font-semibold xl:col-span-2">
            {selectedExercise.name}の推移
          </h2>
          <Chart title="重量とREP" points={weightRep} valueLabel="kg" />
          <Chart title="e1RM" points={e1rm} valueLabel="kg" />
          <Chart title="REP PR" points={repPr} valueLabel="REP" />
          <OverlayChart points={overlay} cycles={analytics.cycles} />
          <p className="text-sm text-[var(--muted)] xl:col-span-2">
            {analytics.rules.e1rm}
          </p>
        </div>
      )}
      {selectedExercise && analytics.charts.sameRpe.length > 0 ? (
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
