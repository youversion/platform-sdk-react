---
"@youversion/platform-core": minor
"@youversion/platform-react-ui": patch
---

Report Notes read and write permission losses separately and flag legacy sessions without grant IDs. When the current grant has an ID, delayed losses from earlier legacy sessions no longer suppress sign-in. If write access returns on the same grant, a denied Delete shows an error and lets the reader retry without restarting sign-in.
