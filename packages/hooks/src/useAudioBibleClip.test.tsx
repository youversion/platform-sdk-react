import { useAudioBibleRecordings } from './useAudioBibleRecordings';
import { onlineManager } from '@tanstack/react-query';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import {
  ApiClient,
  YouVersionPlatformConfiguration,
  type AudioBible,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  AUDIO_URL as url,
  audioChapter as chapter,
  stubAudioClient,
} from './__tests__/mocks/audio-bibles';
import { createYVWrapper } from './test/utils';
import { useAudioBibleClip, type AudioBibleSelection } from './useAudioBibleClip';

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

function verseEight(endMs = 3000) {
  return chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: endMs }]);
}

function requestedIds(getChapter: ReturnType<typeof stubAudioClient>['getChapter']) {
  return getChapter.mock.calls.map(([id]) => id);
}

function forbidden() {
  return Object.assign(new Error('Forbidden'), { status: 403 });
}

function stubCatalog(...ids: string[]) {
  const client = stubAudioClient();
  client.getAudioBibles.mockResolvedValue({ data: ids.map(recording), next_page_token: null });
  return client;
}

const options = { enabled: true, supportsHls: false };

function renderClip(passageId: string, select?: AudioBibleSelection) {
  return renderHook(
    () => useAudioBibleClip({ passageId, versionId: 111 }, { ...options, select }),
    { wrapper: createYVWrapper() },
  );
}

function renderSelections(only: string) {
  const ref = { passageId: 'GEN.1.8', versionId: 111 };
  const select: AudioBibleSelection = (_, rows) => rows.filter(({ id }) => id === only);
  return renderHook(
    (enabled: boolean) => ({
      first: useAudioBibleClip(ref, options),
      second: useAudioBibleClip(ref, { ...options, enabled, select }),
    }),
    { wrapper: createYVWrapper(), initialProps: false },
  );
}

function goOffline() {
  const wasOnline = onlineManager.isOnline();
  onTestFinished(() => onlineManager.setOnline(wasOnline));
  onlineManager.setOnline(false);
}

function Clip() {
  const { data, error } = useAudioBibleClip({ passageId: 'GEN.1.8', versionId: 111 }, options);
  return (
    <output>
      {error && 'failed '}
      {data?.recordingId} {data?.end}
    </output>
  );
}

const twoClips = (
  <>
    <Clip />
    <Clip />
  </>
);

it('recovers the chapter after an offline remount fails both catalog and chapter reads', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const catalog = { data: [recording('first')], next_page_token: null };
  const offline = new Error('Offline');
  getAudioBibles
    .mockResolvedValueOnce(catalog)
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(catalog);
  getChapter
    .mockResolvedValueOnce(verseEight())
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(verseEight(5000));

  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('first 3');
  view.rerender(null);
  goOffline();
  view.rerender(twoClips);
  await waitFor(() => expect(view.getAllByText(/^failed/)).toHaveLength(2));
  expect(getChapter).toHaveBeenCalledTimes(2);

  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(view.getAllByText('first 5')).toHaveLength(2));
  expect(getAudioBibles).toHaveBeenCalledTimes(3);
  expect(getChapter).toHaveBeenCalledTimes(3);
});

it('keeps the cached narrator when a new subscriber revalidates during its transient failure', async () => {
  const { getChapter } = stubCatalog('first', 'alternate');
  const verse = verseEight();
  const interrupted = new Error('Connection interrupted');
  getChapter
    .mockResolvedValueOnce(verse)
    .mockRejectedValueOnce(interrupted)
    .mockResolvedValue(verse);

  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('first 3');
  view.rerender(twoClips);
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(view.getAllByText('failed first 3')).toHaveLength(2));
  expect(requestedIds(getChapter)).toEqual(['first', 'first', 'alternate']);
});

it('clears withdrawn audio for both subscribers before the alternate finishes loading', async () => {
  const { getChapter } = stubCatalog('first', 'alternate');
  const verse = verseEight();
  const alternate = Promise.withResolvers<AudioBibleChapter>();
  getChapter
    .mockResolvedValueOnce(verse)
    .mockResolvedValueOnce(null)
    .mockReturnValue(alternate.promise);

  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('first 3');
  view.rerender(twoClips);
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(view.queryAllByText('first 3')).toHaveLength(0));
  alternate.resolve(verse);
  await waitFor(() => expect(view.getAllByText('alternate 3')).toHaveLength(2));
});

