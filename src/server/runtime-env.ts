import { env } from "cloudflare:workers";
import { serverEnvSchema } from "./env";

export type AppEnv = {
  DB: D1Database;
  BASIC_AUTH_USERNAME: string;
  BASIC_AUTH_PASSWORD: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_ALLOWED_USER_ID: string;
  SENTRY_DSN?: string;
};

export function getRuntimeEnv(): AppEnv {
  return { ...serverEnvSchema.parse(env), DB: env.DB };
}
