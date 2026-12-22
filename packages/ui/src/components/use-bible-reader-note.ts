'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import {
  getHttpStatus,
  NoteColorSchema,
  NoteVisibilitySchema,
  getSessionStorage,
  removeStorageItem,
  setStorageItem,
  YouVersionAPIUsers,
  YouVersionPlatformConfiguration as config,
  type CreateNote,
  type Note,
  type UpdateNote,
} from '@youversion/platform-core';
import {
  useCreateNote,
  useDeleteNote,
  useUpdateNote,
  YouVersionAuthContext,
} from '@youversion/platform-react-hooks';
import * as z from 'zod/mini';
import { buildPassageIds } from '@/lib/usfm-ranges';
import { getOwnShadowRoot } from '@/lib/shadow-root-host';
import { READER_SIGN_IN_SCOPES } from './bible-reader-auth';

const selectionSchema = z.object({
  versionId: z.int().check(z.positive()),
  book: z.string(),
  chapter: z.string(),
  verses: z.array(z.int().check(z.positive())).check(z.minLength(1)),
  reference: z.string(),
});

const editableFields = {
  text: z.string(),
  visibility: NoteVisibilitySchema,
  color: z.nullable(NoteColorSchema),
};

const draftSchema = z.object({
  selection: selectionSchema,
  requestId: z.uuid(),
  ownerId: z.nullable(z.string()),
  ...editableFields,
  original: z.optional(z.object({ id: z.string(), ...editableFields })),
  uncertainUpdate: z.optional(
    z.object({ text: z.boolean(), visibility: z.boolean(), color: z.boolean() }),
  ),
  sourceSelection: z.optional(selectionSchema),
  composerSelection: z.optional(selectionSchema),
  // Preserve the initial color through draft recovery so it is not an edit.
  initialColor: z.optional(z.nullable(NoteColorSchema)),
  initialColors: z.optional(z.array(NoteColorSchema)),
  colorChanged: z.optional(z.boolean()),
  recovery: z.optional(
    z.object({
      submitted: z.object({ ...editableFields, clearColor: z.optional(z.boolean()) }),
      savedNote: z.optional(
        z.object({
          id: z.string(),
          contentMayExist: z.boolean(),
          colorMayExist: z.optional(z.boolean()),
        }),
      ),
    }),
  ),
});

const handoffSchema = z.object({
  draft: z.optional(draftSchema),
  editDraft: z.optional(draftSchema),
  retainedDraft: z.optional(draftSchema),
  readerKey: z.string(),
  callbackReaderKey: z.optional(z.string()),
  state: z.string(),
  expiresAt: z.number(),
});
const HANDOFF_KEY = 'youversion-platform:pending-note';
const HANDOFF_LIFETIME = 10 * 60 * 1000;
const NOTE_REJECTION_STATUSES = [400, 401, 403, 404, 412, 413, 422, 429];

type NoteSelection = z.infer<typeof selectionSchema>;
export type NoteDraft = z.infer<typeof draftSchema>;
export type NoteDraftFields = Pick<NoteDraft, 'text' | 'visibility' | 'color'>;
export type DeleteNoteOutcome = 'dismiss' | 'failed';

export function hasNoteDraftChanges(draft: NoteDraft): boolean {
  if (draft.original) {
    return (
      draft.text !== draft.original.text ||
      draft.visibility !== draft.original.visibility ||
      draft.color !== draft.original.color
    );
  }
  return (
    !!draft.text ||
    draft.visibility !== 'private' ||
    draft.color !== (draft.initialColor ?? null) ||
    !!(draft.colorChanged && !draft.initialColor && draft.initialColors?.length)
  );
}

export function canSaveNoteDraft(draft: NoteDraft): boolean {
  if (draft.original && !draft.text && (draft.original.text || draft.uncertainUpdate?.text)) {
    return false;
  }
  return (
    hasNoteDraftChanges(draft) ||
    draft.recovery !== undefined ||
    draft.uncertainUpdate !== undefined
  );
}

