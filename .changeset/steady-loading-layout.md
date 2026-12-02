---
'@youversion/platform-core': patch
'@youversion/platform-react-ui': patch
---

Reduce layout shift while SDK components load. `BibleCard` and `VerseOfTheDay` reserve the height of a typical verse while the passage loads, `BibleCard`'s version button and the Reader's book title keep their loaded size, and Inter and Untitled Serif now have metric-matched local fallbacks so text does not move when the web fonts arrive.
