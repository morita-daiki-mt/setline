import { describe, expect, it } from "vitest";
import { isAllowedGitHubProfile } from "./auth";

describe("isAllowedGitHubProfile", () => {
  it("accepts only the configured numeric GitHub user ID", () => {
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "github", profile: { id: 12345678 } } },
        "12345678",
      ),
    ).toBe(true);
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "github", profile: { id: 87654321 } } },
        "12345678",
      ),
    ).toBe(false);
    expect(
      isAllowedGitHubProfile(
        { oauth: { providerId: "google", profile: { id: 12345678 } } },
        "12345678",
      ),
    ).toBe(false);
  });
});
