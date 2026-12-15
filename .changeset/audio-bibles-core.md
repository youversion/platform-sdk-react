---
'@youversion/platform-core': minor
'@youversion/platform-react-ui': minor
---

Add `AudioBiblesClient` for the Audio Bibles API (`/v1/audio-bibles`). It lists the recordings an app can play, page by page with optional `bible_id`, `language_ranges` and `stable_ids` filters. Save a recording's `stable_id` to find it again and use its current `id` to read metadata, index, books, chapters, and playable audio with HLS and MP3 sources and optional verse timings. It works signed out; a signed-in user's token is sent for request telemetry only. An empty catalog returns an empty page, and an unavailable chapter returns `null`.
