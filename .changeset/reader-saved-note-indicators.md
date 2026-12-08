---
'@youversion/platform-core': minor
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Show saved Notes behind verse numbers and in a drawer with passage, visibility,
localized age, color, and expandable six-line previews. Indicator backgrounds use
25% gray over highlights and 55% blue otherwise, with contrasting verse-number
text and semantic theme tokens. Standalone `BibleTextView` callers can handle
Notes indicators with `onNoteIndicatorPress`.

Existing `getVerseIndicator` marks now fill the verse-number background instead
of appearing as dots below it. Custom backgrounds should contrast with the text.
The `[data-slot="verse-indicator-mark"]` element is now a sibling of the indicator
button; hosts querying it inside the button must query the parent instead.

Add `useChapterNotes` and `UseChapterNotesOptions`. Successful `useCreateNote`
and `useUpdateNote` calls refresh chapter Notes and highlights for the verified
signed-in account, preserving settled data and restarting pending reads. Callers
can remove manual `refetch()` for those account/provider reads; explicit
unverified tokens still need host-owned refresh. Empty page tokens end pagination.
Skip chapter Notes reads when neither built-in markers nor Save/history can
show them, retaining reads for an already-open Notes view.

A Notes collection 403 for the matching request app, host, and current session
removes only the local `read_notes` grant and clears private Notes across providers.
Preserve credentials, other permissions, and newer grants. A collection 401 hides
the failed snapshot and surfaces the error without removing access or automatically
refreshing and retrying. Expose auth-session change subscriptions; scope-only
changes in another tab preserve completed OAuth draft recovery. Normal token
refresh preserves current grants when its response omits scopes.

Keep one swatch per color with existing colors checked. Tapping a checked color
clears it, including mixed selections. Clearing the last color closes the
selection; reselect the verses to apply a different color. Deprecate the unused
`VerseActionPopover.selectedVerses` and `highlightedVerses` props in favor of
`activeHighlights`, and make them optional.

Add `VerseActionPopover.savedNoteCount` with a localized accessible description.
The Save composer retains history, caps editing at three lines, scrolls, and
disables Save until a draft changes. Give color toggles stable localized names
and mixed states, preserving editor focus when clearing a custom color. Include
padding in shared dialog widths so they fit narrow viewports. Use distinct
localized minute/month ages and localized weeks, months, and years for older Notes.

Controlled composer colors use host highlight callbacks and wait for prop updates;
Notes writes omit color in this mode. Preserve untouched inherited colors during
uncertain-create recovery, and omit clears when there was no highlight to remove.
