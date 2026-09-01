import { betterAuth } from "better-auth";
import type { AppEnv } from "./runtime-env";

type OAuthSource = {
  oauth?: { providerId: string; profile?: Record<string, unknown> };
};

export function isAllowedGitHubProfile(
  source: OAuthSource,
  allowedUserId: string,
) {
  return (
    source.oauth?.providerId === "github" &&
    String(source.oauth.profile?.id) === allowedUserId
  );
}

export function createAuth(env: AppEnv) {
  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    user: {
      validateUserInfo: ({ source }) => {
        if (!isAllowedGitHubProfile(source, env.GITHUB_ALLOWED_USER_ID)) {
          return {
            error: "github_user_not_allowed",
            errorDescription:
              "This GitHub account is not allowed to use Setline",
          };
        }
      },
    },
    socialProviders: {
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      },
    },
    telemetry: { enabled: false },
  });
}
