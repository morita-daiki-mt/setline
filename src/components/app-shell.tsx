import {
  IconAlertTriangle,
  IconBarbell,
  IconChartLine,
  IconHistory,
  IconMenu2,
  IconRefresh,
  IconSettings,
  IconWifiOff,
} from "@tabler/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import { getOutboxCount, listOfflineConflicts } from "#/offline/indexed-db";
import {
  flushOutbox,
  getSyncError,
  isBrowserOnline,
  isSyncing,
  startSyncListeners,
  subscribeSync,
} from "#/offline/sync";

interface NavigationItem {
  label: string;
  icon: ComponentType<{ "aria-hidden": true; size: number; stroke: number }>;
  to?: "/" | "/history" | "/progress" | "/settings";
}

const navigation: NavigationItem[] = [
  { label: "今日", icon: IconBarbell, to: "/" },
  { label: "履歴", icon: IconHistory, to: "/history" },
  { label: "進捗", icon: IconChartLine, to: "/progress" },
  { label: "設定", icon: IconSettings, to: "/settings" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r border-[var(--border)] bg-[var(--surface-1)] p-5 md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:overflow-auto">
        <Brand />
        <Navigation className="mt-10 flex flex-col" />
      </aside>

      <div className="min-w-0">
        <header className="relative flex min-h-[calc(4rem+env(safe-area-inset-top))] items-center justify-center px-4 pt-[env(safe-area-inset-top)] md:hidden">
          <details
            key={pathname}
            className="absolute left-4 top-[calc(0.75rem+env(safe-area-inset-top))] z-20"
          >
            <summary
              className="grid size-11 cursor-pointer list-none place-items-center"
              aria-label="メニュー"
            >
              <IconMenu2 aria-hidden="true" size={24} stroke={1.75} />
            </summary>
            <Navigation className="absolute left-0 top-12 flex w-48 flex-col rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-2 shadow-xl" />
          </details>
          <Brand />
        </header>
        <SyncStatus />
        <SavedSyncFailures />
        <main className="px-4 pt-3 pb-28 has-[.sp-workout-screen]:pb-5 md:px-8 md:py-10">
          {children}
        </main>
      </div>

      <Navigation className="sp-bottom-nav fixed inset-x-0 bottom-0 z-10 grid grid-cols-4 border-t border-[var(--border)] bg-[color-mix(in_oklch,var(--surface-1)_94%,transparent)] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur md:hidden" />
      <PwaUpdatePrompt />
    </div>
  );
}

function SyncStatus() {
  const [online, setOnline] = useState(false);
  const [outboxCount, setOutboxCount] = useState(0);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const update = () => {
      setOnline(isBrowserOnline());
      setError(getSyncError());
      setSyncing(isSyncing());
      void getOutboxCount().then(setOutboxCount);
    };
    update();
    const unsubscribe = subscribeSync(update);
    const cleanupListeners = startSyncListeners();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      unsubscribe();
      cleanupListeners();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!online) {
    return (
      <p className="flex min-h-9 items-center gap-2 border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--warning)] md:px-8">
        <IconWifiOff aria-hidden="true" size={16} stroke={1.75} />
        オフライン・端末保存済み
        {outboxCount > 0 ? `（未同期${outboxCount}件）` : ""}
      </p>
    );
  }
  if (syncing) {
    return (
      <p className="flex min-h-9 items-center gap-2 border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)] md:px-8">
        <IconRefresh aria-hidden="true" size={16} stroke={1.75} />
        同期中…
      </p>
    );
  }
  const retry = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await flushOutbox();
    } finally {
      setSyncing(false);
    }
  };
  if (error) {
    return (
      <div className="flex min-h-9 items-center gap-3 border-b border-[var(--danger)] px-4 py-2 text-xs text-[var(--danger)] md:px-8">
        <p className="flex items-center gap-2">
          <IconAlertTriangle aria-hidden="true" size={16} stroke={1.75} />
          {error}
        </p>
        {outboxCount > 0 ? (
          <button
            className="min-h-9 rounded-md border border-[var(--danger)] px-2"
            type="button"
            onClick={() => void retry()}
          >
            再試行
          </button>
        ) : null}
      </div>
    );
  }
  if (outboxCount > 0) {
    return (
      <div className="flex min-h-9 items-center gap-3 border-b border-[var(--warning)] px-4 py-2 text-xs text-[var(--warning)] md:px-8">
        <p className="flex items-center gap-2">
          <IconRefresh aria-hidden="true" size={16} stroke={1.75} />
          未同期{outboxCount}件
        </p>
        <button
          className="min-h-9 rounded-md border border-[var(--warning)] px-2"
          type="button"
          onClick={() => void retry()}
        >
          再試行
        </button>
      </div>
    );
  }
  return null;
}

