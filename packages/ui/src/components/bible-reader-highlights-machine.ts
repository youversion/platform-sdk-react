/**
 * BibleReader highlights flow as an xstate v5 statechart (YPE-1034, PR-288).
 *
 * This machine is the single source of truth for the highlight auth flow and the
 * optimistic write path. It replaces the hand-rolled effect/ref orchestration in
 * `useBibleReaderHighlights`, which is now a thin adapter (see that file). The
 * machine is authored with `setup()` and NAMED guards/actions/actors so it stays
 * statically analyzable / Stately-visualizable — no anonymous inline logic where
 * a named implementation is possible.
 *
 * Statechart shape (see docs/highlight-flow-statechart.md for the mermaid diagram):
 *
 *   booting ─(always)─▶ disabled | enabled
 *   disabled  ── flag off OR no auth provider: fully inert (no fetch, writes,
 *                dialogs). Color taps resolve to `noop`.
 *   enabled   ── parallel { flow, writer }
 *     flow region  (the auth/dialog flow)
 *       resuming ─ consume the data-exchange return once, then route on the
 *                  pending highlight + auth + permission.
 *       idle · signInDialog · permissionDialog · awaitingAuth
 *     writer region (serialized optimistic writes)
 *       idle ─(queue has work)─▶ writing ─(actor done)─▶ checkQueue ─▶ …
 *
 * External inputs (fetched highlights, auth flags, scope) are delivered as
 * events by the adapter; the machine never reaches into React.
 *
 * ── The "vapor" fix (PR-288) ──────────────────────────────────────────────
 * Reported on staging: a deleted highlight reappears for a split second, then
 * disappears. Root cause (confirmed): the reconcile step retired a REMOVE
 * overlay entry as soon as ANY fetch reflected the removal; a later response
 * from a stale read replica that still contained the highlight then had nothing
 * suppressing it, so the verse repainted until the next fetch cleared it.
 *
 * Fix (this machine): `reconcileOverlay` NEVER retires remove-overlay entries.
 * A removed verse's optimistic `null` overlay is held until a reset path
 * (scope change, sign-out, or a newer successful write on the verse). Apply
 * entries still retire on reflection, because the existing convergence tests
 * assert that after a fetch reflects an apply, later server-side changes to that
 * verse render (other-device convergence). Removes have no such convergence
 * test, and holding them is exactly the PR's already-accepted trade-off:
 * "a concurrent same-verse edit from another device renders stale until
 * navigation or the next write on this client." This is fix direction (a) from
 * the brief, applied only to the remove side (removes can never resurrect),
 * leaving the tested apply-convergence behavior untouched.
 */
import { collapseVerseRuns, formatPassageId, type VerseRun } from '@/lib/usfm-ranges';
import { isPaletteHighlightColor, type HighlightedVerses } from '@/lib/highlight-colors';
import {
  appendPendingHighlight,
  bindPendingHighlights,
  clearPendingHighlight,
  peekPendingHighlights,
  readPendingHighlights,
  stashPendingHighlight,
  type PendingHighlight,
} from '@/lib/pending-highlight';
import { getHttpStatus, type Highlight } from '@youversion/platform-core';
import { Result } from 'better-result';
import { assign, enqueueActions, fromPromise, setup, type DoneActorEvent } from 'xstate';

type WriteIntentToken = symbol;

// ── Domain types ────────────────────────────────────────────────────────────

export type HighlightScope = { versionId: number; book: string; chapter: string };

/**
 * The data-exchange return statuses. Mirrors core's `DataExchangeStatus` (UI
 * must not import core directly — see the package boundary rules).
 */
type DataExchangeStatus = 'granted' | 'cancel' | 'failure';

/** Verse number → hex color for the current scope, parsed from the fetch. */
export type ServerColors = Record<number, string>;

/** hex color means "optimistically applied", `null` means "optimistically removed". */
export type HighlightOverlay = Record<number, string | null>;

type ReconcileEntry = { op: 'apply' | 'remove'; color: string };

/** One serialized unit of work on the write queue. */
type WriteOp = {
  kind: 'apply' | 'remove';
  color: string;
  verses: number[];
  scope: HighlightScope;
  /** Per-verse ownership token; a failed write only reverts verses it still owns. */
  token: WriteIntentToken;
  /** Whether the optimistic overlay was painted for this op (owns its verses). */
  paint: boolean;
};

type QueuedWrite = WriteOp & { userId: string | null };

type WriteResult = {
  op: QueuedWrite;
  hostOverridesHighlights: boolean;
  grantId: string | null;
  skipped?: boolean;
  failures: BibleReaderHighlightError[];
  failedVerses: number[];
  succeededVerses: number[];
};

type HighlightWriteInput = {
  services: HighlightServicesRef;
  op: QueuedWrite;
  authenticationEnabled: boolean;
};