it('shares one reconnect retry across subscribers and still tries alternatives', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('first', 'alternate');
  goOffline();
  const failure = new Error('Connection interrupted');
  getChapter
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(verseEight());

  const reference = { passageId: 'GEN.1.8', versionId: 111 };
  const { result } = renderHook(
    () => [useAudioBibleClip(reference, options), useAudioBibleClip(reference, options)],
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.map((clip) => clip.error)).toEqual([failure, failure]));

  act(() => onlineManager.setOnline(true));
  const clip = {
    recordingId: 'alternate',
    url,
    start: 1,
    end: 3,
    withdrawal: expect.any(AbortSignal),
    selectionKey: expect.any(String),
    recordingKey: expect.any(String),
  };
  await waitFor(() => expect(result.current.map(({ data }) => data)).toEqual([clip, clip]));
  expect(result.current.map(({ error }) => error)).toEqual([null, null]);
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  expect(requestedIds(getChapter)).toEqual(['first', 'alternate', 'first', 'alternate']);
});

it('rechecks host selection before retrying a failed chapter on reconnect', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  goOffline();
  const catalog = [recording('first')];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  const offline = new Error('Offline');
  getChapter.mockRejectedValueOnce(offline).mockResolvedValue(verseEight());
  const select = vi.fn(() => catalog);
  const reference = { passageId: 'GEN.1.8', versionId: 111 };
  const { result } = renderClip(reference.passageId, select);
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
  const denied = forbidden();
  const retry = Promise.withResolvers<{ data: AudioBible[]; next_page_token: null }>();
  getAudioBibles.mockRejectedValueOnce(denied).mockReturnValueOnce(retry.promise);
  getChapter.mockResolvedValue(verseEight());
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

it('refuses audio for an excluded Bible version or a version outside the permitted languages', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('first');
  getChapter.mockResolvedValue(verseEight());
  const getMetadata = vi
    .spyOn(ApiClient.prototype, 'get')
    .mockResolvedValueOnce({ id: 111, language_tag: 'es' })
    .mockResolvedValueOnce({ id: 111, language_tag: 'en' })
    .mockResolvedValue({ id: 111, language_tag: 'es' });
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
    expect(result.current.data).toMatchObject({ recordingId: 'first', url, start: 1, end: 3 }),
  );
  expect(result.current.error).toBeNull();

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toMatchObject({ status: 403 }));
  expect(result.current.data).toBeNull();
  expect(getChapter).toHaveBeenCalledTimes(1);
});

it('refreshes an empty catalog and refreshes the clip once a recording is available', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles
    .mockResolvedValueOnce({ data: [], next_page_token: null })
    .mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter.mockResolvedValueOnce(verseEight()).mockResolvedValueOnce(verseEight(4000));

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
    replacement: verseEight(2000),
  },
])(
  'clears a $reason fallback despite another recording failing offline',
  async ({ replacement }) => {
    const { getChapter } = stubCatalog('first', 'fallback');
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
  const { getChapter } = stubCatalog('first', 'fallback');
  const denied = forbidden();
  getChapter
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(verseEight())
    .mockRejectedValueOnce(new Error('Offline'))
    .mockRejectedValueOnce(denied);
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.data?.recordingId).toBe('fallback'));

  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current.data).toBeNull();
  expect(result.current.error).toBe(denied);
});

it('reselects on refresh, skips excluded chapters and keeps the selected clip on network failure', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const first = recording('first');
  const next = recording('next');
  const catalog = [first, next];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.1', start_ms: 1200, end_ms: 4500 }]));
  const select = vi.fn((): AudioBible[] => []);
  const reference = { passageId: 'GEN.1.1', versionId: 111 };
  const { result } = renderClip(reference.passageId, select);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(select).toHaveBeenCalledWith(reference, catalog);
  expect(result.current.data).toBeNull();
  expect(getChapter).not.toHaveBeenCalled();

  select.mockReturnValue([first]);
  act(() => result.current.refetch());
  await waitFor(() =>
    expect(result.current.data).toMatchObject({ recordingId: 'first', url, start: 0, end: 4.5 }),
  );

  select.mockReturnValue([recording('unknown'), next]);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.recordingId).toBe('next'));
  expect(requestedIds(getChapter)).toEqual(['first', 'next']);

  const offline = new Error('Offline');
  getAudioBibles.mockRejectedValueOnce(offline);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toBe(offline));
  expect(result.current.data?.recordingId).toBe('next');
  expect(getChapter).toHaveBeenCalledTimes(2);
});

