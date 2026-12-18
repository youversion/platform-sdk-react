---
'@youversion/platform-react-hooks': patch
---

Bible search submits the latest edit when React batches updates, starts over when provider settings change, and waits for fresh results when a search repeats so a cached page cannot hide an error or interrupt a retry.
