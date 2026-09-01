import { createMiddleware } from "@tanstack/react-start";
import { ownerIdFromSession } from "./owner";
import { getAllowedRequestSession } from "./request-session.server";

export const ownerMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const ownerId = ownerIdFromSession(await getAllowedRequestSession());
    return next({ context: { ownerId } });
  },
);
