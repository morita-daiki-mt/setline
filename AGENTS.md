# Repository Guidelines

## Project Structure & Module Organization

Setline is an offline-capable React/TypeScript workout app using TanStack Start and Cloudflare Workers/D1.

- `src/routes/`: file-based routes; `src/components/`: shared UI.
- `src/domain/`: workout and analytics logic.
- `src/server/`: server functions, authentication, authorization, and input validation.
- `src/offline/`: IndexedDB storage and synchronization; `src/import/`: spreadsheet imports.
- `src/db/schema.ts` and `drizzle/`: database schema and migrations.
- `cloudflare.config.ts`: Worker and binding configuration; use the `cf` CLI.
- `public/`: static assets; `scripts/`: import and service-worker tooling.
- `docs/`: specifications and `TODO/` / `GUIDES/` implementation records.

## Build, Test, and Development Commands

Use Node.js 24+ and pnpm 10.34.5 from the repository root.

- `pnpm install --frozen-lockfile`: install pinned dependencies.
- `pnpm dev`: start development on port 3000.
- `pnpm build`: build app and PWA worker.
- `pnpm preview`: preview production build.
- `pnpm lint`, `pnpm typecheck`: check Biome rules and TypeScript types.
- `pnpm format`: apply formatting.
- `pnpm test`: run Vitest; `pnpm test:e2e`: run Playwright.
- `pnpm db:generate`, `pnpm db:migrate:local`: generate migrations and apply them locally.

## Coding Style & Naming Conventions

Use strict TypeScript, two-space indentation, double quotes, and semicolons; follow Biome. Use kebab-case filenames, camelCase functions, PascalCase components/types, and `#/*` imports. Preserve TanStack route names. Regenerate route/Worker types with `pnpm generate-routes` / `pnpm cf-typegen`; do not hand-edit generated files.

## Testing Guidelines

Vitest discovers colocated `src/**/*.test.ts`; Playwright runs `e2e/*.spec.ts` on desktop/mobile Chromium. No coverage threshold is configured. Follow `.github/workflows/ci.yml` for browser setup with `.dev.vars.test.example` and `/tmp/setline-e2e` migrations; preserve local secrets. `PLAYWRIGHT_USE_PREVIEW=1 pnpm test:e2e` matches CI.

Add meaningful regression tests for behavior changes. Run checks appropriate to the change; repeat or broaden only for new changes, failures, or unresolved concerns. CI runs lint, typecheck, unit tests, build, and browser tests.

## Commit & Pull Request Guidelines

Follow history’s imperative commit subjects: `fix:` and `docs:`. PRs should explain behavior and validation, link relevant issues, and show UI screenshots. Update applicable `docs/TODO/` and `docs/GUIDES/` records for implementation changes.

## Security & Configuration

Use `.dev.vars.example` for local configuration. Never commit secrets, OAuth credentials, purchased spreadsheets, personal workout histories, private seeds, or database dumps. Keep program-specific data separate from application code.

## Agent Workflow

Complete authorized work using reasonable assumptions; ask only when missing information materially affects the outcome. Prepare reviewable work before requesting necessary approval. Explicit user instructions override skill guidelines; if a skill blocks progress, link its `SKILL.md`, quote the instruction, and explain why.

Use Orca for browser operations. Use Playwright for automated E2E tests. Delegate only when explicitly requested. Report results, verification, and limitations concisely.
