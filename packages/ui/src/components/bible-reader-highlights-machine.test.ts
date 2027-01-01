/**
 * @vitest-environment jsdom
 *
 * Direct unit coverage for `bibleReaderHighlightsMachine`'s writeIntent
 * lifecycle (the per-verse ownership tokens that gate reconcile/overlay
 * settlement): settled writes release their claim, a scope change clears stale
 * claims so an old-scope write can't pollute the new scope, and a newer write's
 * claim survives an older write's settle on the same verse. Drives the machine
 * with `createActor` and controlled service promises — no React.
 */
import { createActor } from 'xstate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appendPendingHighlight,
  peekPendingHighlights,
  readPendingHighlights,
} from '@/lib/pending-highlight';
import {
  bibleReaderHighlightsMachine,
  type HighlightScope,
  type HighlightServices,
  type HighlightServicesRef,
} from './bible-reader-highlights-machine';

function httpError(status: number, method = 'POST'): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, method });
}

type Deferred = { promise: Promise<void>; resolve: () => void };
function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type MachineTestServices = {
  ref: HighlightServicesRef;
  refetch: ReturnType<typeof vi.fn>;
};

function makeServices(overrides: Partial<HighlightServices> = {}): MachineTestServices {
  const refetch = vi.fn();
  const services: HighlightServices = {
    createHighlight: vi.fn().mockResolvedValue(undefined),
    deleteHighlight: vi.fn().mockResolvedValue(undefined),
    refetch,
    isCurrentAccount: () => true,
    hasHighlightsPermission: () => true,
    invalidateHighlightsPermission: vi.fn(),
    consumeDataExchangeReturn: () => null,
    startSignInForHighlights: vi.fn().mockResolvedValue(undefined),
    startDataExchangeForHighlights: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ref: { current: services }, refetch };
}

const scopeJHN3: HighlightScope = { versionId: 111, book: 'JHN', chapter: '3' };
const scopeJHN4: HighlightScope = { versionId: 111, book: 'JHN', chapter: '4' };

