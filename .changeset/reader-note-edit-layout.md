---
"@youversion/platform-react-ui": minor
---

Show the selected saved Reader note in a dedicated Edit view with Delete and Save in the footer. Back restores the composer or shows the saved-notes list in the same dialog, and Close dismisses the dialog. The list closes once the Reader confirms there are no saved notes. The editor slides and fades into view, with a fade only under reduced motion.

Save and Delete show progress for slow requests and keep the retry action in place after a failure. Back restores focus to the selected note when available and uses the destination chapter’s highlight colors. A delayed Delete denial no longer reopens a stale note after access changes.
