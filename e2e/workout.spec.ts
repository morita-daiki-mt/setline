import { execFileSync } from "node:child_process";
import {
  expect,
  type Locator,
  type Page,
  type Route,
  test,
} from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

async function selectNumber(page: Page, label: string, value: string) {
  const list = page.getByRole("listbox", { name: label });
  await list.getByRole("option", { name: value, exact: true }).click();
  await expect(
    list.getByRole("option", { name: value, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
}

test("skips a whole Day offline and proposes the next week after syncing", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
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
      `UPDATE program SET weeks = 3 WHERE id = 'e2e-program';
       UPDATE cycle SET currentWeek = 2 WHERE id = 'e2e-cycle';
       INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt)
       VALUES ('e2e-week1', 'e2e-owner', 'e2e-cycle', 'e2e-day', 1, 'completed', 0, 1);`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.getByText("このDayをスキップ", { exact: true }).click();
  await page.getByRole("button", { name: "選択したDayをスキップする" }).click();
  await expect(
    page.getByText("Week 2 / Day E2E / 部分完了", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "今から行う種目" }),
  ).toHaveCount(0);
  await context.setOffline(false);
  await expect(page.getByText(/未同期|同期中/)).toHaveCount(0);
  const nextWeek =
    testInfo.project.name === "mobile"
      ? page.getByRole("combobox", { name: "DAY / W3", exact: true })
      : page.getByRole("heading", {
          name: "Week 3 のトレーニング",
          exact: true,
        });
  await expect(nextWeek).toBeVisible();
  await page.reload();
  await expect(nextWeek).toBeVisible();
  await page
    .getByRole("button", {
      name: testInfo.project.name === "mobile" ? /START/ : "トレーニングを開始",
    })
    .click();
  await expect(
    page.getByRole("heading", {
      name:
        testInfo.project.name === "mobile" ? "今から行う種目" : "セッション",
      exact: true,
    }),
  ).toBeVisible();
});

test("keeps the selected Day valid after skipping out of order", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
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
      `
    UPDATE program SET dayCount = 2 WHERE id = 'e2e-program';
    INSERT INTO program_day (id, programId, orderIndex, name)
      VALUES ('e2e-day-other', 'e2e-program', 1, 'Day Other');
    INSERT INTO exercise_slot
      (id, dayId, orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId)
      SELECT 'e2e-slot-other', 'e2e-day-other', orderIndex, name, setCount, repMin, repMax, targetRpe, restMinSeconds, restMaxSeconds, ruleId
      FROM exercise_slot WHERE id = 'e2e-slot';
    INSERT INTO cycle_slot_selection (id, cycleId, slotId, exerciseId, snapshot, createdAt)
      SELECT 'e2e-selection-other', cycleId, 'e2e-slot-other', exerciseId, snapshot, createdAt
      FROM cycle_slot_selection WHERE id = 'e2e-selection';
    INSERT INTO cycle_target (id, cycleId, slotId, week, weightGrams, rep, targetRpe, approved, snapshot, createdAt)
      SELECT 'e2e-target-other', cycleId, 'e2e-slot-other', week, weightGrams, rep, targetRpe, approved, snapshot, createdAt
      FROM cycle_target WHERE id = 'e2e-target';
  `,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const day = page.getByRole("combobox", {
    name: testInfo.project.name === "mobile" ? "DAY / W1" : "開始するDay",
    exact: true,
  });
  await day.selectOption("e2e-day-other");
  await page.getByRole("button", { name: "今日のメニューを取得" }).click();
  await expect(
    page.getByRole("listitem").getByText("E2Eプレス", { exact: true }),
  ).toBeVisible();
  await page.getByText("このDayをスキップ", { exact: true }).click();
  await page.getByRole("button", { name: "選択したDayをスキップする" }).click();
  await expect(day).toHaveValue("e2e-day");
  await expect(day.getByRole("option", { name: "Day Other" })).toHaveCount(0);
  await expect(page.getByText(/W1 Day E2Eを全セットスキップ/)).toBeVisible();
  await page.getByRole("button", { name: "選択したDayをスキップする" }).click();
  await expect(
    page.getByRole(
      testInfo.project.name === "mobile" ? "combobox" : "heading",
      {
        name:
          testInfo.project.name === "mobile"
            ? "DAY / W2"
            : "Week 2 のトレーニング",
        exact: true,
      },
    ),
  ).toBeVisible();
});

