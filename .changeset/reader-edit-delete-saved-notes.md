---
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

Export `useDeleteNote` from the supported hooks entry. Successful deletions refresh
matching chapter Notes and highlights. With the matching stored write token and
provider cache, a DELETE error without an HTTP status, or a 5xx or 404 response,
triggers an exact-note read using the same token. The read requires `read_notes`.
If it returns 404, the deletion resolves and refreshes the cache, including when
the first DELETE returns 404. The extra read can take another request timeout.
