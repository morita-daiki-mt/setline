import { createFileRoute } from "@tanstack/react-router";
import { createAuth } from "#/server/auth";
import { getRuntimeEnv } from "#/server/runtime-env";

async function handle({ request }: { request: Request }) {
  return createAuth(getRuntimeEnv()).handler(request);
}

export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: { GET: handle, POST: handle } },
});
