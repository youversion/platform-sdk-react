---
'@youversion/platform-core': minor
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Add Save to the Bible Reader's verse actions. The Notes composer keeps the exact
selection, including gaps, and saves a passage with optional text, privacy, and
highlight color. Reader sign-in requests Notes scopes. The reader refreshes
chapter highlights after a successful save.

The Notes composer uses the Save design’s bookmark header, compact privacy
control, and filled note field within the SDK’s standard dialog. Composer swatches
announce localized color names and whether selecting them adds or removes the
highlight color.

Save is included in the default verse actions. Custom `verseActionItems` lists
keep their existing actions and order; opt in with `includeSave` to append Save.
The published action-item types are unchanged. Signed-in readers missing Notes
permission start OAuth directly. Notes titles repeat the full reference for each
selected range, matching Swift and Kotlin.

The client sends empty `content` for passage-only saves. Production currently
rejects this with HTTP 400; passage-only saving remains blocked until the API
fix is deployed and verified. Text-filled notes are supported.

- Hooks exports `useCreateNote` and `useUpdateNote`, which take an explicit access
  token for the write. The Reader recovers lost create responses with the same
  request ID and reconciles subsequent edits against the recovered note.
- Core records Notes grants against the verified account and credentials.
  The Reader resumes only its captured authorization and discards drafts after
  sign-out or account replacement. Existing unbound sessions keep ordinary
  highlight reads, but require Notes authorization before creating notes.
