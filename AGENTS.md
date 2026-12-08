# YouVersion Platform React SDK

Type-safe YouVersion Platform SDK monorepo (pnpm workspaces + Turborepo): `@youversion/platform-core` (pure TS API clients), `@youversion/platform-react-hooks` (React data hooks), `@youversion/platform-react-ui` (UI components).

Keep this file brief. Put task-specific guidance behind a pointer.

## Gotchas
- JS bundles via tsup; `.d.ts` via `tsc` (TypeScript 7 has no compiler API). Don't assume one build shape.
- API Extractor is listed but not actually used — don't wire anything to it.
- Turbo build cache can skip changes; rebuild with `turbo build --force` when stale.
- Rebuild dependent packages after modifying core or hooks.
- Root and package `CLAUDE.md` files are symlinks to `AGENTS.md` — edit `AGENTS.md` only.
- Bible chapter HTML from the API is YVDOM, not display-ready — transform before rendering.
- Sister SDKs (`platform-sdk-swift`, `platform-sdk-kotlin`) define the Sign-In UI, logos, and i18n patterns — align with them. Swift is the source of truth for Bible reader typography.
- Local auth/highlight/Bible demos: use `examples/vite-react`, loading env vars from the monorepo root (not worktree-local envs). Profile's Sign in requests only profile and email; grant highlights via the reader permission flow (tap a verse, tap a color). Highlights are per Bible version.
- `pnpm lint` is oxlint (type-aware TypeScript, React hooks, i18n, anti-slop). Do not suppress anti-slop rules. How to run: `CONTRIBUTING.md`.
- Draft every PR description from `.github/pull_request_template.md`, including bodies passed to `gh pr create --body-file`, which skips the template. Fill in its Before / after section when readers see a change, and keep its Verification section current with the head.
- Every PR needs a changeset. Use `pnpm changeset --empty` for no-release changes (CI/docs/tooling). See `docs/release-hardening-decisions.md` (Decision 4).

## Guardrails
- Dependency chain runs one way: core → hooks → ui. Never introduce a reverse dependency.

## Packages
Package-specific guidance: read `packages/core/AGENTS.md`, `packages/hooks/AGENTS.md`, or `packages/ui/AGENTS.md`. Sample app: read `examples/vite-react/AGENTS.md`.

## Testing
Testing or coverage: read `docs/testing.md`.

## Read these, do not copy them
- PR review: `docs/review-guidelines.md` (from the pinned PR head revision). Greptile rules and scoped references live in `.greptile/`.
- User-facing strings: `docs/i18n-guidelines.md`.
- CI: the `.github/workflows` directory.
- Decisions: `docs/adr/README.md`.

## Release
Release, versioning, or publishing: read `PUBLISHING.md`; decisions live in `docs/release-hardening-decisions.md`.

## Domain
Domain terms (highlight, passage, Bible version, auth flow): read `CONTEXT.md`.

## Cursor Cloud
Cloud VM, env files, Vite bind, or demo startup: read `docs/cursor-cloud.md`.

## Learned User Preferences
- Prefer logical CSS properties (`margin-block-end`, `padding-inline-start`) over physical ones.
- Never show "VOTD" to people (UI text, accessible names, titles, docs, sample app). Write "Verse of the Day", or leave it out when context makes it clear. Code identifiers like `getVOTD` are fine.

## Learned Workspace Facts
- Public Bible CSS on the CDN updates automatically on UI package release.
