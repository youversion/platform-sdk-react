import { onlineManager } from '@tanstack/react-query';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import {
  ApiClient,
  YouVersionPlatformConfiguration,
  type AudioBible,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stubAudioClient } from './__tests__/mocks/audio-bibles';
import { createYVWrapper } from './test/utils';
import { useAudioBibleClip } from './useAudioBibleClip';

function recording(id: string): AudioBible {
  return {
    id,
    title: id,
    dramatized: false,
    has_timings: true,
    copyright: null,
    organization_id: null,
    bible_ids: [111],
    language_tag: 'en',
  };
}

function renderClip(passageId: string) {
  return renderHook(
    () => useAudioBibleClip({ passageId, versionId: 111 }, { enabled: true, supportsHls: false }),
    { wrapper: createYVWrapper() },
  );
}

const url = 'https://example.test/genesis.mp3';

function chapter(timings: AudioBibleChapter['timings']): AudioBibleChapter {
  return {
    id: '1',
    passage_id: 'GEN.1',
    duration_ms: 10000,
    playback_sources: [{ format: 'mp3', url }],
    timings,
  };
}

function goOffline() {
  const wasOnline = onlineManager.isOnline();
  onTestFinished(() => onlineManager.setOnline(wasOnline));
  onlineManager.setOnline(false);
}

it('recovers the chapter after an offline remount fails both catalog and chapter reads', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const catalog = { data: [recording('first')], next_page_token: null };
  const offline = new Error('Offline');
  getAudioBibles
    .mockResolvedValueOnce(catalog)
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(catalog);
  getChapter
    .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]))
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 5000 }]));

  function Clip() {
    const { data, error } = useAudioBibleClip(
      { passageId: 'GEN.1.8', versionId: 111 },
      { enabled: true, supportsHls: false },
    );
    return <output>{error ? 'offline' : data?.end}</output>;
  }

  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('3');
  view.rerender(null);
  goOffline();
  view.rerender(
    <>
      <Clip />
      <Clip />
    </>,
  );
  await waitFor(() => expect(view.getAllByText('offline')).toHaveLength(2));
  expect(getChapter).toHaveBeenCalledTimes(2);

  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(view.getAllByText('5')).toHaveLength(2));
  expect(getAudioBibles).toHaveBeenCalledTimes(3);
  expect(getChapter).toHaveBeenCalledTimes(3);
});

it('keeps the cached narrator when a new subscriber revalidates during its transient failure', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({
    data: [recording('first'), recording('alternate')],
    next_page_token: null,
  });
  const verse = chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]);
  const interrupted = new Error('Connection interrupted');
  getChapter
    .mockResolvedValueOnce(verse)
    .mockRejectedValueOnce(interrupted)
    .mockResolvedValue(verse);

  function Clip() {
    const { data } = useAudioBibleClip(
      { passageId: 'GEN.1.8', versionId: 111 },
      { enabled: true, supportsHls: false },
    );
    return <output>{data?.recordingId}</output>;
  }

  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('first');
  view.rerender(
    <>
      <Clip />
      <Clip />
    </>,
  );
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(view.getAllByText('first')).toHaveLength(2));
  expect(getChapter.mock.calls.map(([id]) => id)).toEqual(['first', 'first', 'alternate']);
});

it('shares one chapter retry across subscribers without reloading a healthy catalog', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  goOffline();
  const catalog = [recording('first')];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  const offline = new Error('Offline');
  getChapter
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));
  const reference = { passageId: 'GEN.1.8', versionId: 111 };
  const options = { enabled: true, supportsHls: false };
  const { result } = renderHook(
    () => [useAudioBibleClip(reference, options), useAudioBibleClip(reference, options)],
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.map((clip) => clip.error)).toEqual([offline, offline]));

  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(result.current.map((clip) => clip.data?.end)).toEqual([3, 3]));
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  expect(getChapter).toHaveBeenCalledTimes(2);
});

