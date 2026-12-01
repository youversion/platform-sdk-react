# vite-react sample app

The web sample app for the SDK, styled from the Figma "Wide screen & Web · Sample App" frames.

## Loading, empty, and error states
- Never show a loading state as text alone ("Loading…"). Use a skeleton shaped like the content (`Bone` and `LoadState`'s `skeleton` in `src/components/load-state.tsx`) or a spinner for small inline values. Screen-reader text stays as `aria-label` or `sr-only`.
- Empty, error, and not-found states use the centered panel in `src/components/empty-state.tsx`. Don't show raw error messages.
- Load API data through `useLoad` (TanStack Query) so revisiting a screen doesn't re-request it.
