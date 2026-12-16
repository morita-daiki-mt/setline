export const formatDate = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Tokyo",
}).format;

export function formatDuration(startedAt: number, endedAt: number | null) {
  if (endedAt === null) return "未完了";
  return `${Math.floor(Math.max(0, endedAt - startedAt) / 60000)}分`;
}
