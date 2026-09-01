import { createServerFn } from "@tanstack/react-start";
import { getAllowedRequestSession } from "./request-session.server";

export const getSession = createServerFn({ method: "GET" }).handler(
  async () => {
    const session = await getAllowedRequestSession();
    if (!session) return null;
    return {
      user: {
        id: session.user.id,
        name: session.user.name,
        image: session.user.image,
      },
    };
  },
);
