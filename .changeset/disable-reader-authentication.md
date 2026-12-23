---
'@youversion/platform-react-ui': minor
---

Add `authenticationEnabled={false}` to `BibleReader.Root` to hide the Reader account menu and prevent sign-in and permission prompts. The setting is fixed at mount. Existing grants still allow highlights and Notes, and host-controlled highlights remain available.

Prevent late highlight responses from clearing a newer OAuth grant or another user's permission. Switching accounts no longer sends the previous user's queued highlights or drops the new user's first queued write.

Readers with authentication disabled now update together when highlight access changes. If only part of a highlight batch succeeds, discarding queued edits preserves the saved changes. Readers with default authentication can remove highlights using a host-provided profile and access token without a stored profile.
