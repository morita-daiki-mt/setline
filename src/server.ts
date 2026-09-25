import { withSentry } from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";
import { requireBasicAuth } from "#/server/basic-auth";
import { sentryOptions } from "#/server/monitoring";
import type { AppEnv } from "#/server/runtime-env";
import { withSecurityHeaders } from "#/server/security";

export default withSentry<AppEnv & { ASSETS: Fetcher }>(sentryOptions, {
  async fetch(request, env) {
    const denied = requireBasicAuth(request, env);
    if (denied) return withSecurityHeaders(denied);
    if (request.method === "GET" || request.method === "HEAD") {
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return withSecurityHeaders(asset);
    }
    return withSecurityHeaders(await handler.fetch(request));
  },
});
