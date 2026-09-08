import { describe, expect, it } from "vitest";
import { SetlineOfflineDatabase } from "./indexed-db";

describe("offline database compatibility", () => {
  it("keeps the v1 stores used by existing clients", () => {
    const db = new SetlineOfflineDatabase();

    expect(db.verno).toBe(1);
    expect(db.tables.map((table) => table.name)).toEqual([
      "bootstrap",
      "activeSession",
      "outbox",
      "conflicts",
      "meta",
    ]);

    db.close();
  });
});
