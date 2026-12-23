---
'@youversion/platform-core': patch
---

Keep highlight writes on the access token active when the request starts, even if the session changes during Bible version validation. Notify session subscribers when saved permissions change. Expose `YouVersionPlatformConfiguration.highlightGrantId` so callers can distinguish restored highlight access within the same OAuth session.
