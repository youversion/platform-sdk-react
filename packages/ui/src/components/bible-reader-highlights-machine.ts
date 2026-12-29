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
 *   parallel { flow, writer }
 *     flow region: booting ─(always)─▶ disabled | enabled
 *       disabled ignores taps and removes. Enabled handles dialogs:
 *       resuming ─ consume the data-exchange return once, then route on the
 *                  pending highlight + auth + permission.
 *       idle · signInDialog · permissionDialog · awaitingAuth
 *     writer region (serialized optimistic writes)
 *       idle ─(enabled with work)─▶ writing ─(actor done)─▶ idle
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
 * (scope change, sign-out, or a newer write re-claiming the verse). Apply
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
};

type WriteResult = {
  op: WriteOp;
  failures: BibleReaderHighlightError[];
  failedVerses: number[];
  deniedVerses: number[];
  succeededVerses: number[];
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
  hasHighlightsPermission: () => boolean;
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
  flagOn: boolean;
  hasAuthProvider: boolean;
  isAuthenticated: boolean;
  /** `false`: never prompt, never replay a pending highlight. Fixed for the actor's life. */
  authenticationEnabled?: boolean;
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
  authenticationEnabled: boolean;
  services: HighlightServicesRef;
  scope: HighlightScope;
  flagOn: boolean;
  hasAuthProvider: boolean;
  isAuthenticated: boolean;
  userId: string | null;
  serverColors: ServerColors;
  overlay: HighlightOverlay;
  reconcile: Map<number, ReconcileEntry>;
  writeIntent: Map<number, WriteIntentToken>;
  queue: WriteOp[];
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

/**
 * Pulls an HTTP status off a thrown ApiClient error (possibly wrapped in our own
 * `BibleReaderHighlightError`). Defers to core's `getHttpStatus` for the actual
 * status contract so the error shape stays owned by the client layer.
 */
function extractStatus(error: BibleReaderHighlightError): number | undefined {
  return getHttpStatus(error.cause);
}

/**
 * A 401/403 means the app lost (or never had) the highlights permission.
 *
 * DEFERRED (accepted for dark launch): a 401 from an *expired token* (not a
 * missing permission) also lands here and misroutes to the permission re-prompt
 * instead of a token refresh / re-auth. Follow-up: distinguish auth-expiry from
 * permission-denied at this boundary.
 */
function isPermissionError(error: BibleReaderHighlightError): boolean {
  const status = extractStatus(error);
  return status === 401 || status === 403;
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

function opToPending(op: WriteOp, verses: number[]): PendingHighlight {
  return {
    verses,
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
 * `token`, drops any pending reconciliation (a newer write supersedes it), and
 * paints the optimistic overlay (`color` for an apply, `null` for a remove).
 * Shared by every write entry point so the claim shape stays in one place.
 */
function claimVerses(
  context: Pick<HighlightsContext, 'writeIntent' | 'reconcile' | 'overlay'>,
  verses: number[],
  token: WriteIntentToken,
  color: string | null,
): Pick<HighlightsContext, 'writeIntent' | 'reconcile' | 'overlay'> {
  const writeIntent = new Map(context.writeIntent);
  const reconcile = new Map(context.reconcile);
  const overlay = { ...context.overlay };
  for (const verse of verses) {
    writeIntent.set(verse, token);
    reconcile.delete(verse);
    overlay[verse] = color;
  }
  return { writeIntent, reconcile, overlay };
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

/**
 * Performs one queued write. Apply POSTs collapse contiguous runs to range
 * USFMs (one POST per run); remove DELETEs are PER VERSE (range DELETE is
 * unsupported server-side). Every sub-write is caught with better-result so the
 * actor always RESOLVES with a per-sub-write settlement — a batch can partially
 * succeed and the two halves need opposite treatment in `settleWrite`.
 */
const processWrite = fromPromise<WriteResult, { services: HighlightServicesRef; op: WriteOp }>(
  async ({ input }) => {
    const svc = input.services.current;
    const { op } = input;
    const failures: BibleReaderHighlightError[] = [];
    const failedVerses: number[] = [];
    const deniedVerses: number[] = [];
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
          if (isPermissionError(result.error)) deniedVerses.push(...runVerses);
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
          if (isPermissionError(result.error)) deniedVerses.push(verse);
        } else {
          succeededVerses.push(verse);
        }
      });
    }

    return { op, failures, failedVerses, deniedVerses, succeededVerses };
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
    canStartWrite: ({ context }) =>
      context.flagOn && context.hasAuthProvider && context.queue.length > 0,
    queueEmpty: ({ context }) => context.queue.length === 0,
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

    discardPreviousAccountIntent: enqueueActions(({ context, event, enqueue }) => {
      // Preserve signed-out taps during sign-in, but never transfer an authenticated tap.
      if (
        event.type === 'AUTH_CHANGED' &&
        context.userId !== null &&
        event.userId !== context.userId
      ) {
        // Re-enabling runs the resume guards before raised events are handled.
        if (!context.flagOn || !context.hasAuthProvider) enqueue('clearPending');
        else enqueue.raise({ type: 'DISCARD_AUTHORIZATION' });
      }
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
          if (verse in overlay) {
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
        const token = Symbol('write-intent');
        if (scopesEqual(scope, context.scope)) {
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
        };
        enqueue.raise({ type: 'ENQUEUE', op });
      }
    }),

    enqueueOp: assign(({ context, event }) => {
      if (event.type !== 'ENQUEUE') return {};
      return { queue: [...context.queue, event.op] };
    }),

    shiftQueue: assign(({ context }) => ({ queue: context.queue.slice(1) })),

    /**
     * Per-sub-write settlement of a finished batch: succeeded verses register for
     * reconciliation (overlay holds until a fetch reflects the write), failed
     * verses revert (only if still owned by this op's token), enabled readers
     * refetch unless the queue is stopped. Only permission failures can
     * prompt the reader to retry a verse.
     */
    settleWrite: enqueueActions(({ enqueue, context, event }) => {
      // Wired only to the processWrite `onDone`, which delivers WriteResult via output.
      const settled = writeResultFromActionEvent(event);
      if (!settled) return;
      const { op, failures, failedVerses, deniedVerses, succeededVerses } = settled;
      const enabled = context.flagOn && context.hasAuthProvider;
      const stopQueue = deniedVerses.length > 0 && !context.authenticationEnabled;

      enqueue.assign(({ context: current }) => {
        const overlay = { ...current.overlay };
        const reconcile = new Map(current.reconcile);
        const writeIntent = new Map(current.writeIntent);
        // A denial cancels every outstanding edit. Remove their optimistic
        // colors first, then restore the batch's saved results in this chapter.
        if (stopQueue) {
          for (const verse of writeIntent.keys()) delete overlay[verse];
          writeIntent.clear();
        }
        const restoreSaved = stopQueue && scopesEqual(op.scope, current.scope);
        for (const verse of succeededVerses) {
          if (restoreSaved) overlay[verse] = op.kind === 'apply' ? op.color : null;
          if (restoreSaved || writeIntent.get(verse) === op.token) {
            reconcile.set(verse, { op: op.kind, color: op.color });
            // Settled writes release their claim so intents can't accumulate
            // until sign-out. A newer op has already re-claimed the verse (its
            // token differs), so the guard leaves that fresher claim intact.
            writeIntent.delete(verse);
          }
        }
        for (const verse of failedVerses) {
          if (current.writeIntent.get(verse) === op.token) {
            if (verse in overlay) delete overlay[verse];
            writeIntent.delete(verse);
          }
        }
        if (stopQueue) return { overlay, reconcile, writeIntent, queue: [op] };
        return { overlay, reconcile, writeIntent };
      });

      if (enabled && !stopQueue) {
        enqueue(({ context: current }) => current.services.current.refetch());
      }
      if (failures.length === 0) return;
      enqueue(() => logWriteFailures(failures, op.color));

      if (deniedVerses.length === 0) return;
      // Without prompts, an expired token must not cost the Reader its grant.
      if (context.authenticationEnabled || failures.some((f) => extractStatus(f) === 403)) {
        enqueue(({ context: current }) =>
          current.services.current.invalidateHighlightsPermission(),
        );
      }
      if (stopQueue || op.kind === 'remove') return;

      // The queue head is this batch. A newer edit may be queued behind it
      // or already waiting for consent, even after navigating away.
      const laterWrites = context.queue.slice(1);
      const pending = peekPendingHighlights();
      const retry = deniedVerses.filter(
        (verse) =>
          !laterWrites.some(
            (later) => scopesEqual(later.scope, op.scope) && later.verses.includes(verse),
          ) &&
          !pending.some((saved) => scopesEqual(saved, op.scope) && saved.verses.includes(verse)),
      );
      if (retry.length > 0) {
        enqueue(() => appendPendingHighlight(opToPending(op, retry)));
        if (enabled) enqueue.raise({ type: 'PERMISSION_LOST' });
      }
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
    clearPending: () => clearPendingHighlight(),
  },
}).createMachine({
  id: 'bibleReaderHighlights',
  context: ({ input }) => ({
    authenticationEnabled: input.authenticationEnabled ?? true,
    services: input.services,
    scope: input.scope,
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
    AUTH_CHANGED: {
      actions: ['discardPreviousAccountIntent', 'resetWriteStateOnAccountChange', 'assignAuth'],
    },
    HIGHLIGHTS_UPDATED: { actions: 'reconcileOverlay' },
    SCOPE_CHANGED: { guard: 'scopeIsDifferent', actions: 'resetForScopeChange' },
    DISCARD_AUTHORIZATION: { actions: 'clearPending' },
  },
  type: 'parallel',
  states: {
    flow: {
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
              entry: 'consumeDataExchangeOnce',
              always: [
                // The grant is recorded on entry; the pending highlight is never replayed.
                { guard: 'authenticationDisabled', target: 'idle' },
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
              // The host can sign the user out while this dialog is open. A
              // confirm would then start a data exchange that rejects
              // unauthenticated, so route back to idle and drop the pending
              // intent as soon as the sign-out lands (assignAuth on the root
              // AUTH_CHANGED updates isAuthenticated, then this always fires).
              // permissionDialog is only ever entered while authenticated, so
              // this guard never misfires on entry.
              always: [{ guard: 'signedOut', target: 'idle', actions: 'clearPending' }],
              on: {
                CONFIRM_PERMISSION: { target: 'idle', actions: 'startDataExchange' },
                CANCEL_PERMISSION: { target: 'idle', actions: 'clearPending' },
              },
            },
          },
        },
      },
    },
    writer: {
      initial: 'idle',
      on: { ENQUEUE: { actions: 'enqueueOp' } },
      states: {
        idle: {
          always: { guard: 'canStartWrite', target: 'writing' },
        },
        writing: {
          // Account changes clear the queue and detach the old request.
          // A feature toggle only pauses dispatch of the next batch.
          always: { guard: 'queueEmpty', target: 'idle' },
          invoke: {
            src: 'processWrite',
            input: ({ context }) => ({ services: context.services, op: context.queue[0]! }),
            onDone: { target: 'idle', actions: ['settleWrite', 'shiftQueue'] },
            onError: { target: 'idle', actions: 'shiftQueue' },
          },
        },
      },
    },
  },
});
