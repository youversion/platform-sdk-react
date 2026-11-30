---
'@youversion/platform-core': minor
'@youversion/platform-react-hooks': patch
'@youversion/platform-react-ui': patch
---

Recover from an expired session left by a still-open older SDK tab by clearing
the stale credentials and allowing a fresh sign-in. Preserve pending sign-in
and staged account changes without carrying old Notes permissions forward.
Sign-out also removes the PKCE verifier and redirect handoff.

Export the OAuth callback errors, token-rotation and legacy-session types, and
shared Notes input schemas. The auth provider uses typed callback errors and
delegates storage-event matching to core. Name the Notes visibility group and
use logical composer sizing. Custom auth contexts that omit ownership retain
host control consistently. The full-app Notes smoke runs from the Vite example
and in CI without requiring Node's experimental TypeScript loader.
