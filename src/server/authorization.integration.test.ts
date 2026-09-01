import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { allowlistedSession, ownerIdFromSession } from "./owner";

describe("owner authorization", () => {
  const db = new DatabaseSync(":memory:");

  afterEach(() => db.exec("DROP TABLE IF EXISTS owned_record"));

  it("rejects a request without a session", () => {
    expect(() => ownerIdFromSession(null)).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });

  it("rejects an existing session after its GitHub ID leaves the allowlist", () => {
    const session = allowlistedSession(
      { user: { id: "user-a" } },
      "87654321",
      "12345678",
    );
    expect(() => ownerIdFromSession(session)).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });

  it("does not return a record owned by another session user", () => {
    db.exec(`
      CREATE TABLE owned_record (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, value TEXT NOT NULL);
      INSERT INTO owned_record VALUES ('record-a', 'user-a', 'visible');
      INSERT INTO owned_record VALUES ('record-b', 'user-b', 'private');
    `);
    const ownerId = ownerIdFromSession(
      allowlistedSession({ user: { id: "user-a" } }, "12345678", "12345678"),
    );
    const find = db.prepare(
      "SELECT value FROM owned_record WHERE id = ? AND owner_id = ?",
    );

    expect(find.get("record-a", ownerId)).toEqual({ value: "visible" });
    expect(find.get("record-b", ownerId)).toBeUndefined();
  });
});
