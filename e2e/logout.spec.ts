import { type Dialog, expect, type Page, test } from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

async function storedCounts(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve, reject) => {
        const request = indexedDB.open("setline-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const counts: Record<string, number> = {};
          const transaction = db.transaction(
            [...db.objectStoreNames],
            "readonly",
          );
          for (const name of db.objectStoreNames) {
            const count = transaction.objectStore(name).count();
            count.onsuccess = () => {
              counts[name] = count.result;
            };
          }
          transaction.oncomplete = () => {
            db.close();
            resolve(counts);
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
      }),
  );
}

function todayHeading(page: Page, mobile: boolean) {
  return page.getByRole("heading", {
    name: mobile ? "今日のトレーニング" : "Week 1 のトレーニング",
  });
}

async function openSettings(page: Page, mobile: boolean) {
  if (mobile) await page.locator("header summary").click();
  await page.getByRole("link", { name: "設定" }).first().click();
  await page.waitForLoadState("networkidle");
}

test("signs out, clears device data, and locks other tabs and offline restoration", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect((await storedCounts(page)).bootstrap).toBe(1);
  const oldCookies = (await context.cookies())
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  const other = await context.newPage();
  await other.goto("/");
  await expect(
    todayHeading(other, testInfo.project.name === "mobile"),
  ).toBeVisible();
  await openSettings(page, testInfo.project.name === "mobile");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "ログアウトして端末データを消去" })
    .click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(other).toHaveURL(/\/login$/);
  expect(await storedCounts(page)).toEqual({
    bootstrap: 0,
    activeSession: 0,
    outbox: 0,
    conflicts: 0,
    meta: 0,
  });
  expect(
    (await context.cookies()).some((cookie) =>
      cookie.name.includes("session_token"),
    ),
  ).toBe(false);
  const session = await context.request.get("/api/auth/get-session", {
    headers: { cookie: oldCookies },
  });
  expect(await session.json()).toBeNull();
  await context.setOffline(true);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    todayHeading(page, testInfo.project.name === "mobile"),
  ).toHaveCount(0);
  expect(await storedCounts(page)).toEqual({
    bootstrap: 0,
    activeSession: 0,
    outbox: 0,
    conflicts: 0,
    meta: 0,
  });
});

test("preserves pending records on cancel and only discards them after confirmation", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.route("**/_serverFn/*", async (route) => {
    if (route.request().method() === "POST") await route.abort();
    else await route.continue();
  });
  await page
    .getByRole("button", {
      name: testInfo.project.name === "mobile" ? /START/ : "トレーニングを開始",
    })
    .click();
  await expect(
    page.getByText("同期に失敗しました。通信を確認して再試行してください。"),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("setline-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("conflicts", "readwrite");
          transaction.objectStore("conflicts").put({
            id: "test-conflict",
            clientMutationId: "test-conflict",
            createdAt: Date.now(),
            message: "テスト競合",
            clientPayload: { note: "端末のみの記録" },
            serverSnapshot: null,
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => {
            db.close();
            reject(transaction.error);
          };
        };
      }),
  );
  await openSettings(page, testInfo.project.name === "mobile");
  const before = await storedCounts(page);
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("未同期1件、競合1件");
    await dialog.dismiss();
  });
  const logout = page.getByRole("button", {
    name: "ログアウトして端末データを消去",
  });
  await logout.click();
  await expect(logout).toBeEnabled();
  expect(await storedCounts(page)).toEqual(before);
  expect(
    (await context.cookies()).some((cookie) =>
      cookie.name.includes("session_token"),
    ),
  ).toBe(true);
  page.once("dialog", (dialog) => dialog.accept());
  await logout.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await storedCounts(page)).toEqual({
    bootstrap: 0,
    activeSession: 0,
    outbox: 0,
    conflicts: 0,
    meta: 0,
  });
});

