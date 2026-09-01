import { expect, test } from "@playwright/test";

test("redirects an unauthenticated user to GitHub login", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "GitHubでログイン" }),
  ).toBeVisible();
});
