export const statusLabels = {
  "in-progress": "進行中",
  paused: "一時中断",
  completed: "完了",
  "partially-completed": "部分完了",
  cancelled: "取消",
} as const;

export const recordStatusLabels: Record<string, string> = {
  pending: "未実施",
  "in-progress": "進行中",
  completed: "完了",
  skipped: "スキップ",
  missing: "記録なし",
  cancelled: "取消",
};