function startMachine(
  ref: HighlightServicesRef,
  scope: HighlightScope = scopeJHN3,
  authenticationEnabled = true,
) {
  const actor = createActor(bibleReaderHighlightsMachine, {
    input: {
      services: ref,
      authenticationEnabled,
      scope,
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: true,
      userId: 'user-a',
    },
  });
  actor.start();
  return actor;
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('bibleReaderHighlightsMachine — writeIntent lifecycle', () => {
  it.each(['apply', 'remove'] as const)(
    'keeps a successful %s when a sibling denial cancels a queued recolor without prompts',
    async (kind) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const write = vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(httpError(401, kind === 'apply' ? 'POST' : 'DELETE'));
      const { ref, refetch } = makeServices({
        createHighlight: kind === 'apply' ? write : vi.fn(),
        deleteHighlight: kind === 'remove' ? write : vi.fn(),
      });
      const actor = startMachine(ref, scopeJHN3, false);
      if (kind === 'remove') {
        actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 2: 'ffec5b', 5: 'ffec5b' } });
      }
      actor.send({
        type: kind === 'apply' ? 'TAP_COLOR' : 'REMOVE',
        color: 'ffec5b',
        verses: [2, 5],
      });
      actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
      expect(actor.getSnapshot().context.overlay[2]).toBe('b4ffc1');

      await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
      const { overlay, writeIntent } = actor.getSnapshot().context;
      expect(overlay).toEqual({ 2: kind === 'apply' ? 'ffec5b' : null });
      expect(writeIntent.size).toBe(0);
      expect(ref.current.createHighlight).toHaveBeenCalledTimes(kind === 'apply' ? 2 : 0);
      expect(refetch).not.toHaveBeenCalled();
      expect(peekPendingHighlights()).toEqual([]);
      actor.stop();
    },
  );

  it.each(['apply', 'remove'] as const)(
    'restores an earlier %s when a later denial cancels its queued recolor',
    async (kind) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const first = deferred();
      const write = vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockRejectedValueOnce(httpError(401));
      const { ref, refetch } = makeServices({ createHighlight: write, deleteHighlight: write });
      const actor = startMachine(ref, scopeJHN3, false);
      if (kind === 'remove') {
        actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 2: 'ffec5b' } });
      }
      actor.send({ type: kind === 'apply' ? 'TAP_COLOR' : 'REMOVE', color: 'ffec5b', verses: [2] });
      actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [5] });
      actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
      first.resolve();
      await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
      expect(write).toHaveBeenCalledTimes(2);
      expect(refetch).toHaveBeenCalledTimes(1);
      const saved = { 2: kind === 'apply' ? 'ffec5b' : null };
      expect(actor.getSnapshot().context.overlay).toEqual(saved);

      // A 401 preserves the grant. A second denied edit still needs the original value.
      write.mockRejectedValueOnce(httpError(401));
      actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
      await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
      expect(write).toHaveBeenCalledTimes(3);
      expect(actor.getSnapshot().context.overlay).toEqual(saved);
      actor.stop();
    },
  );

  it.each([
    {
      source: 'local filter',
      error: Object.assign(new Error('Excluded version'), { status: 403 }),
    },
    { source: 'catalog', error: httpError(403, 'GET') },
  ])(
    'keeps the next allowed edit when the $source refuses the previous version',
    async ({ error }) => {
      vi.spyOn(console, 'error').mockImplementation(vi.fn());
      const lookup = deferred();
      const createHighlight = vi
        .fn()
        .mockImplementationOnce(async () => {
          await lookup.promise;
          throw error;
        })
        .mockResolvedValue(undefined);
      const { ref, refetch } = makeServices({ createHighlight });
      const actor = startMachine(ref, scopeJHN3, false);
      actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [2] });
      actor.send({ type: 'SCOPE_CHANGED', scope: { ...scopeJHN3, versionId: 222 } });
      actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [8] });
      lookup.resolve();
      await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
      expect(ref.current.invalidateHighlightsPermission).not.toHaveBeenCalled();
      expect(createHighlight).toHaveBeenNthCalledWith(2, {
        version_id: 222,
        passage_id: 'JHN.3.8',
        color: 'b4ffc1',
      });
      expect(refetch).toHaveBeenCalledOnce();
      actor.stop();
    },
  );

  it('supersedes only the removed verses in the matching pending passage', async () => {
    appendPendingHighlight({
      ...scopeJHN3,
      verses: [2, 3],
      color: 'ffec5b',
      timestamp: Date.now(),
    });
    const { ref } = makeServices();
    const actor = startMachine(ref, scopeJHN4, false);
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
    actor.send({ type: 'SCOPE_CHANGED', scope: scopeJHN3 });
    actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 3: 'b4ffc1' } });
    actor.send({ type: 'REMOVE', color: 'b4ffc1', verses: [3] });
    await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
    expect(readPendingHighlights()).toEqual([
      expect.objectContaining({ ...scopeJHN3, verses: [2] }),
    ]);
    actor.stop();
  });

  it('leaves pending verses alone when a stale account tries to remove a highlight', () => {
    const pending = { ...scopeJHN3, verses: [3], color: 'ffec5b', timestamp: Date.now() };
    appendPendingHighlight(pending);
    const { ref } = makeServices({ isCurrentAccount: () => false });
    const actor = startMachine(ref, scopeJHN3, false);
    actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 3: 'b4ffc1' } });
    actor.send({ type: 'REMOVE', color: 'b4ffc1', verses: [3] });
    expect(ref.current.deleteHighlight).not.toHaveBeenCalled();
    expect(readPendingHighlights()).toEqual([pending]);
    actor.stop();
  });

  it('checks the shared grant again for removals and queued writes without prompts', async () => {
    const first = deferred();
    let granted = true;
    const createHighlight = vi.fn().mockReturnValue(first.promise);
    const deleteHighlight = vi.fn();
    const { ref, refetch } = makeServices({
      hasHighlightsPermission: () => granted,
      createHighlight,
      deleteHighlight,
    });
    const actor = startMachine(ref, scopeJHN3, false);
    actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 1: 'ffec5b' } });
    actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [2] });
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
    granted = false;
    actor.send({ type: 'REMOVE', color: 'ffec5b', verses: [1] });
    expect(actor.getSnapshot().context.overlay).toEqual({ 2: 'b4ffc1' });
    first.resolve();
    await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
    expect(createHighlight).toHaveBeenCalledTimes(1);
    expect(deleteHighlight).not.toHaveBeenCalled();
    expect(refetch).not.toHaveBeenCalled();
    expect(actor.getSnapshot().context.overlay).toEqual({ 2: 'ffec5b' });
    actor.stop();
  });

  it('releases a verse writeIntent entry once its write settles', async () => {
    const { ref, refetch } = makeServices();
    const actor = startMachine(ref);

    actor.send({ type: 'TAP_COLOR', color: 'FFEC5B', verses: [16] });
    // Claimed synchronously before the write settles.
    expect(actor.getSnapshot().context.writeIntent.get(16)).toBeDefined();

    await vi.waitFor(() => expect(refetch).toHaveBeenCalled());

    const ctx = actor.getSnapshot().context;
    expect(ctx.writeIntent.has(16)).toBe(false);
    expect(ctx.reconcile.get(16)).toEqual({ op: 'apply', color: 'ffec5b' });
    actor.stop();
  });

  it('does not let an old-scope write pollute the new scope after SCOPE_CHANGED', async () => {
    const pending = deferred();
    const createHighlight = vi.fn().mockReturnValue(pending.promise);
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);

    actor.send({ type: 'TAP_COLOR', color: 'FFEC5B', verses: [16] });
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalled());
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'ffec5b' });

    // Navigate to a new chapter while the old-scope write is still in flight.
    actor.send({ type: 'SCOPE_CHANGED', scope: scopeJHN4 });
    expect(actor.getSnapshot().context.overlay).toEqual({});
    expect(actor.getSnapshot().context.writeIntent.size).toBe(0);

    // The old-scope (JHN.3) write settles after the scope change.
    pending.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled());

    // Verse 16 in the NEW scope must be untouched by the JHN.3 write.
    const ctx = actor.getSnapshot().context;
    expect(ctx.reconcile.size).toBe(0);
    expect(ctx.overlay).toEqual({});
    expect(ctx.writeIntent.size).toBe(0);
    actor.stop();
  });

  it("preserves a newer write's claim when an older write settles on the same verse", async () => {
    const first = deferred();
    const second = deferred();
    const queued = [first, second];
    let callIndex = 0;
    const createHighlight = vi.fn().mockImplementation(() => queued[callIndex++]!.promise);
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);

    // Write A: apply pink to verse 16 (goes in flight).
    actor.send({ type: 'TAP_COLOR', color: 'ffcff8', verses: [16] });
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(1));
    const claimA = actor.getSnapshot().context.writeIntent.get(16);
    expect(claimA).toBeDefined();

    // Write B: re-claim verse 16 with green while A is still in flight (queued).
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [16] });
    const claimB = actor.getSnapshot().context.writeIntent.get(16);
    expect(claimB).toBeDefined();
    expect(claimB).not.toBe(claimA);
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });

    // A settles: it must not delete B's claim or reconcile verse 16.
    first.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    const afterA = actor.getSnapshot().context;
    expect(afterA.writeIntent.get(16)).toBe(claimB);
    expect(afterA.reconcile.has(16)).toBe(false);
    expect(afterA.overlay).toEqual({ 16: 'b4ffc1' });

    // B settles: it cleans up its own claim and registers its reconcile entry.
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(2));
    second.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));
    const afterB = actor.getSnapshot().context;
    expect(afterB.writeIntent.has(16)).toBe(false);
    expect(afterB.reconcile.get(16)).toEqual({ op: 'apply', color: 'b4ffc1' });
    actor.stop();
  });
});

