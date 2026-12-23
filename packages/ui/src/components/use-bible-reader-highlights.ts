'use client';

import { isHighlightsLive } from '@/lib/feature-flags';
import { deriveHighlightedVerses } from '@/lib/highlight-projection';
import { isPaletteHighlightColor, normalizeHighlightHex } from '@/lib/highlight-colors';
import {
  YouVersionPlatformConfiguration as config,
  type Highlight,
} from '@youversion/platform-core';
import type { BibleReaderHighlightIntent } from './bible-reader.types';
import { READER_SIGN_IN_SCOPES } from './bible-reader-auth';
import {
  bibleReaderHighlightsMachine,
  scopesEqual,
  selectHighlightedVerses,
  type HighlightScope,
  type HighlightServices,
  type ServerColors,
} from './bible-reader-highlights-machine';
import {
  useHighlightAuthActions,
  useHighlights,
  YouVersionAuthContext,
  YouVersionContext,
} from '@youversion/platform-react-hooks';
import { useActorRef, useSelector } from '@xstate/react';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

export type { BibleReaderHighlightIntent as BibleReaderHighlightIntentPayload } from './bible-reader.types';

/**
 * Host-owned highlight slice (YPE-3705). When present, the adapter is fully
 * inert on the network: no fetch, no writes, pure projection from `highlights`,
 * and `apply` / `remove` forward intents to the host.
 */
export type ControlledHighlightsInput = {
  highlights: readonly Highlight[];
  onApply?: (intent: BibleReaderHighlightIntent) => void;
  onRemove?: (intent: BibleReaderHighlightIntent) => void;
};

export type UseBibleReaderHighlightsOptions = {
  versionId: number;
  book: string;
  chapter: string;
  /** The chapter still painted during passage navigation. */
  retainedScope?: HighlightScope | null;
  authenticationEnabled: boolean;
  /** Retains legacy scopes when a host owns Reader sign-in. */
  hostOwnsSignIn?: boolean;
  /** Presence selects controlled mode (latched by the caller at first mount). */
  controlled?: ControlledHighlightsInput;
  /** Fires when the sign-in or permission redirect promise fulfills. */
  onAuthRedirectStarted?: () => void;
  /** Fires when that promise rejects and the reader is still on the page. */
  onAuthRedirectFailed?: () => void;
};

export type UseBibleReaderHighlightsReturn = {
  /** Verse number → hex color (lowercase, no `#`) for the displayed chapter. */
  highlightedVerses: ServerColors;
  /** Notes follow the destination even while the previous chapter is visible. */
  noteHighlightColors: ServerColors;
  /**
   * Highlights the given verses in `color`. Bridge-safe: primitives only.
   * When the user has a session and the highlights permission this writes
   * optimistically (`'applied'`); otherwise it opens the sign-in dialog (signed
   * out) or the just-in-time permission dialog (signed in, no permission) and
   * returns `'flow'`. Returns `'noop'` when highlighting is inert or when an
   * unauthorized tap cannot start the Reader auth flow. The caller uses the outcome to decide whether
   * to keep the verse selection: `'flow'` keeps it. The reader hides the verse
   * menu while the prompt is open and shows it again on cancel. Confirming the
   * prompt hides the menu and keeps the selection until the redirect starts.
   * If the redirect fails to start, the menu comes back.
   *
   * In controlled mode always emits an intent (no paint) and returns
   * `'applied'` so the caller clears the selection as usual.
   */
  apply: (color: string, verses: number[]) => 'applied' | 'flow' | 'noop';
  /** Clears the given verses that are currently highlighted in `color`. */
  remove: (color: string, verses: number[]) => void;
  /**
   * Whether the server-backed color row can start authorization or write with
   * an existing grant. The caller also checks the feature flag.
   */
  highlightsInteractive: boolean;
  /** Whether the just-in-time permission confirm dialog is open. */
  permissionDialogOpen: boolean;
  /** Controlled open-change for the permission confirm dialog. */
  onPermissionDialogOpenChange: (open: boolean) => void;
  /** User accepted the dialog → start the data-exchange grant (full-page redirect). */
  confirmPermissionDialog: () => void;
  /** User declined/dismissed the dialog → discard the pending highlight. */
  cancelPermissionDialog: () => void;
  /** Whether the sign-in introduction dialog is open (signed-out color tap). */
  signInDialogOpen: boolean;
  /** User accepted the sign-in dialog → start the sign-in redirect. */
  confirmSignInDialog: () => void;
  /** User declined/dismissed the sign-in dialog → discard the pending highlight. */
  cancelSignInDialog: () => void;
  /** A new Reader authorization replaces the pending highlight auth intent. */
  discardPendingAuthorization: () => void;
};