it('selects across catalog pages and tries each retained recording once in host order', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const excluded = recording('excluded');
  const complete = recording('complete');
  const partial = recording('partial');
  getAudioBibles
    .mockResolvedValueOnce({ data: [excluded, complete], next_page_token: 'second' })
    .mockResolvedValueOnce({ data: [partial], next_page_token: null });
  const eight = { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 };
  const nine = { passage_id: 'GEN.1.9', start_ms: 4000, end_ms: 5000 };
  getChapter.mockImplementation(async (id) => chapter(id === 'partial' ? [eight] : [eight, nine]));
  const reference = { passageId: 'GEN.1.8-9', versionId: 111 };
  const select = vi.fn(() => [partial, partial, complete]);
  const { result } = renderClip(reference.passageId, select);
  await waitFor(() =>
    expect(result.current.data).toMatchObject({
      recordingId: 'complete',
      url,
      start: 1,
      end: 5,
    }),
  );
  expect(getAudioBibles).toHaveBeenLastCalledWith({ bible_id: 111, page_token: 'second' });
  expect(select).toHaveBeenCalledWith(reference, [excluded, complete, partial]);
  expect(requestedIds(getChapter)).toEqual(['partial', 'complete']);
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
      selected: useAudioBibleClip(ref, { ...options, select }),
      original: useAudioBibleClip(first, options),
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

it('keeps catalog order for other consumers and skips untimed recordings after selection', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const catalog = [
    recording('first'),
    recording('second'),
    { ...recording('silent'), has_timings: false },
  ];
  getAudioBibles.mockResolvedValue({ data: catalog, next_page_token: null });
  getChapter.mockResolvedValue(chapter([{ passage_id: 'GEN.1.1', start_ms: 0, end_ms: 4000 }]));
  const reverse: AudioBibleSelection = (_, recordings) => {
    recordings[0]?.bible_ids.pop();
    return Array.prototype.reverse.call(recordings);
  };
  const { result, rerender } = renderHook(
    ({ select }: { select?: AudioBibleSelection }) =>
      useAudioBibleClip({ passageId: 'GEN.1.1', versionId: 111 }, { ...options, select }),
    { wrapper: createYVWrapper(), initialProps: { select: reverse } },
  );
  await waitFor(() => expect(result.current.data?.recordingId).toBe('second'));
  rerender({ select: (_, recordings) => recordings.filter((row) => row.bible_ids.includes(111)) });
  await waitFor(() => expect(result.current.data?.recordingId).toBe('first'));
  expect(requestedIds(getChapter)).toEqual(['second', 'first']);
});

it('reports a chapter retry through the catalog and chapter stages only for a failed read', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const listing = { data: [recording('a')], next_page_token: null };
  const catalog = Promise.withResolvers<typeof listing>();
  const verse = verseEight();
  const pending = Promise.withResolvers<AudioBibleChapter>();
  const failure = new Error('Chapter unavailable');
  getAudioBibles
    .mockResolvedValueOnce(listing)
    .mockReturnValueOnce(catalog.promise)
    .mockResolvedValue(listing);
  getChapter
    .mockRejectedValueOnce(failure)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(verse);
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.error).toBe(failure));
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(getChapter).toHaveBeenCalledTimes(1);
  catalog.resolve(listing);
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(2));
  expect(result.current.loading).toBe(true);
  pending.resolve(verse);
  await waitFor(() => expect(result.current.data?.recordingId).toBe('a'));
  expect(result.current.loading).toBe(false);
  act(() => result.current.refetch());
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
  expect(result.current.loading).toBe(false);
});

