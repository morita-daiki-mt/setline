import { createMiddleware } from "@tanstack/react-start";
import { ownerIdFromSession } from "./owner";

export const ownerMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { getAllowedRequestSession } = await import(
      "./request-session.server"
    );
    const ownerId = ownerIdFromSession(await getAllowedRequestSession());
    return next({ context: { ownerId } });
  },
);