async function selectPopupNumber(
  page: Page,
  label: string,
  value: string,
  root: Locator = page.locator("body"),
) {
  await root.getByRole("button", { name: new RegExp(`^${label}:`) }).click();
  const dialog = page.getByRole("dialog", { name: `${label}を選択` });
  await dialog.getByRole("option", { name: value, exact: true }).click();
  await dialog.getByRole("button", { name: "完了" }).click();
}

test("keeps workout controls keyboard reachable at 320px", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "SP flow has its own test");
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.setViewportSize({ width: 320, height: 844 });
  const wheel = page.getByRole("listbox", { name: "体重" });
  await expect
    .poll(() => wheel.evaluate((node) => node.scrollTop))
    .toBe(77 * 48);
  await page.getByText("今日のメニュー", { exact: false }).first().click();
  await expect(
    page.getByRole("listitem").getByText("E2Eプレス", { exact: true }),
  ).toBeVisible();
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
  await page.getByRole("button", { name: "記録を戻す" }).click();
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
    page.locator("p:visible").filter({ hasText: /部分完了/ }),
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

test("opens a history day and edits only the selected exercise", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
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
      `INSERT INTO exercise
         (id, ownerId, name, weightMode, unit, minIncrementGrams, createdAt, updatedAt)
       VALUES ('e2e-unilateral', 'e2e-owner', 'E2E片側ロー', 'unilateral', 'kg', 1000, 0, 0);
       INSERT INTO workout_session
         (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt, revision)
       VALUES ('e2e-history-edit', 'e2e-owner', 'e2e-cycle', 'e2e-day', 1,
         'completed', 1788220800000, 1788224400000, 0);
       INSERT INTO session_exercise
         (id, sessionId, slotId, exerciseId, orderIndex, status,
          exerciseSnapshot, slotSnapshot, recommendationSnapshot)
       SELECT 'e2e-history-press', 'e2e-history-edit', 'e2e-slot', 'e2e-exercise', 0,
         'completed', json_extract(snapshot, '$.exercise'), json_extract(snapshot, '$.slot'),
         '{"weightGrams":20000,"rep":8}' FROM cycle_slot_selection WHERE id = 'e2e-selection';
       INSERT INTO session_exercise
         (id, sessionId, slotId, exerciseId, orderIndex, status,
          exerciseSnapshot, slotSnapshot, recommendationSnapshot)
       SELECT 'e2e-history-row', 'e2e-history-edit', 'e2e-row-slot', 'e2e-unilateral', 1,
         'completed', json_set(exerciseSnapshot, '$.id', 'e2e-unilateral',
           '$.name', 'E2E片側ロー', '$.weightMode', 'unilateral'), slotSnapshot,
         '{"weightGrams":15000,"rep":7}' FROM session_exercise WHERE id = 'e2e-history-press';
       INSERT INTO set_log
         (id, sessionExerciseId, kind, orderIndex, status, actualWeightGrams, actualRep, leftRep, rightRep, rpe)
       VALUES ('e2e-press-set', 'e2e-history-press', 'work', 0, 'completed', 20000, 8, NULL, NULL, 8),
              ('e2e-row-set', 'e2e-history-row', 'work', 0, 'completed', 15000, NULL, 6, 7, 9);
       INSERT INTO session_readiness (sessionId, bodyWeightGrams, sleepHours, fatigue)
       VALUES ('e2e-history-edit', 70000, 7, 3);
       INSERT INTO session_review (sessionId, quickReview, note)
       VALUES ('e2e-history-edit', 'good', '保持するメモ');`,
    ],
    { stdio: "ignore" },
  );

  await page.goto("/history");
  // PCでは日時リンク以外のセル、SPでは日程カードをクリックする。
  await page
    .getByText("Week 1 / Day E2E", { exact: true })
    .filter({ visible: true })
    .click({ force: true });
  await expect(page.getByRole("heading", { name: "履歴詳細" })).toBeVisible();
  const press = page.locator("article").filter({
    has: page.getByRole("heading", { name: "E2Eプレス", exact: true }),
  });
  const row = page.locator("article").filter({
    has: page.getByRole("heading", { name: "E2E片側ロー", exact: true }),
  });
  await expect(
    press.getByRole("cell", { name: "20kg × 8REP", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "15kg × 左6 / 右7REP", exact: true }),
  ).toBeVisible();
  await press.getByRole("button", { name: "記録を編集" }).click();
  await expect(
    row.getByRole("table", { name: "E2E片側ローのセット記録" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^体重:/ })).toHaveCount(0);
  const work = press.locator("tbody tr").first();
  await selectPopupNumber(page, "重量", "22.0kg", work);
  await selectPopupNumber(page, "REP", "9", work);
  await selectPopupNumber(page, "RPE", "9", work);
  if (testInfo.project.name === "mobile") {
    expect(
      await work.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
  }
  await page.screenshot({
    path: testInfo.outputPath("history-exercise-editing.png"),
    fullPage: true,
  });
  await press.getByRole("button", { name: "記録を保存" }).click();
  await expect(
    press.getByRole("cell", { name: "22kg × 9REP", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    press.getByRole("cell", { name: "22kg × 9REP", exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "15kg × 左6 / 右7REP", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("70kg", { exact: true })).toBeVisible();
  await expect(page.getByText("保持するメモ", { exact: true })).toBeVisible();

  await press.getByRole("button", { name: "記録を編集" }).click();
  await selectPopupNumber(page, "REP", "10", work);
  await press.getByRole("button", { name: "キャンセル" }).click();
  await press.getByRole("button", { name: "記録を編集" }).click();
  await expect(
    work.getByRole("button", { name: "REP: 9", exact: true }),
  ).toBeVisible();
  await press.getByRole("button", { name: "キャンセル" }).click();

  await row.getByRole("button", { name: "記録を編集" }).click();
  await selectPopupNumber(page, "左REP", "8", row);
  await row.getByRole("button", { name: "記録を保存" }).click();
  await page.reload();
  await expect(
    row.getByRole("cell", { name: "15kg × 左8 / 右7REP", exact: true }),
  ).toBeVisible();
  await expect(
    press.getByRole("cell", { name: "22kg × 9REP", exact: true }),
  ).toBeVisible();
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
    page.locator("p:visible").filter({ hasText: /部分完了/ }),
  ).toBeVisible();

  await page.getByRole("link", { name: "履歴" }).first().click();
  await page.locator('a[href^="/history/"]:visible').click();
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const condition = page
    .getByRole("heading", { name: "コンディション" })
    .locator("..");
  await condition.getByRole("button", { name: /^体重:/ }).click();
  const emptyWeightDialog = page.getByRole("dialog", { name: "体重を選択" });
  await expect(
    emptyWeightDialog.getByRole("option", { name: "未入力", selected: true }),
  ).toBeVisible();
  await emptyWeightDialog.getByRole("button", { name: "完了" }).click();
  await selectPopupNumber(page, "体重", "70.0kg", condition);
  await condition.getByRole("button", { name: /^体重:/ }).click();
  await page
    .getByRole("dialog", { name: "体重を選択" })
    .getByRole("option", { name: "未入力" })
    .click();
  await page
    .getByRole("dialog", { name: "体重を選択" })
    .getByRole("button", { name: "完了" })
    .click();
  const firstExercise = page.locator("article").first();
  const workRow = firstExercise
    .locator("tbody tr")
    .filter({ hasText: "ワーク" })
    .first();
  await workRow.locator("select").first().selectOption("completed");
  await selectPopupNumber(page, "重量", "20.0kg", workRow);
  await selectPopupNumber(page, "REP", "8", workRow);
  await selectPopupNumber(page, "RPE", "8", workRow);
  await page.getByLabel("クイックレビュー").fill("編集済み");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText("編集済み", { exact: true })).toBeVisible();
  await expect(
    condition.getByText("未入力", { exact: true }).first(),
  ).toBeVisible();

  await page.getByRole("link", { name: "進捗" }).first().click();
  await expect(
    page.getByRole("heading", { name: "進捗", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "種目別の進捗" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "体重" })).toHaveCount(0);
  const progressCard = page
    .getByRole("heading", { name: "E2Eプレス" })
    .locator("..");
  await expect(progressCard).toContainText("初回");
  await expect(progressCard).toContainText("直近");
  await expect(progressCard).toContainText("20kg × 8REP");
  await expect(progressCard.locator("p")).toHaveCount(1);
  await progressCard.click();
  await expect(
    page.getByRole("heading", { name: "E2Eプレスの推移" }),
  ).toBeVisible();
  await expect(page.getByLabel("種目")).toHaveValue("e2e-exercise");
  await expect(page.getByText("重量とREP", { exact: true })).toBeVisible();
});

test("shows recorded exercises and multiple body-part lines", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  const first = Date.parse("2026-09-20T03:00:00Z");
  const second = Date.parse("2026-09-21T03:00:00Z");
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
      `INSERT INTO exercise (id, ownerId, name, weightMode, unit, minIncrementGrams, createdAt, updatedAt)
       VALUES ('progress-bench', 'e2e-owner', 'ベンチプレス', 'external', 'kg', 1000, 0, 0),
              ('progress-row', 'e2e-owner', 'シーテッドロウ', 'external', 'kg', 1000, 0, 0),
              ('progress-unused', 'e2e-owner', '未記録の種目', 'external', 'kg', 1000, 0, 0);
       INSERT INTO workout_session (id, ownerId, cycleId, dayId, week, status, startedAt, endedAt)
       VALUES ('progress-day-1', 'e2e-owner', 'e2e-cycle', 'e2e-day', 1, 'completed', ${first}, ${first + 60000}),
              ('progress-day-2', 'e2e-owner', 'e2e-cycle', 'e2e-day', 2, 'completed', ${second}, ${second + 60000});
       INSERT INTO session_exercise (id, sessionId, slotId, exerciseId, orderIndex, status, exerciseSnapshot, slotSnapshot, recommendationSnapshot)
       VALUES ('progress-bench-1', 'progress-day-1', 'bench-slot', 'progress-bench', 0, 'completed', '{}', '{}', '{}'),
              ('progress-row-1', 'progress-day-1', 'row-slot', 'progress-row', 1, 'completed', '{}', '{}', '{}'),
              ('progress-bench-2', 'progress-day-2', 'bench-slot', 'progress-bench', 0, 'completed', '{}', '{}', '{}'),
              ('progress-row-2', 'progress-day-2', 'row-slot', 'progress-row', 1, 'completed', '{}', '{}', '{}');
       INSERT INTO set_log (id, sessionExerciseId, kind, orderIndex, status, actualWeightGrams, actualRep, completedAt)
       VALUES ('progress-bench-set-1', 'progress-bench-1', 'work', 0, 'completed', 20000, 5, ${first + 30000}),
              ('progress-row-set-1', 'progress-row-1', 'work', 0, 'completed', 30000, 5, ${first + 30000}),
              ('progress-bench-set-2', 'progress-bench-2', 'work', 0, 'completed', 22000, 5, ${second + 30000}),
              ('progress-row-set-2', 'progress-row-2', 'work', 0, 'completed', 33000, 5, ${second + 30000})`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/progress?from=2026-09-20&to=2026-09-20");
  const growth = page
    .getByRole("heading", { name: "部位別の成長" })
    .locator("..");
  await expect(growth.getByRole("term")).toHaveText(["胸", "背中"]);
  await expect(growth.getByRole("definition")).toHaveText(["100.0", "100.0"]);
  await expect(growth.getByRole("img")).toHaveCount(0);
  await page.goto("/progress?from=2026-09-20&to=2026-09-21");
  const chart = page.getByRole("img", { name: /部位別の成長。.*2本の線/ });
  await expect(chart).toBeVisible();
  await expect(chart.locator("polyline")).toHaveCount(2);
  const chest = page.getByRole("button", { name: /^胸 / });
  await chest.click();
  await expect(chest).toHaveAttribute("aria-pressed", "true");
  await chest.click();
  await expect(chest).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("heading", { name: "ベンチプレス" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "シーテッドロウ" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "未記録の種目" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("heading", { name: "E2Eプレス" })).toHaveCount(0);
  await expect(page.getByLabel("種目").locator("option")).toHaveCount(3);
  await page
    .getByRole("heading", { name: "ベンチプレス" })
    .locator("..")
    .click();
  await expect(page).toHaveURL(/exerciseId=progress-bench/);
  await expect(
    page.getByRole("heading", { name: "ベンチプレスの推移" }),
  ).toBeVisible();
  const slider = page.getByRole("slider", { name: "重量とREPの記録を選択" });
  await expect(slider).toHaveValue("1");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", /20.00kg/);
  await expect(
    page.getByRole("link", { name: "記録を開く" }).first(),
  ).toHaveAttribute("href", "/history/progress-day-1");
  await page.locator(".filter-panel summary").click();
  await page.getByLabel("終了日").fill("2026-09-22");
  await expect(page.getByLabel("終了日")).toHaveValue("2026-09-22");
  await page.getByLabel("開始日").fill("2026-09-22");
  await expect(page.getByLabel("開始日")).toHaveValue("2026-09-22");
  await expect(page.getByLabel("終了日")).toHaveValue("2026-09-22");
  await page.getByRole("button", { name: "適用" }).click();
  await expect(
    page.getByRole("heading", { name: "種目別の進捗" }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("種目")).toHaveValue("");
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
  await page.locator(".filter-panel summary").click();
  await page.getByLabel("サイクル").selectOption("e2e-cycle");
  await page.getByLabel("開始日").fill("2027-01-01");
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
  await page.getByRole("link", { name: "絞り込みを解除" }).click();
  await expect(page.locator('a[href^="/history/"]:visible')).toHaveCount(20);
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
  await page.evaluate(() => {
    localStorage.setItem(
      "setline-readiness-e2e-owner",
      JSON.stringify({ bodyWeight: "69", sleepHours: "8" }),
    );
  });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("setline-readiness-e2e-owner")),
    )
    .toContain('"bodyWeight":"69"');
  const bodyWeightList = page.getByRole("listbox", { name: "体重" });
  await expect(
    bodyWeightList.getByRole("option", { selected: true }),
  ).toHaveText("69.0kg");
  await expect
    .poll(() => bodyWeightList.evaluate((element) => element.scrollTop))
    .toBe(78 * 48);
  await expect(
    page
      .getByRole("listbox", { name: "睡眠時間" })
      .getByRole("option", { selected: true }),
  ).toHaveText("8.0h");
  await bodyWeightList.evaluate((element) => {
    element.scrollTop += 48;
  });
  await expect(
    bodyWeightList.getByRole("option", { selected: true }),
  ).toHaveText("69.5kg");
  await selectNumber(page, "睡眠時間", "7.5h");
  await selectNumber(page, "倦怠度", "4");
  await page.getByRole("button", { name: /START/ }).click();
  await expect(
    page.getByRole("heading", { name: "今から行う種目" }),
  ).toBeVisible();
  for (let index = 0; index < 10; index += 1) {
    await page.getByRole("button", { name: "この種目を始める" }).click();
    const startSet = page.getByRole("button", { name: "START", exact: true });
    await expect(startSet).toBeVisible();
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).some((key) =>
          key.startsWith("setline-set-start-"),
        ),
      ),
    ).toBe(false);
    await startSet.click();
    await expect(
      page.getByRole("button", { name: /セット経過/ }),
    ).toBeVisible();
    if (index === 0) {
      await expect(
        page.getByRole("button", { name: /セット経過 00:0[1-9]/ }),
      ).toBeVisible();
    }
    const warmup = page.getByRole("button", {
      name: /タップしてウォームアップ完了/,
    });
    if (!(await warmup.count())) break;
    await warmup.dispatchEvent("click");
    await expect(
      page.getByRole("heading", { name: "今から行う種目" }),
    ).toBeVisible();
    if (index === 0) {
      await page.waitForLoadState("networkidle");
      await page.reload();
      await page.waitForLoadState("networkidle");
      await expect(
        page.getByRole("heading", { name: "今から行う種目" }),
      ).toBeVisible();
    }
  }
  await expect(
    page.getByRole("button", { name: /タップして種目完了/ }),
  ).toBeVisible();
  await page.getByText("重量・REP・RPEを調整").click();
  const weightList = page.getByRole("listbox", { name: "重量" });
  const originalWeight = await weightList
    .getByRole("option", { selected: true })
    .textContent();
  await weightList.focus();
  await page.keyboard.press("ArrowDown");
  await expect(
    weightList.getByRole("option", { selected: true }),
  ).not.toHaveText(originalWeight ?? "");
  await selectNumber(page, "RPE", "8");
  await page
    .getByRole("button", { name: /タップして種目完了/ })
    .dispatchEvent("click");
  await expect(
    page.getByRole("heading", { name: "すべてのセットが終了しました" }),
  ).toBeVisible();
  await selectNumber(page, "REP", "6");
  await expect(
    page.getByRole("button", { name: "トレーニングを完了" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "変更を戻す" }).click();
  await expect(
    page.getByRole("button", { name: "トレーニングを完了" }),
  ).toBeEnabled();
  await selectNumber(page, "REP", "6");
  await page.getByRole("button", { name: "結果を保存", exact: true }).click();
  await page.getByText("レビューとメモ（任意）").click();
  await page
    .getByRole("textbox", { name: "クイックレビュー（任意）" })
    .fill("余裕あり");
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
  await page.locator(".filter-panel summary").click();
  await page.getByLabel("種目").selectOption({ label: "E2Eプレス" });
  await page.getByRole("button", { name: "絞り込む" }).click();
  await expect(page).toHaveURL(/exerciseId=e2e-exercise/);
  await expect(page.locator(".filter-panel summary")).toContainText(
    "E2Eプレス",
  );
  const entry = page.locator('a[href^="/history/"]:visible');
  await expect(entry).toHaveAttribute("href", /exerciseId=e2e-exercise/);
  await entry.click();
  await expect(page.getByText("7.5h", { exact: true })).toBeVisible();
  await expect(page.getByText("余裕あり", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /履歴へ戻る/ }).click();
  await expect(page).toHaveURL(/history\?[^#]*exerciseId=e2e-exercise/);
  await page.goto("/progress");
  await expect(
    page.getByRole("heading", { name: "種目別の進捗" }),
  ).toBeVisible();
  await page.getByRole("heading", { name: "E2Eプレス" }).locator("..").click();
  await expect(
    page.getByRole("heading", { name: "E2Eプレスの推移" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("sets up a DAY menu on SP", async ({ context, page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "SP setup");
  await useWorkoutFixture(context, testInfo);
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
  await expect(
    addExercise.getByRole("option", { name: "通常の重量" }),
  ).toHaveCount(1);
  await addExercise.getByRole("button", { name: /最小刻み:/ }).click();
  await expect(
    page.getByRole("dialog", { name: "最小刻みを選択" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(addExercise).toBeVisible();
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
  const filter = page.getByRole("searchbox", { name: "種目を検索" });
  await filter.fill("膝つき");
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "腕立て伏せ", exact: true }),
  ).toHaveCount(0);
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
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
  await expect(page.getByRole("heading", { name: "E2Eプレス" })).toBeVisible();
  await expect(
    page.getByRole("listbox", { name: "今から行う種目" }),
  ).toHaveCount(0);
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
      "cf",
      "d1",
      "raw",
      "00000000-0000-4000-8000-000000000001",
      "--local",
      "--persist-to",
      "/tmp/setline-e2e",
      "--sql",
      `UPDATE exercise_slot SET setCount = 2 WHERE id = 'e2e-slot';
       UPDATE cycle_slot_selection SET snapshot = json_set(snapshot, '$.slot.setCount', 2,
         '$.slot.targetsByWeek', json('[{"repMin":4,"repMax":11,"rpes":[6,{"min":9,"max":10}]}]'))
       WHERE id = 'e2e-selection'`,
    ],
    { stdio: "ignore" },
  );
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /START/ }).click();
  for (let index = 0; index < 10; index += 1) {
    await page.getByRole("button", { name: "この種目を始める" }).click();
    await expect(page.getByRole("button", { name: /セット経過/ })).toHaveCount(
      0,
    );
    await page.getByRole("button", { name: "START", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /セット経過/ }),
    ).toBeVisible();
    const warmup = page.getByRole("button", {
      name: /タップしてウォームアップ完了/,
    });
    if (!(await warmup.count())) break;
    await warmup.dispatchEvent("click");
    await expect(
      page.getByRole("heading", { name: "今から行う種目" }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("button", { name: /タップしてREST/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /タップしてREST/ }),
  ).toContainText("目標 4〜11 REP / RPE 6");
  await page.getByText("重量・REP・RPEを調整").click();
  await expect(
    page
      .getByRole("listbox", { name: "RPE", exact: true })
      .getByRole("option", { selected: true }),
  ).toHaveText("6");
  await selectNumber(page, "RPE", "8");
  await page.getByText("重量・REP・RPEを調整").click();
  await expect(
    page.locator("fieldset summary").filter({ hasText: "記録予定" }),
  ).toContainText("REP / RPE 8");
  await page.screenshot({
    path: testInfo.outputPath("set-targets.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: /タップしてREST/ })
    .dispatchEvent("click");
  await expect(
    page.getByRole("complementary", { name: "休憩タイマー" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /タップして次のセットへ/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /タップして次のセットへ/ }),
  ).toContainText("目標 4〜11 REP / RPE 9〜10");
  await page.screenshot({
    path: testInfo.outputPath("rest-targets.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "消音" }).click();
  await page.setViewportSize({ width: 1100, height: 850 });
  await expect(page.getByRole("button", { name: "音を出す" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await selectNumber(page, "REP", "7");
  await selectNumber(page, "RPE", "7");
  await expect(
    page.getByRole("button", { name: "結果を保存", exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: /結果を保存してください/ }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "結果を保存", exact: true }).click();
  await expect(page.getByText("7 REP / RPE 7")).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "休憩タイマー" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /タップして次のセットへ/ })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: /タップして種目完了/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /タップして種目完了/ }),
  ).toContainText("目標 4〜11 REP / RPE 9〜10");
  await page.getByText("重量・REP・RPEを調整").click();
  await expect(
    page
      .getByRole("listbox", { name: "RPE", exact: true })
      .getByRole("option", { selected: true }),
  ).toHaveText("9");
  await expect(
    page
      .getByRole("listbox", { name: "REP", exact: true })
      .getByRole("option", { selected: true }),
  ).toHaveText("7");
  await page
    .getByRole("button", { name: /タップして種目完了/ })
    .dispatchEvent("click");
  await expect(
    page
      .getByRole("listbox", { name: "RPE", exact: true })
      .getByRole("option", { selected: true }),
  ).toHaveText("9");
});
