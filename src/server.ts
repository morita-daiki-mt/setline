import { withSentry } from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";
import { sentryOptions } from "#/server/monitoring";
import type { AppEnv } from "#/server/runtime-env";
import { withSecurityHeaders } from "#/server/security";

export default withSentry<AppEnv>(sentryOptions, {
  async fetch(request) {
    return withSecurityHeaders(await handler.fetch(request));
  },
});
