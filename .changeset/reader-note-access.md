---
"@youversion/platform-core": patch
"@youversion/platform-react-ui": patch
---

Expose the current OAuth grant ID through `YouVersionPlatformConfiguration.oauthGrantId`. Dismiss stale saved-note confirmations when read access is lost. Ignore delayed Delete denials from an earlier permission grant so they cannot restart sign-in or offer a stale retry. If the token refreshes during Delete, show the failure and let the reader retry.