function SavedSyncFailures() {
  const [failures, setFailures] = useState<
    Awaited<ReturnType<typeof listOfflineConflicts>>
  >([]);
  useEffect(() => {
    const update = () => {
      void listOfflineConflicts().then(setFailures);
    };
    update();
    return subscribeSync(update);
  }, []);
  if (!failures.length) return null;
  return (
    <details className="border-b border-[var(--danger)] px-4 py-2 text-xs text-[var(--danger)] md:px-8">
      <summary>サーバーに保存できなかった記録（{failures.length}件）</summary>
      <p className="mt-2">
        入力内容はこの端末に残っています。自動再送されないため、内容を確認して記録を修正してください。
      </p>
      {failures.map((failure) => (
        <section key={failure.id} className="mt-2">
          <p>
            {new Date(failure.createdAt).toLocaleString()}：{failure.message}
          </p>
          <details>
            <summary>保存内容を確認</summary>
            <pre className="overflow-auto whitespace-pre-wrap">
              {JSON.stringify(failure.clientPayload, null, 2)}
            </pre>
          </details>
        </section>
      ))}
    </details>
  );
}

function PwaUpdatePrompt() {
  const [available, setAvailable] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [registration, setRegistration] =
    useState<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let disposed = false;
    void navigator.serviceWorker
      .register("/sw.js")
      .then((current) => {
        if (disposed) return;
        setRegistration(current);
        if (current.waiting) setAvailable(true);
        current.addEventListener("updatefound", () => {
          const worker = current.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              setAvailable(true);
            }
          });
        });
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, []);

  if (!available || !registration) return null;
  async function applyUpdate() {
    const current = registration;
    if (!current) return;
    if (document.querySelector("[data-session-active='true']")) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    current.waiting?.postMessage({ type: "SKIP_WAITING" });
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        () => resolve(),
        {
          once: true,
        },
      );
    });
    window.location.reload();
  }
  return (
    <div className="fixed inset-x-4 bottom-24 z-20 rounded-lg border border-[var(--warning)] bg-[var(--surface-2)] p-3 text-sm shadow-lg md:inset-auto md:bottom-5 md:right-5 md:w-80">
      <p>新しいバージョンがあります。</p>
      {blocked ? (
        <p className="mt-1 text-xs text-[var(--warning)]">
          セッション終了後に更新してください。
        </p>
      ) : null}
      <button
        className="mt-2 min-h-11 rounded-lg border border-[var(--border)] px-3"
        type="button"
        onClick={() => void applyUpdate()}
      >
        更新する
      </button>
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
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  return (
    <nav aria-label="メイン" className={`gap-2 ${className}`}>
      {navigation.map(({ label, icon: Icon, to }) => {
        const active = to
          ? to === "/history"
            ? pathname.startsWith("/history")
            : pathname === to
          : false;
        const className = `flex min-h-12 items-center justify-center gap-3 rounded-lg px-3 text-sm ${
          active
            ? "bg-[var(--surface-2)] text-[var(--foreground)]"
            : "text-[var(--muted)]"
        } md:justify-start`;
        const content = (
          <>
            <Icon aria-hidden={true} size={20} stroke={1.75} />
            <span>{label}</span>
          </>
        );
        return to ? (
          <Link
            key={label}
            to={to}
            search={
              to === "/"
                ? { programId: undefined }
                : to === "/settings"
                  ? {}
                  : to === "/progress"
                    ? {
                        from: undefined,
                        to: undefined,
                        exerciseId: undefined,
                        cycleIds: [],
                      }
                    : {
                        from: undefined,
                        to: undefined,
                        cycleId: undefined,
                        exerciseId: undefined,
                        includeCancelled: false,
                      }
            }
            aria-current={active ? "page" : undefined}
            className={className}
          >
            {content}
          </Link>
        ) : (
          <span key={label} aria-disabled="true" className={className}>
            {content}
          </span>
        );
      })}
    </nav>
  );
}
