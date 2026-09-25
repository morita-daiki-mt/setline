import { describe, expect, it } from "vitest";
import { requireBasicAuth } from "./basic-auth";

const env = {
  BASIC_AUTH_USERNAME: "test-only-user",
  BASIC_AUTH_PASSWORD: "test-only-password",
};

describe("BASIC authentication", () => {
  it("redirects public HTTP to HTTPS before challenging, but permits local tests", () => {
    const response = requireBasicAuth(
      new Request("http://example.test/login"),
      env,
    );
    expect(response?.status).toBe(308);
    expect(response?.headers.get("Location")).toBe(
      "https://example.test/login",
    );
    expect(response?.headers.has("WWW-Authenticate")).toBe(false);
    expect(
      requireBasicAuth(new Request("http://localhost:3000/"), env)?.status,
    ).toBe(401);
  });
  it("accepts correct credentials with a case-insensitive scheme", () => {
    const encoded = Buffer.from(
      `${env.BASIC_AUTH_USERNAME}:${env.BASIC_AUTH_PASSWORD}`,
    ).toString("base64");
    expect(
      requireBasicAuth(
        new Request("https://example.test/", {
          headers: { Authorization: `basic ${encoded}` },
        }),
        env,
      ),
    ).toBeNull();
  });

  it("challenges missing, malformed, and incorrect credentials", () => {
    for (const authorization of [
      "",
      "Bearer token",
      "Basic !!!",
      "Basic",
      "Basic d3Jvbmc6d3Jvbmc=",
      `Basic ${btoa("test-only-user:wrong")}`,
      `Basic ${btoa("wrong:test-only-password")}`,
    ]) {
      const denied = requireBasicAuth(
        new Request("https://example.test/api/auth/sign-in/social", {
          method: "POST",
          headers: { Authorization: authorization },
        }),
        env,
      );
      expect(denied?.status).toBe(401);
      expect(denied?.headers.get("WWW-Authenticate")).toBe(
        'Basic realm="Setline", charset="UTF-8"',
      );
      expect(denied?.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("fails closed when either secret is missing or empty", () => {
    for (const config of [
      {},
      { BASIC_AUTH_USERNAME: "test-only-user" },
      { BASIC_AUTH_PASSWORD: "test-only-password" },
      { ...env, BASIC_AUTH_PASSWORD: "" },
    ]) {
      expect(
        requireBasicAuth(new Request("https://example.test/"), config)?.status,
      ).toBe(503);
    }
  });
});
