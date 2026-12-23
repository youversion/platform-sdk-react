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
import { describe, expect, it, onTestFinished, vi } from 'vitest';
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

function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, method: 'POST' });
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
    hostOverridesHighlights: false,
    hasHighlightsPermission: () => true,
    getHighlightGrant: () => ({ userId: 'user-a', oauthGrantId: null }),
    getHighlightGrantId: () => null,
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
  userId: string | null = 'user-a',
) {
  const actor = createActor(bibleReaderHighlightsMachine, {
    input: {
      services: ref,
      scope,
      authenticationEnabled,
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: !!userId,
      userId,
    },
  });
  onTestFinished(() => {
    actor.stop();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });
  actor.start();
  return actor;
}

it.each([401, 403])(
  'stops queued writes after a %i without Reader auth and accepts a later tap',
  async (status) => {
    const firstWrite = deferred();
    let hasPermission = true;
    const createHighlight = vi
      .fn<HighlightServices['createHighlight']>()
      .mockImplementation(async (data) => data)
      .mockImplementationOnce(async () => {
        await firstWrite.promise;
        throw httpError(status);
      });
    const invalidateHighlightsPermission = vi.fn(() => {
      hasPermission = false;
    });
    const { ref, refetch } = makeServices({
      createHighlight,
      hasHighlightsPermission: () => hasPermission,
      invalidateHighlightsPermission,
    });
    vi.spyOn(console, 'error').mockImplementation(vi.fn());
    const actor = startMachine(ref, scopeJHN3, false);
    actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [1] });
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(1));
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [2] });
    expect(actor.getSnapshot().context.queue).toHaveLength(2);
    expect(actor.getSnapshot().context.overlay).toEqual({ 1: 'ffec5b', 2: 'b4ffc1' });

    firstWrite.resolve();
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches({ enabled: { writer: 'idle' } })).toBe(true),
    );
    expect(invalidateHighlightsPermission).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
    expect(actor.getSnapshot().context.queue).toEqual([]);
    expect(createHighlight).toHaveBeenCalledTimes(1);
    expect(refetch).not.toHaveBeenCalled();
    expect(actor.getSnapshot().context.overlay).toEqual({});
    expect(actor.getSnapshot().matches({ enabled: { flow: 'idle' } })).toBe(true);
    expect(peekPendingHighlights()).toEqual([]);

    hasPermission = true;
    actor.send({ type: 'TAP_COLOR', color: 'ffcff8', verses: [3] });
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(createHighlight).toHaveBeenCalledTimes(2);
    expect(createHighlight).toHaveBeenLastCalledWith({
      version_id: 111,
      passage_id: 'JHN.3.3',
      color: 'ffcff8',
    });
  },
);

describe('bibleReaderHighlightsMachine — writeIntent lifecycle', () => {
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

    // A settles beneath B. Its confirming read must not clear B's color.
    first.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    const afterA = actor.getSnapshot().context;
    expect(afterA.writeIntent.get(16)).toBe(claimB);
    expect(afterA.reconcile.get(16)).toEqual({ op: 'apply', color: 'ffcff8' });
    expect(afterA.overlay).toEqual({ 16: 'b4ffc1' });

    actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 16: 'ffcff8' } });
    expect(actor.getSnapshot().context.reconcile.has(16)).toBe(false);
    expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });

    // B settles: it cleans up its own claim and registers its reconcile entry.
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalledTimes(2));
    second.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));
    const afterB = actor.getSnapshot().context;
    expect(afterB.writeIntent.has(16)).toBe(false);
    expect(afterB.reconcile.get(16)).toEqual({ op: 'apply', color: 'b4ffc1' });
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
        userId: 'user-a',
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
        userId: 'user-a',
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

    // The write from user A settles after the swap. Without its intent token,
    // it cannot repaint or reconcile.
    pending.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalled());
    const ctx = actor.getSnapshot().context;
    expect(ctx.overlay).toEqual({});
    expect(ctx.reconcile.size).toBe(0);
  });

  it('preserves the new account’s grant and queued write when a previous write returns 401', async () => {
    const pending = deferred();
    const createHighlight = vi
      .fn()
      .mockReturnValueOnce(pending.promise.then(() => Promise.reject(httpError(401))))
      .mockResolvedValueOnce(undefined);
    const { ref, refetch } = makeServices({ createHighlight });
    const actor = startMachine(ref);
    vi.spyOn(console, 'error').mockImplementation(vi.fn());

    actor.send({ type: 'TAP_COLOR', color: 'FFEC5B', verses: [16] });
    await vi.waitFor(() => expect(createHighlight).toHaveBeenCalled());

    // User B signs in while user A's write is still in flight.
    actor.send({
      type: 'AUTH_CHANGED',
      flagOn: true,
      hasAuthProvider: true,
      isAuthenticated: true,
      userId: 'user-b',
    });

    ref.current.getHighlightGrant = () => ({
      userId: 'user-b',
      oauthGrantId: 'grant-b',
    });
    actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [17] });

    // User A's write settles with a 401 under user B's session. The disowned
    // op must not change user B's grant or prompt for permission.
    pending.resolve();
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));
    expect(createHighlight).toHaveBeenLastCalledWith(
      expect.objectContaining({ passage_id: 'JHN.3.17' }),
    );
    expect(ref.current.invalidateHighlightsPermission).not.toHaveBeenCalled();
    expect(peekPendingHighlights()).toEqual([]);
    expect(actor.getSnapshot().matches({ enabled: { flow: 'permissionDialog' } })).toBe(false);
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
  });
});

