import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import {
  ApiClient,
  YouVersionPlatformConfiguration,
  getHttpStatus,
  type ApiResponse,
} from '../index';
import { server } from './setup';

describe('ApiClient contracts', () => {
  it('serializes query arrays and sends default or overridden SDK headers', async () => {
    // The live-API command disables shared MSW setup, but this transport contract
    // must still use its placeholder host only through the mocked handler.
    if (process.env.INTEGRATION_TESTS) server.listen();
    try {
      server.use(
        http.get('https://test_placeholder.youversion.com/test', ({ request }) =>
          HttpResponse.json({
            search: new URL(request.url).search,
            appKey: request.headers.get('x-yvp-app-key'),
            sdk: request.headers.get('x-yvp-sdk'),
          }),
        ),
      );
      const client = new ApiClient({
        apiHost: 'test_placeholder.youversion.com',
        appKey: 'test-app',
      });

      const result = await client.get<{ search: string; appKey: string; sdk: string }>('/test', {
        scalar: 'value',
        list: ['one', 'two'],
      });
      expect(result.search).toBe('?scalar=value&list=one&list=two');
      expect(result.appKey).toBe('test-app');
      expect(result.sdk).toMatch(/^ReactSDK=.+$/);

      const wrapper = new ApiClient({
        apiHost: 'test_placeholder.youversion.com',
        appKey: 'test-app',
        additionalHeaders: { 'X-YVP-Sdk': 'ReactNativeSDK=1.2.3' },
      });
      const overridden = await wrapper.get<{ sdk: string }>('/test');
      expect(overridden.sdk).toBe('ReactNativeSDK=1.2.3');
    } finally {
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });

  it('sends a persisted installation id, or omits the header where none can be persisted', async () => {
    if (process.env.INTEGRATION_TESTS) server.listen();
    try {
      server.use(
        http.get('https://test_placeholder.youversion.com/install', ({ request }) =>
          HttpResponse.json({ id: request.headers.get('x-yvp-installation-id') }),
        ),
      );
      const installId = (config: { installationId?: string } = {}) =>
        new ApiClient({ apiHost: 'test_placeholder.youversion.com', appKey: 'k', ...config })
          .get<{ id: string | null }>('/install')
          .then((body) => body.id);

      vi.stubGlobal('localStorage', undefined);
      YouVersionPlatformConfiguration.installationId = null;
      expect(await installId()).toBeNull();
      expect(await installId({ installationId: '' })).toBeNull();
      expect(await installId({ installationId: 'explicit-id' })).toBe('explicit-id');

      const stored = new Map([['x-yvp-installation-id', 'persisted-id']]);
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      });
      YouVersionPlatformConfiguration.installationId = null;
      expect(await installId()).toBe('persisted-id');
    } finally {
      vi.unstubAllGlobals();
      YouVersionPlatformConfiguration.installationId = null;
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });

  it('aborts a pending request at the configured deadline, not before it', async () => {
    if (process.env.INTEGRATION_TESTS) server.listen();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let releaseResponse: ((response: Response) => void) | undefined;
    try {
      const started = new Promise<AbortSignal>((resolveStarted) => {
        server.use(
          http.get('https://test_placeholder.youversion.com/slow', ({ request }) => {
            const response = new Promise<Response>((resolve) => {
              releaseResponse = resolve;
            });
            resolveStarted(request.signal);
            return response;
          }),
        );
      });
      const client = new ApiClient({
        apiHost: 'test_placeholder.youversion.com',
        appKey: 'test-app',
        timeout: 40,
      });
      // Observe rejection immediately, including when cancellation is too early.
      const outcome = client.get('/slow').catch((cause: unknown) => cause);
      const signal = await started;
      await vi.advanceTimersByTimeAsync(39);
      expect(signal.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      const abortedAtDeadline = signal.aborted;
      releaseResponse?.(HttpResponse.json({ late: true }));
      const error = await outcome;
      expect(error).toBeInstanceOf(Error);
      expect(error).toHaveProperty('message', 'Request timeout after 40ms');
      expect(abortedAtDeadline).toBe(true);
    } finally {
      releaseResponse?.(HttpResponse.json({ late: true }));
      vi.useRealTimers();
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });

  it('decodes text and reports failed request methods without leaking error details', async () => {
    if (process.env.INTEGRATION_TESTS) server.listen();
    vi.stubEnv('NODE_ENV', 'production');
    const detail = 'Internal account diagnostic: private-session-value';
    try {
      server.use(
        http.get('https://test_placeholder.youversion.com/text', () =>
          HttpResponse.text('plain response'),
        ),
        http.get('https://test_placeholder.youversion.com/denied-json', () =>
          HttpResponse.json({ message: detail }, { status: 403 }),
        ),
        http.post('https://test_placeholder.youversion.com/denied-text', () =>
          HttpResponse.text(detail, { status: 401 }),
        ),
      );
      const client = new ApiClient({
        apiHost: 'test_placeholder.youversion.com',
        appKey: 'test-app',
      });
      expect(await client.get<string>('/text')).toBe('plain response');

      const readError = await client.get('/denied-json').catch((cause: unknown) => cause);
      const writeError = await client.post('/denied-text').catch((cause: unknown) => cause);
      expect(getHttpStatus(readError, { method: 'GET' })).toBe(403);
      expect(getHttpStatus(readError, { method: 'POST' })).toBeUndefined();
      expect(getHttpStatus(writeError, { method: 'POST' })).toBe(401);
      expect(getHttpStatus(writeError, { method: 'GET' })).toBeUndefined();
      for (const error of [readError, writeError]) {
        expect(error).toBeInstanceOf(Error);
        expect(error).toHaveProperty('message', expect.not.stringContaining(detail));
      }
    } finally {
      vi.unstubAllEnvs();
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });

  it('exposes successful status without changing the legacy body-only result', async () => {
    if (process.env.INTEGRATION_TESTS) server.listen();
    try {
      server.use(
        http.get(
          'https://test_placeholder.youversion.com/no-content',
          () => new HttpResponse(null, { status: 204 }),
        ),
        http.get(
          'https://test_placeholder.youversion.com/empty-success',
          () => new HttpResponse(null, { status: 200 }),
        ),
        http.get('https://test_placeholder.youversion.com/json-string', () =>
          HttpResponse.json(''),
        ),
      );
      const client = new ApiClient({
        apiHost: 'test_placeholder.youversion.com',
        appKey: 'test-app',
      });

      await expect(client.get('/no-content')).resolves.toBe('');
      await expect(client.getWithStatus('/no-content')).resolves.toEqual({
        data: '',
        emptyBody: true,
        status: 204,
      });
      await expect(client.get('/empty-success')).resolves.toBe('');
      await expect(client.getWithStatus('/empty-success')).resolves.toEqual({
        data: '',
        emptyBody: true,
        status: 200,
      });
      await expect(client.get('/json-string')).resolves.toBe('');
      await expect(client.getWithStatus('/json-string')).resolves.toEqual({
        data: '',
        emptyBody: false,
        status: 200,
      });
    } finally {
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });

  it('only exposes numeric status values from unknown failures', () => {
    const errors = [
      Object.assign(new Error('forbidden'), { status: 403 }),
      { status: '403' },
      null,
    ];
    expect(errors.map(getHttpStatus)).toEqual([403, undefined, undefined]);
  });

  it('returns GET status and decoded body, and PATCH sends partial JSON with explicit nulls', async () => {
    if (process.env.INTEGRATION_TESTS) server.listen();
    const apiHost = 'transport.example.test';
    const url = `https://${apiHost}/resource`;
    const client = new ApiClient({ apiHost, appKey: 'test-app' });
    try {
      server.use(
        http.get(url, ({ request }) => {
          expect(new URL(request.url).search).toBe('?fields=title');
          expect(request.headers.get('x-request-test')).toBe('get');
          return HttpResponse.json({ title: 'Original' }, { status: 202 });
        }),
        http.patch(url, async ({ request }) => {
          expect(new URL(request.url).search).toBe('?fields=title');
          expect(request.headers.get('x-request-test')).toBe('patch');
          expect(request.headers.get('content-type')).toContain('application/json');
          expect(await request.json()).toEqual({ title: null });
          return HttpResponse.json({ title: null });
        }),
      );

      const read: ApiResponse<{ title: string }> = await client.getWithStatus(
        '/resource',
        { fields: 'title' },
        { 'X-Request-Test': 'get' },
      );
      expect(read).toEqual({ status: 202, data: { title: 'Original' }, emptyBody: false });
      await expect(
        client.patch(
          '/resource',
          { title: null },
          { fields: 'title' },
          { 'X-Request-Test': 'patch' },
        ),
      ).resolves.toEqual({ title: null });
    } finally {
      if (process.env.INTEGRATION_TESTS) {
        server.resetHandlers();
        server.close();
      }
    }
  });
});
