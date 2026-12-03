---
'@youversion/platform-core': patch
---

`ApiClient` no longer sends the placeholder `X-YVP-Installation-Id: web-sdk-default`. When no `installationId` is passed, it now uses `YouVersionPlatformConfiguration.installationId`, so browser apps send their persisted installation ID. Where no ID can be persisted, such as on a server or during server rendering, the header is omitted.
