---
'@youversion/platform-react-ui': minor
'@youversion/platform-react-hooks': minor
---

Edit or delete saved notes from the Bible Reader. Updates preserve the saved passage
and send only changed fields in ordinary saves. After an uncertain PATCH, a retry
can send a reverted field to reconcile its value on the server. Confirm before
replacing a draft, discarding changes, or deleting a saved note.

Clear the initiating verse selection when signing out while editing a saved note
that covers a wider passage.

Export `useDeleteNote` from the supported hooks entry. Successful deletions refresh
matching chapter Notes and highlights. With the matching stored write token and
provider cache, it can resolve after a transport failure, 5xx, or retry returning 404 if an exact-note
read confirms the note is gone. The extra read can take another request timeout.
