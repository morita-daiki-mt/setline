import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { authClient } from "#/lib/auth-client";
import {
  clearOfflineData,
  DEVICE_SIGN_OUT_PENDING,
  DEVICE_SIGNED_OUT_KEY,
  getSignOutCounts,
} from "#/offline/indexed-db";
import { flushOutbox, isBrowserOnline } from "#/offline/sync";

export const Route = createFileRoute("/settings")({ component: Settings });

function Settings() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!navigator.locks) {
        setError("このブラウザは安全なログアウトに対応していません。");
        return;
      }
      await navigator.locks.request(
        "setline-sign-out",
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            setError(
              "別タブでログアウト処理中です。完了後に再試行してください。",
            );
            return;
          }
          if (!isBrowserOnline()) {
            setError(
              "ログアウトには通信が必要です。オンラインで再試行してください。",
            );
            return;
          }
          await flushOutbox();
          const { pending, conflicts } = await getSignOutCounts();
          const warning =
            pending || conflicts
              ? `未同期${pending}件、競合${conflicts}件が残っています。これらの端末の記録は消去すると復元できません。\n`
              : "";
          if (
            !window.confirm(
              `${warning}ログアウトして、この端末の保存データを消去しますか？サーバーに同期済みの記録は残ります。`,
            )
          )
            return;
          const previous = localStorage.getItem(DEVICE_SIGNED_OUT_KEY);
          if (!previous)
            localStorage.setItem(
              DEVICE_SIGNED_OUT_KEY,
              DEVICE_SIGN_OUT_PENDING,
            );
          let signedOut = false;
          try {
            const latest = await getSignOutCounts();
            if (
              (latest.pending !== pending || latest.conflicts !== conflicts) &&
              !window.confirm(
                `確認中に端末の記録が変わりました。未同期${latest.pending}件、競合${latest.conflicts}件を消去してログアウトしますか？`,
              )
            )
              return;
            const result = await authClient.signOut();
            if (result.error) throw new Error("Sign-out failed");
            localStorage.setItem(DEVICE_SIGNED_OUT_KEY, String(Date.now()));
            signedOut = true;
          } finally {
            if (!signedOut) {
              if (previous)
                localStorage.setItem(DEVICE_SIGNED_OUT_KEY, previous);
              else localStorage.removeItem(DEVICE_SIGNED_OUT_KEY);
            }
          }
          // Keep offline restoration disabled even if IndexedDB cleanup fails.
          await clearOfflineData();
          window.location.replace("/login");
        },
      );
    } catch {
      setError(
        "ログアウトまたは端末データの消去に失敗しました。再試行してください。",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto flex max-w-md flex-col gap-6">
      <h1 className="text-3xl font-semibold">設定</h1>
      <p>
        ログアウトすると、このブラウザに保存したトレーニング記録を消去します。同期済みの記録は再ログイン後に取得できます。
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void signOut()}
        className="min-h-12 rounded-lg border border-[var(--danger)] px-4 text-[var(--danger)] disabled:opacity-50"
      >
        {busy ? "処理中…" : "ログアウトして端末データを消去"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
