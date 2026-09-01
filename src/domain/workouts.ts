export const rpeValues = [6, 7, 8, 9, 9.5, 10] as const;
export const skipReasons = ["time", "pain", "equipment", "other"] as const;

export type Rpe = (typeof rpeValues)[number];
export type SkipReason = (typeof skipReasons)[number];
export type SetStatus = "pending" | "completed" | "skipped";

export function nextDayOrder(
  dayOrders: readonly number[],
  completedInOrder: readonly number[],
) {
  const days = [...dayOrders].sort((a, b) => a - b);
  const completed = new Set(completedInOrder);
  if (days.every((day) => completed.has(day))) return null;
  const latest = completedInOrder.at(-1);
  const start =
    latest === undefined ? 0 : Math.max(0, days.indexOf(latest) + 1);
  for (let offset = 0; offset < days.length; offset += 1) {
    const day = days[(start + offset) % days.length];
    if (day !== undefined && !completed.has(day)) return day;
  }
  return days[0] ?? null;
}

export function exerciseStatus(statuses: readonly SetStatus[]) {
  if (statuses.length > 0 && statuses.every((status) => status !== "pending")) {
    return statuses.every((status) => status === "skipped")
      ? "skipped"
      : "completed";
  }
  return statuses.some((status) => status !== "pending")
    ? "in-progress"
    : "pending";
}

export function isWorkoutComplete(statuses: readonly SetStatus[]) {
  return (
    statuses.length > 0 && statuses.every((status) => status !== "pending")
  );
}
