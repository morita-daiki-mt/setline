import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { securityHeaders, withSecurityHeaders } from "./security";

describe("withSecurityHeaders", () => {
  it("adds the M2 security headers to a response", () => {
    const response = withSecurityHeaders(new Response("ok"));

    expect(response.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("keeps static asset headers aligned with Worker responses", () => {
    const staticHeaders = readFileSync("public/_headers", "utf8");
    for (const [name, value] of Object.entries(securityHeaders)) {
      expect(staticHeaders).toContain(`${name}: ${value}`);
    }
  });
});
