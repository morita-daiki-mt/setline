export async function first<T>(
  db: D1Database,
  query: string,
  ...params: unknown[]
) {
  return db
    .prepare(query)
    .bind(...params)
    .first<T>();
}

export async function all<T>(
  db: D1Database,
  query: string,
  ...params: unknown[]
) {
  const result = await db
    .prepare(query)
    .bind(...params)
    .all<T>();
  return result.results;
}
