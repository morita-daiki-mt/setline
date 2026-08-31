import { expect, test } from "@playwright/test";

test("shows the Setline application shell", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "メイン" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "トレーニングを開始" }),
  ).toBeDisabled();
});