/**
 * Parses the fetched highlights into a verse→color map for the current scope,
 * exactly as `selectHighlightedVerses` expects the server side.
 */
function parseServerColors(
  highlights: { data?: { version_id: number; passage_id: string; color: string }[] } | null,
  versionId: number,
  chapterUsfm: string,
): ServerColors {
  const map: ServerColors = {};
  const versePrefix = `${chapterUsfm}.`;
  for (const highlight of highlights?.data ?? []) {
    if (highlight.version_id !== versionId) continue;
    if (!highlight.passage_id.startsWith(versePrefix)) continue;
    const normalizedColor = normalizeHighlightHex(highlight.color);
    if (normalizedColor === null) continue;
    const verse = parseInt(highlight.passage_id.slice(versePrefix.length), 10);
    if (verse > 0) map[verse] = normalizedColor;
  }
  return map;
}

function serverColorsEqual(a: ServerColors, b: ServerColors): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const key of aKeys) {
    if (a[Number(key)] !== b[Number(key)]) return false;
  }
  return true;
}

function buildHighlightIntent(
  versionId: number,
  book: string,
  chapter: string,
  color: string,
  verses: number[],
): BibleReaderHighlightIntent {
  const sorted = [...new Set(verses)].filter((verse) => verse > 0).sort((a, b) => a - b);
  return {
    versionId,
    book,
    chapter,
    verses: sorted,
    passageIds: sorted.map((verse) => `${book}.${chapter}.${verse}`),
    color: color.toLowerCase(),
  };
}

/**
 * BibleReader's seam onto highlights (YPE-1034 self-contained + YPE-3705 controlled).
 *
 * **Self-contained:** a THIN adapter over `bibleReaderHighlightsMachine` (PR-288):
 * it reads auth + flag + fetched highlights from React and feeds them to the
 * machine as events, exposes the machine's dialog states + write commands, and
 * derives the rendered verse map. All flow/write logic (optimistic overlay,
 * serialized writes, per-verse ownership, reconcile, auth flow, the vapor fix)
 * lives in the machine; see that file for the invariants and the statechart.
 * Server-backed reads require the feature flag and an authenticated session.
 * A Reader with authentication disabled also requires an existing grant.
 * With no auth provider the reader keeps the PR-1 posture: no fetch, no writes,
 * and a color tap never enters the auth flow — copy/share still work.
 *
 * **Controlled:** when `controlled` is set, the fetch stays disabled, the
 * machine is kept inert (`flagOn: false` — an enable guard, not a statechart
 * region), the render map is a pure projection of the host's `highlights` (via
 * `deriveHighlightedVerses`), and `apply` / `remove` emit intents with no
 * optimistic paint. Controlled mode bypasses `isHighlightsLive` — the color
 * row stays interactive so the public prop surface can ship while
 * self-contained remains dark (YPE-3705 ADR).
 */
