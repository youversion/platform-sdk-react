---
'@youversion/platform-core': patch
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Show saved notes with indicators centered beneath verse numbers and in a drawer
with passage, visibility, localized age, color, and expandable six-line previews. Standalone BibleTextView
callers can handle note indicators with `onNoteIndicatorPress`.

Add `useChapterNotes` and `useDeleteNote`. Successful note writes refresh
highlights while preserving settled data. Creates update matching chapter Notes
directly; later complete reads replace that snapshot. Updates and deletes re-read Notes. Clear private notes when read access is lost.

Keep one swatch per color and check existing selection colors in place. The Save
composer retains history while editing, caps the editor at three lines, supports
modal scrolling, and disables Save until a draft changes.

Expose auth-session change subscriptions and identify Notes collection access
denials separately from Bible preflight failures.
