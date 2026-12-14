---
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Enable opt-in Lyrics playback on `BibleReader.Toolbar` with `audio`. Use `audioBibleSelection` to filter and order narrators. The new `useAudioBibleRecordings` hook resolves playable chapters and timed verse ranges. Set `loadAllRecordings: false` to stop at the first playable recording. Readers can retry failed chapter requests in Lyrics. Nested dialogs keep keyboard focus in the topmost dialog.
