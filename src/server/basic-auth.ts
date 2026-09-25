import { createHash, timingSafeEqual } from "node:crypto";

type BasicAuthEnv = {
  BASIC_AUTH_USERNAME?: string;
  BASIC_AUTH_PASSWORD?: string;
};

export function requireBasicAuth(request: Request, env: BasicAuthEnv) {
  const url = new URL(request.url);
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  if (!env.BASIC_AUTH_USERNAME || !env.BASIC_AUTH_PASSWORD) {
    return new Response("Service unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const supplied = request.headers
    .get("Authorization")
    ?.match(/^Basic (\S+)$/i)?.[1];
  const expected = Buffer.from(
    `${env.BASIC_AUTH_USERNAME}:${env.BASIC_AUTH_PASSWORD}`,
  ).toString("base64");
  if (
    supplied &&
    timingSafeEqual(
      createHash("sha256").update(supplied).digest(),
      createHash("sha256").update(expected).digest(),
    )
  )
    return null;
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Setline", charset="UTF-8"',
      "Cache-Control": "no-store",
    },
  });
}
