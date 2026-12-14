import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getCachedOwnerId } from "#/offline/indexed-db";
import { getSession } from "#/server/auth-functions";

function searchText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export const Route = createFileRoute("/history")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    from?: string;
    to?: string;
    cycleId?: string;
    exerciseId?: string;
    includeCancelled?: boolean;
  } => ({
    from: searchText(search.from),
    to: searchText(search.to),
    cycleId: searchText(search.cycleId),
    exerciseId: searchText(search.exerciseId),
    includeCancelled:
      search.includeCancelled === true ||
      search.includeCancelled === "true" ||
      undefined,
  }),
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
