import { z } from "zod";

export const serverEnvSchema = z.object({
  BASIC_AUTH_USERNAME: z
    .string()
    .min(1)
    .regex(/^[^:]+$/),
  BASIC_AUTH_PASSWORD: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_ALLOWED_USER_ID: z.string().regex(/^\d+$/),
  SENTRY_DSN: z.url().optional().or(z.literal("")),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
