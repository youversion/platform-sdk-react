![License](https://img.shields.io/badge/license-Apache%202.0-blue)

# @youversion/platform-react-ui

Pre-built React components for Bible applications with styling included.

## When to use this package

Use `@youversion/platform-react-ui` when you need:

- ✅ Production-ready Bible components for your React app
- ✅ Pre-styled components with light/dark mode
- ✅ Minimal setup: wrap your app with providers and use the components
- ✅ Consistent, accessible UI out of the box
  Get your App Key at [platform.youversion.com](https://platform.youversion.com/)

**Use other packages instead if you:**

- ❌ Need low-level API access → Use [@youversion/platform-core](../core/README.md)
- ❌ Need data hooks but no SDK components → Use [@youversion/platform-react-hooks](../hooks/README.md)

## Install

```bash
pnpm add @youversion/platform-react-ui
```

Get your App Key at [platform.youversion.com](https://platform.youversion.com/)

## Usage

Wrap your app with the provider and use components:

```tsx
import { YouVersionProvider, BibleTextView } from '@youversion/platform-react-ui';

function App() {
  return (
    <YouVersionProvider appKey={'YOUR_APP_KEY'}>
      <BibleTextView reference="JHN.1.1-4" versionId={3034} />
    </YouVersionProvider>
  );
}
```

Optional `locale` sets bundled UI copy (Verse of the Day heading, buttons, etc.) and `Accept-Language` instead of following the browser language. Regional tags like `es-MX` resolve to a bundled locale. This is app language, not Bible translation language — seed the version picker with `defaultLanguageId` on `BibleReader.Root`.

```tsx
<YouVersionProvider appKey="YOUR_APP_KEY" locale="es">
  <VerseOfTheDay />
</YouVersionProvider>
```

### Disable sign-in in the Bible Reader

For an anonymous-first or child-directed experience, set
`authenticationEnabled={false}` on `BibleReader.Root`. The Reader hides its
account menu, sign-in prompts, and permission prompts. Users can still read,
navigate, copy, and share verses. The setting defaults to `true` and is read
once when the Reader mounts. To change the policy, remount `BibleReader.Root`
with a different `key`. An authorization flow started by the previous Reader
can still complete after remounting. A Reader with authentication disabled
does not restore a pending note or replay a pending highlight. It never calls
`onSignInPress` or `onSignOutPress`.

```tsx
<BibleReader.Root authenticationEnabled={false} defaultVersionId={3034}>
  <BibleReader.Toolbar />
  <BibleReader.Content />
</BibleReader.Root>
```

With authentication disabled, the Reader hides server highlights and their
verse-action colors unless the signed-in user has a saved `highlights` grant.
It hides Save without `write_notes`. If access is lost during a note or
highlight write, the Reader does not prompt or redirect.

If a highlight write returns 401 or 403, the Reader rolls back the failed
change and discards writes queued under that permission without fetching
highlights again. A 401
keeps the grant and existing highlights visible. The host may need to refresh
the session before the user tries again. A 403 clears the matching grant and
hides server highlights in all mounted Readers with authentication disabled
for that account. Those Readers show highlights again when the host saves a
restored grant. No remount is needed. A denial still takes effect if the
Reader that started the write has closed. A delayed denial from before
restoration leaves the restored grant and new taps intact. Successful changes in a partially
failed batch are preserved. A Bible version restriction or failed metadata
lookup leaves highlight access intact.

Only a Reader using SDK-managed highlights processes a hosted highlight
consent return. It records valid consent after mount. With authentication
disabled, it skips replay and discards unclaimed signed-out taps. Signed-in
taps expire after ten minutes and can resume only for the same account in
a Reader with authentication enabled.

If your app manages sign-in, passing `userInfo` to `YouVersionAuthProvider`
alone does not populate the permission cache. Before mounting the Reader,
configure the user's access token and call
`YouVersionPlatformConfiguration.saveUserInfo(userInfo)`. If it returns
`true`, call `YouVersionPlatformConfiguration.saveGrantedPermissions(permissions)`
with only the permissions confirmed by the server for that user. Alternatively,
pass `highlights` directly to `BibleReader.Root` to manage highlights yourself.

When switching accounts, update the credentials and call
`YouVersionPlatformConfiguration.saveUserInfo` with the matching profile
before exposing the new account to the Reader. If the stored profile or
OAuth session conflicts with the active account, the Reader skips the write,
restores the previous color and logs a diagnostic. Hosts that override
`useHighlights` and manage credentials externally can omit the stored profile
and token. A conflicting stored account still blocks the write.

The setting applies to this Reader instance. Any parent sign-in offered
elsewhere in the host app can still establish a session. With controlled
`highlights`, the Reader renders the data the host supplies and still emits
`onHighlightApply` and `onHighlightRemove`. Keep any sign-in in host-owned
actions outside the child-facing flow.

### Customize verse actions and indicators

Pass `verseActionItems` to `BibleReader.Root` to choose the order of
`'highlights'`, `'copy'`, `'share'`, and custom actions. The default
order is highlights, Save, copy, then share. Each custom item supplies an `id`, a localized
`label`, a decorative `icon`, and an `onSelect` callback. Its callback receives
the current `BibleReaderVerseSelection` before the reader clears the selection.
`passageIds` lists each selected verse separately, including when the selection
has gaps.

Save opens the Notes composer for the selected verses. A reader with built-in
sign-in requests `read_notes` and `write_notes` alongside its existing OAuth
scopes. The composer requires a YouVersion session with `write_notes`. Start
with `includeAuth` and an `authRedirectUrl` that returns to the page containing
the reader in the same position. The SDK resumes the captured selection in
the reader that initiated sign-in, even when its passage changes.

The reader supports private or public notes and an optional highlight color.
Passage-only saves send empty note text, but the production API currently rejects
that request with HTTP 400. This flow remains blocked until the API fix is
deployed and verified; adding note text allows a save.

Save is available in the default action list. Supplying `verseActionItems` keeps
that custom list exactly as configured, without adding Save. Set `includeSave`
on `BibleReader.Root` to append Save to a custom list (including an empty list)
when Notes are available. Existing action types, exhaustive maps, and string-action
guards remain compatible. Signed-in readers missing `write_notes` start OAuth
directly; signed-out readers first see the sign-in introduction.

For a signed-in account with `read_notes`, BibleReader marks verses with saved
notes. Activate a marker to open the matching saved notes in the Notes drawer.
Readers who also have `write_notes` can add a note from the same drawer, even
when a custom or empty `verseActionItems` list hides Save. With Save hidden,
readers without `write_notes` can only view their saved notes.
Setting `verseActions="none"` disables built-in Notes markers.
`BibleTextView` can opt into the same markers with `onNoteIndicatorPress`. The
callback receives the tapped verse reference and all notes attached to it.

Both `BibleReader.Root` and `BibleTextView` accept `getVerseIndicator`. Return a
`VerseIndicator` with a localized `label` and optional `style` to mark a verse
number, or return `undefined` to leave it unchanged. Use
`onVerseIndicatorPress` to handle activation by pointer or keyboard. Both hooks
receive a `BibleReaderReference` with the Bible version ID and verse passage ID.
Without the press callback, the indicator is decorative.
Supplying `getVerseIndicator` takes precedence over the built-in Notes marks.
In BibleReader, this replaces the markers while Notes loading continues to supply
the composer's previously saved Notes list.

### Limit which Bible versions the SDK uses

By default the version picker offers Bible versions in every available language. Limit that with `permittedLanguageTags`, `permittedVersionIds`, and `excludedVersionIds` on `YouVersionProvider`. A version must satisfy every list that is set. Exclusion wins if an id is in both permit and exclude lists. Unset means no restriction; an empty permit list permits nothing.

```tsx
<YouVersionProvider
  appKey="YOUR_APP_KEY"
  permittedLanguageTags={['en']}
  permittedVersionIds={[111, 3034]}
  excludedVersionIds={[4212]}
>
  <BibleCard reference="JHN.3.16" versionId={3034} showVersionPicker />
</YouVersionProvider>
```

Language tags are BCP 47 (`en`, `es`, `zh-Hans`). Version ids are YouVersion Bible version ids. An unusable id is refused everywhere — lists, picker, and `versionId` on reader/card/text/VOTD — and surfaces the existing forbidden error. Core-only hosts can set the same lists on `YouVersionPlatformConfiguration`.

### Data hooks

Import `usePassage`, `useVersion`, `useVersions`, `useVideos`, and `YouVersionProvider` from this package using the same module format (ES modules or CommonJS). Call the hooks under the same provider as your UI components. You do not need to install the hooks package directly.

If you also install `@youversion/platform-react-hooks` directly, pin it to the exact UI package version and avoid duplicate installations. Separate copies or module formats can create separate React contexts and cause a "context not found" error.

```tsx
import { useVersions } from '@youversion/platform-react-ui';

function VersionList() {
  const { versions, loading, error } = useVersions('en');
  if (loading) return <p>Loading Bible versions…</p>;
  if (error) return <p>Bible versions are unavailable.</p>;

  return (
    <ul>
      {versions?.data.map((version) => (
        <li key={version.id}>{version.title}</li>
      ))}
    </ul>
  );
}
```

## Styling

All CSS is installed automatically when you wrap your app with
`YouVersionProvider` — no extra imports or build steps are needed. The provider
owns the document-level base styles and font registration. Light-DOM components
add their own styles to the document as React 19
[`<style precedence>`](https://react.dev/reference/react-dom/components/style)
resources, while automatically isolated components install the
component and Bible reader CSS inside their own shadow roots.

The YPE-5356 component boundary renders automatically inside client-created open
shadow roots. This includes `YouVersionAuthButton`, the chapter and version picker
roots, `BibleReader.Root`, and standalone `BibleThemeSettingsContent`,
`BibleTextView`, `FootnoteContent`, `VerseOfTheDay`, `BibleCard`, `ProfileAvatar`,
and `Separator`. Compound members and SDK-owned composed children reuse their
owning root instead of creating accidental nested roots.

`Textarea`, standalone `VerseActionPopover`, `YouVersionProvider`, and
`BaseYouVersionProvider` do not create automatic roots. `Textarea` must retain
native outer-form and external-label behavior; standalone `VerseActionPopover`
must retain its owning-DOM anchor; and the providers own document context, styles,
and fonts rather than a visual component boundary. See the
[rollout policy](https://github.com/youversion/platform-sdk-react/blob/main/docs/shadow-dom-rollout-policy.md)
and
[consumer compatibility contract](https://github.com/youversion/platform-sdk-react/blob/main/docs/shadow-dom-consumer-compatibility.md)
for the complete boundary and evidence.

### Shadow DOM migration guidance

Automatic isolation is a breaking rendered-DOM change even when component props
are unchanged:

- **Client rendering and refs:** Server output is a childless light-DOM host whose
  inline `display` declares the boundary's intended layout. Content and forwarded
  element refs become available after the passive-effect client mount, so there
  can be visible pop-in or nearby layout movement and no component content without
  JavaScript.
- **DOM access and automation:** Document queries do not cross the boundary. Wait
  for the host's open `shadowRoot`, then query within it, or prefer public refs,
  callbacks, and role-based locators. Playwright CSS locators pierce open roots by
  default; XPath does not. Internal markup is not a stable public API. Arbitrary
  `BibleReader.Root` children and consumer-supplied picker triggers move into the
  owning root, so document queries no longer find them there.
- **Events:** Native composed events observed outside the root are retargeted to
  the host. React callbacks passed to a component retain their documented target
  semantics. Light-DOM ancestor React handlers receive one delivery for the
  validated bubbling `click`, `keydown`, `keyup`, `pointerdown`, `pointerup`,
  `mousedown`, `mouseup`, `dblclick`, `contextmenu`, `focus`, `blur`, and native
  `input` paths. The host corrects duplicate React `onInput` delivery; React
  `onChange` was already delivered once because the outer event is retargeted to
  the non-form host. Capture handlers and unlisted composed bubbling families can
  still receive duplicate delivery. YPE-6210 covers `onClickCapture`; focused
  Chromium probes observed duplicate move, wheel, keypress, drag-start, and copy
  delivery. This list is representative, not exhaustive.
- **Forms and accessibility relationships:** Native outer forms, external
  `<label for>`, and cross-tree `aria-labelledby` or `aria-describedby` references
  do not cross a shadow boundary. Keep related nodes in one tree or use an
  explicit component prop or callback.
- **Styling and layout:** Consumer global CSS and document-level token overrides
  cannot style shadow internals. Use supported component props and theme inputs.
  Fonts remain document-owned, `rem` units still follow the owning document root,
  and `direction` is intentionally inherited. Ancestor geometry can size, clip,
  or transform the light-DOM host, but the internal reset can restore
  `visibility` and `pointer-events`. To hide an isolated component, apply
  `display: none` to a consumer-owned light-DOM wrapper or do not render the
  component. To disable one, use a supported component API instead of ancestor
  `pointer-events`. For a same-origin iframe, render `YouVersionProvider` in the
  iframe document—either from a React root whose container is inside the iframe
  or inside the subtree portaled into the iframe—so React installs its document
  styles and font resources there. Portaling components from a provider that
  remains outside the iframe does not move that provider's resources into the
  iframe. Fonts loaded only in the parent document are unavailable in the iframe.
- **Standalone `BibleThemeSettingsContent`:** Its server host declares
  `display: flex`; the client reset adds `flex-direction: column` and
  `min-block-size: 0` so the host can shrink inside a constrained block-size
  track. Its controls are inside the open shadow root, so global CSS does not
  reach them. Pass `theme`, `fontSize`, `fontFamily`, `lineSpacing`,
  `onFontSelected`, `onFontIncreased`, `onFontDecreased`, and
  `onChangeLineSpacing` through the component API. For Expo DOM, build the four
  callbacks on the native side that owns font state—you can use the exported
  `createBibleThemeSettingsContentHandlers` helper—and pass them as top-level
  props rather than nesting them in a `BibleThemeSettingsSnapshot`. Interface
  direction comes from `YouVersionProvider`'s `direction` or resolved locale.
- **Overlays:** Popovers and dialogs stay in their owning root and use the native
  top layer where needed. Opening a peer popover dismisses the current peer;
  simultaneous peer popovers are not supported. The native Popover API is
  required for isolated floating content; there is no clipped inline fallback,
  and opening an overlay throws when the API is unavailable. Without a consumer
  error boundary, that error can unmount the affected React root. Do not combine
  an automatically isolated `BibleTextView` with a consumer-rendered
  `VerseActionPopover`: the verses and popover would be in different DOM trees,
  so their anchor relationship is unsupported. Use `BibleReader` for the
  supported verse-selection and verse-action flow. In any other standalone
  `VerseActionPopover` integration, the popover and its anchor must remain in the
  same DOM tree.

Validated with:

- The 43-story focused Storybook matrix recorded for the 3.0 release candidate
  in Chromium, Firefox, and Playwright WebKit. This is historical
  release-candidate evidence, not a live suite count. Playwright WebKit is not
  actual Safari.
- The targeted actual-Safari gate on Safari 26.6.2. The latest run and its exact
  story count are recorded in the
  [release-candidate evidence](https://github.com/youversion/platform-sdk-react/blob/main/docs/shadow-dom-isolation-plan.md#ype-6214-final-release-candidate-safari-validation).
- Safari 26.6.2 on macOS 26.6.2 with VoiceOver 10 across the seven required
  sign-in, picker, reader, verse-action, theme-settings, and nested-overlay
  journeys. This is the only completed real assistive-technology combination.

Chrome or Edge with NVDA on Windows was not run because no test environment was
available. JAWS, mobile screen readers, other browser and assistive-technology
combinations, and WCAG conformance remain unvalidated. The automated browser
matrix and DOM relationship assertions do not establish screen-reader support.

**Non-React or manual CSS import:**

```tsx
import '@youversion/platform-react-ui/styles.css';
```

All component classes are prefixed with `yv:` to avoid collisions with your app's styles. For light-DOM components, override design tokens with CSS variables on `[data-yv-sdk]` (see [Custom CSS variables](#custom-css-variables)). Document selectors cannot reach automatically isolated component internals.

### Content Security Policy

The SDK emits inline `<style>` elements and inline style attributes for component
CSS and runtime layout, including the declarative `display` on automatic shadow
hosts. The simplest supported policy permits inline style elements and attributes
in addition to allowlisting the font origins. For CSP Level 3, merge equivalent
directives into your application's policy:

```
style-src-elem 'unsafe-inline' https://fonts.googleapis.com https://api.youversion.com;
style-src-attr 'unsafe-inline';
font-src https://fonts.gstatic.com https://cdn.youversion.com;
```

The SDK does not currently expose a CSP nonce. Applications that prohibit
`'unsafe-inline'` must maintain matching hashes for embedded style elements and
server-rendered style attributes (using `'unsafe-hashes'` for attributes);
nonce-only policies are not currently supported.

- `fonts.googleapis.com` / `fonts.gstatic.com` — Inter and Source Serif 4 (base typography), loaded from Google Fonts
- `api.youversion.com` — the Fonts API stylesheet (`/v1/fonts/1/stylesheet`), which `YouVersionProvider` requests with your app key
- `cdn.youversion.com` — the Untitled Serif woff2 files that stylesheet points at

Untitled Serif is YouVersion's brand serif and the SDK's default serif face. There is no prop to turn it off. If the Fonts API or CDN is blocked, serif text falls back to Source Serif 4 when Google Fonts is available; if Google Fonts is also blocked, it falls back to the browser's generic serif face. The stack is `'Untitled Serif', 'Source Serif 4', serif`. If you load Untitled Serif yourself, your copy is used; the stack names it first regardless of who fetched it.

## Theming

Set the theme via the `YouVersionProvider`'s `theme` prop. Defaults to `'light'`.

```tsx
import { YouVersionProvider, BibleTextView } from '@youversion/platform-react-ui';

function App() {
  return (
    <YouVersionProvider appKey="YOUR_APP_KEY" theme="dark">
      <BibleTextView reference="JHN.1.1-4" versionId={3034} />
    </YouVersionProvider>
  );
}
```

### Theme options

| Value      | Behavior                                                    |
| ---------- | ----------------------------------------------------------- |
| `'light'`  | Light mode (default)                                        |
| `'dark'`   | Dark mode                                                   |
| `'system'` | Follows the user's OS preference via `prefers-color-scheme` |

### Following OS theme

Pass `theme="system"` to automatically match the user's OS setting:

```tsx
<YouVersionProvider appKey="YOUR_APP_KEY" theme="system">
  {/* Components switch between light/dark based on OS preference */}
</YouVersionProvider>
```

### Toggling theme manually

```tsx
import { useState } from 'react';
import { YouVersionProvider, BibleTextView } from '@youversion/platform-react-ui';

function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  return (
    <YouVersionProvider appKey="YOUR_APP_KEY" theme={theme}>
      <button onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>Toggle theme</button>
      <BibleTextView reference="JHN.1.1-4" versionId={3034} />
    </YouVersionProvider>
  );
}
```

### Per-component overrides

Individual components accept a `background` prop to override the provider theme locally:

```tsx
<YouVersionProvider appKey="YOUR_APP_KEY" theme="light">
  {/* This component uses dark styling despite the provider being light */}
  <BibleReader.Root background="dark" versionId={3034}>
    <BibleReader.Content />
  </BibleReader.Root>
</YouVersionProvider>
```

### Custom CSS variables

These document-level overrides apply to light-DOM components, not to automatically isolated component internals. The package does not expose a public shadow-root token override API.

```css
[data-yv-sdk] {
  --yv-primary: #your-primary-color;
  --yv-background: #your-background-color;
  --yv-reader-font-size: 18px;
}
```

Notes indicator fills use `--yv-notes-indicator-background` (default: 55% blue)
and `--yv-notes-indicator-highlighted-background` (default: 25% gray over a highlight).
Saved-note text surfaces use `--yv-notes-text-background` (default: light gray in
light mode, the muted surface in dark mode).
Override these on `[data-yv-sdk]` alongside the other light-DOM theme tokens.

## Documentation and API Reference

- [developers.youversion.com/sdks/react](https://developers.youversion.com/sdks/react)

## License

This SDK is licensed under [Apache 2.0](./LICENSE).

Licensing information for the Bible versions is available
at the [YouVersion Platform](https://platform.youversion.com/) site.
