---
'@youversion/platform-core': patch
---

Renamed the optional final parameter from `lat` to `accessToken` on `NotesClient`, `HighlightsClient`, and `DataExchangeClient.updateToken`. This change is source-compatible. Existing positional calls work unchanged, and omitting the token still uses the token the SDK stored during browser sign-in.
