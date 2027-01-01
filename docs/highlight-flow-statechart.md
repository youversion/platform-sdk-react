# BibleReader highlights flow — statechart (PR-288)

The BibleReader highlights flow is an [xstate v5](https://stately.ai/docs) state
machine: [`packages/ui/src/components/bible-reader-highlights-machine.ts`](../packages/ui/src/components/bible-reader-highlights-machine.ts).
`useBibleReaderHighlights` is a thin adapter that feeds React-owned inputs (auth,
the `HIGHLIGHTS_LIVE` flag, the fetched highlights, the scope) into the machine
as events and reads back the dialog states + the rendered verse map.

The machine is authored with `setup()` and named guards/actions/actors so it is
statically analyzable — paste the source into the [Stately visualizer](https://stately.ai/viz)
to explore it interactively.

## States and events

The machine has two parallel regions:

- **`flow`** starts in `booting` and routes to `disabled` or `enabled`.
  - `disabled` means the flag is off or no auth provider is mounted. No new
    requests or dialogs start. A color tap resolves to `noop`.
  - `enabled` handles auth and dialogs:
    - `resuming` consumes the data-exchange return exactly once, then routes on
      the pending highlight + auth + permission.
    - `awaitingAuth` waits for the authenticated flip after a redirect return.
    - `idle` is interactive.
    - `signInDialog` / `permissionDialog` are the two consent dialogs.
- **`writer`** starts the next queued operation only while enabled and after
  every request in the previous batch settles. Disabling pauses dispatch without
  canceling the current batch. Signing out or switching accounts discards the
  queue and detaches the old request. This orders requests within one mounted
  reader session, not server commits after a timeout or writes from other devices.

`TAP_COLOR` forks in `flow`: authorized palette color (`applied`) → optimistic
write; signed out → `signInDialog`; signed in without the permission →
`permissionDialog`. Non-palette colors, empty verse selection, and invalid hex
resolve to `noop` at the machine boundary (YPE-4494).
Both dialog paths stash a pending highlight (10-min `sessionStorage` TTL) so the
intent survives the full-page redirect and resumes on a granted return.

`DISCARD_AUTHORIZATION` clears the pending Highlight intent when another Reader
action commits its own authorization handoff. In the enabled flow it returns to
`idle`; the global handler also clears the stash when the flow is disabled.
The Notes handoff must be persisted successfully before this event is sent.

When the Reader sets `authenticationEnabled={false}` (fixed at mount), neither
dialog is reachable. On a data-exchange return, `resuming` records any grant,
discards the stash and goes straight to `idle`. An unauthorized `TAP_COLOR`
resolves to `noop`. Removes and queued writes also check the current grant.

Queuing an authorized color change removes the edited verses from older
pending highlights in the same version, book and chapter. If permission
returns in the same tab and the new write is denied, the Reader retries
the latest color after consent. With prompts disabled, removals also
supersede pending highlights.

A version filter refusal or failed catalog lookup does not revoke the Highlights
grant or cancel other edits. A denied Highlights POST or DELETE (401/403)
cancels queued writes and skips the refetch. The Reader restores confirmed
saves and removals from this and earlier batches beneath canceled edits.
Only a Highlights write that returns 403 clears the cached grant, because
this Reader cannot prompt to restore it after an expired token.

Changing accounts clears the queue, detaches the previous account’s writer,
and discards its pending permission request. Authenticated taps and denied
writes carry the account ID across remounts. A signed-out tap can resume
after sign-in and belongs to that account if a permission prompt is needed.
The Reader discards legacy entries without an ownership field. Controlled
Readers leave the pending list alone when their auth provider changes.

Reads and writes capture their authorization before any Bible version lookup.
A stale grant cannot start a write. The Reader keeps the selection for retry
and updates the color row when the session or shared grant changes.
The writer checks the stored account before starting a batch and when it
finishes, even if the provider has yet to render the new account. A late
response cannot invalidate the new account's grant or discard its first edit.
If the original account returns to the same passage before a detached save
finishes, the Reader refreshes that passage once, provided the grant is still
valid and the batch had no permission denial.

A fresh tap that needs permission replaces the pending list. If an in-flight
batch loses permission, only denied verses without a newer queued or pending
edit are added to the list. A newer signed-out tap in another Reader wins
on overlapping verses. On sign-in, the Reader keeps that tap and retries
only the remaining edits owned by the returning account. Dismissing one
prompt leaves the other Reader’s edits intact.
Verse numbers are compared within a Bible version,
book, and chapter. A denial while highlights are off waits until highlights
are enabled before opening a dialog, provided prompts are allowed.

```mermaid
stateDiagram-v2
  state reader {
    state flow {
      [*] --> booting
      booting --> disabled: flag off / no provider
      booting --> enabled: flag on & provider

      disabled --> enabled: AUTH_CHANGED (enabled)
      enabled --> disabled: AUTH_CHANGED (disabled)

      note right of disabled
        TAP_COLOR → outcome "noop"
        no new requests or dialogs
      end note

      state enabled {
      [*] --> resuming
      resuming --> idle: prompts disabled or no pending
      resuming --> awaitingAuth: pending & not authed
      resuming --> idle: different account / discard pending
      resuming --> idle: matching account & permission / applyPending
      resuming --> permissionDialog: eligible tap & no permission / bind account

      awaitingAuth --> resuming: authenticated
      awaitingAuth --> idle: no pending

      idle --> idle: TAP_COLOR authorized / optimistic write
      idle --> signInDialog: TAP_COLOR signed out / stash pending
      idle --> permissionDialog: TAP_COLOR no permission / stash pending

      signInDialog --> idle: CONFIRM_SIGN_IN / start sign-in redirect
      signInDialog --> idle: DECLINE_SIGN_IN or host sign-in / discard this Reader's unconfirmed tap

      permissionDialog --> idle: CONFIRM_PERMISSION / start data-exchange
      permissionDialog --> idle: CANCEL_PERMISSION / clear pending, keep selection

      idle --> permissionDialog: PERMISSION_LOST (401/403 on write)
      }
    }
    --
    state writer {
      [*] --> w_idle
      w_idle --> writing: enabled and queue has work
      writing --> w_idle: batch settled or account changed
      w_idle --> w_idle: grant lost without prompts / cancel queue
    }
  }
```

`DECLINE_SIGN_IN` and `CANCEL_PERMISSION` clear the pending highlight only. The reader keeps the verse selection and shows the menu again. Confirming either prompt hides the menu and keeps the selection until the redirect promise fulfills, then clears the selection. If that promise rejects, the menu comes back.

_(`ENQUEUE`, `AUTH_CHANGED`, `HIGHLIGHTS_UPDATED`, and `SCOPE_CHANGED` are handled
without leaving the current state: they update context and let the `always`
guards re-route. `HIGHLIGHTS_UPDATED` also runs the overlay reconcile.)_

## The "vapor" fix

See the "vapor" fix block comment at the top of
`packages/ui/src/components/bible-reader-highlights-machine.ts` for the root
cause, fix, and trade-off — that comment sits next to `reconcileOverlay` and is
the single source of truth for this rationale.
