import { execFileSync } from "node:child_process";
import { expect, type Route, test } from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

test("keeps workout controls keyboard reachable at 320px", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "SP flow has its own test");
  await useWorkoutFixture(context, testInfo);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/");

  await page.waitForLoadState("networkidle");
  const start = page.getByRole("button", { name: /START/ });
  await start.focus();
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "今から行う種目" }),
  ).toBeVisible();
  const select = page.getByRole("button", { name: "この種目を始める" });
  await select.focus();
  await expect(select).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "E2Eプレス" })).toBeVisible();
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
  test.skip(testInfo.project.name === "mobile", "desktop control label");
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
  test.skip(testInfo.project.name === "mobile", "desktop flow");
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
      "UPDATE exercise_slot SET setCount = 2 WHERE id = 'e2e-slot'; UPDATE cycle_slot_selection SET snapshot = json_set(snapshot, '$.slot.setCount', 2) WHERE id = 'e2e-selection'",
    ],
    { stdio: "ignore" },
  );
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
  await expect(
    page.getByRole("complementary", { name: "休憩タイマー" }),
  ).toBeVisible();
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
  await page.getByRole("button", { name: /セット 2 RPE 8で完了/ }).click();
  const completeButton = page
    .getByLabel("セッション操作")
    .getByRole("button", { name: "完了", exact: true });
  await expect(completeButton).toBeEnabled();
  await completeButton.click();

  await expect(
    page.getByRole("heading", { name: "Week 2 のトレーニング" }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "取消理由" }).fill("完了取消の確認");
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
  await expect(
    page.getByRole("heading", { name: "DAY 1 のメニュー" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "履歴" }).first().click();
  await page.locator('a[href^="/history/"]:visible').first().click();
  await expect(page.getByText(/部分完了 \/ /)).toBeVisible();
  await page
    .getByRole("textbox", { name: "取消理由" })
    .fill("部分完了取消の確認");
  await page.getByRole("button", { name: "セッションを取消" }).click();
  await page.getByRole("button", { name: "セッションを復元" }).click();
  await expect(page.getByText(/部分完了 \/ /)).toBeVisible();
});

test("shows a completed workout in history and opens its snapshot", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop flow");
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await page.getByRole("button", { name: "部分完了", exact: true }).click();
  await expect(
    page.locator("p:visible").filter({ hasText: /partially-completed/ }),
  ).toBeVisible();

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
  await expect(
    page
      .getByRole("heading", { name: "コンディション", exact: true })
      .locator("..")
      .getByText("未入力", { exact: true }),
  ).toHaveCount(3);
});

test("edits a history record and opens progress", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop flow");
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await page.getByRole("button", { name: "部分完了", exact: true }).click();
  await expect(
    page.locator("p:visible").filter({ hasText: /partially-completed/ }),
  ).toBeVisible();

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

test("runs the SP workout flow through completion", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SP flow");
  test.setTimeout(60_000);
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /START/ }).click();
  await expect(
    page.getByRole("heading", { name: "今から行う種目" }),
  ).toBeVisible();
  for (let index = 0; index < 10; index += 1) {
    await page.getByRole("button", { name: "この種目を始める" }).click();
    await expect(page.getByRole("timer", { name: /セット経過/ })).toBeVisible();
    const warmup = page.getByRole("button", {
      name: /ウォームアップ段階 \d+ 重量 .*kg .*REPで完了/,
    });
    if (!(await warmup.count())) break;
    await warmup.click();
    if (index === 0) {
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "今から行う種目" }),
      ).toBeVisible();
    }
  }
  await expect(page.getByRole("button", { name: "REST" })).toBeVisible();
  await page.getByText("重量・REP・RPEを調整").click();
  await page.getByRole("combobox", { name: "RPE" }).selectOption("8");
  await page.getByRole("button", { name: "REST" }).click();
  await expect(
    page.getByRole("heading", { name: "セット実績と次の種目" }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "REP" }).selectOption("6");
  await page.getByRole("button", { name: "結果を保存" }).click();
  await page.getByRole("button", { name: "トレーニングを完了" }).click();
  await expect(
    page.getByRole("heading", { name: "お疲れ様でした" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator("header summary").click();
  await page.getByRole("link", { name: "履歴" }).first().click();
  await page.locator('a[href^="/history/"]:visible').click();
  await expect(page.getByText("7h", { exact: true })).toBeVisible();
});

test("sets up a DAY menu on SP", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SP setup");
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
      "DELETE FROM cycle_target WHERE cycleId = 'e2e-cycle'; DELETE FROM cycle_slot_selection WHERE cycleId = 'e2e-cycle'; DELETE FROM cycle WHERE id = 'e2e-cycle'",
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("heading", { name: "DAY 1 のメニュー" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "E2Eプレス", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("spinbutton")).toHaveCount(0);
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await page.getByRole("button", { name: "＋ 種目を追加" }).click();
  const addExercise = page.getByRole("dialog", { name: "種目を追加" });
  await addExercise.getByRole("textbox", { name: "種目名" }).fill("新しい種目");
  await addExercise.getByRole("button", { name: "種目を追加" }).click();
  await expect(
    page.getByRole("button", { name: "新しい種目", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "E2Eプレス", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "種目を変更" })).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "E2Eプレス", exact: true })
    .click();
  await page.getByRole("button", { name: "メニューを確定する" }).click();
  await expect(
    page.getByRole("heading", { name: "今日のトレーニング" }),
  ).toBeVisible();
});

