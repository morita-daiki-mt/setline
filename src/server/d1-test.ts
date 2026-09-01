import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

export type TestPrepared = {
  bind: (...values: unknown[]) => TestPrepared;
  all: <T>() => Promise<{ results: T[] }>;
  first: <T>() => Promise<T | null>;
  run: () => Promise<{ results: unknown[]; meta: { changes: number } }>;
  execute: () => unknown;
};

export function d1Adapter(db: DatabaseSync, onQuery: () => void = () => {}) {
  function meta(result: unknown) {
    const changes =
      result && typeof result === "object" && "changes" in result
        ? Number(result.changes)
        : 0;
    return { changes };
  }

  function prepare(query: string, values: unknown[] = []): TestPrepared {
    const execute = () => {
      onQuery();
      return db.prepare(query).run(...(values as never[]));
    };
    return {
      bind: (...nextValues) => prepare(query, nextValues),
      async all<T>() {
        onQuery();
        return {
          results: db.prepare(query).all(...(values as never[])) as T[],
        };
      },
      async first<T>() {
        onQuery();
        return (db.prepare(query).get(...(values as never[])) as T) ?? null;
      },
      async run() {
        return { results: [], meta: meta(execute()) };
      },
      execute,
    };
  }

  return {
    prepare,
    async batch(statements: TestPrepared[]) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => ({
          results: [],
          meta: meta(statement.execute()),
        }));
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}

export function applyMigrations(db: DatabaseSync, migrations: string[]) {
  for (const migration of migrations) {
    db.exec(readFileSync(`drizzle/${migration}.sql`, "utf8"));
  }
}
