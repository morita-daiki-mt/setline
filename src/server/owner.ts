type Session = { user: { id: string } };

export function allowlistedSession<T extends Session>(
  session: T | null,
  githubAccountId: string | undefined,
  allowedGitHubUserId: string,
): T | null {
  return session && githubAccountId === allowedGitHubUserId ? session : null;
}

export function ownerIdFromSession(session: Session | null) {
  if (!session) throw new Response("Unauthorized", { status: 401 });
  return session.user.id;
}
