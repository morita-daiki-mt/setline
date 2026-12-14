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
      "cf",
      "d1",
      "migrations",
      "apply",
      "00000000-0000-4000-8000-000000000001",
      "--dir",
      "drizzle",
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
      readFileSync("e2e/workout-fixture.sql", "utf8"),
    ],
    { stdio: "ignore" },
  );
  execFileSync(
    "pnpm",
    [
      "exec",
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