describe('bibleReaderHighlightsMachine — pending stash on lost permission', () => {
  it('preserves BOTH intents when two queued apply writes each lose permission', async () => {
    // The exact review scenario: tap color A on verses 1-3, then color B on 4-6
    // before the first write settles; both 401. A single-slot stash would let the
    // second settle overwrite the first, losing color A after the re-grant.
    const createHighlight = vi.fn().mockRejectedValue(httpError(401));
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);
    vi.spyOn(console, 'error').mockImplementation(vi.fn());

    // Both taps issued before either write settles: A is writing, B is queued.
    actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [1, 2, 3] });
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [4, 5, 6] });

    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));

    const stash = peekPendingHighlights();
    expect(stash).toHaveLength(2);
    // Verse-level ordering deterministic: first-queued (A) first.
    expect(stash[0]).toMatchObject({ verses: [1, 2, 3], color: 'ffec5b' });
    expect(stash[1]).toMatchObject({ verses: [4, 5, 6], color: 'b4ffc1' });
    actor.stop();
  });

  it('keeps a sibling’s stashed intent when a later write fails with a network/5xx error', async () => {
    // Write 1 (color A) 401s and stashes; write 2 (color B) then fails 5xx. The
    // 5xx path must NOT clear the stash — write 2 never stashed anything of its
    // own, and write 1's intent must survive to resume after the re-grant.
    const createHighlight = vi
      .fn()
      .mockRejectedValueOnce(httpError(401))
      .mockRejectedValueOnce(httpError(500));
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);
    vi.spyOn(console, 'error').mockImplementation(vi.fn());

    actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [1, 2, 3] });
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [4, 5, 6] });

    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));

    const stash = peekPendingHighlights();
    expect(stash).toHaveLength(1);
    expect(stash[0]).toMatchObject({ verses: [1, 2, 3], color: 'ffec5b' });
    // The 5xx write's verses were never stashed.
    expect(stash.some((entry) => entry.verses.includes(4))).toBe(false);
    actor.stop();
  });

  it('re-applies every stashed entry after a restart with permission granted', async () => {
    // Two entries survived a data-exchange redirect; on the granted return the
    // machine restarts and must resume ALL of them, not just the last.
    const now = Date.now();
    appendPendingHighlight(
      {
        verses: [1, 2, 3],
        color: 'ffec5b',
        versionId: 111,
        book: 'JHN',
        chapter: '3',
        timestamp: now,
      },
      now,
    );
    appendPendingHighlight(
      {
        verses: [4, 5, 6],
        color: 'b4ffc1',
        versionId: 111,
        book: 'JHN',
        chapter: '3',
        timestamp: now,
      },
      now,
    );
    const createHighlight = vi
      .fn<HighlightServices['createHighlight']>()
      .mockImplementation(async (data) => data);
    const { ref } = makeServices({ createHighlight });
    const actor = startMachine(ref);

    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(2));

    const passages = createHighlight.mock.calls.map(([payload]) => payload.passage_id);
    expect(passages).toEqual(['JHN.3.1-3', 'JHN.3.4-6']);
    // Both colors painted in the same-scope overlay.
    expect(actor.getSnapshot().context.overlay).toEqual({
      1: 'ffec5b',
      2: 'ffec5b',
      3: 'ffec5b',
      4: 'b4ffc1',
      5: 'b4ffc1',
      6: 'b4ffc1',
    });
    // Pending consumed once resumed.
    expect(readPendingHighlights()).toEqual([]);
    actor.stop();
  });
});

