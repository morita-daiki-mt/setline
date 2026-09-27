import { expect, it } from "vitest";
import { bodyPartGrowthSeries, classifyBodyPart } from "./body-part-progress";

it("classifies common exercise names and keeps unknown names out", () => {
  expect(
    [
      "ベンチプレス",
      "シーテッドロウ",
      "サイドレイズ",
      "アームカール",
      "レッグプレス",
      "ケーブルクランチ",
    ].map(classifyBodyPart),
  ).toEqual(["胸", "背中", "肩", "腕", "脚", "体幹"]);
  expect(classifyBodyPart("E2Eプレス")).toBeNull();
});

it("draws separate body-part indices from each exercise's first estimate", () => {
  const day = (value: number) => Date.parse(`2026-09-${value}T03:00:00Z`);
  const series = bodyPartGrowthSeries(
    [
      { id: "bench", name: "ベンチプレス" },
      { id: "fly", name: "ケーブルフライ" },
      { id: "row", name: "シーテッドロウ" },
    ],
    [
      { exerciseId: "bench", startedAt: day(10), e1rmKg: 50 },
      { exerciseId: "row", startedAt: day(10), e1rmKg: 60 },
      { exerciseId: "bench", startedAt: day(11), e1rmKg: 55 },
      { exerciseId: "fly", startedAt: day(11), e1rmKg: 20 },
      { exerciseId: "row", startedAt: day(12), e1rmKg: 66 },
    ],
  );
  expect(
    series.map(({ part, points }) => ({
      part,
      points: points.map(({ date, value }) => ({
        date,
        value: Number(value.toFixed(1)),
      })),
    })),
  ).toEqual([
    {
      part: "胸",
      points: [
        { date: "2026-09-10", value: 100 },
        { date: "2026-09-11", value: 105 },
      ],
    },
    {
      part: "背中",
      points: [
        { date: "2026-09-10", value: 100 },
        { date: "2026-09-12", value: 110 },
      ],
    },
  ]);
});

it("keeps the body-part cohort fixed when another exercise starts later", () => {
  const series = bodyPartGrowthSeries(
    [
      { id: "bench", name: "ベンチプレス" },
      { id: "fly", name: "ケーブルフライ" },
    ],
    [
      { exerciseId: "bench", startedAt: 1_000, e1rmKg: 50 },
      { exerciseId: "bench", startedAt: 86_401_000, e1rmKg: 60 },
      { exerciseId: "fly", startedAt: 172_801_000, e1rmKg: 20 },
    ],
  );
  expect(series[0]?.points.map((point) => point.value)).toEqual([
    100, 110, 110,
  ]);
});
