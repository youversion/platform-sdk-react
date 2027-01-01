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

- **`booting`** → routes to `disabled` or `enabled` from the initial input.
- **`disabled`** — the flag is off **or** no auth provider is mounted. Fully
  inert: no fetch, no writes, no dialogs. A color tap resolves to `noop`
  (including empty selection and non-palette apply colors — apply stays
  palette-only; see YPE-4494).
- **`enabled`** — a parallel state with two independent regions:
  - **`flow`** — the auth / dialog flow.
    - `resuming` consumes the data-exchange return exactly once, then routes on
      the pending highlight + auth + permission.
    - `awaitingAuth` waits for the authenticated flip after a redirect return.
    - `idle` is interactive.
    - `signInDialog` / `permissionDialog` are the two consent dialogs.
  - **`writer`** — serialized optimistic writes. `idle → writing → idle`,
    processing one queued operation at a time so a DELETE can never overtake an
    in-flight POST for the same verse.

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

After ordinary sign-in, queuing a new authorized edit removes those verses
from older pending highlights in the same version, book and chapter. This
prevents another Reader from replaying a stale color during the write.

A version filter refusal or failed catalog lookup does not revoke the Highlights
grant or cancel other edits. A denied Highlights POST or DELETE (401/403)
cancels queued writes and skips the refetch. The Reader restores confirmed
saves and removals from this and earlier batches beneath canceled edits.
Only a Highlights write that returns 403 clears the cached grant, because
this Reader cannot prompt to restore it after an expired token.

Changing accounts clears the queue and detaches the previous account's writer.
A different account can write immediately. If the previous account returns,
its new edits appear optimistically but wait for its unfinished batch to settle
before sending another request.
Reads and writes capture their authorization before any Bible version lookup.
A stale grant cannot start a write. The Reader keeps the selection for retry
and updates the color row when the session or shared grant changes.
The writer checks the stored account before starting a batch and when it
finishes, even if the provider has yet to render the new account. A late
response cannot invalidate the new account's grant or discard its first edit.
If the original account returns to the same passage before a detached save
finishes, the Reader refreshes that passage once, provided the grant is still
valid and the batch had no permission denial.

The stash is a **list**, not a single slot: a fresh tap replaces it, but a queued
optimistic write that loses permission (401/403) _appends_ its intent with
verse-level last-wins. Two writes queued in different colors can each 401, and
both intents must survive the re-grant — a single slot would let the second
overwrite the first. On resume, `applyPendingHighlight` re-applies every live
entry (each to its own scope, first-to-last); entries never overlap on verses.

```mermaid
stateDiagram-v2
  [*] --> booting
  booting --> disabled: flag off / no provider
  booting --> enabled: flag on & provider

  disabled --> enabled: AUTH_CHANGED (enabled)
  enabled --> disabled: AUTH_CHANGED (disabled)

  state disabled {
    note right of disabled
      TAP_COLOR → outcome "noop"
      (inert, non-palette, empty selection)
      no fetch / writes / dialogs
    end note
  }

  state enabled {
    --
    state flow {
      [*] --> resuming
      resuming --> idle: no pending
      resuming --> awaitingAuth: pending & not authed
      resuming --> idle: pending & authed & permission / applyPending
      resuming --> permissionDialog: pending & authed & no permission

      awaitingAuth --> idle: authed & permission / applyPending
      awaitingAuth --> permissionDialog: authed & no permission

      idle --> idle: TAP_COLOR authorized / optimistic write
      idle --> signInDialog: TAP_COLOR signed out / stash pending
      idle --> permissionDialog: TAP_COLOR no permission / stash pending

      signInDialog --> idle: CONFIRM_SIGN_IN / start sign-in redirect
      signInDialog --> idle: DECLINE_SIGN_IN / clear pending, keep selection

      permissionDialog --> idle: CONFIRM_PERMISSION / start data-exchange
      permissionDialog --> idle: CANCEL_PERMISSION / clear pending, keep selection

      idle --> permissionDialog: PERMISSION_LOST (401/403 on write)
    }
    --
    state writer {
      [*] --> w_idle
      w_idle --> writing: queue has work and account has no pending request
      writing --> w_idle: account reset clears the queue
      writing --> w_idle: processWrite done / settle + shift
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
