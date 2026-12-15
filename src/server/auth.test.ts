import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { isAllowedGitHubProfile } from "./auth";
import { applyMigrations } from "./d1-test";

describe("isAllowedGitHubProfile", () => {
  it("accepts only the configured numeric GitHub user ID", () => {
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "github", profile: { id: 12345678 } } },
        "12345678",
      ),
    ).toBe(true);
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "github", profile: { id: 87654321 } } },
        "12345678",
      ),
    ).toBe(false);
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "google", profile: { id: 12345678 } } },
        "12345678",
      ),
    ).toBe(false);
  });
});

it("rejects ambiguous provider keys and preserves existing account ownership", () => {
  const db = new DatabaseSync(":memory:");
  try {
    applyMigrations(db, ["0000_slimy_satana"]);
    db.exec(`
      INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      VALUES ('owner', 'Test', 'owner@example.test', 1, 0, 0);
      INSERT INTO account (id, providerId, accountId, issuer, userId, createdAt, updatedAt)
      VALUES ('a', 'github', '42', 'github', 'owner', 0, 0),
             ('b', 'github', '42', 'legacy', 'owner', 0, 0);
      BEGIN;
    `);
    const migrate = () => applyMigrations(db, ["0013_account_provider_key"]);
    expect(migrate).toThrow(/UNIQUE constraint failed/);
    db.exec("ROLLBACK; DELETE FROM account WHERE id = 'b'");
    migrate();
    expect(
      db
        .prepare(
          "SELECT userId FROM account WHERE providerId = 'github' AND accountId = '42'",
        )
        .get(),
    ).toEqual({ userId: "owner" });
    expect(() =>
      db.exec(`
      INSERT INTO account (id, providerId, accountId, userId, createdAt, updatedAt)
      VALUES ('c', 'github', '42', 'owner', 0, 0)
    `),
    ).toThrow(/UNIQUE constraint failed/);
  } finally {
    db.close();
  }
});
