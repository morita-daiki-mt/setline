export function unwrapServerResponse<T>(result: T): T {
  if (result instanceof Response) throw result;
  return result;
}
