import { describe, expect, it } from "vitest";
import { unwrapServerResponse } from "./server-response";

describe("server response handling", () => {
  it.each([400, 404, 409])("throws a raw %s response", (status) => {
    let error: unknown;
    try {
      unwrapServerResponse(new Response(null, { status }));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Response);
    expect((error as Response).status).toBe(status);
  });
});
