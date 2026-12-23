# BibleReader highlights flow — statechart (PR-288)

The BibleReader highlights flow is an [xstate v5](https://stately.ai/docs) state
machine: [`packages/ui/src/components/bible-reader-highlights-machine.ts`](../packages/ui/src/components/bible-reader-highlights-machine.ts).
`useBibleReaderHighlights` is a thin adapter that feeds React-owned inputs (auth,
the `HIGHLIGHTS_LIVE` flag, the fetched highlights, the scope) into the machine
as events and reads back the dialog states + the rendered verse map.
React starts the machine with the flag off and sends the actual value in
`AUTH_CHANGED` after commit. Consuming a hosted consent return can notify
other components, so it must happen outside render.

The machine is authored with `setup()` and named guards/actions/actors so it is
statically analyzable — paste the source into the [Stately visualizer](https://stately.ai/viz)
to explore it interactively.

## States and events

- **`booting`** → routes to `disabled` or `enabled` from the initial input.
- **`disabled`** — host-controlled highlights, the flag is off, or no auth provider is mounted. Fully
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
  - **`writer`** — serialized optimistic writes. `idle → writing → checkQueue`,
    processing one queued operation at a time so a DELETE can never overtake an
    in-flight POST for the same verse.

The machine can be `enabled` even when `authenticationEnabled={false}`.
In that case `resuming` records completed consent and goes straight to `idle`.
A signed-in user with the grant can still write. Other taps return `noop`
without stashing or opening a dialog.

With Reader authentication enabled, `TAP_COLOR` forks in `flow`: authorized palette color (`applied`) → optimistic
write; signed out → `signInDialog`; signed in without the permission →
`permissionDialog`. Non-palette colors, empty verse selection, and invalid hex
resolve to `noop` at the machine boundary (YPE-4494).
Both dialog paths stash a pending highlight (10-min `sessionStorage` TTL) so the
intent survives the full-page redirect and resumes on a granted return.
Signed-in entries carry the initiating account ID. A different account clears
the pending entries before any prompt or write. A signed-out tap has an explicit
null owner until sign-in. If it needs additional consent, the permission dialog
binds it to the account that signed in. A Reader with authentication disabled
discards unclaimed taps and leaves account-bound entries for an enabled Reader.
Legacy entries without an owner field are ignored.

`DISCARD_AUTHORIZATION` clears the pending Highlight intent when another Reader
action commits its own authorization handoff. In the enabled flow it returns to
`idle`; the global handler also clears the stash when the flow is disabled.
The Notes handoff must be persisted successfully before this event is sent.

### Write ownership and recovery

Each queued write keeps the account that initiated it. At dispatch the writer
checks the stored account and captures the current OAuth grant. The client
selects the token before asynchronous Bible version validation. A conflicting
profile, mismatched OAuth session or missing required permission skips the
write, reverts its optimistic change and logs a diagnostic. A host-controlled
profile can supply the account when there is no stored profile and the host
provides a token or overrides `useHighlights`.

SDK writes classify denials by their HTTP method. Only a POST for an apply or
DELETE for a removal can trigger permission recovery. Local version exclusions
and failed metadata GETs leave the grant intact. Hook overrides may report a
write denial without method metadata.

An account change clears the queue. A late response can only dequeue its own
operation and invalidate the grant used to send it. The writer checks both
the OAuth grant and the Highlights permission captured at dispatch. Restoring
Highlights after a denial creates a new permission ID, even within the same
OAuth session. Shared permission updates survive Reader unmount. Only a
mounted Reader can roll back its overlay or open a permission dialog.

With Reader authentication disabled, a 401 or 403 rolls back failed and queued
changes from the denied permission without a follow-up fetch. A tap queued
before access was lost cannot run under a restored permission. New taps after
restoration survive an earlier denial. A 401 preserves the grant, while a 403
removes it. Successful parts of a batch remain visible in the same chapter
even when the discarded queue included another change to those verses.
If a newer edit fails before a read reflects the last saved color or removal,
the Reader restores that saved result. A read confirming an earlier color
leaves the newer edit visible until it settles. A later tap can start a fresh
write when authorized.

By default, a 401 or 403 invalidates the matching grant. Only an apply that
still owns a verse raises `PERMISSION_LOST`. A remove never prompts.
A 401 from token expiry still follows the default permission flow.

The default flow uses a **list** of pending highlights: a fresh tap replaces it, but a queued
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
      resuming --> idle: Reader auth off or no pending
      resuming --> idle: auth on & different account / clear pending
      resuming --> awaitingAuth: auth on & pending & not authed
      resuming --> idle: auth on & pending & authed & permission / applyPending
      resuming --> permissionDialog: auth on & pending & authed & no permission

      awaitingAuth --> idle: different account / clear pending
      awaitingAuth --> idle: matching account & permission / applyPending
      awaitingAuth --> permissionDialog: matching account & no permission / bind pending

      idle --> idle: TAP_COLOR authorized / optimistic write
      idle --> idle: TAP_COLOR unauthorized & auth off / noop
      idle --> signInDialog: TAP_COLOR auth on & signed out / stash pending
      idle --> permissionDialog: TAP_COLOR auth on & no permission / stash pending

      signInDialog --> idle: CONFIRM_SIGN_IN / start sign-in redirect
      signInDialog --> idle: DECLINE_SIGN_IN / clear pending, keep selection

      permissionDialog --> idle: CONFIRM_PERMISSION / start data-exchange
      permissionDialog --> idle: account changed / clear pending
      permissionDialog --> idle: CANCEL_PERMISSION / clear pending, keep selection

      idle --> permissionDialog: PERMISSION_LOST (auth on, owned apply, matching grant)
    }
    --
    state writer {
      [*] --> w_idle
      w_idle --> writing: queue has work
      writing --> checkQueue: settle / shift matching head or discard blocked queue
      checkQueue --> writing: queue has work
      checkQueue --> w_idle: queue empty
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