it('keeps the same narrator during a listing rotation', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const first = recording('a');
  const other = recording('other');
  const rotated = { ...first, id: 'b' };
  const verse = verseEight();
  const pending = Promise.withResolvers<AudioBibleChapter>();
  getAudioBibles
    .mockResolvedValueOnce({ data: [first, other], next_page_token: null })
    .mockResolvedValue({ data: [rotated, other], next_page_token: null });
  const stale = Promise.withResolvers<AudioBibleChapter>();
  getChapter
    .mockResolvedValueOnce(verse)
    .mockImplementation(async (id) => (id === 'b' ? pending.promise : stale.promise));
  const view = render(<Clip />, { wrapper: createYVWrapper() });
  await view.findByText('a 3');
  view.rerender(twoClips);
  await waitFor(() => expect(getChapter).toHaveBeenCalledWith('b', 'GEN', '1'));
  expect(view.getAllByText(/^[ab] 3/).length).toBeGreaterThan(0);
  pending.resolve(verse);
  await waitFor(() => expect(view.getAllByText('b 3')).toHaveLength(2));
  await act(async () => {
    stale.resolve(verse);
    await stale.promise;
  });
  expect(view.getAllByText('b 3')).toHaveLength(2);
  expect(getChapter.mock.calls.filter(([id]) => id === 'b')).toHaveLength(1);
});

it('keeps a cached fallback on its transient error when a different recording is denied', async () => {
  const { getChapter } = stubCatalog('a', 'b');
  const denied = forbidden();
  const offline = new Error('Offline');
  getChapter
    .mockRejectedValueOnce(denied)
    .mockResolvedValueOnce(verseEight())
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(offline);
  const { result } = renderClip('GEN.1.8');
  await waitFor(() => expect(result.current.data?.recordingId).toBe('b'));
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.data?.recordingId).toBe('b');
});

it.each([
  ['settled', 403],
  ['pending', 403],
  ['settled', 404],
  ['pending', 404],
  ['settled', 200],
  ['pending', 200],
] as const)(
  'replaces a %s recording when another selection loses coverage (HTTP %i)',
  async (state, status) => {
    const { getChapter } = stubCatalog('a', 'b');
    const denied = status === 403 ? forbidden() : null;
    const verse = verseEight();
    const pending = Promise.withResolvers<AudioBibleChapter>();
    const fallback = Promise.withResolvers<AudioBibleChapter>();
    getChapter
      .mockReturnValueOnce(state === 'pending' ? pending.promise : Promise.resolve(verse))
      .mockImplementationOnce(async () => {
        if (denied) throw denied;
        return status === 200 ? chapter(null) : null;
      })
      .mockReturnValueOnce(fallback.promise);
    const { result, rerender } = renderSelections('a');
    await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(1));
    if (state === 'settled')
      await waitFor(() => expect(result.current.first.data?.recordingId).toBe('a'));
    const signal = result.current.first.data?.withdrawal;
    rerender(true);
    await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
    if (state === 'settled') expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(result.current.second.error).toBe(denied));
    await act(async () => {
      pending.resolve(verse);
      await pending.promise;
    });
    await waitFor(() => expect(requestedIds(getChapter)).toEqual(['a', 'a', 'b']));
    expect(result.current.first.data).toBeNull();
    expect(result.current.first.loading).toBe(true);
    fallback.resolve(verse);
    await waitFor(() => expect(result.current.first.data?.recordingId).toBe('b'));
    expect(result.current.first.loading).toBe(false);
    expect(result.current.second.data).toBeNull();
    expect(result.current.second.error).toBe(denied);

    // An explicit refresh can regain access to the preferred recording.
    getChapter.mockResolvedValueOnce(verse);
    act(() => result.current.first.refetch());
    await waitFor(() => expect(result.current.first.data?.recordingId).toBe('a'));
    expect(requestedIds(getChapter)).toEqual(['a', 'a', 'b', 'a']);
  },
);

