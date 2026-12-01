---
'@youversion/platform-core': patch
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Show saved Notes on their attached verses in BibleReader. The Notes drawer
shows matching passages, text, compact visibility badges, relative ages, and note colors.
Standalone BibleTextView supports Notes indicators through
`onNoteIndicatorPress`, which receives the verse and its matching notes.

The hooks package adds `useChapterNotes` and `useDeleteNote`. Successful Notes
writes with the signed-in account's captured token refresh active Notes and
highlights in the same provider, preserving settled data during refresh.

`NotesClient.isListAccessDenied` identifies 401 and 403 responses from the
Notes collection so a Bible version refusal only clears Notes for its own query.
`YouVersionPlatformConfiguration.subscribeToAuthSessionChanges` lets consumers
re-read the verified session after SDK credential or profile writes and auth
storage changes from other documents. Chapter Notes revalidate on credential
rotation and clear cached Notes when read access is lost, including while the
Reader is unmounted.
