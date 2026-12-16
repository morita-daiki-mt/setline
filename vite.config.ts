import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  environments: {
    client: {
      build: {
        rolldownOptions: {
          treeshake: {
            // TanStack Start removes validators on the client. Their schema factories have no side effects.
            moduleSideEffects: [
              { test: /\/src\/server\/[^/]+-input\.ts$/, sideEffects: false },
            ],
          },
        },
      },
    },
  },
  server: {
    port: 3000,
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "**/docs/private/**",
        "**/.dev.vars*",
      ],
    },
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      ...(process.env.SETLINE_E2E === "1"
        ? { persistState: { path: "/tmp/setline-e2e" }, inspectorPort: false }
        : {}),
    }),
    tailwindcss(),
    tanstackStart({
      server: { entry: "./server.ts" },
      client: { entry: "./client.tsx" },
    }),
    viteReact(),
    VitePWA({
      injectRegister: false,
      outDir: "dist/client",
      strategies: "injectManifest",
      includeAssets: ["icon.svg", "icon-180.png", "offline.html"],
      manifest: {
        name: "Setline",
        short_name: "Setline",
        description: "トレーニングセッションを記録するオフラインPWA",
        start_url: "/",
        display: "standalone",
        background_color: "#090a0b",
        theme_color: "#090a0b",
        lang: "ja",
        icons: [
          {
            src: "/icon-180.png",
            sizes: "180x180",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
    }),
  ],
});
