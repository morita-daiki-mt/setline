import { getRequestHeaders } from "@tanstack/react-start/server";
import { createAuth } from "./auth";
import { allowlistedSession } from "./owner";
import { type AppEnv, getRuntimeEnv } from "./runtime-env";

export function getRequestSession(env: AppEnv = getRuntimeEnv()) {
  return createAuth(env).api.getSession({
    headers: getRequestHeaders(),
  });
}

export async function getAllowedRequestSession(env: AppEnv = getRuntimeEnv()) {
  const session = await getRequestSession(env);
  if (!session) return null;
  const account = await env.DB.prepare(
    "SELECT accountId FROM account WHERE userId = ? AND providerId = 'github'",
  )
    .bind(session.user.id)
    .first<{ accountId: string }>();
  return allowlistedSession(
    session,
    account?.accountId,
    env.GITHUB_ALLOWED_USER_ID,
  );
}
