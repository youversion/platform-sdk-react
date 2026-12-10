---
'@youversion/platform-core': patch
'@youversion/platform-react-ui': minor
'@youversion/platform-react-hooks': minor
---

Edit or delete saved notes from the Bible Reader. Updates preserve the saved passage
and send only changed fields in ordinary saves. After an uncertain PATCH, a retry
can send a reverted field to reconcile its value on the server. The existing
discard confirmation also applies when editing a saved note. Confirm before
replacing a draft or deleting a saved note.

Removing a note color sends an explicit clear when the Reader manages highlights.
Readers with host-controlled highlights continue to emit highlight intents.

Clear the initiating verse selection when signing out while editing a saved note
that covers a wider passage.

With built-in sign-in, readers with `read_notes` can use Edit and Delete to
request `write_notes` before saving or deleting a note.

Export `useDeleteNote` from the supported hooks entry. Successful deletions refresh
matching chapter Notes and highlights. With the matching stored write token and
provider cache, a DELETE 404 also resolves and refreshes because the note is
already absent for the account. Transport and server failures stay retryable.
With the same account scope, `useUpdateNote` refreshes notes and highlights
when the PATCH returns `404` and still rejects the update.

If replaying a note create returns 404 after the note was deleted, keep the draft
and use a fresh request ID on the next Save. Core's HTTP status helper can filter
by uppercase request method so a failed lookup cannot reset a pending create.
