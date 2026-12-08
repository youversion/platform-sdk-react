# 12. Beta APIs live on `/beta` entry points

Date: 2026-12-08

## Status

Accepted

## Context

The Platform API ships new features on `/v1-beta` routes first, such as Audio
Bibles (YPE-6941). A beta route can change shape or move before the API team
promotes it to stable `/v1` (for Audio Bibles, YPE-6764). The SDK's root exports
follow semver, so a beta client exported from the root either freezes a contract
the API has not committed to, or forces a major release when the route changes.
Consumers also cannot tell from an import whether they depend on a beta route.

## Decision

Code that wraps a `/v1-beta` route, or exists only to support one, is exported
from a `/beta` subpath and never from a package root.

- **Core:** `@youversion/platform-core/beta`, built from `src/beta.ts` as its own
  tsup entry with its own `exports` map entry. The client module itself is
  unchanged in shape: it composes `ApiClient`, validates with Zod, and keeps
  the same conventions as stable clients.
- **Hooks and UI:** when a beta feature needs a hook or a component, it goes on
  `@youversion/platform-react-hooks/beta` or `@youversion/platform-react-ui/beta`.
  Those subpaths may import from `@youversion/platform-core/beta`; root entry
  points must not. The UI root does not re-export beta core values, and
  `check-public-exports` compares against the core root only.
- **Versioning:** a breaking change to a `/beta` export ships in a minor release,
  with a changeset that says so. Root exports keep full semver.
- **Promotion:** when the API promotes a route to `/v1`, the SDK points the
  client at `/v1`, moves its exports to the root in a minor release, and keeps
  the `/beta` export as a deprecated alias for one minor release before
  removing it.
- **Caching:** beta hooks follow ADR 0006 like any other read hook. Promotion
  changes the import path, not the cache key.

## Consequences

Apps opt in to beta routes by import path, and a stable-only app never bundles
beta code: the `/beta` entry is separate, so root imports and size budgets stay
unchanged. Each new beta entry needs an `exports` map entry, a tsup entry, a
size budget, and a tree-shaking alias. Moving an export to the root at promotion
is a small, mechanical change, but consumers must update their imports before
the alias is removed. Sister SDKs (Swift, Kotlin) expose beta APIs through
their own conventions; this decision covers the JavaScript packages, and Expo
adopts core's `/beta` entry as published.
