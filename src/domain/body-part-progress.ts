export const bodyParts = ["胸", "背中", "肩", "腕", "脚", "体幹"] as const;
export type BodyPart = (typeof bodyParts)[number];

const patterns: readonly [BodyPart, RegExp][] = [
  [
    "体幹",
    /クランチ|プランク|腹|シットアップ|ツイスト|crunch|plank|sit.?up|abdominal|abs\b|twist/i,
  ],
  [
    "脚",
    /スクワット|レッグ|デッドリフト|ブルガリアン|ランジ|ヒップ|カーフ|ハムストリング|大腿|squat|leg|deadlift|lunge|hip|calf|hamstring|glute|quad/i,
  ],
  [
    "肩",
    /ショルダー|サイドレイズ|フロントレイズ|リアレイズ|フェイスプル|ミリタリー|オーバーヘッド|アップライトロウ|shoulder|lateral|front raise|rear delt|face pull|military|overhead|upright row/i,
  ],
  [
    "胸",
    /ベンチ|チェスト|フライ|ペック|インクラインプレス|デクラインプレス|bench|chest|fly|pec|incline press|decline press/i,
  ],
  [
    "背中",
    /ラット|ロウ|ローイング|懸垂|チンニング|プルアップ|プルダウン|背中|広背|シュラッグ|lat|row|pull.?up|pull.?down|chin.?up|back|shrug/i,
  ],
  [
    "腕",
    /カール|トライセプス|プレスダウン|アーム|バイセプス|腕|curl|tricep|pushdown|bicep|arm/i,
  ],
];

export function classifyBodyPart(name: string): BodyPart | null {
  return patterns.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

type StrengthPoint = {
  exerciseId: string;
  startedAt: number;
  e1rmKg: number;
};

export function bodyPartGrowthSeries(
  exercises: readonly { id: string; name: string }[],
  points: readonly StrengthPoint[],
) {
  const partByExercise = new Map(
    exercises.map((exercise) => [exercise.id, classifyBodyPart(exercise.name)]),
  );
  const baselines = new Map<string, number>();
  const current = new Map<BodyPart, Map<string, number>>();
  const result = new Map<BodyPart, { date: string; value: number }[]>();
  const ordered = points
    .filter((point) => point.e1rmKg > 0 && Number.isFinite(point.e1rmKg))
    .slice()
    .sort((left, right) => left.startedAt - right.startedAt);

  for (const point of ordered) {
    const part = partByExercise.get(point.exerciseId);
    if (!part || baselines.has(point.exerciseId)) continue;
    baselines.set(point.exerciseId, point.e1rmKg);
    const scores = current.get(part) ?? new Map<string, number>();
    scores.set(point.exerciseId, 100);
    current.set(part, scores);
  }

  for (const point of ordered) {
    const part = partByExercise.get(point.exerciseId);
    if (!part) continue;
    const date = new Date(point.startedAt + 9 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const baseline = baselines.get(point.exerciseId);
    const scores = current.get(part);
    if (!baseline || !scores) continue;
    scores.set(point.exerciseId, (point.e1rmKg / baseline) * 100);
    const values = result.get(part) ?? [];
    const average =
      [...scores.values()].reduce((sum, value) => sum + value, 0) / scores.size;
    if (values.at(-1)?.date === date) {
      values[values.length - 1] = { date, value: average };
    } else {
      values.push({ date, value: average });
    }
    result.set(part, values);
  }

  return bodyParts.flatMap((part) => {
    const values = result.get(part);
    return values ? [{ part, points: values }] : [];
  });
}
