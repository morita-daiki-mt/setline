import { expect, test } from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

test("runs online workout state transitions", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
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

test("shows a completed workout in history and opens its snapshot", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await page.getByRole("button", { name: "部分完了", exact: true }).click();
  await expect(page.getByText(/partially-completed/)).toBeVisible();

  await page.getByRole("link", { name: "履歴" }).first().click();
  await expect(
    page.getByRole("heading", { name: "履歴", exact: true }),
  ).toBeVisible();
  const historyRow = page.getByRole("row").filter({ hasText: "Day E2E" });
  await expect(historyRow).toBeVisible();
  await historyRow.getByRole("link").click();
  await expect(
    page.getByRole("heading", { name: "履歴詳細", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "E2Eプレス", exact: true }),
  ).toBeVisible();
});
