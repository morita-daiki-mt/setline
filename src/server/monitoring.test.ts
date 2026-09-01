import type { Event } from "@sentry/cloudflare";
import { describe, expect, it } from "vitest";
import { removePii } from "./monitoring";

describe("removePii", () => {
  it("removes request and user values before an event is sent", () => {
    const event: Event = {
      message: "token=secret-value",
      user: { id: "github-user" },
      request: {
        url: "https://example.test/?memo=private-value",
        data: "75kg x 10rep",
      },
      extra: { memo: "private-value" },
      exception: {
        values: [{ type: "Error", value: "SQL token=secret-value" }],
      },
    };

    expect(JSON.stringify(removePii(event))).not.toMatch(
      /secret-value|github-user|private-value|75kg|10rep|SQL/,
    );
  });
});
