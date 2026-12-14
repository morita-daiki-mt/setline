import { bindings, defineConfig } from "cf/config";
import { databaseId } from "./scripts/d1-id.ts";

export default defineConfig({
  worker: {
    name: "setline",
    compatibilityDate: "2026-08-31",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/server.ts",
    observability: {
      enabled: true,
    },
    assets: {
      runWorkerFirst: true,
    },
    env: {
      DB: bindings.d1({
        name: "setline",
        id: databaseId,
      }),
      ASSETS: bindings.assets(),
      SENTRY_DSN: bindings.text(""),
      GITHUB_ALLOWED_USER_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      BETTER_AUTH_URL: bindings.secret(),
      BETTER_AUTH_SECRET: bindings.secret(),
    },
  },
});