test("asks again when another tab adds a pending record during confirmation", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  const other = await context.newPage();
  await other.goto("/");
  await expect(
    todayHeading(other, testInfo.project.name === "mobile"),
  ).toBeVisible();
  await openSettings(page, testInfo.project.name === "mobile");
  let dialogs = 0;
  const onDialog = async (dialog: Dialog) => {
    dialogs++;
    if (dialogs === 1) {
      await other.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const request = indexedDB.open("setline-offline");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              const transaction = db.transaction("outbox", "readwrite");
              transaction.objectStore("outbox").put({
                clientMutationId: "late-record",
                deviceId: "test-device",
                entityType: "workout",
                entityId: "late-record",
                operation: "update-workout",
                baseRevision: 0,
                occurredAt: new Date().toISOString(),
                payload: {},
                sequence: Date.now(),
              });
              transaction.oncomplete = () => {
                db.close();
                resolve();
              };
              transaction.onerror = () => {
                db.close();
                reject(transaction.error);
              };
            };
          }),
      );
      await dialog.accept();
    } else {
      expect(
        await other.evaluate(() =>
          localStorage.getItem("setline-device-signed-out"),
        ),
      ).toBe("pending");
      expect(
        await other.evaluate(() =>
          navigator.locks.request(
            "setline-sign-out",
            { ifAvailable: true },
            (lock) => Boolean(lock),
          ),
        ),
      ).toBe(false);
      expect(dialog.message()).toContain("未同期1件、競合0件");
      await dialog.dismiss();
    }
  };
  page.on("dialog", onDialog);
  await page
    .getByRole("button", { name: "ログアウトして端末データを消去" })
    .click();
  await expect.poll(() => dialogs).toBe(2);
  await expect(
    page.getByRole("button", { name: "ログアウトして端末データを消去" }),
  ).toBeEnabled();
  page.off("dialog", onDialog);
  expect((await storedCounts(page)).outbox).toBe(1);
  expect(
    (await context.cookies()).some((cookie) =>
      cookie.name.includes("session_token"),
    ),
  ).toBe(true);
  await page.evaluate(() =>
    localStorage.setItem("setline-device-signed-out", "pending"),
  );
  await other.goto("/login");
  await other.route("**/api/auth/sign-in/social", (route) => route.abort());
  await other.getByRole("button", { name: "GitHubでログイン" }).click();
  await expect(other.getByRole("alert")).toContainText(
    "ログインを開始できませんでした",
  );
  expect((await storedCounts(other)).outbox).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "ログアウトして端末データを消去" })
    .click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await storedCounts(page)).outbox).toBe(0);
});

test("retains device data when offline or when sign-out fails", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await openSettings(page, testInfo.project.name === "mobile");
  const before = await storedCounts(page);
  const logout = page.getByRole("button", {
    name: "ログアウトして端末データを消去",
  });
  await context.setOffline(true);
  await logout.click();
  await expect(page.getByRole("alert")).toContainText(
    "ログアウトには通信が必要",
  );
  expect(await storedCounts(page)).toEqual(before);
  await context.setOffline(false);
  await page.route("**/api/auth/sign-out", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ message: "test failure" }),
    }),
  );
  page.once("dialog", (dialog) => dialog.accept());
  await logout.click();
  await expect(page.getByRole("alert")).toContainText("消去に失敗");
  expect(await storedCounts(page)).toEqual(before);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("setline-device-signed-out"),
    ),
  ).toBeNull();
  expect(
    (await context.cookies()).some((cookie) =>
      cookie.name.includes("session_token"),
    ),
  ).toBe(true);
});

test("keeps offline access locked when cleanup fails and allows retry", async ({
  context,
  page,
}, testInfo) => {
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await openSettings(page, testInfo.project.name === "mobile");
  await page.evaluate(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = () => {
      IDBObjectStore.prototype.clear = clear;
      throw new DOMException("Test cleanup failure", "UnknownError");
    };
  });
  const logout = page.getByRole("button", {
    name: "ログアウトして端末データを消去",
  });
  page.once("dialog", (dialog) => dialog.accept());
  await logout.click();
  await expect(page.getByRole("alert")).toContainText("消去に失敗");
  expect(
    await page.evaluate(() =>
      localStorage.getItem("setline-device-signed-out"),
    ),
  ).not.toBeNull();
  expect((await storedCounts(page)).bootstrap).toBe(1);
  expect(
    (await context.cookies()).some((cookie) =>
      cookie.name.includes("session_token"),
    ),
  ).toBe(false);
  page.once("dialog", (dialog) => dialog.accept());
  await logout.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await storedCounts(page)).toEqual({
    bootstrap: 0,
    activeSession: 0,
    outbox: 0,
    conflicts: 0,
    meta: 0,
  });
});
