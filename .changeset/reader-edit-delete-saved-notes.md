---
'@youversion/platform-react-ui': minor
'@youversion/platform-react-hooks': patch
---

Edit or delete saved notes from the Bible Reader. Updates preserve the saved passage
and send only changed fields in ordinary saves. After an uncertain PATCH, a retry
can send a reverted field to reconcile its value on the server. Confirm before
replacing a draft, discarding changes, or deleting a saved note.

With the matching SDK-managed write token and provider cache, `useDeleteNote`
can resolve after a transport failure or 5xx if an exact-note read confirms the
note is gone. The extra read can take another request timeout.
