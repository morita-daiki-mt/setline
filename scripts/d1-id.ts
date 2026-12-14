import { existsSync, readFileSync } from "node:fs";

const file = "docs/private/d1-id";
export const databaseId = existsSync(file)
  ? readFileSync(file, "utf8").trim()
  : "00000000-0000-4000-8000-000000000001";

if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(databaseId)) {
  throw new Error("Invalid D1 database ID");
}

if (import.meta.main) console.log(databaseId);
