import { describe, expect, it } from "vitest";
import { serverEnvSchema } from "./env";

const validEnv = {
  BASIC_AUTH_USERNAME: "test-only-user",
  BASIC_AUTH_PASSWORD: "test-only-password",
  BETTER_AUTH_SECRET: "a-secure-test-value-with-32-characters",
  BETTER_AUTH_URL: "http://localhost:3000",
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret",
  GITHUB_ALLOWED_USER_ID: "12345678",
  SENTRY_DSN: "",
};

describe("serverEnvSchema", () => {
  it("accepts the required M2 secrets", () => {
    expect(serverEnvSchema.safeParse(validEnv).success).toBe(true);
  });

  it("rejects a non-numeric GitHub user ID", () => {
    expect(
      serverEnvSchema.safeParse({
        ...validEnv,
        GITHUB_ALLOWED_USER_ID: "github-login",
      }).success,
    ).toBe(false);
  });
});
