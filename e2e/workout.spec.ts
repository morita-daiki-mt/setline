import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const token = "e2e-session-token";

function testEnv(name: string) {
  const match = readFileSync(".dev.vars", "utf8").match(
    new RegExp(`^${name}=(.*)$`, "m"),
  );
  if (!match?.[1]) throw new Error(`${name} is required for browser tests`);
  return match[1].trim().replace(/^['"]|['"]$/g, "");
}

test("runs online workout state transitions", async ({
  context,
  page,
}, testInfo) => {
  const secret = testEnv("BETTER_AUTH_SECRET");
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
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Week 1 のトレーニング" }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  const rpeButton = page.getByRole("button", {
    name: /セット 1 RPE 8で完了/,
  });
  await rpeButton.first().click();
  await expect(page.getByLabel("休憩タイマー")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await rpeButton.first().click();
  const warmupButtons = page
    .locator("fieldset")
    .filter({ hasText: "ウォームアップ" })
    .getByRole("button", {
      name: /ウォームアップ段階 \d+ 重量 .*kg .*REPで完了/,
    });
  for (let index = 3; index > 0; index -= 1) {
    await expect(warmupButtons).toHaveCount(index);
    await warmupButtons.first().click();
    await expect(warmupButtons).toHaveCount(index - 1);
  }
  await page.getByRole("button", { name: "一時中断" }).click();
  await expect(
    page.getByText("一時中断中です。再開するとセットを記録できます。"),
  ).toBeVisible();
  await page.getByRole("button", { name: "再開" }).click();
  const completeButton = page
    .getByLabel("セッション操作")
    .getByRole("button", { name: "完了", exact: true });
  await expect(completeButton).toBeEnabled();
  await completeButton.click();

  await expect(
    page.getByRole("heading", { name: "Week 2 のトレーニング" }),
  ).toBeVisible();
  await page.getByLabel("取消理由").fill("完了取消の確認");
  await page.getByRole("button", { name: "セッションを取消" }).click();
  await expect(
    page.getByRole("button", { name: "セッションを復元" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "セッションを復元" }).click();
  await expect(
    page.getByRole("heading", { name: "Week 2 のトレーニング" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await page.getByRole("button", { name: "部分完了" }).click();
  await expect(page.getByText(/partially-completed/)).toBeVisible();
  await page.getByLabel("取消理由").fill("部分完了取消の確認");
  await page.getByRole("button", { name: "セッションを取消" }).click();
  await page.getByRole("button", { name: "セッションを復元" }).click();
  await expect(page.getByText(/partially-completed/)).toBeVisible();
});