it('recovers after reconnect when every recording request fails and still tries alternatives', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  goOffline();
  const failure = new Error('Connection interrupted');
  getAudioBibles.mockResolvedValue({
    data: [recording('first'), recording('alternate')],
    next_page_token: null,
  });
  getChapter
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));

  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.error).toBe(failure));
  expect(result.current.data).toBeNull();

  act(() => {
    window.dispatchEvent(new Event('online'));
  });

  await waitFor(() =>
    expect(result.current.data).toEqual({ recordingId: 'alternate', url, start: 1, end: 3 }),
  );
  expect(result.current.error).toBeNull();
  expect(getChapter.mock.calls.map(([id]) => id)).toEqual([
    'first',
    'alternate',
    'first',
    'alternate',
  ]);
});

it('rechecks host selection before retrying a failed chapter on reconnect', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  goOffline();
  const catalog = [recording('first')];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  const offline = new Error('Offline');
  getChapter
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));
  const select = vi.fn(() => catalog);
  const reference = { passageId: 'GEN.1.8', versionId: 111 };
  const { result } = renderHook(
    () => useAudioBibleClip(reference, { enabled: true, supportsHls: false, select }),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.error).toBe(offline));

  select.mockClear().mockReturnValue([]);
  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(select).toHaveBeenCalledWith(reference, catalog));
  await waitFor(() => expect(result.current.error).toBeNull());
  expect(result.current.data).toBeNull();
  expect(result.current.loading).toBe(false);
  expect(getChapter).toHaveBeenCalledTimes(1);
});

it('reports loading while retrying a denied catalog and recovers the clip', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const denied = Object.assign(new Error('Forbidden'), { status: 403 });
  const retry = Promise.withResolvers<{ data: AudioBible[]; next_page_token: null }>();
  getAudioBibles.mockRejectedValueOnce(denied).mockReturnValueOnce(retry.promise);
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.error).toBe(denied));

  act(() => result.current.refetch());
  await waitFor(() => expect(getAudioBibles).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current.data).toBeNull();
  retry.resolve({ data: [recording('first')], next_page_token: null });
  await waitFor(() => expect(result.current.data?.recordingId).toBe('first'));
  expect(result.current.error).toBeNull();
  expect(result.current.loading).toBe(false);
});

it.each([
  [3000, 5000],
  [5000, 5000],
  [5000, 4500],
])('resolves overlapping groups with ends at %i and %i ms', async (firstEnd, secondEnd) => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter.mockResolvedValue(
    chapter([
      { passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: firstEnd },
      { passage_id: 'GEN.1.9-10', start_ms: 2500, end_ms: secondEnd },
    ]),
  );

  const { result } = renderClip('GEN.1.8-10');

  await waitFor(() =>
    expect(result.current.data).toEqual({
      recordingId: 'first',
      url,
      start: 1,
      end: 5,
    }),
  );
});

it('refuses audio for an excluded Bible version or a version outside the permitted languages', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));
  const getMetadata = vi
    .spyOn(ApiClient.prototype, 'get')
    .mockResolvedValueOnce({ id: 111, language_tag: 'es' })
    .mockResolvedValueOnce({ id: 111, language_tag: 'en' })
    .mockResolvedValueOnce({ id: 111, language_tag: 'es' })
    .mockResolvedValue({ id: 111, language_tag: 'en' });
  const config = YouVersionPlatformConfiguration;
  const { excludedVersionIds, permittedLanguageTags } = config;
  onTestFinished(() => {
    getMetadata.mockRestore();
    config.excludedVersionIds = excludedVersionIds;
    config.permittedLanguageTags = permittedLanguageTags;
  });
  config.excludedVersionIds = [111];
  config.permittedLanguageTags = ['en'];

  const { result, rerender } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 403 }));
  expect(result.current.data).toBeNull();
  expect(getMetadata).not.toHaveBeenCalled();
  expect(getAudioBibles).not.toHaveBeenCalled();

  config.excludedVersionIds = undefined;
  rerender();
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 403 }));
  expect(result.current.data).toBeNull();
  expect(getMetadata).toHaveBeenCalledExactlyOnceWith('/v1/bibles/111');
  expect(getAudioBibles).not.toHaveBeenCalled();
  expect(getChapter).not.toHaveBeenCalled();

  act(() => result.current.refetch());
  await waitFor(() =>
    expect(result.current.data).toEqual({ recordingId: 'first', url, start: 1, end: 3 }),
  );
  expect(result.current.error).toBeNull();

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 403 }));
  expect(result.current.data).toBeNull();
  expect(getChapter).toHaveBeenCalledTimes(1);

  const offline = new Error('Offline');
  getMetadata.mockRejectedValueOnce(offline);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toBe(offline));
  expect(result.current.data).toBeNull();
  expect(getChapter).toHaveBeenCalledTimes(1);

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.recordingId).toBe('first'));
  expect(result.current.error).toBeNull();
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(2));
});

