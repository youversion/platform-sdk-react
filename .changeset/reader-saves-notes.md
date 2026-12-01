---
'@youversion/platform-core': minor
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': major
---

Add Save to the Bible Reader's verse actions. The Notes composer keeps the exact
selection, including gaps, and saves a passage with optional text, privacy, and
highlight color. Reader sign-in requests Notes scopes. The reader refreshes
chapter highlights after a successful save.

The Notes composer uses the Save design’s bookmark header, compact privacy
control, and filled note field within the SDK’s standard dialog. Composer swatches
announce localized color names and whether selecting them adds or removes the
highlight color.

The configurable verse actions include the built-in IDs `'highlights'`, `'save'`,
`'copy'`, and `'share'`. Include `'save'` in a custom action order to offer Notes.

The client sends empty `content` for passage-only saves. Production currently
rejects this with HTTP 400; passage-only saving remains blocked until the API
fix is deployed and verified. Text-filled notes are supported.

**Breaking:** `BuiltInVerseAction` now includes `'save'`. Add a Save entry to
exhaustive action maps and handle it in string-versus-custom-action guards.
The three packages release together at the new major version.

- Hooks exports `useCreateNote` and `useUpdateNote`, which take an explicit access
  token for the write. The Reader recovers lost create responses with the same
  request ID and reconciles subsequent edits against the recovered note.
- Core records Notes grants against the verified account and credentials.
  The Reader resumes only its captured authorization and discards drafts after
  sign-out or account replacement. Existing unbound sessions keep ordinary
  highlight reads, but require Notes authorization before creating notes.