/**
 * The live SDK service functions the actors/actions call. Passed in once via
 * `input` as a stable React ref so the machine spawn never changes yet always
 * sees the current closures.
 */
export type HighlightServices = {
  createHighlight: (data: {
    version_id: number;
    passage_id: string;
    color: string;
  }) => Promise<Highlight>;
  deleteHighlight: (passageId: string, options: { version_id: number }) => Promise<void>;
  refetch: () => void;
  hostOverridesHighlights: boolean;
  hasHighlightsPermission: () => boolean;
  getHighlightGrant: () => { userId: string | null; grantId: string | null };
  invalidateHighlightsPermission: () => void;
  consumeDataExchangeReturn: () => { status: DataExchangeStatus } | null;
  startSignInForHighlights: () => Promise<void>;
  startDataExchangeForHighlights: () => Promise<void>;
  /** The redirect promise fulfilled. The page is leaving, or about to. */
  onAuthRedirectStarted?: () => void;
  /** The redirect promise rejected. The reader is still on the page. */
  onAuthRedirectFailed?: () => void;
};

export type HighlightServicesRef = { current: HighlightServices };

export type HighlightsMachineInput = {
  services: HighlightServicesRef;
  scope: HighlightScope;
  authenticationEnabled: boolean;
  flagOn: boolean;
  hasAuthProvider: boolean;
  isAuthenticated: boolean;
  /**
   * The id of the signed-in account (`null` when unidentified). A host can
   * swap `userInfo` from one signed-in user to another, and `isAuthenticated`
   * stays true. The machine compares this id across `AUTH_CHANGED` events to
   * detect that swap.
   */
  userId: string | null;
};

export type TapOutcome = 'applied' | 'flow' | 'noop';

type HighlightsContext = {
  services: HighlightServicesRef;
  scope: HighlightScope;
  authenticationEnabled: boolean;
  flagOn: boolean;
  hasAuthProvider: boolean;
  isAuthenticated: boolean;
  userId: string | null;
  serverColors: ServerColors;
  overlay: HighlightOverlay;
  reconcile: Map<number, ReconcileEntry>;
  writeIntent: Map<number, WriteIntentToken>;
  queue: QueuedWrite[];
  dataExchangeConsumed: boolean;
  /** Set by the TAP_COLOR handlers so the adapter can read the synchronous outcome. */
  lastTapOutcome: TapOutcome;
};

export type HighlightsEvent =
  | { type: 'TAP_COLOR'; color: string; verses: number[] }
  | { type: 'REMOVE'; color: string; verses: number[] }
  | {
      type: 'AUTH_CHANGED';
      flagOn: boolean;
      hasAuthProvider: boolean;
      isAuthenticated: boolean;
      userId: string | null;
    }
  | { type: 'HIGHLIGHTS_UPDATED'; serverColors: ServerColors }
  | { type: 'SCOPE_CHANGED'; scope: HighlightScope }
  | { type: 'CONFIRM_SIGN_IN' }
  | { type: 'DECLINE_SIGN_IN' }
  | { type: 'CONFIRM_PERMISSION' }
  | { type: 'CANCEL_PERMISSION' }
  | { type: 'DISCARD_AUTHORIZATION' }
  | { type: 'ENQUEUE'; op: WriteOp }
  | { type: 'PERMISSION_LOST' };

type ProcessWriteDoneEvent = DoneActorEvent<WriteResult>;
type MachineActionEvent = HighlightsEvent | ProcessWriteDoneEvent;

function writeResultFromActionEvent(event: MachineActionEvent): WriteResult | undefined {
  if (!('output' in event)) return undefined;
  return event.output;
}

// ── Error boundary + helpers (module-level, reused by the write actor) ────────

/**
 * The error type the write boundary converts to. Core clients throw; we catch
 * here (via better-result) so a failed write can never take the reader down —
 * the failure is logged and the optimistic overlay reverted.
 */
export class BibleReaderHighlightError extends Error {
  readonly operation: 'apply' | 'remove';
  readonly passageId: string;
  override readonly cause: unknown;

  constructor(operation: 'apply' | 'remove', passageId: string, cause: unknown) {
    super(`Highlight ${operation} failed for ${passageId}`);
    this.name = 'BibleReaderHighlightError';
    this.operation = operation;
    this.passageId = passageId;
    this.cause = cause;
  }
}

/** Expands a contiguous run back into its verse numbers: `{2,4} -> [2,3,4]`. */
function versesInRun(run: VerseRun): number[] {
  const verses: number[] = [];
  for (let verse = run.start; verse <= run.end; verse++) verses.push(verse);
  return verses;
}

function logWriteFailures(failures: BibleReaderHighlightError[], color: string): void {
  for (const failure of failures) {
    console.error(
      `[YouVersion SDK] Failed to ${failure.operation} highlight ` +
        `(passage ${failure.passageId}, color ${color})`,
      failure,
    );
  }
}

