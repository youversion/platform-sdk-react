---
'@youversion/platform-core': minor
---

Add a beta entry point, `@youversion/platform-core/beta`, with `AudioBiblesClient` for the beta Audio Bibles API (`/v1-beta/audio-bibles`). It lists the recordings an app can play, page by page with an optional `bible_id` filter, and reads a recording's metadata, index, books, chapters, and playable chapter with its HLS and MP3 sources and optional verse timings. It works signed out; a signed-in user's token is sent for request telemetry only. An empty catalog returns an empty page, and an unavailable chapter returns `null`. Exports from `/beta` follow beta API routes and can change in a minor release.