/** The verses the reader acted from: an edit keeps its own selection apart from the note's verses. */
export function noteSourceSelection(draft: NoteDraft): NoteSelection {
  return draft.sourceSelection ?? draft.selection;
}

function hasPendingCreate(draft: NoteDraft): boolean {
  return !draft.original && (draft.recovery !== undefined || hasNoteDraftChanges(draft));
}

function restartDeletedNoteDraft(draft: NoteDraft | null, noteId: string, account: string) {
  if (draft?.ownerId !== account || draft.recovery?.savedNote?.id !== noteId) return undefined;
  return { ...draft, requestId: crypto.randomUUID(), recovery: undefined };
}

type Flow = {
  draft: NoteDraft;
  phase: 'authorize' | 'redirect' | 'compose' | 'save';
  focusNoteId?: string;
  failed?: boolean;
  editing?: boolean;
  deniedToken?: string;
};

type NoteInitialColors = {
  initialColor?: NoteDraftFields['color'];
  initialColors?: string[];
};

type OpenNoteOptions = NoteInitialColors & { source: 'save' | 'history' };

function createPristineDraft(
  selection: NoteSelection,
  ownerId: NoteDraft['ownerId'],
  { initialColor = null, initialColors = [] }: NoteInitialColors,
): NoteDraft {
  return {
    selection: selectionSchema.parse(selection),
    ownerId,
    requestId: crypto.randomUUID(),
    text: '',
    visibility: 'private',
    color: initialColor,
    initialColor,
    initialColors,
  };
}

type UseBibleReaderNoteResult = {
  flow: Flow | null;
  available: boolean;
  canCompose: boolean;
  authorizationFailed: boolean;
  restoredSelection: NoteSelection | null;
  clearRestoredSelection: () => void;
  open: (selection: NoteSelection, options: OpenNoteOptions) => void;
  edit: (note: Note, selection: NoteSelection, sourceSelection: NoteSelection) => void;
  remove: (
    note: Note,
    selection: NoteSelection,
    source: NoteSelection,
  ) => Promise<DeleteNoteOutcome>;
  authorize: () => Promise<void>;
  cancelAuthorization: () => void;
  change: (fields: Partial<NoteDraftFields>) => void;
  returnToComposer: (colors: NoteInitialColors) => void;
  dismiss: (intent: 'cancel' | 'discard') => void;
  save: () => Promise<void>;
};

// An OAuth return remounts the page. The Reader's placement distinguishes
// multiple instances even when they display the same passage.
function readerPosition(
  reader: HTMLElement,
  pathname = reader.ownerDocument.location?.pathname,
): string {
  const path: string[] = [];
  for (
    let node: Element | null = reader;
    node;
    node = node.parentElement ?? getOwnShadowRoot(node)?.host ?? null
  ) {
    if (node.id && !getOwnShadowRoot(node)) {
      path.unshift(`#${node.id}`);
      break;
    }
    const siblings = Array.from(node.parentNode?.children ?? []).filter(
      (sibling) => sibling.localName === node?.localName,
    );
    path.unshift(`${node.localName}:${siblings.indexOf(node)}`);
  }
  return JSON.stringify([pathname, ...path]);
}

function consumeNoteHandoff(
  readerKey: string,
  match?: { state: string; requestId: string },
  callbackState?: string | null,
) {
  const storage = getSessionStorage();
  const raw = storage?.getItem(HANDOFF_KEY);
  if (!raw) return null;
  try {
    const parsed = handoffSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const { draft: createDraft, editDraft, ...handoff } = parsed.data;
    const draft = editDraft ?? createDraft;
    if (!draft || (createDraft && editDraft) || !!draft.original !== !!editDraft) return null;
    if (
      handoff.readerKey !== readerKey &&
      (handoff.callbackReaderKey !== readerKey || handoff.state !== callbackState)
    )
      return null;
    if (match && (handoff.state !== match.state || draft.requestId !== match.requestId))
      return null;
    removeStorageItem(storage, HANDOFF_KEY);
    return handoff.expiresAt > Date.now() ? { ...handoff, draft } : null;
  } catch {
    return null;
  }
}