function opToPending(op: QueuedWrite): PendingHighlight {
  return {
    userId: op.userId,
    verses: op.verses,
    color: op.color,
    versionId: op.scope.versionId,
    book: op.scope.book,
    chapter: op.scope.chapter,
    timestamp: Date.now(),
  };
}

export function scopesEqual(a: HighlightScope, b: HighlightScope): boolean {
  return a.versionId === b.versionId && a.book === b.book && a.chapter === b.chapter;
}

/**
 * Claims a set of verses for a write: stamps each with the op's ownership
 * `token`, keeps the last successful write for rollback, and
 * paints the optimistic overlay (`color` for an apply, `null` for a remove).
 * Shared by every write entry point so the claim shape stays in one place.
 */
function claimVerses(
  context: Pick<HighlightsContext, 'writeIntent' | 'overlay'>,
  verses: number[],
  token: WriteIntentToken,
  color: string | null,
): Pick<HighlightsContext, 'writeIntent' | 'overlay'> {
  const writeIntent = new Map(context.writeIntent);
  const overlay = { ...context.overlay };
  for (const verse of verses) {
    writeIntent.set(verse, token);
    overlay[verse] = color;
  }
  return { writeIntent, overlay };
}

/** The rendered verse→color map: server truth with the optimistic overlay applied. */
export function selectHighlightedVerses(
  serverColors: ServerColors,
  overlay: HighlightOverlay,
): HighlightedVerses {
  const map: HighlightedVerses = { ...serverColors };
  for (const [verse, color] of Object.entries(overlay)) {
    if (color === null) delete map[Number(verse)];
    else map[Number(verse)] = color;
  }
  return map;
}

// ── The write actor ──────────────────────────────────────────────────────────

/** Without the Reader's auth flow, server-backed highlights need an existing grant. */
function mayUseHighlights({
  authenticationEnabled,
  services,
}: Pick<HighlightsContext, 'authenticationEnabled' | 'services'>): boolean {
  return authenticationEnabled || services.current.hasHighlightsPermission();
}

/**
 * Performs one queued write. Apply POSTs collapse contiguous runs to range
 * USFMs (one POST per run); remove DELETEs are PER VERSE (range DELETE is
 * unsupported server-side). Every sub-write is caught with better-result so the
 * actor always RESOLVES with a per-sub-write settlement — a batch can partially
 * succeed and the two halves need opposite treatment in `settleWrite`.
 */
const processWrite = fromPromise<WriteResult, HighlightWriteInput>(
  async ({ input: { services, op, authenticationEnabled } }) => {
    const svc = services.current;
    // Keep the initiating account, but use the grant active at dispatch.
    const { userId, grantId } = svc.getHighlightGrant();
    // Storage may switch accounts before React delivers AUTH_CHANGED.
    if (!userId || userId !== op.userId || !mayUseHighlights({ services, authenticationEnabled })) {
      console.error(
        '[YouVersion SDK] Skipped highlight write. Check the current account, credentials and highlights permission.',
      );
      return {
        op,
        grantId,
        hostOverridesHighlights: svc.hostOverridesHighlights,
        skipped: true,
        failures: [],
        failedVerses: op.verses,
        succeededVerses: [],
      };
    }
    const failures: BibleReaderHighlightError[] = [];
    const failedVerses: number[] = [];
    const succeededVerses: number[] = [];

    if (op.kind === 'apply') {
      const runs = collapseVerseRuns(op.verses);
      const results = await Promise.all(
        runs.map((run) =>
          Result.tryPromise({
            try: () =>
              svc.createHighlight({
                version_id: op.scope.versionId,
                passage_id: formatPassageId(op.scope.book, op.scope.chapter, run),
                color: op.color,
              }),
            catch: (cause) =>
              new BibleReaderHighlightError(
                'apply',
                formatPassageId(op.scope.book, op.scope.chapter, run),
                cause,
              ),
          }),
        ),
      );
      runs.forEach((run, index) => {
        const result = results[index];
        if (result === undefined) return; // unreachable: 1:1 with runs
        const runVerses = versesInRun(run);
        if (Result.isError(result)) {
          failures.push(result.error);
          failedVerses.push(...runVerses);
        } else {
          succeededVerses.push(...runVerses);
        }
      });
    } else {
      const results = await Promise.all(
        op.verses.map((verse) => {
          const passageId = `${op.scope.book}.${op.scope.chapter}.${verse}`;
          return Result.tryPromise({
            try: () => svc.deleteHighlight(passageId, { version_id: op.scope.versionId }),
            catch: (cause) => new BibleReaderHighlightError('remove', passageId, cause),
          });
        }),
      );
      op.verses.forEach((verse, index) => {
        const result = results[index];
        if (result === undefined) return; // unreachable: 1:1 with verses
        if (Result.isError(result)) {
          failures.push(result.error);
          failedVerses.push(verse);
        } else {
          succeededVerses.push(verse);
        }
      });
    }

    return {
      op,
      grantId,
      hostOverridesHighlights: svc.hostOverridesHighlights,
      failures,
      failedVerses,
      succeededVerses,
    };
  },
);

