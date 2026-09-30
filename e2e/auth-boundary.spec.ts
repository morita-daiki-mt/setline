import { expect, test } from "@playwright/test";

test("serves public assets without BASIC auth and still requires GitHub login", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("button", { name: "GitHubでログイン" }),
  ).toBeVisible();
  for (const path of [
    "/login",
    "/icon.svg",
    "/sw.js",
    "/manifest.webmanifest",
    "/offline.html",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["www-authenticate"]).toBeUndefined();
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  }
  const session = await request.get("/api/auth/get-session");
  expect(await session.json()).toBeNull();
  const callback = await request.get(
    "/api/auth/callback/github?error=access_denied",
    { maxRedirects: 0 },
  );
  expect(callback.status()).toBe(302);
});

test("rejects a workout mutation without its GitHub session", async ({
  context,
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop start control");
  const { useWorkoutFixture } = await import("./support/auth");
  await useWorkoutFixture(context, testInfo);
  await page.goto("/");
  let status = 0;
  await page.route("**/_serverFn/*", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const response = await route.fetch({
      headers: { ...route.request().headers(), cookie: "" },
    });
    status = response.status();
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "トレーニングを開始" }).click();
  await expect(
    page.getByText("同期に失敗しました。通信を確認して再試行してください。"),
  ).toBeVisible();
  expect(status).toBe(401);
});
