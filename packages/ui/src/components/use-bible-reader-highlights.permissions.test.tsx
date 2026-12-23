import { useEffect, useState } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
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

function httpError(status: number, method = 'POST') {
  return Object.assign(new Error('Highlight write rejected'), { status, method });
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
  );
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
  return { ...mountReader(authenticationEnabled), read };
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

it.each(['succeeds', 'returns 403'] as const)(
  'keeps only new taps after restoring access when a previous write %s',
  async (outcome) => {
    const { result: first } = setup({ authenticationEnabled: false });
    const { result: second } = mountReader(false);
    const delayed = deferred<void>();
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementationOnce(async (data) => {
        await delayed.promise;
        if (outcome === 'returns 403') throw httpError(403);
        return data;
      })
      .mockRejectedValueOnce(httpError(403))
      .mockImplementation(async (data) => data);
    for (const reader of [first, second]) {
      await waitFor(() => expect(reader.current.highlightedVerses[16]).toBe('ffec5b'));
    }
    act(() => {
      second.current.apply('ffec5b', [18]);
      second.current.apply('b4ffc1', [19]);
    });
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await act(async () => {
      first.current.apply('b4ffc1', [17]);
    });
    expect(write).toHaveBeenCalledTimes(2);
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
    // A host can restore Highlights without replacing the OAuth session.
    act(() => {
      second.current.apply('ffec5b', [20]);
    });
    expect(second.current.highlightedVerses[20]).toBe('ffec5b');
    await act(async () => delayed.resolve());
    expect(config.hasPermission('highlights')).toBe(true);
    for (const reader of [first, second]) {
      expect(reader.current.highlightsInteractive).toBe(true);
      expect(reader.current.highlightedVerses[16]).toBe('ffec5b');
    }
    expect(write).toHaveBeenCalledTimes(3);
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ passage_id: 'JHN.3.20' }));
    expect(second.current.highlightedVerses[19]).toBeUndefined();
    expect(second.current.highlightedVerses[20]).toBe('ffec5b');
  },
);

