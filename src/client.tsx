import { RouterProvider } from "@tanstack/react-router";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { getRouter } from "./router";

if (document.documentElement.hasAttribute("data-offline-shell")) {
  const router = getRouter();
  void router.load().then(() => {
    createRoot(document).render(<RouterProvider router={router} />);
  });
} else {
  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>,
    );
  });
}
