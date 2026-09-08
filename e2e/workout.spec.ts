import { execFileSync } from "node:child_process";
import { expect, type Route, test } from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

test("keeps workout controls keyboard reachable at 320px", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/");

  const start = page.getByRole("button", { name: "トレーニングを開始" });
  await start.focus();
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();

  const rpeButton = page.getByRole("button", {
    name: /セット 1 RPE 8で完了/,
  });
  await rpeButton.first().focus();
  await expect(rpeButton.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("セット 1 / completed")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("rejects cross-origin server-function requests", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");

  let status = 0;
  await page.route("**/_serverFn/*", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const response = await route.fetch({
      headers: {
        ...route.request().headers(),
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    });
    status = response.status();
    await route.fulfill({ response });
  });

  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByText("同期に失敗しました。通信を確認して再試行してください。"),
  ).toBeVisible();
  expect(status).toBe(403);
});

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
  const historyLink = page.locator('a[href^="/history/"]:visible');
  await expect(historyLink).toHaveCount(1);
  await historyLink.click();
  await expect(
    page.getByRole("heading", { name: "履歴詳細", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "E2Eプレス", exact: true }),
  ).toBeVisible();
});

test("edits a history record and opens progress", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await page.getByRole("button", { name: "部分完了", exact: true }).click();
  await expect(page.getByText(/partially-completed/)).toBeVisible();

  await page.getByRole("link", { name: "履歴" }).first().click();
  await page.locator('a[href^="/history/"]:visible').click();
  await page.getByRole("button", { name: "編集" }).click();
  const firstExercise = page.locator("article").first();
  const workRow = firstExercise
    .locator("tbody tr")
    .filter({ hasText: "ワーク" })
    .first();
  await workRow.locator("select").nth(0).selectOption("8");
  await workRow.locator("select").nth(1).selectOption("completed");
  await workRow.locator("input[type=number]").nth(0).fill("20");
  await workRow.locator("input[type=number]").nth(1).fill("8");
  await page.getByLabel("クイックレビュー").fill("編集済み");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("編集済み", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "進捗" }).first().click();
  await expect(
    page.getByRole("heading", { name: "進捗", exact: true }),
  ).toBeVisible();
  await page.getByLabel("種目").selectOption("e2e-exercise");
  await expect(page.getByText("重量とREP", { exact: true })).toBeVisible();
});

test("keeps delayed history pages out of a new filter and renders missing readiness", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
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
      `WITH RECURSIVE numbers(n) AS (
       VALUES(1) UNION ALL SELECT n + 1 FROM numbers WHERE n < 23
     ) INSERT INTO workout_session
       (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt)
       SELECT 'history-e2e-' || n, 'e2e-owner', 'e2e-cycle', 'e2e-day',
              n, 'completed', 1788800400000 + n, 1788800460000 + n
       FROM numbers`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/history");
  await expect(page.locator('a[href^="/history/"]:visible')).toHaveCount(20);
  let release!: () => void;
  let intercepted!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let delayed = false;
  const delayPage = async (route: Route) => {
    if (delayed || route.request().resourceType() !== "fetch") {
      await route.continue();
      return;
    }
    delayed = true;
    intercepted();
    await gate;
    await route.continue();
  };
  await page.route("**/_serverFn/*", delayPage);
  await page.getByRole("button", { name: "さらに表示" }).click();
  await pending;
  await page.getByLabel("サイクルID").fill("nonexistent-cycle");
  await page.getByRole("button", { name: "絞り込む" }).click();
  await expect(
    page.getByText("条件に一致する履歴はありません。"),
  ).toBeVisible();
  const delayedResponse = page.waitForResponse((response) =>
    response.url().includes("/_serverFn/"),
  );
  release();
  expect((await delayedResponse).status()).toBe(200);
  await page.unrouteAll({ behavior: "wait" });
  await page.waitForLoadState("networkidle");
  await expect(page.locator('a[href^="/history/"]:visible')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "さらに表示" })).toHaveCount(0);
  await page.goto("/history/history-e2e-1");
  await expect(
    page.getByRole("heading", { name: "履歴詳細", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("未入力", { exact: true })).toHaveCount(3);
});
