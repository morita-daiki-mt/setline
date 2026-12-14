import { withSentry } from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";
import { sentryOptions } from "#/server/monitoring";
import type { AppEnv } from "#/server/runtime-env";
import { withSecurityHeaders } from "#/server/security";

export default withSentry<AppEnv & { ASSETS: Fetcher }>(sentryOptions, {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (
      url.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      url.protocol = "https:";
      return withSecurityHeaders(Response.redirect(url, 308));
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const asset = await env.ASSETS.fetch(request);
      if (asset.status !== 404) return withSecurityHeaders(asset);
    }
    const nonce = btoa(
      String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
    );
    return withSecurityHeaders(
      await handler.fetch(request, { context: { nonce } }),
      nonce,
    );
  },
});