it('limits missing timings to the same passage and playback capability', async () => {
  const { getChapter } = stubCatalog('a');
  const eight = { passageId: 'GEN.1.8', versionId: 111 };
  const nine = { passageId: 'GEN.1.9', versionId: 111 };
  getChapter.mockResolvedValue(
    chapter([
      { passage_id: eight.passageId, start_ms: 1000, end_ms: 3000 },
      { passage_id: nine.passageId, start_ms: 3000, end_ms: 5000 },
    ]),
  );
  const { result, rerender } = renderHook(
    (enabled: boolean) => ({
      hls: useAudioBibleClip(eight, { ...options, supportsHls: true }),
      other: useAudioBibleClip(nine, options),
      missing: useAudioBibleClip(eight, { ...options, enabled }),
    }),
    { wrapper: createYVWrapper(), initialProps: false },
  );
  await waitFor(() => {
    expect(result.current.hls.data?.recordingId).toBe('a');
    expect(result.current.other.data?.recordingId).toBe('a');
  });
  getChapter.mockResolvedValue(chapter(null));
  rerender(true);
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(result.current.missing.loading).toBe(false));
  expect(result.current.missing.data).toBeNull();
  expect(result.current.hls.data?.withdrawal?.aborted).toBe(false);
  expect(result.current.other.data?.withdrawal?.aborted).toBe(false);
});

it('stops searching for alternatives when the last subscriber leaves', async () => {
  const { getChapter } = stubCatalog('a', 'b');
  const pending = Promise.withResolvers<null>();
  getChapter.mockReturnValueOnce(pending.promise).mockResolvedValue(null);
  const view = renderClip('GEN.1.8');
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => {
    pending.resolve(null);
    await pending.promise;
  });
  expect(getChapter).toHaveBeenCalledTimes(1);
});

it('keeps an unrelated pending narrator when a lower-priority recording is denied elsewhere', async () => {
  const { getChapter } = stubCatalog('a', 'b');
  const denied = forbidden();
  const pending = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockImplementation(async (id) => {
    if (id === 'b') throw denied;
    return pending.promise;
  });
  const { result, rerender } = renderSelections('b');
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(1));
  rerender(true);
  await waitFor(() => expect(result.current.second.error).toBe(denied));
  pending.resolve(verseEight());
  await waitFor(() => expect(result.current.first.data?.recordingId).toBe('a'));
});

it('withdraws an earlier fallback after a refresh has already restored the preferred narrator', async () => {
  const { getChapter } = stubCatalog('a', 'b');
  const verse = verseEight();
  const denied = forbidden();
  getChapter
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(verse)
    .mockResolvedValueOnce(verse)
    .mockRejectedValueOnce(denied);
  const { result, rerender } = renderSelections('b');
  await waitFor(() => expect(result.current.first.data?.recordingId).toBe('b'));
  const fallback = result.current.first.data;
  act(() => result.current.first.refetch());
  await waitFor(() => expect(result.current.first.data?.recordingId).toBe('a'));
  expect(fallback?.withdrawal?.aborted).toBe(false);
  rerender(true);
  await waitFor(() => expect(result.current.second.error).toBe(denied));
  expect(fallback?.withdrawal?.aborted).toBe(true);
  expect(result.current.first.data?.withdrawal?.aborted).toBe(false);
  expect(requestedIds(getChapter)).toEqual(['a', 'b', 'a', 'b']);
});

it('uses the pending fallback when a shared denial supersedes a transient failure', async () => {
  const { getChapter } = stubCatalog('a', 'b');
  const fallback = Promise.withResolvers<AudioBibleChapter>();
  const denied = forbidden();
  getChapter
    .mockResolvedValueOnce(verseEight())
    .mockRejectedValueOnce(new Error('Offline'))
    .mockReturnValueOnce(fallback.promise)
    .mockRejectedValueOnce(denied);
  const { result, rerender } = renderSelections('a');
  await waitFor(() => expect(result.current.first.data?.recordingId).toBe('a'));
  const signal = result.current.first.data?.withdrawal;
  act(() => result.current.first.refetch());
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['a', 'a', 'b']));
  rerender(true);
  await waitFor(() => expect(result.current.second.error).toBe(denied));
  expect(signal?.aborted).toBe(true);
  expect(result.current.first.data).toBeNull();
  fallback.resolve(verseEight());
  await waitFor(() => expect(result.current.first.loading).toBe(false));
  expect(result.current.first.error).toBeNull();
  expect(result.current.first.data?.recordingId).toBe('b');
});

