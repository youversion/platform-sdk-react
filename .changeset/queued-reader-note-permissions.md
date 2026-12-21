---
"@youversion/platform-core": minor
"@youversion/platform-react-ui": patch
---

Report historical Notes write-access loss separately from read-access loss and identify legacy grants in auth session notifications. When Delete is denied, the Reader now ignores delayed access changes from older legacy sessions and avoids restarting sign-in after temporary write-access loss on the active grant.
