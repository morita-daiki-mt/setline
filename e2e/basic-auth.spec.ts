import { expect, test } from "@playwright/test";
import { testEnv, useWorkoutFixture } from "./support/auth";

test.describe("BASIC authentication boundary", () => {
  test.use({ httpCredentials: { username: "", password: "" } });

  test("blocks pages, APIs, and static assets even with a valid app session", async ({
    context,
  }, testInfo) => {
    await useWorkoutFixture(context, testInfo);
    for (const path of [
      "/",
      "/login",
      "/api/auth/get-session",
      "/api/auth/callback/github?code=test",
      "/_serverFn/test",
      "/icon.svg",
      "/manifest.webmanifest",
      "/sw.js",
      "/offline.html",
      "/assets/test.js",
    ]) {
      const response = await context.request.get(path);
      expect(response.status(), path).toBe(401);
      expect(response.headers()["www-authenticate"]).toContain(
        'Basic realm="Setline"',
      );
      expect(response.headers()["cache-control"]).toBe("no-store");
    }
    const post = await context.request.post("/api/auth/sign-in/social", {
      data: { provider: "github" },
    });
    expect(post.status()).toBe(401);
    const head = await context.request.head("/icon.svg");
    expect(head.status()).toBe(401);
  });

  test("rejects incorrect BASIC credentials", async ({ request }) => {
    const response = await request.get("/login", {
      headers: {
        Authorization: `Basic ${Buffer.from("wrong:wrong").toString("base64")}`,
      },
    });
    expect(response.status()).toBe(401);
  });
});

test("serves assets and still requires GitHub login after BASIC authentication", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("button", { name: "GitHubでログイン" }),
  ).toBeVisible();
  for (const path of [
    "/icon.svg",
    "/sw.js",
    "/manifest.webmanifest",
    "/offline.html",
  ]) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  const callback = await request.get(
    "/api/auth/callback/github?error=access_denied",
    { maxRedirects: 0 },
  );
  expect(callback.status()).toBe(302);
  const login = await request.get("/login");
  const html = await login.text();
  expect(html).not.toContain(testEnv("BASIC_AUTH_PASSWORD"));
});
