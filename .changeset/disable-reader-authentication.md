---
'@youversion/platform-react-ui': minor
'@youversion/platform-react-hooks': minor
---

Add `authenticationEnabled={false}` to `BibleReader.Root` to hide the Reader account menu and prevent sign-in and permission prompts. Existing grants still allow highlights and Notes, and host-controlled highlights remain available.

Sign-in actions accept an optional abort signal to prevent navigation. For highlight permissions, pass `getDataExchangeSignal` to `useHighlightAuthActions`. The existing `startDataExchangeForHighlights()` callback takes no arguments.
