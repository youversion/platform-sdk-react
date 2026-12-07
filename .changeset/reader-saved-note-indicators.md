---
'@youversion/platform-core': patch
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

Add `useChapterNotes` and `useDeleteNote`. Successful note writes refresh
highlights while preserving settled data. Creates update matching chapter Notes
directly; later complete reads replace that snapshot. Updates and deletes re-read Notes.
Restart background reads interrupted by a create so prior edits, deletions, and
access recovery are not lost. Treat empty Notes page tokens as the end of pagination.
Clear private notes when read access is lost.

Keep one swatch per color and check existing selection colors in place. Make the
unused `VerseActionPopover` props `selectedVerses` and `highlightedVerses` optional
and deprecated; use `activeHighlights` for checked colors. The Save
composer retains history while editing, caps the editor at three lines, supports
modal scrolling, and disables Save until a draft changes. Keep shared dialogs within
narrow viewports by including padding in their declared width.

Expose auth-session change subscriptions and identify Notes collection access
denials separately from Bible preflight failures.

Expose `VerseActionPopover.savedNoteCount` for the Save badge and an associated
accessible description. Give composer color toggles stable localized names and
a mixed state for inherited colors. Return focus to the note editor after
clearing a custom highlight color.