test("shows the DAY menu after a completed cycle", async ({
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
      `UPDATE program_day SET name = 'UPPER A' WHERE id = 'e2e-day';
       INSERT INTO program_day (id, programId, orderIndex, name)
       VALUES ('e2e-day-2', 'e2e-program', 1, 'LOWER A');
       INSERT INTO exercise_slot
         (id, dayId, orderIndex, name, setCount, repMin, repMax,
          targetRpe, restMinSeconds, restMaxSeconds, ruleId)
       VALUES ('e2e-slot-2', 'e2e-day-2', 0, 'メイン2', 1, 5, 8, 8, 60, 90, NULL);
       INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
       VALUES ('e2e-option-2', 'e2e-slot-2', 'e2e-exercise', 0);
       INSERT INTO program_day (id, programId, orderIndex, name)
       VALUES ('e2e-day-3', 'e2e-program', 2, 'UPPER B'),
              ('e2e-day-4', 'e2e-program', 3, 'LOWER B');
       INSERT INTO exercise_slot
         (id, dayId, orderIndex, name, setCount, repMin, repMax,
          targetRpe, restMinSeconds, restMaxSeconds, ruleId)
       VALUES ('e2e-slot-3', 'e2e-day-3', 0, 'メイン3', 1, 5, 8, 8, 60, 90, NULL),
              ('e2e-slot-4', 'e2e-day-4', 0, 'メイン4', 1, 5, 8, 8, 60, 90, NULL);
       INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
       VALUES ('e2e-option-3', 'e2e-slot-3', 'e2e-exercise', 0),
              ('e2e-option-4', 'e2e-slot-4', 'e2e-exercise', 0);
       UPDATE program SET dayCount = 4 WHERE id = 'e2e-program';
       UPDATE cycle SET status = 'completed', currentWeek = 2 WHERE id = 'e2e-cycle';
       INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
       VALUES ('e2e-history', 'e2e-owner', 'e2e-cycle', 'e2e-day', 2,
         'completed', 1788220800000, 1788224400000, 0)`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "DAY 1 のメニュー" }),
  ).toBeVisible();
  await expect(page.getByText("直近のセッション")).toHaveCount(0);
  await page.getByRole("combobox", { name: "DAY" }).selectOption({
    label: "DAY 2",
  });
  await expect(
    page.getByRole("heading", { name: "DAY 2 のメニュー" }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "DAY" }).selectOption({
    label: "DAY 4",
  });
  await expect(
    page.getByRole("heading", { name: "DAY 4 のメニュー" }),
  ).toBeVisible();
  await expect(page.getByRole("spinbutton")).toHaveCount(0);
  await page.getByRole("button", { name: "メニューを確定する" }).click();
  await expect(
    page.getByRole("button", { name: "W1のメニューを編集" }),
  ).toBeVisible();
});

