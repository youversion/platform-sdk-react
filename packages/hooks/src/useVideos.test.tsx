import { act, renderHook, waitFor } from '@testing-library/react';
import { VideosClient } from '@youversion/platform-core';
import { expect, it, vi } from 'vitest';
import { useVideos } from './index';
import { createYVWrapper } from './test/utils';

it('keeps filters through short and empty pages, then starts over on a filter change', async () => {
  const first = { id: 'first', playback_sources: [], playback_preview_sources: [] };
  const last = { ...first, id: 'last' };
  const end = { data: [], next_page_token: null, total_size: 0 };
  using getVideos = vi
    .spyOn(VideosClient.prototype, 'getVideos')
    .mockResolvedValueOnce({ data: [first], next_page_token: 'a', total_size: 1 })
    .mockResolvedValueOnce({ data: [], next_page_token: '', total_size: 1 })
    .mockResolvedValueOnce({ data: [last], next_page_token: 'b', total_size: 1 })
    .mockResolvedValueOnce(end)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(end);
  const options = {
    acceptLanguage: 'es,en',
    languageRanges: ['es'],
    playlistIds: [12],
    runtimeRanges: ['900-'],
    organizationIds: ['550e8400-e29b-41d4-a716-446655440000'],
    pageSize: 5,
  };
  const { result, rerender } = renderHook((props) => useVideos(props), {
    initialProps: options,
    wrapper: createYVWrapper(),
  });
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.videos).toEqual([first, last]));
  expect(getVideos.mock.calls).toEqual(
    [null, 'a', '', 'b'].map((pageToken) => [{ ...options, pageToken }]),
  );
  const changed = { ...options, playlistIds: [14] };
  rerender(changed);
  expect(result.current.videos).toBeNull();
  await waitFor(() => expect(result.current.error?.message).toBe('Unavailable'));
  expect(getVideos).toHaveBeenLastCalledWith({ ...changed, pageToken: null });
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.videos).toEqual([]));
  expect(result.current.error).toBeNull();
  expect(result.current.loading).toBe(false);
});
