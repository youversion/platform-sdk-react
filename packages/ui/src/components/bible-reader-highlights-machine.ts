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
 *       idle ─(queue ready and account free)─▶ writing ─(actor done)─▶ idle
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
 * (scope change, sign-out, or a superseding edit). Apply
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
  discardPendingHighlightVerses,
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

type WriteInput = {
  services: HighlightServicesRef;
  op: WriteOp;
  onDetachedSave: () => void;
  onFinished: () => void;
};

type WriteResult = {
  op: WriteOp;
  failures: BibleReaderHighlightError[];
  failedVerses: number[];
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
  isCurrentAccount: (owner: string | null) => boolean;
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
  /** A detached request still owns its account's place in write order. */
  writingAccounts: ReadonlySet<string | null>;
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
  | { type: 'WRITE_FINISHED'; owner: string | null }
  | { type: 'DETACHED_WRITE_SAVED'; owner: string | null; scope: HighlightScope }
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

// A catalog GET or local version filter can also return 403 before any
// highlight mutation. Only the mutation can establish a denied write.
function writeStatus(error: BibleReaderHighlightError): number | undefined {
  return getHttpStatus(error.cause, { method: error.operation === 'apply' ? 'POST' : 'DELETE' });
}

function isDenial(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

function hasCurrentGrant(context: HighlightsContext): boolean {
  const services = context.services.current;
  return services.isCurrentAccount(context.userId) && services.hasHighlightsPermission();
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

function opToPending(op: WriteOp): PendingHighlight {
  return {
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
 * Claims each verse with the write's token and paints the optimistic overlay
 * (`color` for an apply, `null` for a remove).
 * Shared by every write entry point so the claim shape stays in one place.
 */
function claimVerses(
  context: Pick<
    HighlightsContext,
    'writeIntent' | 'reconcile' | 'overlay' | 'authenticationEnabled'
  >,
  verses: number[],
  token: WriteIntentToken,
  color: string | null,
): Pick<HighlightsContext, 'writeIntent' | 'reconcile' | 'overlay'> {
  const writeIntent = new Map(context.writeIntent);
  // Without prompts a denial skips refresh. Keep the last confirmed result
  // beneath a pending edit so cancellation can restore it.
  const reconcile = context.authenticationEnabled ? new Map(context.reconcile) : context.reconcile;
  const overlay = { ...context.overlay };
  for (const verse of verses) {
    writeIntent.set(verse, token);
    if (context.authenticationEnabled) reconcile.delete(verse);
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
async function writeBatch(input: WriteInput, signal: AbortSignal): Promise<WriteResult> {
  const svc = input.services.current;
  const { op } = input;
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

  // A reset stops the actor, but the server may still commit its request.
  // Never settle a detached batch against a replacement queue.
  if (
    signal.aborted &&
    succeededVerses.length &&
    !failures.some((failure) => isDenial(writeStatus(failure)))
  ) {
    input.onDetachedSave();
  }
  return { op, failures, failedVerses, succeededVerses };
}

const processWrite = fromPromise<WriteResult, WriteInput>(({ input, signal }) =>
  writeBatch(input, signal).finally(input.onFinished),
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
    accountChanged: ({ context, event }) =>
      event.type === 'AUTH_CHANGED' && (!event.isAuthenticated || event.userId !== context.userId),
    queueAccountChanged: ({ context }) =>
      context.queue.length > 0 && !context.services.current.isCurrentAccount(context.userId),
    queueLostGrant: ({ context }) =>
      context.queue.length > 0 &&
      !context.authenticationEnabled &&
      !context.services.current.hasHighlightsPermission(),
    queueCanStart: ({ context }) =>
      context.queue.length > 0 && !context.writingAccounts.has(context.userId),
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
      hasCurrentGrant(context),
    // A cached grant that failed tapCanWrite belongs to an unverified session.
    tapGrantMismatch: ({ context }) =>
      context.isAuthenticated && context.services.current.hasHighlightsPermission(),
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

    resetWrites: assign(() => ({
      overlay: {},
      reconcile: new Map<number, ReconcileEntry>(),
      writeIntent: new Map<number, WriteIntentToken>(),
      queue: [],
    })),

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
      // Consume before session hydration. Only a granted return to a Reader
      // with prompts enabled can replay the intent on this or a later mount.
      if (returned && (returned.status !== 'granted' || !context.authenticationEnabled)) {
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
      if (!context.authenticationEnabled && !hasCurrentGrant(context)) return;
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

    // Retire the older intent when the user edits, before a remount can
    // replay it or a late settlement can discard a newer Reader's intent.
    supersedePendingEdit: ({ context, event }) => {
      if (event.type === 'ENQUEUE' && !context.authenticationEnabled) {
        discardPendingHighlightVerses(event.op.scope, event.op.verses);
      }
    },

    enqueueOp: assign(({ context, event }) => {
      if (event.type !== 'ENQUEUE') return {};
      return { queue: [...context.queue, event.op] };
    }),

    cancelQueuedWrites: assign(({ context }) => {
      const overlay: HighlightOverlay = {};
      for (const [verse, saved] of context.reconcile) {
        overlay[verse] = saved.op === 'apply' ? saved.color : null;
      }
      return { overlay, writeIntent: new Map<number, WriteIntentToken>(), queue: [] };
    }),

    shiftQueue: assign(({ context }) => ({ queue: context.queue.slice(1) })),

    /**
     * Per-sub-write settlement of a finished batch: succeeded verses register for
     * reconciliation (overlay holds until a fetch reflects the write), failed
     * verses revert only if still owned by this op. With prompts disabled,
     * a denial cancels outstanding edits without refreshing or prompting.
     */
    settleWrite: enqueueActions(({ enqueue, context, event }) => {
      // Wired only to the processWrite `onDone`, which delivers WriteResult via output.
      const settled = writeResultFromActionEvent(event);
      if (!settled) return;
      const { op, failures, failedVerses, succeededVerses } = settled;

      // Ownership must come from the context BEFORE the assign below runs —
      // the assign releases this op's claims, so a later read would always
      // report disowned. A sign-out, account change, or scope change clears
      // `writeIntent`, so a write that settles after one owns nothing.
      const ownsAnyVerse = op.verses.some((verse) => context.writeIntent.get(verse) === op.token);

      const permissionDenied = failures.some((failure) => isDenial(writeStatus(failure)));
      // Without prompts a denial is final: drop the writes queued behind it.
      const stopQueue =
        !context.authenticationEnabled &&
        (permissionDenied || !context.services.current.hasHighlightsPermission());

      enqueue.assign(({ context: current }) => {
        const overlay = { ...current.overlay };
        const reconcile = new Map(current.reconcile);
        const writeIntent = new Map(current.writeIntent);
        const keepSaved = !current.authenticationEnabled && scopesEqual(op.scope, current.scope);
        for (const verse of succeededVerses) {
          const ownsVerse = writeIntent.get(verse) === op.token;
          // Writes settle in order. A newer edit owns the visible color, but
          // this success is still the value to restore if that edit is denied.
          if (ownsVerse || (keepSaved && writeIntent.has(verse))) {
            reconcile.set(verse, { op: op.kind, color: op.color });
          }
          if (ownsVerse) writeIntent.delete(verse);
        }
        for (const verse of failedVerses) {
          if (writeIntent.get(verse) !== op.token) continue;
          const saved = reconcile.get(verse);
          if (saved) overlay[verse] = saved.op === 'apply' ? saved.color : null;
          else delete overlay[verse];
          writeIntent.delete(verse);
        }
        return { overlay, reconcile, writeIntent };
      });

      // Don't repeat a refused version lookup. A partial save still needs reconciliation.
      if (stopQueue) enqueue('cancelQueuedWrites');
      else if (
        permissionDenied ||
        succeededVerses.length > 0 ||
        !failures.some((failure) => isDenial(getHttpStatus(failure.cause)))
      ) {
        enqueue(({ context: current }) => current.services.current.refetch());
      }

      if (failures.length === 0) return;

      enqueue(() => logWriteFailures(failures, op.color));

      if (permissionDenied) {
        // Server says the permission is gone (or never applied): invalidate the
        // optimistic cache. Server truth wins. Without prompts the Reader cannot
        // restore a grant, so a 401 (often just an expired token) keeps it.
        if (context.authenticationEnabled || failures.some((f) => writeStatus(f) === 403)) {
          enqueue(({ context: current }) =>
            current.services.current.invalidateHighlightsPermission(),
          );
        }
        // Only an apply keeps the pending highlight + re-prompts: a user apply
        // and a resume-applied pending both re-stash + re-open the permission
        // dialog so the original tap is never silently lost. Removes deliberately
        // don't re-prompt (fixing the old deferred wart): with no pending
        // highlight, a re-prompt's post-grant resume was a no-op — invalidate the
        // cache only, and the next apply re-enters the flow.
        // A disowned op belongs to a previous account, scope, or session — its
        // 401/403 must not stash the old account's highlight or open the
        // permission dialog over whoever is signed in now.
        if (op.kind === 'apply' && ownsAnyVerse && context.authenticationEnabled) {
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
    writingAccounts: new Set<string | null>(),
    dataExchangeConsumed: false,
    lastTapOutcome: 'noop',
  }),
  // These events update context regardless of the active state; state
  // moves are driven by `always` guards that read the freshly-assigned context.
  on: {
    // Release the account even if the writer was detached or the Reader disabled.
    // Only the invoking actor's onDone/onError may advance its queue.
    WRITE_FINISHED: {
      actions: assign(({ context, event }) => {
        const writingAccounts = new Set(context.writingAccounts);
        writingAccounts.delete(event.owner);
        return { writingAccounts };
      }),
    },
    // The reset runs first, while `context.userId` still holds the previous
    // account. `assignAuth` then overwrites it.
    AUTH_CHANGED: [
      { guard: 'accountChanged', actions: ['resetWrites', 'assignAuth'] },
      { actions: 'assignAuth' },
    ],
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
              { guard: 'tapGrantMismatch', actions: 'setOutcomeNoop' },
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

        writer: {
          initial: 'idle',
          on: {
            // FIFO enqueue works in any writer state; `idle.always` starts it.
            ENQUEUE: { actions: ['supersedePendingEdit', 'enqueueOp'] },
            DETACHED_WRITE_SAVED: {
              guard: ({ context, event }) =>
                context.isAuthenticated &&
                event.owner === context.userId &&
                scopesEqual(event.scope, context.scope) &&
                hasCurrentGrant(context),
              actions: ({ context }) => context.services.current.refetch(),
            },
          },
          states: {
            idle: {
              always: [
                // Another Reader can revoke the shared grant while a write is in flight.
                { guard: 'queueAccountChanged', actions: 'resetWrites' },
                { guard: 'queueLostGrant', actions: 'cancelQueuedWrites' },
                { guard: 'queueCanStart', target: 'writing' },
              ],
            },
            writing: {
              entry: assign(({ context }) => ({
                writingAccounts: new Set(context.writingAccounts).add(context.userId),
              })),
              // An account reset empties the queue. Detach the previous account's
              // request before its completion can shift the new account's queue.
              always: { guard: ({ context }) => context.queue.length === 0, target: 'idle' },
              invoke: {
                src: 'processWrite',
                input: ({ context, self }) => {
                  const op = context.queue[0]!;
                  const owner = context.userId;
                  return {
                    services: context.services,
                    op,
                    onFinished: () => self.send({ type: 'WRITE_FINISHED', owner }),
                    onDetachedSave: () =>
                      self.send({ type: 'DETACHED_WRITE_SAVED', owner, scope: op.scope }),
                  };
                },
                onDone: [
                  { guard: 'queueAccountChanged', target: 'idle', actions: 'resetWrites' },
                  { target: 'idle', actions: ['settleWrite', 'shiftQueue'] },
                ],
                // processWrite catches internally and never rejects, but keep the
                // queue alive if it ever does.
                onError: { target: 'idle', actions: 'shiftQueue' },
              },
            },
          },
        },
      },
    },
  },
});
