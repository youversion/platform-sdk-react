---
'@youversion/platform-react-hooks': minor
'@youversion/platform-react-ui': minor
---

Set `reuseActiveData: true` in the options for `useVersion` or `usePassage` to skip a request on mount when another enabled hook has a successful result for the same query. Invalidated results still refresh.
