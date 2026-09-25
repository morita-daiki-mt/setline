import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import type { BrowserContext, TestInfo } from "@playwright/test";

const token = "e2e-session-token";

export function testEnv(name: string) {
  const match = readFileSync(".dev.vars", "utf8").match(
    new RegExp(`^${name}=(.*)$`, "m"),
  );
  if (!match?.[1]) throw new Error(`${name} is required for browser tests`);
  return match[1].trim().replace(/^['"]|['"]$/g, "");
}

function seedWorkoutFixture() {
  const allowedUserId = testEnv("GITHUB_ALLOWED_USER_ID");
  if (!/^\d+$/.test(allowedUserId)) {
    throw new Error("GITHUB_ALLOWED_USER_ID must be numeric");
  }
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "setline",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
    ],
    { stdio: "ignore" },
  );
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "execute",
      "setline",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--file",
      "e2e/workout-fixture.sql",
    ],
    { stdio: "ignore" },
  );
  execFileSync(
    "pnpm",
    [
      "exec",
      "wrangler",
      "d1",
      "execute",
      "setline",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--command",
      `UPDATE account SET accountId = '${allowedUserId}' WHERE id = 'e2e-account'`,
    ],
    { stdio: "ignore" },
  );
}

export async function useWorkoutFixture(
  context: BrowserContext,
  testInfo: TestInfo,
) {
  seedWorkoutFixture();
  const secret = testEnv("BETTER_AUTH_SECRET");
  const cookie = encodeURIComponent(
    `${token}.${createHmac("sha256", secret).update(token).digest("base64")}`,
  );
  await context.addCookies([
    {
      name: "better-auth.session_token",
      value: cookie,
      url: testInfo.project.use.baseURL as string,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}
