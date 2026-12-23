import { expect, it, onTestFinished, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { http, HttpResponse } from 'msw';
import { server } from './setup';
import { ApiClient, getHttpStatus } from '../client';
import { YouVersionAPIUsers } from '../Users';
import { NotesClient } from '../notes';
import { HighlightsClient } from '../highlights';
import { YouVersionPlatformConfiguration } from '../YouVersionPlatformConfiguration';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

it('keeps auth writes and notifications working in a grafted DOM window', () => {
  const embedded = new JSDOM('', { url: 'https://sdk.example' });
  expect(embedded.window.Event).not.toBe(Event);
  vi.stubGlobal('window', embedded.window);
  const observed: (string | null)[] = [];
  const unsubscribe = YouVersionPlatformConfiguration.subscribeToAuthSessionChanges(() => {
    observed.push(YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes'));
  });

  try {
    expect(
      YouVersionPlatformConfiguration.saveAuthData('realm-access', 'realm-refresh', null, {
        scope: 'read_notes',
        userId: 'realm-user',
      }),
    ).toBe(true);
    expect(YouVersionPlatformConfiguration.saveUserInfo({ id: 'realm-user' })).toBe(true);
    expect(observed).toEqual([null, 'realm-access']);
    expect(YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes')).toBe(
      'realm-access',
    );

    unsubscribe();
    YouVersionPlatformConfiguration.clearAuthTokens();
    expect(observed).toEqual([null, 'realm-access']);
    expect(
      YouVersionPlatformConfiguration.getOAuthAccessToken('realm-user', 'read_notes'),
    ).toBeNull();
  } finally {
    unsubscribe();
    vi.unstubAllGlobals();
    embedded.window.close();
  }
});

it('identifies the previous grant when a scope change replaces it without read access', () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  const listener = vi.fn();
  const unsubscribe = config.subscribeToAuthSessionChanges(listener);
  onTestFinished(() => {
    unsubscribe();
    vi.unstubAllGlobals();
    dom.window.close();
  });

  const session = { userId: 'reader', accessToken: 'token', refreshToken: null };
  dom.window.dispatchEvent(
    new dom.window.StorageEvent('storage', {
      key: 'youversion-auth-scope',
      storageArea: dom.window.localStorage,
      oldValue: JSON.stringify({ ...session, authorizationId: 'first', scope: 'read_notes' }),
      newValue: JSON.stringify({ ...session, authorizationId: 'second', scope: 'profile' }),
    }),
  );
  expect(listener).toHaveBeenCalledWith({
    notesAccessLostFor: 'reader',
    notesAccessLostGrantId: 'first',
  });
});

it('preserves credentials and newer grants across stale denials, expiry, and failed revocation', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  const previousConfig = { appKey: config.appKey, apiHost: config.apiHost };
  onTestFinished(() => {
    config.permittedLanguageTags = undefined;
    config.clearAuthTokens();
    Object.assign(config, previousConfig);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const authorize = (id: string, token = id) => {
    config.saveUserInfo({ id });
    config.saveAuthData(token, `refresh-${token}`, new Date('2100-01-01'), {
      userId: id,
      scope: 'profile read_notes write_notes',
    });
  };
  config.appKey = 'fixture';
  authorize('first');
  const api = new ApiClient({ appKey: 'fixture' });
  const pending = deferred<never>();
  const read = vi.spyOn(api, 'getWithStatus').mockReturnValueOnce(pending.promise);
  const notes = new NotesClient(api);
  const oldRead = notes.getNotes().catch(getHttpStatus);
  // Another document's storage is current before its notification is delivered.
  const storage = dom.window.localStorage;
  storage.setItem('userInfo', JSON.stringify({ id: 'second' }));
  storage.setItem('accessToken', 'second');
  storage.setItem('refreshToken', 'refresh-second');
  storage.setItem(
    'youversion-auth-scope',
    JSON.stringify({
      userId: 'second',
      accessToken: 'second',
      refreshToken: 'refresh-second',
      scope: 'profile read_notes write_notes',
      authorizationId: 'second-grant',
    }),
  );
  pending.reject(Object.assign(new Error('Denied'), { status: 403 }));
  expect(await oldRead).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');
  expect(config.refreshToken).toBe('refresh-second');

  authorize('second');
  config.permittedLanguageTags = ['en'];
  const metadata = deferred<{ id: number; language_tag: string }>();
  vi.spyOn(api, 'get').mockReturnValueOnce(metadata.promise);
  read.mockRejectedValue(Object.assign(new Error('Denied'), { status: 403 }));
  const preflight = notes.getNotes({ version_id: 111 }).catch(getHttpStatus);
  authorize('second');
  metadata.resolve({ id: 111, language_tag: 'en' });
  expect(await preflight).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');

  config.permittedLanguageTags = undefined;
  const before401 = config.readOAuthSession();
  read.mockRejectedValueOnce(Object.assign(new Error('Expired token'), { status: 401 }));
  expect(await notes.getNotes().catch(getHttpStatus)).toBe(401);
  expect(config.readOAuthSession()).toEqual(before401);
  const denied = vi.fn();
  const unsubscribe = config.subscribeToAuthSessionChanges(denied);
  const blockedWrite = vi.spyOn(dom.window.Storage.prototype, 'setItem').mockImplementation(() => {
    throw new dom.window.DOMException('Storage full', 'QuotaExceededError');
  });
  expect(await notes.getNotes().catch(getHttpStatus)).toBe(403);
  expect(denied).toHaveBeenCalledWith({
    notesAccessLostFor: 'second',
    notesAccessLostGrantId: before401?.authorizationId,
    notesRevocationFailed: true,
  });
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBe('second');
  blockedWrite.mockRestore();
  unsubscribe();
  const current = config.readOAuthSession();
  const finalDenial = deferred<never>();
  read.mockReturnValueOnce(finalDenial.promise);
  const unchanged = notes.getNotes().catch(getHttpStatus);
  config.saveUserInfo({ id: 'second', name: 'Updated profile' });
  finalDenial.reject(Object.assign(new Error('Denied'), { status: 403 }));
  expect(await unchanged).toBe(403);
  expect(config.getOAuthAccessToken('second', 'read_notes')).toBeNull();
  expect(config.getOAuthAccessToken('second', 'write_notes')).toBe('second');
  expect(config.accessToken).toBe(current?.accessToken);
  expect(config.refreshToken).toBe(current?.refreshToken);
  expect(config.tokenExpiryDate?.getTime()).toBe(current?.expiresAt);
});

it('uses the actual request app and host when deciding whether a denial revokes access', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  const previousConfig = { appKey: config.appKey, apiHost: config.apiHost };
  config.appKey = 'session-app';
  config.apiHost = 'api.youversion.com';
  onTestFinished(() => {
    config.clearAuthTokens();
    Object.assign(config, previousConfig);
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const requests: { appKey: string | null; host: string }[] = [];
  server.use(
    http.get('*/v1/notes', ({ request }) => {
      requests.push({
        appKey: request.headers.get('X-YVP-App-Key'),
        host: new URL(request.url).host,
      });
      return new HttpResponse(null, { status: 403 });
    }),
  );
  for (const { settings, mutate, appKey, host, retainsGrant } of [
    {
      settings: { appKey: 'other-app' },
      appKey: 'other-app',
      host: 'api.youversion.com',
      retainsGrant: true,
    },
    {
      settings: { appKey: 'session-app', apiHost: 'other.test' },
      appKey: 'session-app',
      host: 'other.test',
      retainsGrant: true,
    },
    {
      settings: { appKey: 'session-app', additionalHeaders: { 'X-YVP-App-Key': 'other-app' } },
      appKey: 'other-app',
      host: 'api.youversion.com',
      retainsGrant: true,
    },
    {
      settings: { appKey: 'other-app' },
      mutate: true,
      appKey: 'other-app',
      host: 'api.youversion.com',
      retainsGrant: true,
    },
    {
      settings: { appKey: 'session-app', apiHost: 'other.test' },
      mutate: true,
      appKey: 'session-app',
      host: 'other.test',
      retainsGrant: true,
    },
    {
      settings: { appKey: 'other-app', additionalHeaders: { 'X-YVP-App-Key': 'session-app' } },
      appKey: 'session-app',
      host: 'api.youversion.com',
      retainsGrant: false,
    },
    {
      settings: { appKey: 'session-app' },
      appKey: 'session-app',
      host: 'api.youversion.com',
      retainsGrant: false,
    },
  ]) {
    config.saveUserInfo({ id: 'reader' });
    config.saveAuthData('access-token', 'refresh', null, { userId: 'reader', scope: 'read_notes' });
    const api = new ApiClient(settings);
    if (mutate) Object.assign(api.config, { appKey: 'session-app', apiHost: config.apiHost });
    expect(await new NotesClient(api).getNotes().catch(getHttpStatus)).toBe(403);
    expect(requests.at(-1)).toEqual({ appKey, host });
    expect(config.getOAuthAccessToken('reader', 'read_notes')).toBe(
      retainsGrant ? 'access-token' : null,
    );
  }
});

it('preserves a new same-token grant when an earlier initialization refresh fails', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  const previousConfig = { appKey: config.appKey, apiHost: config.apiHost };
  config.appKey = 'session-app';
  config.saveUserInfo({ id: 'reader' });
  const authorize = () =>
    config.saveAuthData('access-token', 'refresh', new Date(0), {
      userId: 'reader',
      scope: 'read_notes',
    });
  authorize();
  const pending = deferred<void>();
  server.use(
    http.post('*/auth/token', async () => {
      await pending.promise;
      return new HttpResponse(null, { status: 500 });
    }),
  );
  onTestFinished(() => {
    pending.resolve();
    config.clearAuthTokens();
    Object.assign(config, previousConfig);
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const firstGrant = config.oauthGrantId;
  expect(firstGrant).not.toBeNull();
  const refresh = YouVersionAPIUsers.refreshTokenIfNeeded();
  authorize();
  expect(config.oauthGrantId).not.toBeNull();
  expect(config.oauthGrantId).not.toBe(firstGrant);
  pending.resolve();
  expect(await refresh).toBe(false);
  expect(config.getOAuthAccessToken('reader', 'read_notes')).toBe('access-token');
});

it('notifies grant subscribers in this document and across tabs', () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  config.saveUserInfo({ id: 'reader' });
  const grants: boolean[] = [];
  const unsubscribe = config.subscribeToAuthSessionChanges(() => {
    grants.push(config.hasPermission('highlights'));
  });
  onTestFinished(() => {
    unsubscribe();
    vi.unstubAllGlobals();
    dom.window.close();
  });

  config.saveGrantedPermissions(['highlights']);
  config.removeGrantedPermission('highlights');
  config.saveGrantedPermissions(['highlights']);
  config.clearGrantedPermissions();
  expect(grants).toEqual([true, false, true, false]);

  const storage = dom.window.localStorage;
  const key = 'youversion-platform:granted-permissions';
  storage.setItem(key, JSON.stringify({ userId: 'reader', permissions: ['highlights'] }));
  dom.window.dispatchEvent(new dom.window.StorageEvent('storage', { key, storageArea: storage }));
  expect(grants).toEqual([true, false, true, false, true]);
});

it('keeps each highlight write on the credential selected before version validation', async () => {
  const dom = new JSDOM('', { url: 'https://sdk.example' });
  vi.stubGlobal('window', dom.window);
  const config = YouVersionPlatformConfiguration;
  const previousTags = config.permittedLanguageTags;
  config.permittedLanguageTags = ['en'];
  const metadata = deferred<void>();
  onTestFinished(() => {
    metadata.resolve();
    config.permittedLanguageTags = previousTags;
    vi.unstubAllGlobals();
    dom.window.close();
  });
  const highlights = new HighlightsClient(
    new ApiClient({ appKey: 'fixture', apiHost: 'sdk.example' }),
  );
  const headers: (string | null)[] = [];
  let lookups = 0;
  server.use(
    http.get('https://sdk.example/v1/bibles/111', async () => {
      lookups++;
      await metadata.promise;
      return HttpResponse.json({ id: 111, language_tag: 'en' });
    }),
    http.post('https://sdk.example/v1/highlights', ({ request }) => {
      headers.push(request.headers.get('authorization'));
      return HttpResponse.json(
        { bible_id: 111, passage_id: 'JHN.3.16', color: 'ffec5b' },
        { status: 201 },
      );
    }),
    http.delete('https://sdk.example/v1/highlights/JHN.3.17', ({ request }) => {
      headers.push(request.headers.get('authorization'));
      return new HttpResponse(null, { status: 204 });
    }),
  );
  config.saveAuthData('original', null, null);
  const create = highlights.createHighlight({
    version_id: 111,
    passage_id: 'JHN.3.16',
    color: 'ffec5b',
  });
  const remove = highlights.deleteHighlight('JHN.3.17', { version_id: 111 });
  await vi.waitFor(() => expect(lookups).toBe(2));
  expect(headers).toEqual([]);
  config.saveAuthData('replacement', null, null);
  metadata.resolve();
  await Promise.all([create, remove]);
  expect(headers).toEqual(['Bearer original', 'Bearer original']);
});
