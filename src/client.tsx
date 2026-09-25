import { RouterProvider } from "@tanstack/react-router";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import {
  DEVICE_SIGN_OUT_PENDING,
  DEVICE_SIGNED_OUT_KEY,
} from "./offline/indexed-db";
import { getRouter } from "./router";

window.addEventListener("storage", (event) => {
  if (
    event.key === DEVICE_SIGNED_OUT_KEY &&
    event.newValue &&
    event.newValue !== DEVICE_SIGN_OUT_PENDING
  ) {
    window.location.replace("/login");
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});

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
