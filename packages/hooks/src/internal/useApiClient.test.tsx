import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { YouVersionContext } from '../context/YouVersionContext';
import { SDK_VERSION_HEADER_NAME, buildSdkVersionHeaderValue } from '../version';
import { useApiClient } from './useApiClient';

const packageJson = readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8');
const { version: packageVersion }: { version: string } = JSON.parse(packageJson);

function createWrapper(additionalHeaders?: Record<string, string>) {
  return function Wrapper({ children }: { children: ReactNode }): React.ReactElement {
    return (
      <YouVersionContext.Provider
        value={{
          appKey: 'test-app-key',
          apiHost: 'test_placeholder.youversion.com',
          additionalHeaders,
        }}
      >
        {children}
      </YouVersionContext.Provider>
    );
  };
}

describe('useApiClient', () => {
  it('sends the ReactSDK dev version header by default', async () => {
    expect(packageVersion).toBeTruthy();

    let capturedHeaders: Headers | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        capturedHeaders = new Headers(init?.headers);
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const { result } = renderHook(() => useApiClient(), { wrapper: createWrapper() });
    await result.current.get('/test');

    expect(result.current.config.additionalHeaders?.[SDK_VERSION_HEADER_NAME]).toBe(
      buildSdkVersionHeaderValue(),
    );
    expect(capturedHeaders?.get('x-yvp-sdk')).toBe(`ReactSDK=${packageVersion}-dev`);
  });

  it.each([
    ['canonical casing', { 'X-YVP-Sdk': 'CustomSDK=1.0.0', 'X-Custom': 'keep' }],
    ['lowercase casing', { 'x-yvp-sdk': 'CustomSDK=1.0.0', 'X-Custom': 'keep' }],
  ])(
    'lets additionalHeaders override X-YVP-Sdk without duplicating (%s)',
    async (_label, headers) => {
      let capturedHeaders: Headers | undefined;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
          capturedHeaders = new Headers(init?.headers);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }),
      );

      const { result } = renderHook(() => useApiClient(), { wrapper: createWrapper(headers) });
      await result.current.get('/test');

      expect(capturedHeaders?.get('x-yvp-sdk')).toBe('CustomSDK=1.0.0');
      expect(capturedHeaders?.get('x-custom')).toBe('keep');
    },
  );
});