it('offers the first eligible Reader choice before slower alternatives and restricts ranges to timed coverage', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const untimed = { ...recording('plain'), has_timings: false };
  getAudioBibles.mockResolvedValue({
    data: [recording('slow'), untimed, recording('gap'), recording('excluded')],
    next_page_token: null,
  });
  const gap = Promise.withResolvers<null>();
  const slow = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockImplementation(async (id) => {
    if (id === 'slow') return slow.promise;
    if (id === 'gap') return gap.promise;
    return chapter(null);
  });
  const select: AudioBibleSelection = vi.fn((_, rows) => [rows[2], rows[1], rows[0]]);
  const { result, rerender } = renderHook(
    ({ passageId, all }) =>
      useAudioBibleRecordings({ passageId, versionId: 111 }, { ...options, select, all }),
    { wrapper: createYVWrapper(), initialProps: { passageId: 'GEN.1', all: false } },
  );
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['gap']));
  expect(result.current.loading).toBe(true);
  expect(result.current.data).toBeNull();
  gap.resolve(null);
  await waitFor(() => expect(result.current.data?.active.recording).toEqual(untimed));
  expect(select).toHaveBeenCalledWith({ passageId: 'GEN.1', versionId: 111 }, [
    recording('slow'),
    untimed,
    recording('gap'),
    recording('excluded'),
  ]);
  expect(requestedIds(getChapter)).toEqual(['gap', 'plain']);
  rerender({ passageId: 'GEN.1', all: true });
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['gap', 'plain', 'slow']));
  expect(result.current.data?.active.recording).toEqual(untimed);
  slow.resolve(verseEight());
  await waitFor(() =>
    expect(result.current.data?.choices.map((choice) => choice.recording.id)).toEqual([
      'plain',
      'slow',
    ]),
  );
  rerender({ passageId: 'GEN.1.8', all: true });
  await waitFor(() =>
    expect(result.current.data?.active).toMatchObject({
      recording: { id: 'slow' },
      start: 1,
      end: 3,
    }),
  );
  rerender({ passageId: 'GEN.1.8-9', all: true });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBeNull();
});

it('retains an unambiguous narrator across token rotation and falls back in retained order', async () => {
  const { getChapter, getAudioBibles } = stubCatalog('first', 'second', 'third');
  getChapter.mockImplementation(async (id, _, number) =>
    number === '2' && id === 'second' ? null : chapter(null),
  );
  type SelectionProps = {
    passageId: string;
    preferred?: string;
    select?: AudioBibleSelection;
    all?: boolean;
  };
  const initialProps: SelectionProps = { passageId: 'GEN.1' };
  const { result, rerender } = renderHook(
    ({ passageId, ...selection }) =>
      useAudioBibleRecordings({ passageId, versionId: 111 }, { ...options, ...selection }),
    { wrapper: createYVWrapper(), initialProps },
  );
  await waitFor(() => expect(result.current.data?.choices).toHaveLength(3));
  const preferred = result.current.data?.choices[1]?.recordingKey;
  getChapter.mockClear();
  rerender({ passageId: 'GEN.3', preferred, all: false });
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('second'));
  expect(requestedIds(getChapter)).toEqual(['second']);
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  rerender({ passageId: 'GEN.3', preferred, select: (_, rows) => rows.slice(2) });
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('third'));
  getChapter.mockClear();
  rerender({ passageId: 'GEN.2', preferred, all: false, select: (_, rows) => [...rows].reverse() });
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('third'));
  expect(requestedIds(getChapter)).toEqual(['second', 'third']);
  rerender({ passageId: 'GEN.1', preferred, select: () => [] });
  expect(result.current.data).toBeNull();
  rerender({ passageId: 'GEN.1', preferred });
  getChapter.mockClear();
  getAudioBibles.mockResolvedValue({
    data: [recording('first'), { ...recording('second'), id: 'rotated' }, recording('third')],
    next_page_token: null,
  });
  getChapter.mockResolvedValue(
    chapter(null, [{ format: 'mp3', url: 'https://example.test/refreshed.mp3' }]),
  );
  act(() => result.current.refetch());
  await waitFor(() =>
    expect(result.current.data?.active).toMatchObject({
      recording: { id: 'rotated' },
      url: 'https://example.test/refreshed.mp3',
    }),
  );
  expect(requestedIds(getChapter)).toEqual(['rotated']);
});