describe('bibleReaderHighlightsMachine — account change', () => {
  it('clears the optimistic overlay when the account changes without a sign-out', async () => {
    const pending = deferred();
    const createHighlight = vi.fn().mockReturnValue(pending.promise);
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);

    actor.send({ type: 'TAP_COLOR', color: 'FFEC5B', verses: [16] });
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalled());
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'ffec5b' });

    // A host that owns `userInfo` can swap user A for user B directly.
    // `isAuthenticated` stays true, so only the id shows the change.
    actor.send({
      type: 'AUTH_CHANGED',
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: true,
      userId: 'user-b',
    });
    const swapped = actor.getSnapshot().context;
    expect(swapped.overlay).toEqual({});
    expect(swapped.writeIntent.size).toBe(0);
    expect(swapped.userId).toBe('user-b');

    // The previous request may finish, but its writer is already detached.
    expect(actor.getSnapshot().matches({ enabled: { writer: 'idle' } })).toBe(true);
    pending.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refetch).not.toHaveBeenCalled();
    const ctx = actor.getSnapshot().context;
    expect(ctx.overlay).toEqual({});
    expect(ctx.reconcile.size).toBe(0);
    actor.stop();
  });

  it.each([true, false])(
    'protects the new account’s grant and first write after an account swap (authenticationEnabled=%s)',
    async (authenticationEnabled) => {
      const pending = deferred();
      const createHighlight = vi
        .fn()
        .mockImplementationOnce(async () => {
          await pending.promise;
          throw httpError(authenticationEnabled ? 401 : 403);
        })
        .mockResolvedValue(undefined);
      const { ref, refetch } = makeServices({ createHighlight });
      const actor = startMachine(ref, scopeJHN3, authenticationEnabled);
      vi.spyOn(console, 'error').mockImplementation(vi.fn());

      actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
      await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledOnce());
      actor.send({
        type: 'AUTH_CHANGED',
        flagOn: true,
        hasAuthProvider: true,
        isAuthenticated: true,
        userId: 'user-b',
      });
      actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [16] });
      expect(createHighlight).toHaveBeenCalledTimes(2);
      pending.resolve();
      await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
      expect(refetch).toHaveBeenCalledOnce();
      expect(ref.current.invalidateHighlightsPermission).not.toHaveBeenCalled();
      expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });
      expect(peekPendingHighlights()).toEqual([]);
      expect(actor.getSnapshot().matches({ enabled: { flow: 'permissionDialog' } })).toBe(false);
      actor.stop();
    },
  );

  it('waits for the returning account’s earlier save before sending a recolor', async () => {
    const yellow = deferred();
    const green = deferred();
    const createHighlight = vi
      .fn()
      .mockReturnValueOnce(yellow.promise)
      .mockReturnValueOnce(green.promise);
    const { ref } = makeServices({ createHighlight });
    const actor = startMachine(ref);
    const auth = {
      type: 'AUTH_CHANGED',
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: true,
    } as const;

    actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
    expect(createHighlight).toHaveBeenCalledOnce();
    actor.send({ ...auth, userId: 'user-b' });
    actor.send({ ...auth, userId: 'user-a' });
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [16] });
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });
    expect(createHighlight).toHaveBeenCalledOnce();

    yellow.resolve();
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(2));
    expect(createHighlight).toHaveBeenLastCalledWith(expect.objectContaining({ color: 'b4ffc1' }));
    expect(actor.getSnapshot().context.queue).toHaveLength(1);
    green.resolve();
    await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });
    actor.stop();
  });

  it('keeps the overlay when AUTH_CHANGED repeats the same account', async () => {
    const { ref, refetch } = makeServices();
    const actor = startMachine(ref);

    actor.send({ type: 'TAP_COLOR', color: 'FFEC5B', verses: [16] });
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'ffec5b' });

    // The adapter re-sends AUTH_CHANGED on unrelated changes (for example,
    // the flag). The same signed-in account must not lose its optimistic paint.
    actor.send({
      type: 'AUTH_CHANGED',
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: true,
      userId: 'user-a',
    });
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'ffec5b' });
    actor.stop();
  });
});
