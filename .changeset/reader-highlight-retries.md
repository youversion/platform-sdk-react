---
'@youversion/platform-react-ui': patch
---

Keep highlight writes and permission prompts separate across account changes. Preserve pending highlights in different passages and retry only denied verses that still match the reader’s selection. When highlights are re-enabled for the same account, wait for the current batch to finish before sending queued changes in order. Audio now resumes at the requested verse when paused before metadata loads.
