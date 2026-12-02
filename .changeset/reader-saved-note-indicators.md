---
'@youversion/platform-core': patch
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Show saved Notes on their attached verses in BibleReader. The Notes drawer
shows matching passages, text, visibility icons, compact localized ages, and note colors.
Saved cards follow the Reader design’s typography, spacing, surfaces, and corner
radii. Compact ages retain full relative-time labels for screen readers. Saved-note
headings use the shared passage-specific localization key, so a passage is no
longer inserted into a date sentence.
New Notes drafts inherit a highlight color when every selected verse shares it.
The matching swatch starts checked without marking the draft as edited; recovered
drafts retain their own color choices.
Standalone BibleTextView supports Notes indicators through
`onNoteIndicatorPress`, which receives the verse and its matching notes.

The hooks package adds `useChapterNotes` and `useDeleteNote`. Successful Notes
writes with the signed-in account's captured token refresh active Notes and
highlights in the same provider, including when language or Bible version filters
change while a write is pending, preserving settled data during refresh.

`NotesClient.isListAccessDenied` identifies 401 and 403 responses from the
Notes collection so a Bible version refusal only clears Notes for its own query.
`YouVersionPlatformConfiguration.subscribeToAuthSessionChanges` lets consumers
re-read the verified session after SDK credential or profile writes and auth
storage changes from other documents. Chapter Notes revalidate on credential
rotation and clear cached Notes when read access is lost, including while the
Reader is unmounted. A Notes collection denial clears cached Notes across locale
and Bible-filter partitions for the same account, request identity, and sign-in
session. Sibling requests settle before clearing so late results cannot restore
denied Notes; Bible preflight failures remain limited to their own query.
Clearing also cancels an already-running replacement read for the same chapter.
Denials from revoked reads cannot clear a later restored authorization, even
when it reuses the same token. Equivalent HTTPS server addresses share denial
cleanup while distinct servers remain isolated.