it('never replays a signed-in tap for another account after a disabled Reader mounts', async () => {
  const first = startMachine(makeServices({ hasHighlightsPermission: () => false }).ref);
  first.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
  expect(peekPendingHighlights()).toHaveLength(1);
  first.stop();
  startMachine(makeServices().ref, scopeJHN3, false).stop();
  const { ref } = makeServices({
    getHighlightGrant: () => ({
      userId: 'user-b',
      oauthGrantId: 'grant-b',
    }),
  });
  const other = startMachine(ref, scopeJHN3, true, 'user-b');
  await vi.waitFor(() =>
    expect(other.getSnapshot().matches({ enabled: { writer: 'idle' } })).toBe(true),
  );
  expect(ref.current.createHighlight).not.toHaveBeenCalled();
  expect(peekPendingHighlights()).toEqual([]);
  expect(other.getSnapshot().context.overlay).toEqual({});
});

it('does not restore a partial success over a queued recolor in another chapter', async () => {
  const pending = deferred();
  const { ref } = makeServices({
    createHighlight: async (data) => {
      if (data.passage_id === 'JHN.3.3') {
        await pending.promise;
        throw httpError(401);
      }
      return data;
    },
  });
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const actor = startMachine(ref, scopeJHN3, false);
  actor.send({ type: 'TAP_COLOR', verses: [1, 3], color: 'ffec5b' });
  actor.send({ type: 'SCOPE_CHANGED', scope: scopeJHN4 });
  actor.send({ type: 'TAP_COLOR', verses: [1], color: 'b4ffc1' });
  expect(actor.getSnapshot().context.overlay).toEqual({ 1: 'b4ffc1' });
  pending.resolve();
  await vi.waitFor(() => expect(actor.getSnapshot().context.queue).toHaveLength(0));
  expect(actor.getSnapshot().context.overlay).toEqual({});
});

it('binds a signed-out tap at the permission step and closes the prompt on account change', () => {
  const first = startMachine(makeServices().ref, scopeJHN3, true, null);
  first.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
  expect(peekPendingHighlights()[0]?.userId).toBeNull();
  first.stop();
  const reader = startMachine(makeServices({ hasHighlightsPermission: () => false }).ref);
  expect(reader.getSnapshot().matches({ enabled: { flow: 'permissionDialog' } })).toBe(true);
  expect(peekPendingHighlights()[0]?.userId).toBe('user-a');
  reader.send({
    type: 'AUTH_CHANGED',
    flagOn: true,
    hasAuthProvider: true,
    isAuthenticated: true,
    userId: 'user-b',
  });
  expect(reader.getSnapshot().matches({ enabled: { flow: 'idle' } })).toBe(true);
  expect(peekPendingHighlights()).toEqual([]);
});

it('drops an unclaimed signed-out tap when returning to a Reader with sign-in disabled', () => {
  const first = startMachine(makeServices().ref, scopeJHN3, true, null);
  first.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
  expect(peekPendingHighlights()).toHaveLength(1);
  first.stop();
  startMachine(makeServices().ref, scopeJHN3, false).stop();
  expect(peekPendingHighlights()).toEqual([]);
});

it('honors a host permission denial without HTTP method metadata', async () => {
  const { ref } = makeServices({
    hostOverridesHighlights: true,
    createHighlight: vi.fn().mockRejectedValue(Object.assign(new Error('Denied'), { status: 403 })),
  });
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const actor = startMachine(ref, scopeJHN3, false);
  actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
  await vi.waitFor(() =>
    expect(ref.current.invalidateHighlightsPermission).toHaveBeenCalledTimes(1),
  );
  expect(actor.getSnapshot().context.overlay).toEqual({});
});

it('restores the last saved color when a later tap fails before the first read returns', async () => {
  const { ref, refetch } = makeServices({
    createHighlight: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(httpError(401)),
  });
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const actor = startMachine(ref, scopeJHN3, false);
  actor.send({ type: 'TAP_COLOR', color: 'ffec5b', verses: [16] });
  await vi.waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
  actor.send({ type: 'TAP_COLOR', color: 'b4ffc1', verses: [16] });
  expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'b4ffc1' });
  await vi.waitFor(() => expect(actor.getSnapshot().context.overlay).toEqual({ 16: 'ffec5b' }));
  expect(refetch).toHaveBeenCalledTimes(1);
  actor.send({ type: 'HIGHLIGHTS_UPDATED', serverColors: { 16: 'ffec5b' } });
  expect(actor.getSnapshot().context.overlay).toEqual({});
});
