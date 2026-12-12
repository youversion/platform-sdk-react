---
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Add opt-in BibleCard Audio Bible playback for verses and verse ranges, including
a progress ring and host callbacks. Apps can filter or reorder the recordings
considered for each passage and customize the control colors.

The React hooks package also exposes `useAudioBibleClip` for resolving a playable
clip from the configured Audio Bible catalog. The hook respects the host's Bible
version filter.
