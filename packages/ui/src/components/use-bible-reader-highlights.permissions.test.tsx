import { act, renderHook, waitFor } from '@testing-library/react';
import {
  HighlightsClient,
  YouVersionPlatformConfiguration as config,
} from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  collection,
  deferred,
  mockUserInfo,
  Providers,
  stubUseHighlights,
} from '@/test/highlights-test-utils';
import { readPendingHighlights } from '@/lib/pending-highlight';
import { useBibleReaderHighlights } from './use-bible-reader-highlights';

function httpError(status: number) {
  return Object.assign(new Error('Highlight write rejected'), { status });
}

function mountReader(authenticationEnabled: boolean, wrapper = Providers) {
  return renderHook(
    () =>
      useBibleReaderHighlights({
        authenticationEnabled,
        versionId: 111,
        book: 'JHN',
        chapter: '3',
      }),
    { wrapper },
  ).result;
}

function setup({ authenticationEnabled = true, granted = true, storedProfile = true } = {}) {
  onTestFinished(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });
  if (storedProfile) config.saveUserInfo({ id: mockUserInfo.userId, name: 'Test User' });
  else config.saveAuthData('host-token', null, null);
  if (granted) config.saveGrantedPermissions(['highlights']);
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
  const read = vi
    .spyOn(HighlightsClient.prototype, 'getHighlights')
    .mockResolvedValue(collection([{ version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' }]));
  return { result: mountReader(authenticationEnabled), read };
}

it('removes a server highlight for a host-provided account without a stored profile', async () => {
  const { result } = setup({ storedProfile: false, granted: false });
  const remove = vi
    .spyOn(HighlightsClient.prototype, 'deleteHighlight')
    .mockResolvedValue(undefined);
  await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
  expect(config.storedUserInfo).toBeNull();
  await act(async () => {
    result.current.remove('ffec5b', [16]);
  });
  expect(remove).toHaveBeenCalledWith('JHN.3.16', { version_id: 111 });
  expect(result.current.highlightedVerses).toEqual({});
});

it('handles a queued write denial against the grant active when it started', async () => {
  const { result } = setup();
  const session = { userId: 'user-1', scope: 'profile' };
  config.saveAuthData('original', null, null, session);
  const firstGrant = config.oauthGrantId;
  const first = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementationOnce(async (data) => {
      await first.promise;
      return data;
    })
    .mockRejectedValueOnce(httpError(403));
  act(() => {
    result.current.apply('ffec5b', [1]);
    result.current.apply('b4ffc1', [2]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  config.saveAuthData('replacement', null, null, session);
  expect(config.oauthGrantId).not.toBe(firstGrant);
  await act(async () => first.resolve());
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(config.hasPermission('highlights')).toBe(false);
  expect(result.current.permissionDialogOpen).toBe(true);
  expect(readPendingHighlights().map((entry) => entry.verses)).toEqual([[2]]);
});

it('updates both mounted Readers when a highlight grant is denied and restored', async () => {
  const { result: first } = setup({ authenticationEnabled: false });
  const second = mountReader(false);
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockRejectedValue(httpError(403));
  for (const reader of [first, second]) {
    await waitFor(() => expect(reader.current.highlightedVerses[16]).toBe('ffec5b'));
  }
  await act(async () => {
    first.current.apply('b4ffc1', [17]);
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(config.hasPermission('highlights')).toBe(false);
  for (const reader of [first, second]) {
    expect(reader.current.highlightedVerses).toEqual({});
    expect(reader.current.highlightsInteractive).toBe(false);
    expect(reader.current.permissionDialogOpen).toBe(false);
  }
  act(() => config.saveGrantedPermissions(['highlights']));
  for (const reader of [first, second]) {
    await waitFor(() => expect(reader.current.highlightedVerses[16]).toBe('ffec5b'));
    expect(reader.current.highlightsInteractive).toBe(true);
  }
});

it('ignores a color tap without a grant when Reader authentication is disabled', () => {
  const { result, read } = setup({ authenticationEnabled: false, granted: false });
  const write = vi.spyOn(HighlightsClient.prototype, 'createHighlight');
  act(() => {
    expect(result.current.apply('ffec5b', [16])).toBe('noop');
  });
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(result.current.signInDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
});

it('keeps existing highlights and the grant after a 401 without Reader authentication', async () => {
  const { result, read } = setup({ authenticationEnabled: false });
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async () => {
      await pending.promise;
      throw httpError(401);
    });
  await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
  act(() => {
    expect(result.current.apply('b4ffc1', [17])).toBe('applied');
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(result.current.highlightedVerses[17]).toBe('b4ffc1');
  await act(async () => pending.resolve());
  await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
  expect(config.hasPermission('highlights')).toBe(true);
  expect(result.current.highlightsInteractive).toBe(true);
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(result.current.signInDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
  expect(read).toHaveBeenCalledTimes(1);
});

it.each(['apply', 'remove'] as const)(
  'handles a 403 on %s with default Reader authentication',
  async (action) => {
    const { result } = setup();
    config.saveAuthData('token', null, null, { userId: 'user-1', scope: 'profile' });
    expect(config.oauthGrantId).toBeTruthy();
    const method = action === 'apply' ? 'createHighlight' : 'deleteHighlight';
    const write = vi.spyOn(HighlightsClient.prototype, method).mockRejectedValue(httpError(403));
    await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
    act(() => {
      if (action === 'apply') result.current.apply('b4ffc1', [17]);
      else result.current.remove('ffec5b', [16]);
    });
    await waitFor(() => expect(config.hasPermission('highlights')).toBe(false));
    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' });
    expect(result.current.permissionDialogOpen).toBe(action === 'apply');
    expect(readPendingHighlights().map((entry) => entry.verses)).toEqual(
      action === 'apply' ? [[17]] : [],
    );
  },
);

it.each([
  { change: 'an account switch', sameAccount: false },
  { change: 'a new OAuth grant for the same account', sameAccount: true },
])('ignores a delayed 403 after $change before React updates', async ({ sameAccount }) => {
  const { result } = setup();
  const session = { userId: 'user-1', scope: 'profile' };
  if (sameAccount) config.saveAuthData('token', null, null, session);
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async () => {
      await pending.promise;
      throw httpError(403);
    });

  act(() => {
    result.current.apply('ffec5b', [18]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(result.current.highlightedVerses[18]).toBe('ffec5b');
  if (!sameAccount) {
    act(() => {
      result.current.apply('b4ffc1', [17]);
    });
    expect(result.current.highlightedVerses[17]).toBe('b4ffc1');
    config.saveUserInfo({ id: 'user-2', name: 'Second User' });
  } else {
    config.saveAuthData('token', null, null, session);
  }
  config.saveGrantedPermissions(['highlights']);
  await act(async () => pending.resolve());
  await waitFor(() => expect(result.current.highlightedVerses[18]).toBeUndefined());
  await waitFor(() => expect(result.current.highlightedVerses[17]).toBeUndefined());
  expect(write).toHaveBeenCalledTimes(1);
  expect(config.hasPermission('highlights')).toBe(true);
  expect(result.current.permissionDialogOpen).toBe(false);
  expect(readPendingHighlights()).toEqual([]);
});

it('drops queued writes when the next OAuth token arrives before its profile', async () => {
  const { result } = setup();
  config.saveAuthData('first', null, null, { userId: 'user-1', scope: 'profile' });
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async (data) => {
      await pending.promise;
      return data;
    });
  act(() => {
    result.current.apply('ffec5b', [1]);
    result.current.apply('b4ffc1', [2]);
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(result.current.highlightedVerses[2]).toBe('b4ffc1');

  config.saveAuthData('second', null, null, { userId: 'user-2', scope: 'profile' });
  expect(config.hasMismatchedOAuthSession).toBe(true);
  await act(async () => pending.resolve());
  expect(write).toHaveBeenCalledTimes(1);
  expect(result.current.highlightedVerses[2]).toBeUndefined();
});

it('keeps the saved color when a partial 401 cancels a queued recolor', async () => {
  const { result, read } = setup({ authenticationEnabled: false });
  const pending = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementation(async (data) => {
      if (data.passage_id === 'JHN.3.3') {
        await pending.promise;
        throw httpError(401);
      }
      return data;
    });
  await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
  act(() => {
    result.current.apply('ffec5b', [1, 3]);
    result.current.apply('b4ffc1', [1]);
  });
  expect(result.current.highlightedVerses[1]).toBe('b4ffc1');
  await act(async () => pending.resolve());
  expect(result.current.highlightedVerses).toEqual({ 1: 'ffec5b', 16: 'ffec5b' });
  expect(write).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(1);
});

it('delegates removal to a host override without SDK credentials and rejects a conflicting account', async () => {
  onTestFinished(() => localStorage.clear());
  const deleteHighlight = vi.fn().mockResolvedValue(undefined);
  const hookOverrides = {
    useHighlights: stubUseHighlights({
      highlights: collection([
        { version_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' },
        { version_id: 111, passage_id: 'JHN.3.17', color: 'ffec5b' },
      ]),
      deleteHighlight,
    }),
  };
  const result = mountReader(true, ({ children }) => (
    <Providers hookOverrides={hookOverrides}>{children}</Providers>
  ));
  expect(config.accessToken).toBeNull();
  expect(config.storedUserInfo).toBeNull();
  expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b', 17: 'ffec5b' });
  await act(async () => result.current.remove('ffec5b', [16]));
  expect(deleteHighlight).toHaveBeenCalledWith('JHN.3.16', { version_id: 111 });
  expect(result.current.highlightedVerses).toEqual({ 17: 'ffec5b' });

  config.saveUserInfo({ id: 'other-account' });
  await act(async () => result.current.remove('ffec5b', [17]));
  expect(deleteHighlight).toHaveBeenCalledTimes(1);
  expect(result.current.highlightedVerses).toEqual({ 17: 'ffec5b' });
});

it.each(['apply', 'remove'] as const)(
  'keeps the grant when the version lookup returns 403 before %s',
  async (action) => {
    const { result } = setup({ authenticationEnabled: false });
    const previous = config.permittedLanguageTags;
    onTestFinished(() => {
      config.permittedLanguageTags = previous;
    });
    config.permittedLanguageTags = ['en'];
    config.saveAuthData('token', null, null);
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 403 }));
    await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
    await act(async () => {
      if (action === 'apply') result.current.apply('b4ffc1', [17]);
      else result.current.remove('ffec5b', [16]);
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('/v1/bibles/111'),
      expect.objectContaining({ method: 'GET' }),
    );
    expect(config.hasPermission('highlights')).toBe(true);
    expect(result.current.highlightsInteractive).toBe(true);
    expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' });
  },
);
