---
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Enable opt-in Lyrics playback on `BibleReader.Toolbar` with `audio`. Use `audioBibleSelection` to filter and order narrators. The new `useAudioBibleRecordings` hook resolves playable chapters and timed verse ranges. Set `loadAllRecordings: false` to stop at the first playable recording. Readers can retry failed chapter requests in Lyrics. Nested dialogs keep keyboard focus in the topmost dialog. Dialogs keep their fades and skip zoom when users prefer reduced motion.

Lyrics reuses the version and passage already displayed by the Reader. Pass `reuseActiveData: true` in the options for `useVersion` or `usePassage` to skip a refresh on mount when another enabled consumer has the same successful, valid result.