// ── Machine ───────────────────────────────────────────────────────────────────

export const bibleReaderHighlightsMachine = setup({
  types: {
    // SAFETY: xstate setup() type witness; the empty object is never read at runtime.
    context: {} as HighlightsContext,
    // SAFETY: xstate setup() type witness; the empty object is never read at runtime.
    events: {} as HighlightsEvent,
    // SAFETY: xstate setup() type witness; the empty object is never read at runtime.
    input: {} as HighlightsMachineInput,
  },
  actors: { processWrite },
  guards: {
    isEnabledNow: ({ context }) => context.flagOn && context.hasAuthProvider,
    isDisabledNow: ({ context }) => !context.flagOn || !context.hasAuthProvider,
    scopeIsDifferent: ({ context, event }) =>
      event.type === 'SCOPE_CHANGED' && !scopesEqual(context.scope, event.scope),
    queueHasWork: ({ context }) => context.queue.length > 0,
    signedOut: ({ context }) => !context.isAuthenticated,
    authenticationDisabled: ({ context }) => !context.authenticationEnabled,

    // ── TAP_COLOR fork ──
    tapInert: ({ event }) =>
      event.type === 'TAP_COLOR' &&
      (event.verses.length === 0 || !isPaletteHighlightColor(event.color)),
    tapCanWrite: ({ context, event }) =>
      event.type === 'TAP_COLOR' &&
      event.verses.length > 0 &&
      isPaletteHighlightColor(event.color) &&
      context.isAuthenticated &&
      context.services.current.hasHighlightsPermission(),
    tapNeedsSignIn: ({ context, event }) =>
      event.type === 'TAP_COLOR' &&
      event.verses.length > 0 &&
      isPaletteHighlightColor(event.color) &&
      !context.isAuthenticated,

    // ── resume fork ──
    // Guards must be pure, so they PEEK (never clear expired/malformed entries);
    // the clear-on-expiry/consume side effect stays in the actions/consume paths.
    differentPendingAccount: ({ context }) =>
      context.isAuthenticated &&
      peekPendingHighlights().some(
        (entry) => entry.userId !== null && entry.userId !== context.userId,
      ),
    noPending: () => peekPendingHighlights().length === 0,
    pendingNotAuthed: ({ context }) =>
      peekPendingHighlights().length > 0 && !context.isAuthenticated,
    pendingAuthedHasPermission: ({ context }) =>
      peekPendingHighlights().length > 0 &&
      context.isAuthenticated &&
      context.services.current.hasHighlightsPermission(),
    pendingAuthedNoPermission: ({ context }) =>
      peekPendingHighlights().length > 0 &&
      context.isAuthenticated &&
      !context.services.current.hasHighlightsPermission(),
  },
  actions: {
    setOutcomeNoop: assign({ lastTapOutcome: () => 'noop' }),

    assignAuth: assign(({ event }) => {
      if (event.type !== 'AUTH_CHANGED') return {};
      return {
        flagOn: event.flagOn,
        hasAuthProvider: event.hasAuthProvider,
        isAuthenticated: event.isAuthenticated,
        userId: event.userId,
      };
    }),

    /**
     * Clears the write state on sign-out or on an account change, so the next
     * account does not see optimistic entries from the previous one. The
     * cleared `writeIntent` tokens also defuse in-flight writes: a write that
     * settles later fails the per-verse ownership check, the same as after a
     * scope change.
     */
    resetWriteStateOnAccountChange: assign(({ context, event }) => {
      if (event.type !== 'AUTH_CHANGED') return {};
      if (event.isAuthenticated && event.userId === context.userId) return {};
      return {
        overlay: {},
        reconcile: new Map<number, ReconcileEntry>(),
        writeIntent: new Map<number, WriteIntentToken>(),
        queue: [],
      };
    }),

    resetForScopeChange: assign(({ event }) => {
      if (event.type !== 'SCOPE_CHANGED') return {};
      // Verse numbers collide across scopes: drop the overlay + reconcile
      // expectations synchronously, and clear writeIntent so a stale-scope write
      // settling after this change can't pass its `writeIntent.get(verse) ===
      // token` ownership check and pollute the new scope's reconcile/overlay
      // under a colliding verse number. In-flight writes carry their own scope
      // and still refetch on settle; a resume-write re-paints via
      // `applyPendingHighlight` (which sets its own intent) so nothing relies on
      // the old intents surviving. This is also the escape hatch for a
      // never-converging write — navigating away releases it.
      return {
        scope: event.scope,
        overlay: {},
        reconcile: new Map<number, ReconcileEntry>(),
        writeIntent: new Map<number, WriteIntentToken>(),
      };
    }),

    /**
     * Store the freshly fetched server truth and reconcile the overlay against
     * it. Apply entries retire once the fetch reflects the written color; remove
     * entries are HELD (the vapor fix — see the file header).
     */
    reconcileOverlay: assign(({ context, event }) => {
      if (event.type !== 'HIGHLIGHTS_UPDATED') return {};
      const serverColors = event.serverColors;
      if (context.reconcile.size === 0) return { serverColors };

      const overlay = { ...context.overlay };
      const reconcile = new Map(context.reconcile);
      let changed = false;
      for (const [verse, entry] of context.reconcile) {
        if (entry.op !== 'apply') continue; // remove entries never retire (vapor fix)
        if (serverColors[verse] === entry.color) {
          reconcile.delete(verse);
          // A read confirming the previous color must leave a pending edit visible.
          if (!context.writeIntent.has(verse) && verse in overlay) {
            delete overlay[verse];
            changed = true;
          }
        }
      }
      return changed ? { serverColors, overlay, reconcile } : { serverColors, reconcile };
    }),

    consumeDataExchangeOnce: assign(({ context }) => {
      if (context.dataExchangeConsumed) return {};
      const returned = context.services.current.consumeDataExchangeReturn();
      // Act on a decline/failure the moment the return is consumed — BEFORE the
      // auth gate. The shipped auth provider hydrates asynchronously, so this
      // runs unauthenticated on the first pass after a redirect return; a decline
      // means the intent is dead regardless of who ends up signed in.
      if (returned && returned.status !== 'granted') {
        clearPendingHighlight();
      }
      return { dataExchangeConsumed: true };
    }),

    /** Optimistically paint + claim + enqueue a user apply (TAP_COLOR authorized path). */
    startApplyWrite: enqueueActions(({ enqueue, context, event }) => {
      if (event.type !== 'TAP_COLOR') return;
      if (!isPaletteHighlightColor(event.color)) return;
      const color = event.color.toLowerCase();
      const verses = event.verses;
      const token = Symbol('write-intent');
      enqueue.assign(({ context: current }) => ({
        ...claimVerses(current, verses, token, color),
        lastTapOutcome: 'applied' as const,
      }));
      const op: WriteOp = {
        kind: 'apply',
        color,
        verses,
        scope: context.scope,
        token,
        paint: true,
      };
      enqueue.raise({ type: 'ENQUEUE', op });
    }),

    /**
     * A tap that must enter the auth flow (signed out → sign-in dialog; signed in
     * without permission → permission dialog): stash the intent so it survives a
     * redirect round-trip / resumes after the grant, and report the `flow`
     * outcome so the caller keeps the verse selection.
     */
    stashPendingTap: enqueueActions(({ enqueue, context, event }) => {
      if (event.type !== 'TAP_COLOR') return;
      if (!isPaletteHighlightColor(event.color)) return;
      stashPendingHighlight({
        userId: context.userId,
        verses: event.verses,
        color: event.color.toLowerCase(),
        versionId: context.scope.versionId,
        book: context.scope.book,
        chapter: context.scope.chapter,
        timestamp: Date.now(),
      });
      enqueue.assign({ lastTapOutcome: () => 'flow' as const });
    }),

    /** Remove: only clear verses currently rendered in the given color. */
    startRemoveWrite: enqueueActions(({ enqueue, context, event }) => {
      if (event.type !== 'REMOVE') return;
      if (!context.isAuthenticated) return; // nothing rendered to remove when signed out
      if (!mayUseHighlights(context)) return;
      const color = event.color.toLowerCase();
      const rendered = selectHighlightedVerses(context.serverColors, context.overlay);
      const targetVerses = event.verses.filter((verse) => rendered[verse] === color);
      if (targetVerses.length === 0) return;

      const token = Symbol('write-intent');
      enqueue.assign(({ context: current }) => claimVerses(current, targetVerses, token, null));
      const op: WriteOp = {
        kind: 'remove',
        color,
        verses: targetVerses,
        scope: context.scope,
        token,
        paint: true,
      };
      enqueue.raise({ type: 'ENQUEUE', op });
    }),

    /**
     * Apply every pending highlight after a granted return. Each entry writes to
     * its OWN scope even if the user returned on a different chapter; an entry
     * only paints the overlay when its scope matches what is on screen. Entries
     * are enqueued first-to-last so verse-level ordering is deterministic; they
     * never overlap on verses (append's last-wins merge guarantees it).
     */
    applyPendingHighlight: enqueueActions(({ enqueue, context }) => {
      const pendings = readPendingHighlights();
      if (pendings.length === 0) return;
      clearPendingHighlight();
      for (const pending of pendings) {
        if (!isPaletteHighlightColor(pending.color)) continue;
        const scope: HighlightScope = {
          versionId: pending.versionId,
          book: pending.book,
          chapter: pending.chapter,
        };
        const paint = scopesEqual(scope, context.scope);
        const token = Symbol('write-intent');
        if (paint) {
          enqueue.assign(({ context: current }) =>
            claimVerses(current, pending.verses, token, pending.color),
          );
        }
        // Resume-applied writes route through the SAME failure handling as a
        // user-initiated apply: a 401/403 re-stashes the pending highlight (from
        // the op's own scope, so a cross-scope return still re-prompts on the
        // right passage) and re-opens the permission dialog, rather than silently
        // dropping the user's original color tap. Being an `apply` is what earns
        // that re-prompt at the consumer site (see `settleWrite`).
        // The clear above already dropped the intent for network/5xx — settle
        // must not clear again (sibling permission-lost entries may be present).
        const op: WriteOp = {
          kind: 'apply',
          color: pending.color,
          verses: pending.verses,
          scope,
          token,
          paint,
        };
        enqueue.raise({ type: 'ENQUEUE', op });
      }
    }),

    enqueueOp: assign(({ context, event }) => {
      if (event.type !== 'ENQUEUE') return {};
      const op = { ...event.op, userId: context.userId };
      return { queue: [...context.queue, op] };
    }),

    shiftQueue: assign(({ context, event }) => {
      // An account switch clears the queue. A late completion must not dequeue
      // the new account's first write.
      const settled = writeResultFromActionEvent(event);
      if (settled && context.queue[0] !== settled.op) return {};
      return { queue: context.queue.slice(1) };
    }),

    /**
     * Per-sub-write settlement of a finished batch: succeeded verses register for
     * reconciliation (overlay holds until a fetch reflects the write), failed
     * verses revert (only if still owned by this op's token). An auth-enabled
     * Reader requests one refresh per batch. An auth-disabled Reader refreshes
     * only while it has a grant and the batch reports no permission error.
     * Permission errors invalidate the grant and can prompt for authorization
     * when enabled.
     */
    settleWrite: enqueueActions(({ enqueue, context, event }) => {
      // Wired only to the processWrite `onDone`, which delivers WriteResult via output.
      const settled = writeResultFromActionEvent(event);
      if (!settled) return;
      const { op, failures, failedVerses, succeededVerses } = settled;
      // SDK version filters can reject locally with a methodless 403. Only a
      // mutation response establishes a grant denial. Hosts may omit the method.
      const method = op.kind === 'apply' ? 'POST' : 'DELETE';
      const statuses = failures.map(({ cause }) => {
        if (!settled.hostOverridesHighlights) return getHttpStatus(cause, { method });
        if (getHttpStatus(cause, { method: 'GET' }) !== undefined) return undefined;
        return getHttpStatus(cause);
      });
      const forbidden = statuses.includes(403);
      const unauthorized = statuses.includes(401);
      const stopQueue =
        !context.authenticationEnabled && (unauthorized || forbidden) && context.queue[0] === op;

      // Ownership must come from the context BEFORE the assign below runs —
      // the assign releases this op's claims, so a later read would always
      // report disowned. A sign-out, account change, or scope change clears
      // `writeIntent`, so a write that settles after one owns nothing.
      const ownsAnyVerse = op.verses.some((verse) => context.writeIntent.get(verse) === op.token);

      enqueue.assign(({ context: current }) => {
        const overlay = { ...current.overlay };
        const reconcile = new Map(current.reconcile);
        const writeIntent = new Map(current.writeIntent);
        // Writes settle in order. Keep the latest success beneath a newer
        // optimistic edit, even if the read following this write is stale.
        if (current.queue[0] === op && op.paint && scopesEqual(current.scope, op.scope)) {
          for (const verse of succeededVerses) {
            const owner = writeIntent.get(verse);
            if (!owner) continue;
            reconcile.set(verse, { op: op.kind, color: op.color });
            if (owner === op.token) writeIntent.delete(verse);
          }
        }
        function rollback(verses: number[], token: WriteIntentToken) {
          for (const verse of verses) {
            if (writeIntent.get(verse) !== token) continue;
            const saved = reconcile.get(verse);
            if (saved) overlay[verse] = saved.op === 'apply' ? saved.color : null;
            else delete overlay[verse];
            writeIntent.delete(verse);
          }
        }
        rollback(failedVerses, op.token);
        if (stopQueue) {
          // Drop only work already waiting behind the rejected request. A later
          // user action can try again with the host's refreshed session.
          for (const queued of current.queue.slice(1)) rollback(queued.verses, queued.token);
          return { overlay, reconcile, writeIntent, queue: [] };
        }
        return { overlay, reconcile, writeIntent };
      });

      if (settled.skipped) return;

      // Reconcile once per settled batch. A Reader without an auth flow can
      // only refresh while it still has permission.
      if (
        mayUseHighlights(context) &&
        (context.authenticationEnabled || (!unauthorized && !forbidden))
      ) {
        enqueue(({ context: current }) => current.services.current.refetch());
      }

      if (failures.length === 0) return;

      enqueue(() => logWriteFailures(failures, op.color));

      // Default Readers still re-prompt on a 401, including token expiry.
      // Without Reader auth, preserve the grant unless a 403 also occurred.
      if (forbidden || (context.authenticationEnabled && unauthorized)) {
        // Storage can change before React delivers AUTH_CHANGED. Check both
        // the queue and the persisted owner, including a same-user regrant.
        const grant = context.services.current.getHighlightGrant();
        if (
          context.queue[0] !== op ||
          grant.userId !== op.userId ||
          grant.grantId !== settled.grantId
        )
          return;
        enqueue(({ context: current }) =>
          current.services.current.invalidateHighlightsPermission(),
        );
        // Only an apply keeps the pending highlight + re-prompts: a user apply
        // and a resume-applied pending both re-stash + re-open the permission
        // dialog so the original tap is never silently lost. Removes deliberately
        // don't re-prompt (fixing the old deferred wart): with no pending
        // highlight, a re-prompt's post-grant resume was a no-op — invalidate the
        // cache only, and the next apply re-enters the flow.
        // A disowned op belongs to a previous account, scope, or session — its
        // 401/403 must not stash the old account's highlight or open the
        // permission dialog over whoever is signed in now.
        if (context.authenticationEnabled && op.kind === 'apply' && ownsAnyVerse) {
          // Keep this highlight pending and re-prompt the just-in-time dialog.
          // Append (not replace): a sibling batch that already lost permission may
          // hold a different color/verses, and both intents must survive the grant.
          enqueue(() => appendPendingHighlight(opToPending(op)));
          enqueue.raise({ type: 'PERMISSION_LOST' });
        }
      }
      // Network / 5xx must NOT clear the stash: a user apply that reaches the
      // queue via `startApplyWrite` never stashed anything of its own, so there
      // is nothing here to drop — and any entries present belong to a sibling
      // batch that lost permission moments earlier and must survive the grant.
      // Resume-applied writes already consumed their pending at
      // `applyPendingHighlight` enqueue time (intentional 5xx intent-drop), so
      // a blunt clear here would only risk wiping those siblings.
    }),

    // ── Dialog side effects (fire-and-forget redirects, matching the hook) ──
    startSignIn: ({ context }) => {
      void context.services.current.startSignInForHighlights().then(
        () => {
          context.services.current.onAuthRedirectStarted?.();
        },
        (error) => {
          console.error('[YouVersion SDK] Failed to start sign-in for highlights', error);
          clearPendingHighlight();
          context.services.current.onAuthRedirectFailed?.();
        },
      );
    },
    startDataExchange: ({ context }) => {
      void context.services.current.startDataExchangeForHighlights().then(
        () => {
          context.services.current.onAuthRedirectStarted?.();
        },
        (error) => {
          console.error('[YouVersion SDK] Failed to start data exchange for highlights', error);
          clearPendingHighlight();
          context.services.current.onAuthRedirectFailed?.();
        },
      );
    },
    discardUnclaimedTap: () => {
      // An anonymous tap cannot be attributed to a later sign-in in another Reader.
      if (peekPendingHighlights().some((entry) => entry.userId === null)) clearPendingHighlight();
    },
    bindPending: ({ context }) => {
      if (context.userId) bindPendingHighlights(context.userId);
    },
    clearPending: () => clearPendingHighlight(),
  },
}).createMachine({
  id: 'bibleReaderHighlights',
  context: ({ input }) => ({
    services: input.services,
    scope: input.scope,
    authenticationEnabled: input.authenticationEnabled,
    flagOn: input.flagOn,
    hasAuthProvider: input.hasAuthProvider,
    isAuthenticated: input.isAuthenticated,
    userId: input.userId,
    serverColors: {},
    overlay: {},
    reconcile: new Map(),
    writeIntent: new Map(),
    queue: [],
    dataExchangeConsumed: false,
    lastTapOutcome: 'noop',
  }),
  // These three inputs update context regardless of the active state; state
  // moves are driven by `always` guards that read the freshly-assigned context.
  on: {
    // The reset runs first, while `context.userId` still holds the previous
    // account. `assignAuth` then overwrites it.
    AUTH_CHANGED: { actions: ['resetWriteStateOnAccountChange', 'assignAuth'] },
    HIGHLIGHTS_UPDATED: { actions: 'reconcileOverlay' },
    SCOPE_CHANGED: { guard: 'scopeIsDifferent', actions: 'resetForScopeChange' },
    DISCARD_AUTHORIZATION: { actions: 'clearPending' },
  },
  initial: 'booting',
  states: {
    booting: {
      always: [{ guard: 'isEnabledNow', target: 'enabled' }, { target: 'disabled' }],
    },

    disabled: {
      // Flag off or no auth provider: fully inert. Taps resolve to noop; removes
      // are ignored. Copy/share (owned by the caller) are unaffected.
      always: [{ guard: 'isEnabledNow', target: 'enabled' }],
      on: {
        TAP_COLOR: { actions: 'setOutcomeNoop' },
        REMOVE: {},
      },
    },

    enabled: {
      always: [{ guard: 'isDisabledNow', target: 'disabled' }],
      type: 'parallel',
      states: {
        flow: {
          initial: 'resuming',
          on: {
            DISCARD_AUTHORIZATION: { target: '.idle', actions: 'clearPending' },
            // A write's 401/403 (raised by settleWrite) re-opens the JIT dialog.
            PERMISSION_LOST: { target: '.permissionDialog' },
            // Taps are handled here so any flow substate resolves them.
            TAP_COLOR: [
              { guard: 'tapInert', actions: 'setOutcomeNoop' },
              { guard: 'tapCanWrite', target: '.idle', actions: 'startApplyWrite' },
              { guard: 'authenticationDisabled', actions: 'setOutcomeNoop' },
              { guard: 'tapNeedsSignIn', target: '.signInDialog', actions: 'stashPendingTap' },
              { target: '.permissionDialog', actions: 'stashPendingTap' },
            ],
            REMOVE: { actions: 'startRemoveWrite' },
          },
          states: {
            resuming: {
              // Record completed consent even when this Reader cannot replay the pending tap.
              entry: 'consumeDataExchangeOnce',
              always: [
                { guard: 'authenticationDisabled', target: 'idle', actions: 'discardUnclaimedTap' },
                { guard: 'differentPendingAccount', target: 'idle', actions: 'clearPending' },
                { guard: 'noPending', target: 'idle' },
                { guard: 'pendingNotAuthed', target: 'awaitingAuth' },
                {
                  guard: 'pendingAuthedHasPermission',
                  target: 'idle',
                  actions: 'applyPendingHighlight',
                },
                { target: 'permissionDialog' },
              ],
            },
            awaitingAuth: {
              // Wait for the authenticated flip, then resolve the pending intent.
              // No self-target: when still unauthenticated, none match and we stay.
              always: [
                { guard: 'differentPendingAccount', target: 'idle', actions: 'clearPending' },
                { guard: 'noPending', target: 'idle' },
                {
                  guard: 'pendingAuthedHasPermission',
                  target: 'idle',
                  actions: 'applyPendingHighlight',
                },
                { guard: 'pendingAuthedNoPermission', target: 'permissionDialog' },
              ],
            },
            idle: {},
            signInDialog: {
              on: {
                CONFIRM_SIGN_IN: { target: 'idle', actions: 'startSignIn' },
                DECLINE_SIGN_IN: { target: 'idle', actions: 'clearPending' },
              },
            },
            permissionDialog: {
              entry: 'bindPending',
              // The host can sign the user out while this dialog is open. A
              // confirm would then start a data exchange that rejects
              // unauthenticated, so route back to idle and drop the pending
              // intent as soon as the sign-out lands (assignAuth on the root
              // AUTH_CHANGED updates isAuthenticated, then this always fires).
              // permissionDialog is only ever entered while authenticated, so
              // this guard never misfires on entry.
              always: [
                { guard: 'signedOut', target: 'idle', actions: 'clearPending' },
                { guard: 'differentPendingAccount', target: 'idle', actions: 'clearPending' },
              ],
              on: {
                CONFIRM_PERMISSION: { target: 'idle', actions: 'startDataExchange' },
                CANCEL_PERMISSION: { target: 'idle', actions: 'clearPending' },
              },
            },
          },
        },

        writer: {
          initial: 'idle',
          on: {
            // FIFO enqueue works in any writer state; `idle.always` starts it.
            ENQUEUE: { actions: 'enqueueOp' },
          },
          states: {
            idle: {
              always: [{ guard: 'queueHasWork', target: 'writing' }],
            },
            writing: {
              invoke: {
                src: 'processWrite',
                input: ({ context }) => ({
                  services: context.services,
                  op: context.queue[0]!,
                  authenticationEnabled: context.authenticationEnabled,
                }),
                onDone: { target: 'checkQueue', actions: ['settleWrite', 'shiftQueue'] },
                // processWrite catches internally and never rejects, but keep the
                // queue alive if it ever does.
                onError: { target: 'checkQueue', actions: 'shiftQueue' },
              },
            },
            checkQueue: {
              always: [{ guard: 'queueHasWork', target: 'writing' }, { target: 'idle' }],
            },
          },
        },
      },
    },
  },
});
