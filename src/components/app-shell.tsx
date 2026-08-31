import {
  IconBarbell,
  IconChartLine,
  IconHistory,
  IconSettings,
} from "@tabler/icons-react";
import type { ComponentType, ReactNode } from "react";

interface NavigationItem {
  label: string;
  icon: ComponentType<{ "aria-hidden": true; size: number; stroke: number }>;
  active?: boolean;
}

const navigation: NavigationItem[] = [
  { label: "今日", icon: IconBarbell, active: true },
  { label: "履歴", icon: IconHistory },
  { label: "進捗", icon: IconChartLine },
  { label: "設定", icon: IconSettings },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r border-[var(--border)] bg-[var(--surface-1)] p-5 md:flex md:flex-col">
        <Brand />
        <Navigation className="mt-10 flex-col" />
      </aside>

      <div className="min-w-0">
        <header className="flex h-16 items-center border-b border-[var(--border)] px-4 md:hidden">
          <Brand />
        </header>
        <main className="px-4 py-6 pb-28 md:px-8 md:py-10">{children}</main>
      </div>

      <Navigation className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-4 border-t border-[var(--border)] bg-[color-mix(in_oklch,var(--surface-1)_94%,transparent)] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur md:hidden" />
    </div>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-9 place-items-center rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
        <IconBarbell aria-hidden="true" size={20} stroke={1.75} />
      </span>
      <span className="font-semibold tracking-wide">SETLINE</span>
    </div>
  );
}

function Navigation({ className }: { className: string }) {
  return (
    <nav aria-label="メイン" className={`flex gap-2 ${className}`}>
      {navigation.map(({ label, icon: Icon, active }) => (
        <span
          key={label}
          aria-current={active ? "page" : undefined}
          aria-disabled={!active}
          className={`flex min-h-12 items-center justify-center gap-3 rounded-lg px-3 text-sm ${
            active
              ? "bg-[var(--surface-2)] text-[var(--foreground)]"
              : "text-[var(--muted)]"
          } md:justify-start`}
        >
          <Icon aria-hidden={true} size={20} stroke={1.75} />
          <span>{label}</span>
        </span>
      ))}
    </nav>
  );
}
