import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("uses a fresh SSR nonce and blocks injected inline scripts", async ({
  page,
}) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  const response = await page.goto("/login");
  const policy = response?.headers()["content-security-policy"] ?? "";
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  expect(
    policy.split("; ").find((part) => part.startsWith("script-src ")),
  ).toBe(`script-src 'self' 'nonce-${nonce}'`);
  expect(response?.headers()["cache-control"]).toBe("no-store");
  await page.waitForLoadState("networkidle");
  expect(
    await page
      .locator("script")
      .evaluateAll((scripts) => scripts.map((script) => script.nonce)),
  ).toEqual(expect.arrayContaining([nonce]));
  const scripts = [
    ...((await response?.text())?.matchAll(/<script\b([^>]*)>/g) ?? []),
  ];
  expect(scripts.length).toBeGreaterThan(0);
  expect(
    scripts.every(
      (script) => script[1].match(/\bnonce=["']([^"']+)["']/)?.[1] === nonce,
    ),
  ).toBe(true);
  expect(violations).toEqual([]);

  await page.route("**/login", async (route) => {
    const original = await route.fetch();
    await route.fulfill({
      response: original,
      body: (await original.text()).replace(
        "</head>",
        '<script>document.documentElement.dataset.injected = "yes"</script></head>',
      ),
    });
  });
  const reloaded = await page.reload();
  const nextPolicy = reloaded?.headers()["content-security-policy"] ?? "";
  expect(nextPolicy.match(/'nonce-([^']+)'/)?.[1]).not.toBe(nonce);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).not.toHaveAttribute("data-injected");
  await expect
    .poll(() => violations.some((message) => /inline/i.test(message)))
    .toBe(true);

  await page.route("**/api/auth/sign-in/social", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ url: "/login", redirect: false }),
    }),
  );
  const signIn = page.waitForRequest("**/api/auth/sign-in/social");
  await page.getByRole("button", { name: "GitHubでログイン" }).click();
  expect((await signIn).method()).toBe("POST");
});

test("keeps the offline shell free of inline scripts and nonces with an entry under 500 kB", async ({
  request,
}) => {
  test.skip(
    process.env.PLAYWRIGHT_USE_PREVIEW !== "1",
    "Generated offline shell requires a production build",
  );
  const response = await request.get("/offline.html");
  expect(response.status()).toBe(200);
  const policy = response.headers()["content-security-policy"] ?? "";
  expect(
    policy.split("; ").find((part) => part.startsWith("script-src ")),
  ).toBe("script-src 'self'");
  const html = await response.text();
  expect(html).toContain("data-offline-shell");
  const entry = html.match(/<script type="module" src="([^"]+)"/)?.[1];
  const stylesheet = html.match(/<link rel="stylesheet" href="([^"]+)"/)?.[1];
  if (!entry || !stylesheet) throw new Error("Missing offline assets");
  const script = await request.get(entry);
  expect(script.ok()).toBe(true);
  expect((await script.body()).byteLength).toBeLessThan(500_000);
  expect(await script.text()).toContain(stylesheet);
  expect(html).toMatch(
    /<script type="module" src="\/assets\/[^"]+"><\/script>/,
  );
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  expect(html).not.toContain("nonce=");
});
