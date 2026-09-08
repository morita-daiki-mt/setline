import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getCachedOwnerId } from "#/offline/indexed-db";
import { getSession } from "#/server/auth-functions";

export const Route = createFileRoute("/history")({
  beforeLoad: async () => {
    let session: Awaited<ReturnType<typeof getSession>>;
    try {
      session = await getSession();
    } catch (error) {
      if (await getCachedOwnerId()) {
        return { user: { id: "offline", name: "オフライン" } };
      }
      throw error;
    }
    if (!session) {
      throw redirect({ to: "/login", search: { error: undefined } });
    }
    return session;
  },
  component: () => <Outlet />,
});
