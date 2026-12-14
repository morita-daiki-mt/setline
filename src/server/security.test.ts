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

  it("allows inline scripts only with the response nonce and prevents caching", () => {
    const response = withSecurityHeaders(
      new Response("ok", {
        headers: { "Cache-Control": "public, max-age=60" },
      }),
      "test-response-nonce",
    );
    expect(response.headers.get("content-security-policy")).toContain(
      "script-src 'self' 'nonce-test-response-nonce';",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("serves static scripts without inline permission or a reusable nonce", () => {
    const response = withSecurityHeaders(
      new Response("ok", {
        headers: { "Cache-Control": "public, max-age=60" },
      }),
    );
    const scriptPolicy = response.headers
      .get("content-security-policy")
      ?.split("; ")
      .find((directive) => directive.startsWith("script-src "));
    expect(scriptPolicy).toBe("script-src 'self'");
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });
});