function readerToken(account: string | null) {
  return account ? config.getOAuthAccessToken(account, 'read_notes') : null;
}

function writerToken(account: string | null) {
  return account ? config.getOAuthAccessToken(account, 'write_notes') : null;
}

function matchesDraftOwner(
  owner: string | null,
  account: string | null,
  state: string | null,
  failedCallbackState?: string | null,
) {
  // A failed refresh can leave the initiating profile without credentials.
  // A verified failed callback can then clear its pending state. That proof is
  // useful for draft recovery only while the same signed-out attempt owns it.
  return (
    owner === account ||
    (account === null &&
      owner !== null &&
      state !== null &&
      config.storedUserInfo?.id === owner &&
      (YouVersionAPIUsers.isSignInPending(state) ||
        (state === failedCallbackState &&
          !config.accessToken &&
          !config.refreshToken &&
          !YouVersionAPIUsers.isSignInPending())))
  );
}

function sameSelection(left: NoteSelection, right: NoteSelection): boolean {
  return (
    left.versionId === right.versionId &&
    left.book === right.book &&
    left.chapter === right.chapter &&
    left.verses.length === right.verses.length &&
    left.verses.every((verse, index) => verse === right.verses[index])
  );
}

export function useBibleReaderNote({
  reader,
  listSelection,
  getSavedNote,
  enabled,
  authenticationEnabled,
  hostOwnsSignIn,
  persistHighlight = true,
  onSaved,
  onInvalidated,
  onAuthorizationCommitted,
}: {
  reader: RefObject<HTMLElement | null>;
  listSelection?: NoteSelection;
  getSavedNote: (id: string) => Note | undefined;
  enabled: boolean;
  authenticationEnabled: boolean;
  hostOwnsSignIn: boolean;
  persistHighlight?: boolean;
  onSaved: (selection: NoteSelection) => void;
  onInvalidated: (selection: NoteSelection) => void;
  onAuthorizationCommitted: () => void;
}): UseBibleReaderNoteResult {
  const auth = useContext(YouVersionAuthContext);
  const account = auth?.userInfo?.userId || null;
  const accountRevision = auth?.accountRevision ?? 0;
  const writeToken = useSyncExternalStore(
    config.subscribeToAuthSessionChanges,
    () => writerToken(account),
    () => null,
  );
  const lastAccountRevision = useRef(accountRevision);
  const authLoading = auth?.isLoading ?? false;
  const oauthCallbackState = auth?.oauthCallbackState;
  const oauthCallbackSuperseded = auth?.oauthCallbackSuperseded;
  const oauthFailedCallbackState = oauthCallbackSuperseded ? null : auth?.oauthFailedCallbackState;
  const canAuthorize =
    authenticationEnabled && enabled && auth?.isHostControlled === false && !hostOwnsSignIn;
  const createNote = useCreateNote();
  const updateNote = useUpdateNote();
  const deleteNote = useDeleteNote();
  const deleting = useRef(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [restoredSelection, setRestoredSelection] = useState<NoteSelection | null>(null);
  const clearRestoredSelection = useCallback(() => setRestoredSelection(null), []);
  const [authorizationFailed, setAuthorizationFailed] = useState(false);
  const retainedDraft = useRef<NoteDraft | null>(null);
  const currentFlow = useRef<Flow | null>(null);
  const handoffState = useRef<string | null>(null);
  const draftAuthorizationState = useRef<string | null>(null);
  const checkedHandoff = useRef(false);
  const latest = useRef({
    account,
    listSelection,
    getSavedNote,
    canAuthorize,
    oauthFailedCallbackState,
    onSaved,
    onInvalidated,
    onAuthorizationCommitted,
  });
  useLayoutEffect(() => {
    latest.current = {
      account,
      listSelection,
      getSavedNote,
      canAuthorize,
      oauthFailedCallbackState,
      onSaved,
      onInvalidated,
      onAuthorizationCommitted,
    };
  });

  function show(next: Flow | null) {
    currentFlow.current = next;
    setFlow(next);
  }

  // A pending create outranks any other retained draft; anything fills an empty slot.
  function retainDraft(draft: NoteDraft) {
    if (hasPendingCreate(draft) || !retainedDraft.current) retainedDraft.current = draft;
  }

  function invalidateDraft(draft: NoteDraft) {
    draftAuthorizationState.current = null;
    show(null);
    latest.current.onInvalidated(noteSourceSelection(draft));
  }

  function restoreAfterAuthorization(active: Flow, failed = false) {
    if (active.editing) {
      show({ ...active, phase: 'compose', failed: failed || active.failed });
      return;
    }
    retainDraft(active.draft);
    if (failed) setAuthorizationFailed(true);
    show(null);
  }

  useLayoutEffect(() => {
    const accountChanged = accountRevision !== lastAccountRevision.current;
    lastAccountRevision.current = accountRevision;
    if (authLoading && !accountChanged) return;
    const active = currentFlow.current;
    const retained = retainedDraft.current;
    const isInvalidated = (draft: NoteDraft | null | undefined): boolean =>
      !!draft?.ownerId &&
      (accountChanged ||
        !matchesDraftOwner(
          draft.ownerId,
          account,
          draftAuthorizationState.current,
          oauthFailedCallbackState,
        ));
    if (retained && isInvalidated(retained)) retainedDraft.current = null;
    const invalidated = active ? active.draft : retained;
    if (invalidated && isInvalidated(invalidated)) {
      invalidateDraft(invalidated);
      return;
    }
    if (!canAuthorize && active?.phase === 'authorize') restoreAfterAuthorization(active);
  }, [account, accountRevision, authLoading, canAuthorize, oauthFailedCallbackState]);

  useEffect(() => {
    if (authLoading || !canAuthorize || checkedHandoff.current || !reader.current) return;
    checkedHandoff.current = true;
    const returnedState = oauthCallbackState ?? oauthFailedCallbackState;
    const handoff = consumeNoteHandoff(
      readerPosition(reader.current),
      undefined,
      oauthCallbackSuperseded ? null : returnedState,
    );
    if (
      !handoff ||
      oauthCallbackSuperseded ||
      (returnedState
        ? returnedState !== handoff.state
        : !YouVersionAPIUsers.isSignInPending(handoff.state)) ||
      (handoff.draft.ownerId &&
        !matchesDraftOwner(handoff.draft.ownerId, account, handoff.state, oauthFailedCallbackState))
    ) {
      return;
    }
    const retained = handoff.retainedDraft;
    if (retained && retained.ownerId === handoff.draft.ownerId) {
      retainedDraft.current = retained;
      draftAuthorizationState.current = handoff.state;
    }
    if (!handoff.draft.original) setRestoredSelection(handoff.draft.selection);
    if (oauthCallbackState === handoff.state && writerToken(account)) {
      show({ phase: 'compose', draft: { ...handoff.draft, ownerId: account } });
    } else if (handoff.draft.original) {
      draftAuthorizationState.current = handoff.state;
      show({ phase: 'compose', draft: handoff.draft, failed: returnedState === handoff.state });
    } else {
      retainDraft(handoff.draft);
      draftAuthorizationState.current = handoff.state;
    }
  }, [
    account,
    authLoading,
    canAuthorize,
    oauthCallbackState,
    oauthFailedCallbackState,
    oauthCallbackSuperseded,
    reader,
  ]);

  useEffect(() => {
    // Browser Back can restore this same document without remounting the Reader.
    function onPageShow(event: PageTransitionEvent) {
      const active = currentFlow.current;
      const state = handoffState.current;
      if (!event.persisted || active?.phase !== 'redirect' || !state || !reader.current) return;
      handoffState.current = null;
      const handoff = consumeNoteHandoff(readerPosition(reader.current), {
        state,
        requestId: active.draft.requestId,
      });
      const ownerId = active.draft.ownerId;
      if (
        !YouVersionAPIUsers.isSignInPending(state) ||
        (config.storedUserInfo?.id || null) !== ownerId ||
        !matchesDraftOwner(ownerId, latest.current.account, state)
      ) {
        invalidateDraft(active.draft);
      } else if (handoff && latest.current.canAuthorize) {
        restoreAfterAuthorization(active);
      } else {
        show(null);
      }
    }

    globalThis.window?.addEventListener('pageshow', onPageShow);
    return () => globalThis.window?.removeEventListener('pageshow', onPageShow);
  }, [reader]);

  function open(selection: NoteSelection, { source, ...colors }: OpenNoteOptions) {
    if (authLoading || currentFlow.current || selection.verses.length === 0) return;
    const token = writerToken(account);
    if (!token && !canAuthorize) return;
    const retained = retainedDraft.current;
    // Re-read the passage color for pristine canceled drafts. Keep user edits
    // and uncertain saves bound to their original draft and request ID.
    const reusableDraft =
      retained &&
      hasPendingCreate(retained) &&
      sameSelection(retained.selection, selection) &&
      (!retained.ownerId ||
        matchesDraftOwner(
          retained.ownerId,
          account,
          draftAuthorizationState.current,
          oauthFailedCallbackState,
        ));
    if (!reusableDraft && !globalThis.crypto?.randomUUID) {
      setAuthorizationFailed(true);
      return;
    }
    if (reusableDraft || source === 'save') retainedDraft.current = null;
    if (!reusableDraft && !retainedDraft.current) draftAuthorizationState.current = null;
    setAuthorizationFailed(false);
    const draft = reusableDraft
      ? { ...retained, ownerId: retained.ownerId ?? account }
      : createPristineDraft(selection, account, colors);
    show({ phase: token ? 'compose' : 'authorize', draft });
    if (!token && account) void authorize();
  }

  function edit(note: Note, selection: NoteSelection, sourceSelection: NoteSelection) {
    const active = currentFlow.current;
    if (
      !enabled ||
      !account ||
      authLoading ||
      !readerToken(account) ||
      (!writerToken(account) && !canAuthorize) ||
      (active && (active.phase !== 'compose' || active.draft.original?.id === note.id)) ||
      !globalThis.crypto?.randomUUID
    )
      return;
    const original = {
      id: note.id,
      text: note.content.replace(/\r\n?/g, '\n'),
      visibility: note.status,
      color: note.color?.toLowerCase() ?? null,
    };
    const { text, visibility, color } = original;
    if (!retainedDraft.current) draftAuthorizationState.current = null;
    setAuthorizationFailed(false);
    show({
      phase: 'compose',
      draft: {
        selection,
        sourceSelection,
        ownerId: account,
        requestId: crypto.randomUUID(),
        original,
        // After a deletion the composer can target a wider passage than the
        // Reader selection we still need to clear on save or sign-out.
        composerSelection: active?.draft.selection,
        text,
        visibility,
        color,
      },
    });
  }

  function cancelAuthorization() {
    const active = currentFlow.current;
    if (active?.phase === 'authorize') restoreAfterAuthorization(active);
  }

  async function authorize() {
    const active = currentFlow.current;
    const readerElement = reader.current;
    if (active?.phase !== 'authorize' || !canAuthorize || !readerElement) return;
    const readerKey = readerPosition(readerElement);
    const redirect = { ...active, phase: 'redirect' } as const;
    const previousState = draftAuthorizationState.current;
    show(redirect);
    try {
      const redirectUri = auth?.redirectUri ?? window.location.href;
      const callbackHref = new URL(redirectUri).href;
      // The Core authorize URL removes a trailing slash from the complete URI.
      const callback = new URL(
        callbackHref.endsWith('/') ? callbackHref.slice(0, -1) : callbackHref,
      );
      const callbackReaderKey =
        callback.origin === window.location.origin
          ? readerPosition(readerElement, callback.pathname)
          : undefined;
      await YouVersionAPIUsers.signIn(redirectUri, READER_SIGN_IN_SCOPES, undefined, (state) => {
        if (
          currentFlow.current !== redirect ||
          !matchesDraftOwner(
            redirect.draft.ownerId,
            latest.current.account,
            previousState,
            latest.current.oauthFailedCallbackState,
          ) ||
          !latest.current.canAuthorize ||
          (config.storedUserInfo?.id || null) !== redirect.draft.ownerId
        ) {
          throw new Error('The Reader account changed before authorization');
        }
        const retained = retainedDraft.current;
        const stored = setStorageItem(
          getSessionStorage(),
          HANDOFF_KEY,
          JSON.stringify({
            // Older SDKs require `draft` and would restore an edit there as a new note.
            ...(redirect.draft.original
              ? { editDraft: redirect.draft }
              : { draft: redirect.draft }),
            retainedDraft: retained?.ownerId === redirect.draft.ownerId ? retained : undefined,
            readerKey,
            callbackReaderKey,
            state,
            expiresAt: Date.now() + HANDOFF_LIFETIME,
          }),
        );
        if (!stored) throw new Error('The pending note could not be saved for authorization');
        handoffState.current = state;
        draftAuthorizationState.current = state;
        latest.current.onAuthorizationCommitted();
      });
    } catch {
      if (currentFlow.current !== redirect) return;
      draftAuthorizationState.current = previousState;
      if (handoffState.current) {
        consumeNoteHandoff(readerKey, {
          state: handoffState.current,
          requestId: active.draft.requestId,
        });
        handoffState.current = null;
      }
      restoreAfterAuthorization(active, true);
    }
  }

  function change(fields: Partial<NoteDraftFields>) {
    const active = currentFlow.current;
    if (active?.phase === 'compose') {
      const draft = { ...active.draft, ...fields };
      if (fields.color !== undefined) draft.colorChanged = true;
      show({ ...active, draft, focusNoteId: undefined });
    }
  }

  async function remove(
    note: Note,
    selection: NoteSelection,
    source: NoteSelection,
  ): Promise<DeleteNoteOutcome> {
    const active = currentFlow.current;
    if (
      !enabled ||
      !account ||
      !readerToken(account) ||
      authLoading ||
      deleting.current ||
      (active && active.phase !== 'compose')
    ) {
      return 'failed';
    }
    const token = writerToken(account);
    const revision = accountRevision;
    const isSameAccount = () =>
      lastAccountRevision.current === revision && latest.current.account === account;
    // List deletes have no draft. A late denial must still belong to the open list.
    const isCurrent = () =>
      currentFlow.current === active &&
      latest.current.listSelection === listSelection &&
      isSameAccount();
    function requestAuthorization(): DeleteNoteOutcome {
      // A delayed denial can arrive after this account lost access to the saved text.
      if (!latest.current.canAuthorize || !isCurrent() || !readerToken(account)) return 'failed';
      // Only a list delete needs to build a draft. A delayed storage event
      // can clear the notes cache while the current draft is still valid.
      if (!active) {
        const currentNote = latest.current.getSavedNote(note.id);
        if (!currentNote) return 'failed';
        edit(currentNote, selection, source);
      }
      const pending = currentFlow.current;
      if (!pending) return 'failed';
      // OAuth can remount the Reader. Restore the composer, then require a fresh confirmation.
      show({ ...pending, phase: 'authorize', editing: true });
      void authorize();
      return 'dismiss';
    }
    if (!token) return requestAuthorization();
    const grantId = config.oauthGrantId;
    // Also remember temporary access loss, even if the same grant is restored.
    let accessLost = false;
    const unsubscribe = config.subscribeToAuthSessionChanges((change) => {
      const lostGrantId = change?.notesAccessLostGrantId;
      const differentGrant =
        grantId !== null && lostGrantId !== undefined && lostGrantId !== grantId;
      if (
        (change?.notesAccessLostFor === account && !differentGrant) ||
        change?.notesAccessLostFor === null ||
        !writerToken(account)
      )
        accessLost = true;
    });
    deleting.current = true;
    try {
      await deleteNote(note.id, token);
      if (!isSameAccount()) return 'dismiss';

      // A confirmed create can be deleted before its draft's follow-up update succeeds.
      const retained = restartDeletedNoteDraft(retainedDraft.current, note.id, account);
      if (retained) retainedDraft.current = retained;
      const current = currentFlow.current;
      const restarted =
        current?.phase === 'compose' && restartDeletedNoteDraft(current.draft, note.id, account);
      if (restarted) {
        show({ phase: 'compose', draft: restarted });
      } else if (current === active && active?.draft.original?.id === note.id) {
        const draft = active.draft;
        const fields: NoteDraftFields = hasNoteDraftChanges(draft)
          ? { text: draft.text, visibility: draft.visibility, color: draft.color }
          : { text: '', visibility: 'private', color: null };
        show({
          phase: 'compose',
          draft: { ...draft, ...fields, original: undefined, uncertainUpdate: undefined },
        });
      }
      return 'dismiss';
    } catch (error) {
      const status = getHttpStatus(error);
      if (status !== 401 && status !== 403) return 'failed';
      const currentToken = writerToken(account);
      if (accessLost || config.oauthGrantId !== grantId || !currentToken) return 'dismiss';
      // A routine refresh keeps the grant. Let the reader retry with the new token.
      if (currentToken !== token) return 'failed';
      return requestAuthorization();
    } finally {
      unsubscribe();
      deleting.current = false;
    }
  }

  function returnToComposer(colors: NoteInitialColors) {
    const active = currentFlow.current;
    if (active?.phase !== 'compose' || !active.draft.original) return;
    const { original, ownerId, composerSelection, sourceSelection } = active.draft;
    if (!composerSelection) return;
    show({
      phase: 'compose',
      focusNoteId: original.id,
      draft: {
        ...createPristineDraft(composerSelection, ownerId, colors),
        sourceSelection,
      },
    });
  }

  function dismiss(intent: 'cancel' | 'discard') {
    const active = currentFlow.current;
    if (active?.phase !== 'compose') return;
    // A pristine create still ties its verse selection to the signed-in account.
    if (intent === 'cancel' && !active.draft.original) retainDraft(active.draft);
    if (!retainedDraft.current) draftAuthorizationState.current = null;
    show(null);
  }

  async function save() {
    const active = currentFlow.current;
    if (
      active?.phase !== 'compose' ||
      !canSaveNoteDraft(active.draft) ||
      authLoading ||
      !matchesDraftOwner(
        active.draft.ownerId,
        account,
        draftAuthorizationState.current,
        oauthFailedCallbackState,
      )
    )
      return;
    const token = writerToken(account);
    if (!token || token === active.deniedToken) {
      show({
        ...active,
        phase: canAuthorize ? 'authorize' : 'compose',
        editing: true,
        failed: true,
      });
      if (canAuthorize && account) await authorize();
      return;
    }
    const draft = active.draft;
    const saving = { draft, phase: 'save' } as const;
    show(saving);
    const { selection, text, color, visibility, requestId, ownerId, recovery, original } = draft;
    const clearColor =
      persistHighlight &&
      !!draft.colorChanged &&
      color === null &&
      (!!draft.initialColor || !!draft.initialColors?.length);
    const submitted = recovery?.submitted ?? { text, color, visibility, clearColor };
    let savedNote = recovery?.savedNote;
    let patchToken: string | null = null;
    let patchColor: string | null | undefined;
    let attemptedUpdate: NoteDraft['uncertainUpdate'];
    const isCurrent = () =>
      currentFlow.current === saving &&
      latest.current.account === ownerId &&
      config.storedUserInfo?.id === ownerId;
    try {
      if (original) {
        // A lost response leaves these fields unknown until a successful PATCH.
        // Include them even if the editor now shows their original values.
        attemptedUpdate = {
          text: text !== original.text || !!draft.uncertainUpdate?.text,
          visibility: visibility !== original.visibility || !!draft.uncertainUpdate?.visibility,
          color: persistHighlight && (color !== original.color || !!draft.uncertainUpdate?.color),
        };
        const update: UpdateNote = {};
        if (attemptedUpdate.text) update.content = text;
        if (attemptedUpdate.visibility) update.status = visibility;
        if (attemptedUpdate.color) update.color = color;
        const note = await updateNote(original.id, update, token);
        if (note.id !== original.id)
          throw new Error('The updated note ID does not match the saved note');
      } else if (!savedNote) {
        const request: CreateNote = {
          request_id: requestId,
          content: submitted.text,
          status: submitted.visibility,
          passage: {
            version_id: selection.versionId,
            passage_id: buildPassageIds(selection.book, selection.chapter, selection.verses).join(
              '+',
            ),
          },
        };
        if (persistHighlight && (submitted.color || submitted.clearColor))
          request.color = submitted.color;
        const note = await createNote(request, token);
        if (!isCurrent()) return;
        // Only edits made after an uncertain create need reconciliation. A
        // successful response may normalize the submitted fields.
        if (
          submitted.text !== text ||
          submitted.visibility !== visibility ||
          submitted.color !== color ||
          !!submitted.clearColor !== clearColor
        ) {
          savedNote = { id: note.id, contentMayExist: note.content.length > 0 };
        }
      }
      if (savedNote) {
        // Recheck the live scope after the create round trip and before updating.
        patchToken = writerToken(ownerId);
        if (!patchToken) throw new Error('An access token is required to finish saving the note');
        if (!text && savedNote.contentMayExist) {
          throw new Error('The Notes API cannot clear saved note text');
        }
        const update: UpdateNote = { status: visibility };
        // Omission preserves untouched inherited colors. Null is only a clear or
        // reconciliation of a color that an uncertain create or update may have written.
        if (
          persistHighlight &&
          (color !== null ||
            clearColor ||
            submitted.color ||
            submitted.clearColor ||
            savedNote.colorMayExist)
        )
          update.color = color;
        if (text) update.content = text;
        patchColor = update.color;
        const note = await updateNote(savedNote.id, update, patchToken);
        if (note.id !== savedNote.id) {
          throw new Error('The updated note ID does not match the saved note');
        }
      }
    } catch (error) {
      if (isCurrent()) {
        const status = getHttpStatus(error);
        const deniedToken = status === 401 || status === 403 ? (patchToken ?? token) : undefined;
        const rejected = status !== undefined && NOTE_REJECTION_STATUSES.includes(status);
        // Replaying a create for a deleted note returns 404. A failed Bible version
        // lookup or follow-up PATCH does not tell us whether the create took effect.
        const missingCreate =
          !original && !!recovery && !savedNote && getHttpStatus(error, { method: 'POST' }) === 404;
        // Definitive validation rejections permit corrected fields under the same request ID.
        const invalidSubmission = status === 400 || status === 413 || status === 422;
        const keepSubmission =
          !rejected || (recovery !== undefined && !invalidSubmission && !missingCreate);
        // A lost update may already have changed the note. Retry the desired
        // fields against this ID, even if the user restored the create values.
        if (savedNote && patchToken && !rejected) {
          savedNote = {
            ...savedNote,
            contentMayExist: savedNote.contentMayExist || !!text,
            colorMayExist: savedNote.colorMayExist || !!patchColor,
          };
        }
        show({
          phase: 'compose',
          draft: {
            ...draft,
            requestId: missingCreate ? crypto.randomUUID() : requestId,
            uncertainUpdate: !rejected && attemptedUpdate ? attemptedUpdate : draft.uncertainUpdate,
            recovery:
              !original && (savedNote || keepSubmission) ? { submitted, savedNote } : undefined,
          },
          failed: true,
          deniedToken,
        });
      }
      return;
    }
    if (!isCurrent()) return;
    show(null);
    latest.current.onSaved(noteSourceSelection(draft));
  }

  const visibleFlow =
    !enabled ||
    (flow?.draft.ownerId &&
      !matchesDraftOwner(
        flow.draft.ownerId,
        account,
        draftAuthorizationState.current,
        oauthFailedCallbackState,
      ))
      ? null
      : flow;
  const canCompose = enabled && !authLoading && !!writeToken;
  return {
    flow: visibleFlow,
    available: canCompose || (!authLoading && canAuthorize),
    canCompose,
    authorizationFailed,
    restoredSelection,
    clearRestoredSelection,
    open,
    edit,
    remove,
    authorize,
    cancelAuthorization,
    change,
    returnToComposer,
    dismiss,
    save,
  };
}
