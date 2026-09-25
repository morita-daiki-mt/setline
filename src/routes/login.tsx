import { Button } from "@heroui/react";
import { IconBrandGithub } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { authClient } from "#/lib/auth-client";
import {
  clearOfflineData,
  DEVICE_SIGN_OUT_PENDING,
  DEVICE_SIGNED_OUT_KEY,
} from "#/offline/indexed-db";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  component: Login,
});

function Login() {
  const { error } = Route.useSearch();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);

  async function signIn() {
    setPending(true);
    setFailure(false);
    try {
      const signOutState = localStorage.getItem(DEVICE_SIGNED_OUT_KEY);
      if (signOutState && signOutState !== DEVICE_SIGN_OUT_PENDING) {
        await clearOfflineData();
        localStorage.removeItem(DEVICE_SIGNED_OUT_KEY);
      }
      const result = await authClient.signIn.social({
        provider: "github",
        callbackURL: "/",
        errorCallbackURL: "/login",
      });
      if (result.error) throw new Error("Sign-in failed");
    } catch {
      setFailure(true);
      setPending(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-6">
      <header>
        <p className="text-sm text-[var(--muted)]">Setlineへようこそ</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">ログイン</h1>
      </header>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-1)] p-5">
        <p className="text-sm leading-6 text-[var(--muted)]">
          許可されたGitHubアカウントでログインしてください。
        </p>
        {error ? (
          <p role="alert" className="mt-4 text-sm text-red-300">
            このGitHubアカウントではログインできません。
          </p>
        ) : null}
        {failure ? (
          <p role="alert">
            ログインを開始できませんでした。再試行してください。
          </p>
        ) : null}
        <Button
          isDisabled={pending}
          onPress={signIn}
          className="mt-6 min-h-12 w-full justify-center gap-2 font-semibold"
        >
          <IconBrandGithub aria-hidden="true" size={20} stroke={1.75} />
          {pending ? "GitHubへ移動中" : "GitHubでログイン"}
        </Button>
      </div>
    </section>
  );
}
