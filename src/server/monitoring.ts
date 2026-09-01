import type { CloudflareOptions, Event } from "@sentry/cloudflare";
import type { AppEnv } from "./runtime-env";

export function removePii<T extends Event>(event: T): T {
  delete event.breadcrumbs;
  delete event.contexts;
  delete event.extra;
  delete event.message;
  delete event.request;
  delete event.user;
  for (const exception of event.exception?.values ?? []) {
    exception.value = "Application error";
  }
  return event;
}

export function sentryOptions(env: AppEnv): CloudflareOptions | undefined {
  if (!env.SENTRY_DSN) return undefined;
  return {
    dsn: env.SENTRY_DSN,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend: removePii,
  };
}