it('hides highlights in the remaining Reader when the writer unmounts before a 403', async () => {
  const { result: writer, unmount } = setup({ authenticationEnabled: false });
  const { result: sibling } = mountReader(false);
  const { result: enabled } = mountReader(true);
  const pending = deferred<void>();
  const later = deferred<void>();
  const write = vi
    .spyOn(HighlightsClient.prototype, 'createHighlight')
    .mockImplementationOnce(async () => {
      await pending.promise;
      throw httpError(403);
    })
    .mockImplementationOnce(async () => {
      await later.promise;
      throw httpError(403);
    });
  await waitFor(() => expect(sibling.current.highlightedVerses[16]).toBe('ffec5b'));
  act(() => {
    writer.current.apply('b4ffc1', [17]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  act(() => {
    enabled.current.apply('ffec5b', [18]);
  });
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  unmount();
  await act(async () => pending.resolve());
  expect(config.hasPermission('highlights')).toBe(false);
  expect(sibling.current.highlightsInteractive).toBe(false);
  expect(sibling.current.highlightedVerses).toEqual({});
  expect(sibling.current.permissionDialogOpen).toBe(false);

  // The mounted default Reader can still recover its own denied tap.
  await act(async () => later.resolve());
  expect(enabled.current.permissionDialogOpen).toBe(true);
  expect(readPendingHighlights().map((entry) => entry.verses)).toEqual([[18]]);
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
    const write = vi
      .spyOn(HighlightsClient.prototype, method)
      .mockRejectedValue(httpError(403, action === 'apply' ? 'POST' : 'DELETE'));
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
  if (!sameAccount) expect(result.current.highlightedVerses[17]).toBeUndefined();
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
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Skipped highlight write'));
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
  const errors = vi.spyOn(console, 'error').mockImplementation(vi.fn());
  onTestFinished(() => {
    errors.mockRestore();
    localStorage.clear();
  });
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
  const { result } = mountReader(true, ({ children }) => (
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
  expect(errors).toHaveBeenCalledWith(expect.stringContaining('Skipped highlight write'));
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

it('keeps highlight access when the SDK excludes the version before sending the write', async () => {
  const { result } = setup({ authenticationEnabled: false });
  const previous = config.excludedVersionIds;
  onTestFinished(() => {
    config.excludedVersionIds = previous;
  });
  config.saveAuthData('token', null, null);
  await waitFor(() => expect(result.current.highlightedVerses[16]).toBe('ffec5b'));
  config.excludedVersionIds = [111];
  const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  await act(async () => {
    result.current.apply('b4ffc1', [17]);
  });
  expect(request).not.toHaveBeenCalled();
  expect(config.hasPermission('highlights')).toBe(true);
  expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' });
});

it('publishes consent after the Reader renders without updating the host during render', async () => {
  const original = location.href;
  onTestFinished(() => {
    history.replaceState(null, '', original);
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });
  config.saveUserInfo({ id: 'user-1' });
  config.saveDataExchangeInitiator();
  history.replaceState(null, '', '?data_exchange_status=granted&granted_permissions=highlights');
  vi.spyOn(HighlightsClient.prototype, 'getHighlights').mockResolvedValue(collection([]));
  const errors = vi.spyOn(console, 'error').mockImplementation(vi.fn());
  function Reader() {
    useBibleReaderHighlights({
      authenticationEnabled: false,
      versionId: 111,
      book: 'JHN',
      chapter: '3',
    });
    return null;
  }
  function Host({ showReader = false }: { showReader?: boolean }) {
    const [granted, setGranted] = useState(false);
    useEffect(
      () =>
        config.subscribeToAuthSessionChanges(() => setGranted(config.hasPermission('highlights'))),
      [],
    );
    return (
      <>
        <output>{String(granted)}</output>
        {showReader && (
          <Providers>
            <Reader />
          </Providers>
        )}
      </>
    );
  }
  const host = render(<Host />);
  expect(host.getByRole('status')).toHaveTextContent('false');
  host.rerender(<Host showReader />);
  await waitFor(() => expect(host.getByRole('status')).toHaveTextContent('true'));
  expect(errors.mock.calls.flat().join(' ')).not.toContain('while rendering a different component');
});

it.each(['highlight', 'removal'] as const)(
  'restores the saved %s when a queued recolor returns 401 before reads catch up',
  async (action) => {
    const { result, read } = setup({ authenticationEnabled: false });
    const first = deferred<void>();
    const second = deferred<void>();
    const write = vi
      .spyOn(HighlightsClient.prototype, 'createHighlight')
      .mockImplementation(async (data) => {
        if (data.color === 'ffec5b') {
          await first.promise;
          return data;
        }
        await second.promise;
        throw httpError(401);
      });
    const remove = vi
      .spyOn(HighlightsClient.prototype, 'deleteHighlight')
      .mockReturnValue(first.promise);
    await waitFor(() => expect(result.current.highlightedVerses).toEqual({ 16: 'ffec5b' }));
    const verse = action === 'highlight' ? 17 : 16;
    act(() => {
      if (action === 'highlight') result.current.apply('ffec5b', [verse]);
      else result.current.remove('ffec5b', [verse]);
      result.current.apply('b4ffc1', [verse]);
    });
    expect(write).toHaveBeenCalledTimes(action === 'highlight' ? 1 : 0);
    expect(remove).toHaveBeenCalledTimes(action === 'removal' ? 1 : 0);
    await act(async () => first.resolve());
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(result.current.highlightedVerses[verse]).toBe('b4ffc1');
    await act(async () => second.resolve());
    expect(result.current.highlightedVerses).toEqual(
      action === 'highlight' ? { 16: 'ffec5b', 17: 'ffec5b' } : {},
    );
    expect(read).toHaveBeenCalledTimes(2);
    expect(config.hasPermission('highlights')).toBe(true);
  },
);
