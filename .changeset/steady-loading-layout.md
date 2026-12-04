---
'@youversion/platform-core': patch
'@youversion/platform-react-ui': patch
---

Reduce layout shift while SDK components load. `BibleCard` and `VerseOfTheDay` reserve the height of a typical verse (and Verse of the Day its copyright line) while the passage loads, `BibleCard`'s version button and the Reader's book title keep their loaded size, and Inter and Untitled Serif now have metric-matched local fallbacks so text does not move when the web fonts arrive.

`BibleCard` and `VerseOfTheDay` also hold up with long references, abbreviations, and copyright text: nothing leaves the card at narrow widths or 200% zoom, and right-to-left references keep the version abbreviation after the reference. Scripture in cards can be long-pressed to select and copy, buttons respond to touch without the double-tap delay and press down on touch, and button and popover motion uses exact properties, a strong ease-out, and honors reduced motion.
