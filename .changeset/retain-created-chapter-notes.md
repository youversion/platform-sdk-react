---
'@youversion/platform-react-hooks': patch
'@youversion/platform-react-ui': patch
---

Keep newly saved notes visible in the Reader's badge and saved history even when
the post-save chapter read returns an older list or fails. Publish the confirmed
create response into matching chapter caches and retain it until the collection
includes that note. Retire pending creates on deletion or lost read access without
adding polling, timers, or extra requests.