it('refreshes an empty catalog and refreshes the clip once a recording is available', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles
    .mockResolvedValueOnce({ data: [], next_page_token: null })
    .mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter
    .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]))
    .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 4000 }]));

  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBeNull();
  expect(getChapter).not.toHaveBeenCalled();

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.end).toBe(3));

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.end).toBe(4));
  expect(getAudioBibles).toHaveBeenCalledTimes(3);
  expect(getChapter).toHaveBeenCalledTimes(2);
});

it.each([
  { reason: 'missing', replacement: null },
  {
    reason: 'partial',
    replacement: chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 2000 }]),
  },
])(
  'clears a $reason fallback despite another recording failing offline',
  async ({ replacement }) => {
    const { getAudioBibles, getChapter } = stubAudioClient();
    getAudioBibles.mockResolvedValue({
      data: [recording('first'), recording('fallback')],
      next_page_token: null,
    });
    const offline = new Error('Offline');
    const later = new Error('Still offline');
    getChapter
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: 3000 }]))
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(later)
      .mockResolvedValueOnce(replacement)
      .mockRejectedValue(offline);
    const { result } = renderClip('GEN.1.8-9');
    await waitFor(() => expect(result.current.data?.recordingId).toBe('fallback'));

    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.error).toBe(offline));
    expect(result.current.data?.recordingId).toBe('fallback');

    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.error).toBe(later));
    expect(result.current.data).toBeNull();

    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.error).toBe(offline));
    expect(result.current.data).toBeNull();
  },
);

it('clears a denied fallback recording even when an earlier chapter request failed offline', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const denied = Object.assign(new Error('Forbidden'), { status: 403 });
  getAudioBibles.mockResolvedValue({
    data: [recording('first'), recording('fallback')],
    next_page_token: null,
  });
  getChapter
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockRejectedValueOnce(denied);
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.data?.recordingId).toBe('fallback'));

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current.data).toBeNull();
  expect(result.current.error).toBe(denied);
});

it('rejects a clip containing another verse even when that verse has duplicate cues', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter.mockResolvedValue(
    chapter([
      { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 2000 },
      { passage_id: 'GEN.1.10', start_ms: 2000, end_ms: 3000 },
      { passage_id: 'GEN.1.10', start_ms: 2000, end_ms: 3000 },
      { passage_id: 'GEN.1.9', start_ms: 3000, end_ms: 5000 },
    ]),
  );
  const { result } = renderClip('GEN.1.8-9');
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBeNull();
  expect(result.current.data).toBeNull();
});

it('skips chapter requests for an empty selection and reselects on refresh', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const catalog = [recording('first')];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.1', start_ms: 1200, end_ms: 4500 }]));
  const select = vi.fn((): AudioBible[] => []);
  const reference = { passageId: 'GEN.1.1', versionId: 111 };
  const { result } = renderHook(
    () => useAudioBibleClip(reference, { enabled: true, supportsHls: false, select }),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(select).toHaveBeenCalledWith(reference, catalog);
  expect(result.current.data).toBeNull();
  expect(getChapter).not.toHaveBeenCalled();

  select.mockReturnValue(catalog);
  act(() => result.current.refetch());
  await waitFor(() =>
    expect(result.current.data).toEqual({ recordingId: 'first', url, start: 0, end: 4.5 }),
  );
});

it('refreshes only the newly selected recording and keeps the clip on a network failure', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const first = recording('first');
  const next = recording('next');
  getAudioBibles.mockResolvedValue({ data: [first, next], next_page_token: null });
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]));
  const select = vi.fn(() => [first]);
  const { result } = renderHook(
    () =>
      useAudioBibleClip(
        { passageId: 'GEN.1.8', versionId: 111 },
        { enabled: true, supportsHls: false, select },
      ),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.data?.recordingId).toBe('first'));

  select.mockReturnValue([recording('unknown'), next, next]);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.recordingId).toBe('next'));
  expect(getChapter.mock.calls.map(([id]) => id)).toEqual(['first', 'next']);

  const offline = new Error('Offline');
  getAudioBibles.mockRejectedValueOnce(offline);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toBe(offline));
  expect(result.current.data?.recordingId).toBe('next');
  expect(getChapter).toHaveBeenCalledTimes(2);
});

