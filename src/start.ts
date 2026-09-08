import { createCsrfMiddleware, createStart } from "@tanstack/react-start";

const csrfMiddleware = createCsrfMiddleware({
  filter: ({ handlerType, request }) =>
    handlerType === "serverFn" ||
    (request.method === "POST" &&
      new URL(request.url).pathname.startsWith("/api/auth/")),
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
}));
