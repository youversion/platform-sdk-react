/**
 * @vitest-environment node
 *
 * SSR smoke for the TanStack Query read layer: `renderToString` must neither
 * crash (no window, no storage) nor fire a network request — queries only
 * fetch from the effect-driven subscription, which never runs on the server.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import * as core from '@youversion/platform-core';
import { YouVersionProvider } from './context/YouVersionProvider';
import { useChapter } from './useChapter';
import { useApiClient } from './internal/useApiClient';

function Chapter() {
  const { chapter, loading } = useChapter(111, 'MAT', 1);
  if (loading) return <p>loading</p>;
  return <p>{chapter?.title}</p>;
}

describe('useApiData — server-side rendering', () => {
  it('renders the loading state without crashing or fetching', () => {
    const getChapter = vi
      .spyOn(core, 'getChapter')
      .mockRejectedValue(new Error('must not be called during SSR'));

    const html = renderToString(
      <YouVersionProvider appKey="test-app-key">
        <Chapter />
      </YouVersionProvider>,
    );

    expect(html).toContain('loading');
    expect(getChapter).not.toHaveBeenCalled();
    getChapter.mockRestore();
  });

  it('builds a client that omits the installation id header instead of a placeholder', async () => {
    let client: core.ApiClient | undefined;
    function CaptureClient() {
      client = useApiClient();
      return null;
    }
    renderToString(
      <YouVersionProvider appKey="test-app-key">
        <CaptureClient />
      </YouVersionProvider>,
    );

    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
    await client?.get('/probe');

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('x-yvp-app-key')).toBe('test-app-key');
    expect(headers.has('x-yvp-installation-id')).toBe(false);
  });
});
