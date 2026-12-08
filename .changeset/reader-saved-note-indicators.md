---
'@youversion/platform-core': minor
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Show saved notes with rounded indicator backgrounds behind verse numbers, using
25% gray over highlights and 55% blue otherwise to match the native SDKs, and in a drawer
with passage, visibility, localized age, color, and expandable six-line previews. Standalone BibleTextView
callers can handle note indicators with `onNoteIndicatorPress`.
Preserve contrasting verse-number text over dark highlights.
Existing `getVerseIndicator` marks now fill the background behind the verse number
instead of appearing as dots below it. The default background is translucent;
custom backgrounds should contrast with the verse text.
Show older saved-note ages in localized weeks, months, and years.
Expose semantic theme tokens for Notes indicator backgrounds while preserving
the native SDK colors by default.
Use a semantic saved-note text background token in both themes. Keep inherited
custom highlight colors clear-only when the selection has mixed colors.

Add `useChapterNotes`. Successful note writes re-read chapter Notes and highlights
while preserving settled data. Restart initial reads after writes so a pre-save
request cannot replace the refreshed list. Treat empty Notes page tokens as the
end of pagination. Remove private Notes snapshots when read access is lost or a
read is denied. Keep the delete hook in internal test infrastructure until the
Reader edit/delete feature defines its supported API.

Keep one swatch per color and check existing selection colors in place. Make the
unused `VerseActionPopover` props `selectedVerses` and `highlightedVerses` optional
and deprecated; use `activeHighlights` for checked colors. The Save
composer retains history while editing, caps the editor at three lines, supports
modal scrolling, and disables Save until a draft changes. Keep shared dialogs within
narrow viewports by including padding in their declared width.

Expose auth-session change subscriptions. Keep Note indicator routing current
when write access changes, and omit color clears when there was no inherited
highlight to remove.

Expose `VerseActionPopover.savedNoteCount` for the Save badge and an associated
accessible description. Give composer color toggles stable localized names and
a mixed state for inherited colors. Return focus to the note editor after
clearing a custom highlight color.

Successful `useCreateNote` and `useUpdateNote` calls now automatically refresh
matching chapter Notes and highlights for the verified signed-in account.
Callers no longer need their own `refetch()` after those writes and should remove
duplicate refresh calls.

Clear saved Notes across providers when the Notes collection denies read access.
Preserve other permissions, and do not let an older request's denial revoke a
session that changed while the request was running.
