import { z } from "zod";

export const serverEnvSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_ALLOWED_USER_ID: z.string().regex(/^\d+$/),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
