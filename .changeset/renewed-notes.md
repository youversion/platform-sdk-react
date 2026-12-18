---
'@youversion/platform-core': patch
'@youversion/platform-react-hooks': patch
---

Treat unreadable expiration dates as expired during sign-in refresh and audio requests. Chapter Notes use the same account's current read grant for each page so renewal can finish without restarting the chapter.