it('selects across catalog pages and skips partial and inexact recordings in host order', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const excluded = recording('excluded');
  const complete = recording('complete');
  const partial = { ...recording('partial'), dramatized: true };
  const extra = recording('extra');
  getAudioBibles
    .mockResolvedValueOnce({ data: [excluded, complete], next_page_token: 'second' })
    .mockResolvedValueOnce({ data: [partial, extra], next_page_token: null });
  const eight = { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 };
  const nine = { passage_id: 'GEN.1.9', start_ms: 4000, end_ms: 5000 };
  getChapter.mockImplementation(async (id) => {
    if (id === 'partial') return chapter([eight]);
    if (id === 'extra')
      return chapter([eight, { passage_id: 'GEN.1.10', start_ms: 3000, end_ms: 4000 }, nine]);
    return chapter([
      eight,
      nine,
      { passage_id: 'GEN.1.8-10', start_ms: 1000, end_ms: 6000 },
      { passage_id: 'GEN.1.10', start_ms: 5000, end_ms: 6000 },
    ]);
  });
  const reference = { passageId: 'GEN.1.8-9', versionId: 111 };
  const select = vi.fn(() => [partial, extra, complete]);
  const { result } = renderHook(
    () => useAudioBibleClip(reference, { enabled: true, supportsHls: false, select }),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() =>
    expect(result.current.data).toEqual({ recordingId: 'complete', url, start: 1, end: 5 }),
  );
  expect(getAudioBibles).toHaveBeenLastCalledWith({ bible_id: 111, page_token: 'second' });
  expect(select).toHaveBeenCalledWith(reference, [excluded, complete, partial, extra]);
  expect(getChapter.mock.calls.map(([id]) => id)).toEqual(['partial', 'extra', 'complete']);
});

it('returns no clip when all recordings lack playable sources or usable timings', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({
    data: [recording('silent'), recording('empty'), recording('missing')],
    next_page_token: null,
  });
  const cue = { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 2000 };
  getChapter
    .mockResolvedValueOnce({ ...chapter([cue]), playback_sources: [] })
    .mockResolvedValueOnce(chapter([{ ...cue, end_ms: 1000 }]))
    .mockResolvedValueOnce(null);
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(getChapter).toHaveBeenCalledTimes(3);
  expect(result.current.error).toBeNull();
  expect(result.current.data).toBeNull();
});

it.each([
  { passageId: 'GEN.1.9', versionId: 111 },
  { passageId: 'GEN.1.8', versionId: 206 },
])('ignores a late chapter after switching to $passageId in version $versionId', async (next) => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const previous = Promise.withResolvers<AudioBibleChapter>();
  const first = { passageId: 'GEN.1.8', versionId: 111 };
  const catalog = [recording('first')];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  getChapter
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValue(chapter([{ passage_id: next.passageId, start_ms: 4000, end_ms: 5000 }]));
  const select = vi.fn(() => catalog);
  // A second subscriber tells us when the stale request has actually reached the cache.
  const { result, rerender } = renderHook(
    (ref) => ({
      selected: useAudioBibleClip(ref, { enabled: true, supportsHls: false, select }),
      original: useAudioBibleClip(first, { enabled: true, supportsHls: false }),
    }),
    { initialProps: first, wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(1));
  rerender(next);
  await waitFor(() => expect(result.current.selected.data?.start).toBe(4));
  expect(select).toHaveBeenLastCalledWith(next, catalog);
  await act(async () => {
    previous.resolve(chapter([{ passage_id: first.passageId, start_ms: 1000, end_ms: 2000 }]));
    await previous.promise;
  });
  await waitFor(() => expect(result.current.original.data?.start).toBe(1));
  expect(result.current.selected.data?.start).toBe(4);
  expect(result.current.selected.loading).toBe(false);
});
