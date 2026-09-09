import { expect, test } from "@playwright/test";
import { useWorkoutFixture } from "./support/auth";

test("restores and synchronizes an active session while offline", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    process.env.PLAYWRIGHT_USE_PREVIEW !== "1",
    "PWA E2E requires the built preview server",
  );

  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Week 1 のトレーニング" }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => resolve(),
          {
            once: true,
          },
        );
      });
    }
  });
  await expect
    .poll(() =>
      page.evaluate(() => caches.match("/offline.html").then(Boolean)),
    )
    .toBe(true);
  const [cachedAsset] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/icon.svg")),
    page.evaluate(() => fetch("/icon.svg")),
  ]);
  expect(cachedAsset.fromServiceWorker()).toBe(true);

  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("同期済み")).toBeVisible();

  await page.close();
  const offlinePage = await context.newPage();
  await offlinePage.goto("/", { waitUntil: "networkidle" });
  await expect(
    offlinePage.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  await offlinePage.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => resolve(),
          {
            once: true,
          },
        );
      });
    }
  });
  await context.setOffline(true);
  await expect(offlinePage.getByText(/オフライン・端末保存済み/)).toBeVisible();
  const response = await offlinePage.goto("/", {
    waitUntil: "domcontentloaded",
  });
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(
    offlinePage.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      offlinePage.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const request = indexedDB.open("setline-offline");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const db = request.result;
              if (!db.objectStoreNames.contains("activeSession")) {
                db.close();
                resolve(0);
                return;
              }
              const get = db
                .transaction("activeSession", "readonly")
                .objectStore("activeSession")
                .getAll();
              get.onerror = () => reject(get.error);
              get.onsuccess = () => {
                db.close();
                resolve(get.result.length);
              };
            };
          }),
      ),
    )
    .toBeGreaterThan(0);

  const rpeButton = offlinePage.getByRole("button", {
    name: /セット 1 RPE 8で完了/,
  });
  await rpeButton.click();
  await expect(
    offlinePage.getByText(
      /オフライン・端末保存済み（未同期1件）|同期に失敗しました/,
    ),
  ).toBeVisible();
  await expect(offlinePage.getByText("セット 1 / completed")).toBeVisible();

  await context.setOffline(false);
  if (await offlinePage.getByRole("button", { name: "再試行" }).isVisible()) {
    await offlinePage.getByRole("button", { name: "再試行" }).click();
  }
  await expect(offlinePage.getByText("同期済み")).toBeVisible({
    timeout: 15_000,
  });
  await offlinePage.reload({ waitUntil: "networkidle" });
  await expect(offlinePage.getByText("セット 1 / completed")).toHaveCount(1);
  await expect(offlinePage.getByText("同期済み")).toBeVisible();
});

test("starts and finishes a workout offline before synchronizing", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    process.env.PLAYWRIGHT_USE_PREVIEW !== "1",
    "PWA E2E requires the built preview server",
  );
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "部分完了", exact: true }).click();
  await expect(page.getByText(/partially-completed/)).toBeVisible();
  await expect(page.getByText(/未同期2件/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("同期済み")).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.getByText(/partially-completed/)).toBeVisible();
});

test("reopens a v1 database with a legacy outbox payload", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    process.env.PLAYWRIGHT_USE_PREVIEW !== "1",
    "PWA E2E requires the built preview server",
  );
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();

  await context.setOffline(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("setline-offline");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction("outbox", "readwrite");
          transaction.objectStore("outbox").put({
            clientMutationId: "00000000-0000-4000-8000-000000000061",
            deviceId: "00000000-0000-4000-8000-000000000062",
            entityType: "set",
            entityId: "00000000-0000-4000-8000-000000000063",
            operation: "record-set",
            baseRevision: 0,
            occurredAt: "2026-09-09T00:00:00.000Z",
            payload: {
              sessionId: "00000000-0000-4000-8000-000000000064",
              setId: "00000000-0000-4000-8000-000000000063",
              action: "complete",
              rpe: 8,
            },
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

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "セッション", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/オフライン・端末保存済み（未同期1件）|同期に失敗しました/),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        new Promise<unknown>((resolve, reject) => {
          const request = indexedDB.open("setline-offline");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const get = db
              .transaction("outbox", "readonly")
              .objectStore("outbox")
              .get("00000000-0000-4000-8000-000000000061");
            get.onerror = () => reject(get.error);
            get.onsuccess = () => {
              db.close();
              resolve(get.result?.payload);
            };
          };
        }),
    ),
  ).toEqual({
    sessionId: "00000000-0000-4000-8000-000000000064",
    setId: "00000000-0000-4000-8000-000000000063",
    action: "complete",
    rpe: 8,
  });
});