export function useBibleReaderHighlights({
  versionId,
  book,
  chapter,
  retainedScope,
  authenticationEnabled,
  hostOwnsSignIn,
  controlled,
  onAuthRedirectStarted,
  onAuthRedirectFailed,
}: UseBibleReaderHighlightsOptions): UseBibleReaderHighlightsReturn {
  const isControlled = controlled !== undefined;

  // Read the auth context directly instead of `useYVAuth`, which throws when no
  // auth provider is mounted. No provider and signed out are the same state
  // here for the self-contained path: no fetch, no writes, nothing rendered.
  const authContext = useContext(YouVersionAuthContext);
  const highlightsOverride = useContext(YouVersionContext)?.hookOverrides?.useHighlights;
  const hasAuthProvider = authContext !== null;
  // A profile with no `userId` is not enough. `useHighlights` keys its cache by
  // account and does not fetch for an unidentified one, so treating this state
  // as authenticated would allow writes that no read can ever return: the POST
  // succeeds, the overlay paints, and the highlight is gone on the next load.
  // A host that supplies `userInfo` itself can produce this state, because
  // `userId` is optional on the profile.
  //
  // `isLoading` gates writes for the same reason: `useUserScope` withholds the
  // account scope while auth is loading, so the fetch is off. A profile that
  // still carries a `userId` in that window would otherwise let a POST through
  // that the withheld GET cannot show.
  const userId = authContext?.userInfo?.userId ?? null;
  const isAuthenticated = Boolean(authContext && !authContext.isLoading && userId);
  // Controlled mode keeps the machine disabled (provably inert) and never hits
  // the network — the dark-launch flag only gates the self-contained server path.
  const flagOn = !isControlled && isHighlightsLive();
  const {
    hasHighlightsPermission,
    invalidateHighlightsPermission,
    consumeDataExchangeReturn,
    startSignInForHighlights,
    startDataExchangeForHighlights,
  } = useHighlightAuthActions();
  const canUseHighlights = useSyncExternalStore(
    config.subscribeToAuthSessionChanges,
    () =>
      authenticationEnabled ||
      (flagOn &&
        isAuthenticated &&
        config.storedUserInfo?.id === userId &&
        hasHighlightsPermission()),
    () => authenticationEnabled,
  );
  const live = flagOn && isAuthenticated && canUseHighlights;

  const scope: HighlightScope = useMemo(
    () => ({ versionId, book, chapter }),
    [versionId, book, chapter],
  );
  const displayScope = retainedScope ?? scope;
  const isDisplayingRetainedChapter = !scopesEqual(scope, displayScope);
  const displayedVersionId = displayScope.versionId;
  const displayedChapterUsfm = `${displayScope.book}.${displayScope.chapter}`;
  const { highlights, createHighlight, deleteHighlight, refetch } = useHighlights(
    { version_id: displayedVersionId, passage_id: displayedChapterUsfm },
    { enabled: live },
  );
  // Warm the destination's existing account-scoped cache while the old passage
  // remains on screen. The display observer shares this request on handoff.
  const { highlights: destinationHighlights, refetch: refetchDestination } = useHighlights(
    { version_id: versionId, passage_id: `${book}.${chapter}` },
    { enabled: live && isDisplayingRetainedChapter },
  );

  // Stable refs so controlled apply/remove close over the latest callbacks
  // without re-creating the functions every render.
  const controlledRef = useRef(controlled);
  controlledRef.current = controlled;

  // A stable ref bag of the live SDK service closures. Passed once to the machine
  // via `input`; the machine reads `.current` at call time so it always sees the
  // latest closures without re-spawning. The ref is initialized with the first
  // render's services and then kept current each render (the "latest ref"
  // pattern) so freshness holds without a null-hole or re-spawn.
  const services: HighlightServices = {
    hostOverridesHighlights: !!highlightsOverride,
    createHighlight,
    deleteHighlight,
    refetch: () => {
      // Highlight writes target the requested scope even during navigation.
      if (isDisplayingRetainedChapter) refetchDestination();
      else refetch();
    },
    hasHighlightsPermission,
    getHighlightGrantId: () => config.highlightGrantId,
    getHighlightGrant: () => {
      // OAuth credentials can arrive before the matching profile during an account switch.
      if (config.hasMismatchedOAuthSession) return { userId: null, oauthGrantId: null };
      // A host override can manage credentials entirely outside SDK storage.
      // Never substitute that profile for a conflicting stored account.
      const storedId = config.storedUserInfo?.id;
      const hostId =
        authContext?.isHostControlled !== false && (highlightsOverride || config.accessToken)
          ? userId
          : null;
      return {
        userId: storedId ?? hostId,
        oauthGrantId: config.oauthGrantId,
      };
    },
    invalidateHighlightsPermission,
    consumeDataExchangeReturn,
    startSignInForHighlights: () =>
      startSignInForHighlights(
        undefined,
        !hostOwnsSignIn && authContext?.isHostControlled === false
          ? READER_SIGN_IN_SCOPES
          : undefined,
      ),
    startDataExchangeForHighlights,
    onAuthRedirectStarted,
    onAuthRedirectFailed,
  };
  const servicesRef = useRef(services);
  servicesRef.current = services;

  const actorRef = useActorRef(bibleReaderHighlightsMachine, {
    input: {
      services: servicesRef,
      scope,
      authenticationEnabled,
      // Enter resuming from AUTH_CHANGED after commit. Consuming consent can
      // notify mounted host components and must never run during render.
      flagOn: false,
      hasAuthProvider,
      isAuthenticated,
      userId,
    },
  });

  // ── Feed React-owned inputs to the machine ──────────────────────────────────
  useEffect(() => {
    actorRef.send({ type: 'AUTH_CHANGED', flagOn, hasAuthProvider, isAuthenticated, userId });
  }, [actorRef, flagOn, hasAuthProvider, isAuthenticated, userId]);

  useEffect(() => {
    actorRef.send({ type: 'SCOPE_CHANGED', scope });
  }, [actorRef, scope]);

  // Keep the same paint and machine input when a refresh returns equivalent verse colors.
  const latestServerColors = useMemo(
    () => parseServerColors(highlights, displayedVersionId, displayedChapterUsfm),
    [highlights, displayedVersionId, displayedChapterUsfm],
  );
  const [serverColors, setServerColors] = useState(latestServerColors);
  if (!serverColorsEqual(serverColors, latestServerColors)) {
    setServerColors(latestServerColors);
  }

  useEffect(() => {
    actorRef.send({
      type: 'HIGHLIGHTS_UPDATED',
      serverColors: isDisplayingRetainedChapter ? {} : serverColors,
    });
  }, [actorRef, isDisplayingRetainedChapter, serverColors]);

  // ── Rendered verse map ──────────────────────────────────────────────────────
  const overlay = useSelector(actorRef, (state) => state.context.overlay);
  const machineScope = useSelector(actorRef, (state) => state.context.scope);
  const machineUserId = useSelector(actorRef, (state) => state.context.userId);
  const highlightedVerses = useMemo(() => {
    // Controlled: pure projection from the host prop — no overlay, no fetch.
    if (isControlled) {
      return deriveHighlightedVerses(controlled?.highlights ?? [], versionId, book, chapter);
    }

    // Gate on `live`: sign-out or flag-off must render nothing this very render,
    // including optimistic overlay entries still in the machine.
    if (!live) return {};
    // Only apply the overlay when the machine's scope matches the current one.
    // On a synchronous scope change (before the SCOPE_CHANGED effect runs) the
    // machine scope still points at the old chapter, so the overlay is skipped
    // and the new chapter renders from server truth alone — verse numbers
    // collide across chapters.
    if (isDisplayingRetainedChapter || !scopesEqual(machineScope, scope)) {
      return { ...serverColors };
    }
    // Same window for an account swap: until the AUTH_CHANGED effect runs, the
    // machine still holds the previous account's overlay. Skip it, so the new
    // account never sees those entries, not even for one paint.
    if (machineUserId !== userId) return { ...serverColors };
    return selectHighlightedVerses(serverColors, overlay);
  }, [
    isControlled,
    isDisplayingRetainedChapter,
    controlled?.highlights,
    live,
    serverColors,
    overlay,
    machineScope,
    scope,
    machineUserId,
    userId,
    versionId,
    book,
    chapter,
  ]);

  const highlightedVersesRef = useRef(highlightedVerses);
  highlightedVersesRef.current = highlightedVerses;

  // ── Dialog state + commands ─────────────────────────────────────────────────
  const signInDialogOpen = useSelector(actorRef, (state) =>
    state.matches({ enabled: { flow: 'signInDialog' } }),
  );
  const permissionDialogOpen = useSelector(actorRef, (state) =>
    state.matches({ enabled: { flow: 'permissionDialog' } }),
  );

  const api = useMemo<
    Pick<
      UseBibleReaderHighlightsReturn,
      | 'apply'
      | 'remove'
      | 'onPermissionDialogOpenChange'
      | 'confirmPermissionDialog'
      | 'cancelPermissionDialog'
      | 'confirmSignInDialog'
      | 'cancelSignInDialog'
      | 'discardPendingAuthorization'
    >
  >(
    () => ({
      apply: (color, verses) => {
        const controlledInput = controlledRef.current;
        if (verses.length === 0) return 'noop';
        if (!isPaletteHighlightColor(color)) return 'noop';
        if (controlledInput !== undefined) {
          // Emit intent only — no optimistic paint (YPE-3705 ADR).
          controlledInput.onApply?.(
            buildHighlightIntent(scope.versionId, scope.book, scope.chapter, color, verses),
          );
          return 'applied';
        }
        actorRef.send({ type: 'TAP_COLOR', color, verses });
        return actorRef.getSnapshot().context.lastTapOutcome;
      },
      remove: (color, verses) => {
        const controlledInput = controlledRef.current;
        if (controlledInput !== undefined) {
          if (verses.length === 0) return;
          // Only clear verses currently rendered in this color — that's the
          // popover's per-color X semantics.
          const normalizedColor = color.toLowerCase();
          const rendered = highlightedVersesRef.current;
          const targetVerses = verses.filter((verse) => rendered[verse] === normalizedColor);
          if (targetVerses.length === 0) return;
          controlledInput.onRemove?.(
            buildHighlightIntent(
              scope.versionId,
              scope.book,
              scope.chapter,
              normalizedColor,
              targetVerses,
            ),
          );
          return;
        }
        actorRef.send({ type: 'REMOVE', color, verses });
      },
      onPermissionDialogOpenChange: (open) => {
        // Dismiss via outside-click / Escape is a decline: discard the pending
        // highlight but leave the verse selection untouched (the caller owns it).
        if (!open) actorRef.send({ type: 'CANCEL_PERMISSION' });
      },
      confirmPermissionDialog: () => actorRef.send({ type: 'CONFIRM_PERMISSION' }),
      cancelPermissionDialog: () => actorRef.send({ type: 'CANCEL_PERMISSION' }),
      confirmSignInDialog: () => actorRef.send({ type: 'CONFIRM_SIGN_IN' }),
      cancelSignInDialog: () => actorRef.send({ type: 'DECLINE_SIGN_IN' }),
      discardPendingAuthorization: () => actorRef.send({ type: 'DISCARD_AUTHORIZATION' }),
    }),
    [actorRef, scope],
  );

  return {
    highlightedVerses,
    noteHighlightColors:
      live && isDisplayingRetainedChapter
        ? parseServerColors(destinationHighlights, versionId, `${book}.${chapter}`)
        : highlightedVerses,
    // The caller also checks the feature flag. Without the Reader's auth flow,
    // the color row is useful only with a session and an existing grant.
    highlightsInteractive: hasAuthProvider && canUseHighlights,
    permissionDialogOpen,
    signInDialogOpen,
    ...api,
  };
}