it('keeps identical Reader requests and ignores a late denial from a retired token', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('steady', 'old');
  const pending = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockImplementation(async (id) => (id === 'old' ? pending.promise : verseEight()));
  const select: AudioBibleSelection = vi.fn((_, rows) => rows);
  const { result } = renderHook(
    () => useAudioBibleRecordings({ versionId: 111, passageId: 'GEN.1' }, { ...options, select }),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.data?.choices).toHaveLength(1));
  act(() => result.current.refetch());
  await waitFor(() => expect(select).toHaveBeenCalledTimes(2));
  expect(requestedIds(getChapter)).toEqual(['steady', 'old']);
  getAudioBibles.mockResolvedValue({
    data: [recording('steady'), { ...recording('old'), id: 'fresh' }],
    next_page_token: null,
  });
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.choices).toHaveLength(2));
  await act(async () => pending.reject(forbidden()));
  expect(requestedIds(getChapter)).toEqual(['steady', 'old', 'fresh']);
  expect(result.current.data?.choices[1]?.recording.id).toBe('fresh');
  expect(result.current.error).toBeNull();
});

it('reuses Reader chapters across version changes and revalidates with the latest token', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('original');
  const refreshed = Promise.withResolvers<{ data: AudioBible[]; next_page_token: null }>();
  getChapter.mockResolvedValue(verseEight());
  const { result, rerender } = renderHook(
    (versionId: number) => useAudioBibleRecordings({ versionId, passageId: 'GEN.1' }, options),
    { wrapper: createYVWrapper(), initialProps: 111 },
  );
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('original'));
  const key = result.current.data?.active.recordingKey;
  getAudioBibles.mockResolvedValueOnce({
    data: [{ ...recording('original'), id: 'other' }],
    next_page_token: null,
  });
  rerender(3034);
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('other'));
  getAudioBibles.mockReturnValueOnce(refreshed.promise);
  rerender(111);
  expect(result.current.data?.active.recording.id).toBe('original');
  expect(requestedIds(getChapter)).toEqual(['original', 'other']);
  refreshed.resolve({ data: [{ ...recording('original'), id: 'fresh' }], next_page_token: null });
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['original', 'other', 'fresh']));
  expect(result.current.data?.active.recordingKey).toBe(key);
});

it('keeps Reader playback available while another Reader and Card load their catalogs', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('reader');
  getChapter.mockResolvedValue(verseEight());
  const reference = { passageId: 'GEN.1', versionId: 111 };
  const { result, rerender } = renderHook(
    (enabled: boolean) => ({
      reader: useAudioBibleRecordings(reference, options),
      other: useAudioBibleRecordings({ ...reference, passageId: enabled ? 'GEN.1' : '' }, options),
      card: useAudioBibleClip({ ...reference, passageId: 'GEN.1.8' }, { ...options, enabled }),
    }),
    { wrapper: createYVWrapper(), initialProps: false },
  );
  await waitFor(() => expect(result.current.reader.data?.active.recording.id).toBe('reader'));
  const original = result.current.reader.data;
  getAudioBibles.mockResolvedValue({ data: [recording('card')], next_page_token: null });
  rerender(true);
  await waitFor(() => expect(result.current.card.data?.recordingId).toBe('card'));
  await waitFor(() => expect(result.current.other.data?.active.recording.id).toBe('card'));
  expect(result.current.reader.data).toBe(original);
});

it('keeps a Reader chapter through a transient refresh but discards it after a denial', async () => {
  const { getChapter, getAudioBibles } = stubCatalog('reader');
  const offline = new Error('Offline');
  const denied = forbidden();
  getChapter.mockResolvedValue(verseEight());
  const { result, rerender } = renderHook(
    (passageId: string) => useAudioBibleRecordings({ passageId, versionId: 111 }, options),
    { wrapper: createYVWrapper(), initialProps: 'GEN.1' },
  );
  await waitFor(() => expect(result.current.data?.active.url).toBe(url));
  for (const [error, available] of [
    [offline, true],
    [denied, false],
    [offline, false],
  ] as const) {
    rerender('GEN.2');
    await waitFor(() => expect(result.current.data).not.toBeNull());
    getChapter.mockRejectedValueOnce(error);
    rerender('GEN.1');
    await waitFor(() => expect(result.current.error).toBe(error));
    expect(result.current.data?.active.url).toBe(available ? url : undefined);
  }
  const retry = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockReturnValueOnce(retry.promise);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  retry.resolve(verseEight());
  await waitFor(() => expect(result.current.data?.active.url).toBe(url));
  expect(result.current.error).toBeNull();
});
