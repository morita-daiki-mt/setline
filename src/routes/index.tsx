import { Button } from "@heroui/react";
import { IconPlayerPlay } from "@tabler/icons-react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { getSession } from "#/server/auth-functions";

export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const session = await getSession();
    if (!session)
      throw redirect({ to: "/login", search: { error: undefined } });
    return session;
  },
  component: Today,
});

function Today() {
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">現在のサイクル</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">今日</h1>
      </header>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
        <p className="text-sm text-[var(--muted)]">次のトレーニング</p>
        <p className="mt-2 text-xl font-medium">サイクルを設定してください</p>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
          認証とデータ接続が完了しました。サイクル設定はM3で追加します。
        </p>
        <Button
          isDisabled
          className="mt-6 min-h-12 w-full justify-center gap-2 font-semibold"
        >
          <IconPlayerPlay aria-hidden="true" size={20} stroke={1.75} />
          トレーニングを開始
        </Button>
      </div>
    </section>
  );
}
