# @youversion/platform-react-ui

React Bible components built on `@youversion/platform-react-hooks` and Radix UI.

Keep this file brief. Put task-specific guidance behind a pointer.

## Gotchas

- Public exports come from `src/index.ts`, including core and hooks re-exports. Core types flow through `src/types.ts` via `export type *`; core runtime values become public here only when `src/index.ts` explicitly re-exports them.
- `src/components/ui/` primitives are internal except `Separator` and `Textarea`, which are public API. Treat changes to those exports as potential breaking changes.
- `YouVersionAuthProvider` re-renders on its own `setUserInfo`, the controlled `userInfo` prop, startup, and cross-tab `storage` events. It does not observe same-tab writes to `YouVersionPlatformConfiguration`, such as tokens and granted permissions. Decide anything that depends on write permission, such as routing a tap to the composer, from a check at the time of the event or a value that subscribes to auth changes (for example through `useSyncExternalStore`), not from a value computed at render. Check again before the write.

## Localization

User-facing strings: read `docs/i18n-guidelines.md` at the repo root.

## Guardrails

- Fetch data through hooks, rather than raw HTTP or core API clients called from components. Reuse core types and runtime-agnostic helpers instead of implementing UI-local copies.
- Use Radix primitives for low-level interactions and Tailwind classes with the `yv:` prefix. Use semantic theme tokens instead of arbitrary colors.
- Keep component styles within the Tailwind build and React style injectors below, without global CSS files or module-load injection. Document-owned font resources are the exception: install them through React resources or commit-phase ref callbacks in the font helpers below.
- Wrap, add, or move Scripture nodes in core's Bible HTML transform (`transformBibleHtml`). That transform also produces the public `getPassage` HTML, so markup only the UI renderer needs may stay in UI when moving it would change that public output or need a UI-only core option; say why in the PR. Otherwise, beyond injecting the transformed HTML and portaling React components into existing nodes, effects on rendered Scripture only set classes, attributes, and inline styles. A structural edit in an effect re-walks the DOM after every HTML change.

## Styling

**React 19 `<style precedence>`**: `YouVersionProvider` renders `<YvStyles />` (`href="yv-sdk-styles"`). That sheet is Provider chrome (`dist/chrome.css`). Scripture and interactive roots render `<YvComponentStyles />` (`href="yv-sdk-components"`, the full `dist/tailwind.css`) and `BibleTextView` also renders `<YvReaderStyles />`. In light DOM, React hoists, dedupes, and streams those tags. Inside a `ShadowRootHost`, the injectors verify their physical tree scope and render no style resource while the host supplies the sheet; a React portal that leaves the root injects styles for its destination instead. The three injectors are separate modules so Provider does not import the fat sheets, and their distinct hrefs prevent React 19 from dropping the fat sheets. `<YvFonts />` installs Provider-owned base and gated brand-font resources; `<YvComponentStyles />` ensures the base fonts for standalone components and each owning document. Server rendering and hydration use React resources, while fresh client mounts use ordinary document-owned links inserted after existing `yv-sdk-fonts` resources, otherwise before the first host stylesheet.
- CSS embedded via tsup define: chrome uses `__YV_STYLES__`, full utilities use `__YV_COMPONENT_STYLES__`, and reader uses `__YV_READER_STYLES__`.
- Public stylesheet stays `import '@youversion/platform-react-ui/styles.css'` (`dist/styles.css`: layer order, Google Fonts import, utilities, and reader). JS still injects the three component sheets separately and installs document-owned font resources through the font helpers.
- Shadow DOM exception: `ShadowRootHost` installs the embedded component and reader
  styles inside each component shadow root because document styles cannot cross
  that boundary. It prefers a cached constructable stylesheet and renders one
  combined local `<style>` fallback when adoption is unavailable.
- Structural shadow selectors, including `:host` and dynamically-created
  shadow overlay containers, remain in `src/styles/global.css` so they pass
  through the standard component build and embedding path.
- Each component includes `data-yv-sdk` on its styled root. An isolated
  component's styled root is inside its shadow tree; its light-DOM boundary uses
  `data-yv-shadow-host` instead.
- Tailwind CSS classes must be prefixed with `yv:` to prevent class naming collision when someone uses our components in their app. For example, `mt-4` becomes `yv:mt-4`
- Light/dark mode via CSS variables (`[data-yv-sdk]`)
- Motion: animate `transform` and `opacity` where you can, with a `motion-reduce:` fallback. Exception: a content reveal may animate `height` (as `AnimatedHeight` does) if it is short (≤200ms) and turns off under reduced motion; reserve the loaded size first so only the remaining difference animates. Under reduced motion, keep fades and drop zoom, slide, and scale.
- Build sub-steps are order-dependent: `build:css` (including `preserve-host-revert-layer.js`, which keeps `-webkit-appearance` through minification), then `build:js` (which embeds the sheets), then `build:types`. Always rebuild after CSS changes; never skip `build:css`.

## Usage

Component props or states: read the component's Storybook stories. App integration: read `examples/vite-react` at the repo root. Both are type-checked references.

Shadow DOM boundaries or overlays: read
`../../docs/shadow-dom-rollout-policy.md`; validation evidence lives in
`../../docs/shadow-dom-isolation-plan.md`.

## Testing

Unit tests, coverage, or Storybook journeys: read `docs/testing.md` at the repo root for package ownership, hook overrides, and dependency-aware commands.