test("starts with DAY defaults and edits DAY 2 on a blank account", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(60_000);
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
      `DELETE FROM cycle_target WHERE cycleId = 'e2e-cycle';
       DELETE FROM cycle_slot_selection WHERE cycleId = 'e2e-cycle';
       DELETE FROM cycle WHERE id = 'e2e-cycle';
       DELETE FROM slot_option WHERE slotId = 'e2e-slot';
       DELETE FROM exercise_slot WHERE dayId = 'e2e-day';
       DELETE FROM program_day WHERE programId = 'e2e-program';
       DELETE FROM program WHERE id = 'e2e-program';
       DELETE FROM exercise WHERE ownerId = 'e2e-owner'`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "DAY 1 のメニュー" }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "DAY" }).selectOption({
    label: "DAY 2",
  });
  const menu = page.locator(".sp-cycle-menu");
  await expect(menu.getByRole("button", { name: /を削除$/ })).toHaveCount(5);
  await menu
    .getByRole("button", { name: "バードドッグを削除" })
    .click();
  await expect(menu.getByRole("button", { name: /を削除$/ })).toHaveCount(4);
  await menu.getByRole("button", { name: "＋ 種目を追加" }).click();
  const addExercise = page.getByRole("dialog", { name: "種目を追加" });
  await addExercise
    .getByRole("textbox", { name: "種目名" })
    .fill("ヒップスラスト");
  await addExercise.getByRole("button", { name: "種目を追加" }).click();
  await expect(menu.getByRole("button", { name: /を削除$/ })).toHaveCount(5);
  await page.setViewportSize({ width: 320, height: 700 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await menu.getByRole("button", { name: "メニューを確定する" }).click();
  await expect(
    page.getByRole("heading", { name: "今日のトレーニング" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "W1のメニューを編集" }).click();
  await expect(
    page.getByRole("heading", { name: "DAY 1 のメニュー" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "腕立て伏せ", exact: true }).click();
  await page
    .getByRole("dialog", { name: "種目を変更" })
    .getByRole("button", { name: "膝つき腕立て伏せ" })
    .click();
  await page.getByRole("button", { name: "変更を保存" }).click();
  await expect(
    page.getByRole("heading", { name: "今日のトレーニング" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "W1のメニューを編集" }).click();
  await expect(
    page.getByRole("button", { name: "膝つき腕立て伏せ", exact: true }),
  ).toBeVisible();
});

test("removes and restores a DAY menu exercise on SP", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SP setup");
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
      `DELETE FROM cycle_target WHERE cycleId = 'e2e-cycle';
      DELETE FROM cycle_slot_selection WHERE cycleId = 'e2e-cycle';
      DELETE FROM cycle WHERE id = 'e2e-cycle';
      INSERT INTO exercise (id, ownerId, name, weightMode, unit, minIncrementGrams, note, referenceUrl, createdAt, updatedAt)
      VALUES ('e2e-extra', 'e2e-owner', 'E2Eロウ', 'external', 'kg', 1000, NULL, NULL, 0, 0);
      INSERT INTO exercise_slot (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId)
      VALUES ('e2e-slot-extra', 'e2e-day', 1, 'サブ', 1, 5, 8, 8, 60, 90, NULL);
      INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
      VALUES ('e2e-option-extra', 'e2e-slot-extra', 'e2e-extra', 0);
      UPDATE program SET dayCount = 2 WHERE id = 'e2e-program';
      INSERT INTO program_day (id, programId, orderIndex, name)
      VALUES ('e2e-day-2', 'e2e-program', 1, 'Day 別');
      INSERT INTO exercise_slot (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId)
      VALUES ('e2e-day2-slot-1', 'e2e-day-2', 0, '別1', 1, 5, 8, 8, 60, 90, NULL),
             ('e2e-day2-slot-2', 'e2e-day-2', 1, '別2', 1, 5, 8, 8, 60, 90, NULL);
      INSERT INTO slot_option (id, slotId, exerciseId, orderIndex)
      VALUES ('e2e-day2-option-1', 'e2e-day2-slot-1', 'e2e-exercise', 0),
             ('e2e-day2-option-2', 'e2e-day2-slot-2', 'e2e-exercise', 0)`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "E2Eロウ", exact: true }).click();
  await page.getByRole("button", { name: "種目を削除", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "E2Eロウ", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("combobox", { name: "DAY" }).selectOption("e2e-day-2");
  await page
    .getByRole("button", { name: "E2Eプレス", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "種目を削除", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "種目を削除", exact: true }).click();
  await page.getByRole("combobox", { name: "DAY" }).selectOption("e2e-day");
  await page.getByRole("button", { name: /サブを戻す/ }).click();
  await page.getByRole("button", { name: "E2Eロウ", exact: true }).click();
  await page.getByRole("button", { name: "種目を削除", exact: true }).click();
  await page.getByRole("button", { name: "メニューを確定する" }).click();
  await page.getByRole("button", { name: /START/ }).click();
  await expect(
    page.getByRole("combobox", { name: "今から行う種目" }).getByRole("option"),
  ).toHaveCount(1);
});

test("edits REP and RPE during SP rest", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SP rest");
  test.setTimeout(60_000);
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
      "UPDATE exercise_slot SET setCount = 2 WHERE id = 'e2e-slot'; UPDATE cycle_slot_selection SET snapshot = json_set(snapshot, '$.slot.setCount', 2) WHERE id = 'e2e-selection'",
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /START/ }).click();
  for (let index = 0; index < 10; index += 1) {
    await page.getByRole("button", { name: "この種目を始める" }).click();
    await expect(page.getByRole("timer", { name: /セット経過/ })).toBeVisible();
    const warmup = page.getByRole("button", {
      name: /ウォームアップ段階 \d+ 重量 .*kg .*REPで完了/,
    });
    if (!(await warmup.count())) break;
    await warmup.click();
  }
  await expect(page.getByRole("button", { name: "REST" })).toBeVisible();
  await page.getByRole("button", { name: "REST" }).click();
  await expect(
    page.getByRole("complementary", { name: "休憩タイマー" }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "REP" }).selectOption("7");
  await page.getByRole("combobox", { name: "RPE" }).selectOption("7");
  await page.getByRole("button", { name: "結果を保存" }).click();
  await expect(page.getByText("7 REP / RPE 7")).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "休憩タイマー" }),
  ).toBeVisible();
});
