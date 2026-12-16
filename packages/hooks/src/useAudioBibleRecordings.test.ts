import { onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { AudioBible, AudioBibleChapter } from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  AUDIO_URL,
  audioChapter,
  forbidden,
  recording,
  requestedIds,
  stubAudioClient,
  stubCatalog,
  verseEight,
} from './__tests__/mocks/audio-bibles';
import { createYVWrapper } from './test/utils';
import { useAudioBibleClip, type AudioBibleSelection } from './useAudioBibleClip';
import { useAudioBibleRecordings } from './useAudioBibleRecordings';

type SelectionProps = {
  passageId: string;
  preferredRecordingKey?: string;
  select?: AudioBibleSelection;
  loadAllRecordings?: boolean;
};

const options = { supportsHls: false };

it.each([true, false])(
  'keeps a playable fallback through retries and restores priority on success (loadAllRecordings: %s)',
  async (loadAllRecordings) => {
    const wasOnline = onlineManager.isOnline();
    onTestFinished(() => onlineManager.setOnline(wasOnline));
    onlineManager.setOnline(false);
    const { getChapter } = stubCatalog('first', 'fallback');
    const reconnect = Promise.withResolvers<AudioBibleChapter>();
    const retry = Promise.withResolvers<AudioBibleChapter>();
    getChapter
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(verseEight())
      .mockReturnValueOnce(reconnect.promise)
      .mockReturnValueOnce(retry.promise);
    const { result } = renderHook(
      () =>
        useAudioBibleRecordings(
          { versionId: 111, passageId: 'GEN.1' },
          { ...options, loadAllRecordings },
        ),
      { wrapper: createYVWrapper() },
    );
    await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('fallback'));

    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.data?.activeRecording.recording.id).toBe('fallback');
    reconnect.reject(new Error('Still offline'));
    await waitFor(() => expect(result.current.error?.message).toBe('Still offline'));
    expect(result.current.data?.activeRecording.recording.id).toBe('fallback');

    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.data?.activeRecording.recording.id).toBe('fallback');
    retry.resolve(verseEight());
    await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('first'));
    expect(requestedIds(getChapter)).toEqual(['first', 'fallback', 'first', 'first']);
  },
);

it.each([
  { loadAllRecordings: false, preferLast: false },
  { loadAllRecordings: true, preferLast: false },
  { loadAllRecordings: true, preferLast: true },
])(
  'keeps the fallback through out-of-order retries ($loadAllRecordings, prefer last: $preferLast)',
  async ({ loadAllRecordings, preferLast }) => {
    const order = preferLast ? ['second', 'fallback', 'first'] : ['first', 'second', 'fallback'];
    const { getChapter } = stubCatalog(...order);
    const first = Promise.withResolvers<AudioBibleChapter>();
    getChapter.mockResolvedValue(verseEight());
    const initialProps: SelectionProps = { passageId: 'GEN.1', loadAllRecordings };
    const { result, rerender } = renderHook(
      ({ passageId, ...selection }) =>
        useAudioBibleRecordings({ passageId, versionId: 111 }, { ...options, ...selection }),
      { wrapper: createYVWrapper(), initialProps },
    );
    await waitFor(() =>
      expect(result.current.data?.availableRecordings).toHaveLength(loadAllRecordings ? 3 : 1),
    );
    const preferredRecordingKey = preferLast
      ? result.current.data?.availableRecordings.at(-1)?.recordingKey
      : undefined;
    getChapter.mockImplementation(async (id) => {
      if (id !== 'fallback') throw new Error('Offline');
      return verseEight();
    });
    rerender({ passageId: 'GEN.2', preferredRecordingKey, loadAllRecordings });
    const active = () => result.current.data?.activeRecording.recording.id;
    await waitFor(() => expect(active()).toBe('fallback'));
    getChapter.mockImplementation(async (id) => (id === 'first' ? first.promise : verseEight()));
    act(() => result.current.refetch());
    await waitFor(() =>
      expect(result.current.data?.availableRecordings.map(({ recording }) => recording.id)).toEqual(
        ['second', 'fallback'],
      ),
    );
    expect(active()).toBe('fallback');
    expect(result.current.loading).toBe(true);
    first.resolve(verseEight());
    await waitFor(() => expect(active()).toBe('first'));
    expect(result.current.loading).toBe(false);
  },
);

it('reports a retry of a failed alternative without interrupting the first choice', async () => {
  const { getChapter } = stubCatalog('first', 'second');
  const retry = Promise.withResolvers<AudioBibleChapter>();
  getChapter
    .mockResolvedValueOnce(verseEight())
    .mockRejectedValueOnce(new Error('Offline'))
    .mockReturnValueOnce(retry.promise);
  const { result } = renderHook(
    () => useAudioBibleRecordings({ versionId: 111, passageId: 'GEN.1' }, options),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.error).not.toBeNull());
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current.data?.activeRecording.recording.id).toBe('first');
  retry.resolve(verseEight());
  await waitFor(() => expect(result.current.data?.availableRecordings).toHaveLength(2));
  expect(result.current.loading).toBe(false);
});

it('offers the first eligible Reader choice before slower alternatives and restricts ranges to timed coverage', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const untimed = { ...recording('plain'), has_timings: false };
  getAudioBibles.mockResolvedValue({
    data: [recording('slow'), untimed, recording('gap'), recording('excluded')],
    next_page_token: null,
  });
  const missingChapterResponse = Promise.withResolvers<null>();
  const delayedChapterResponse = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockImplementation(async (id) => {
    if (id === 'slow') return delayedChapterResponse.promise;
    if (id === 'gap') return missingChapterResponse.promise;
    return audioChapter(null);
  });
  const select: AudioBibleSelection = vi.fn((_, recordings) => [
    recordings[2],
    recordings[1],
    recordings[0],
  ]);
  const { result, rerender } = renderHook(
    ({ passageId, loadAllRecordings }) =>
      useAudioBibleRecordings(
        { passageId, versionId: 111 },
        { ...options, select, loadAllRecordings },
      ),
    { wrapper: createYVWrapper(), initialProps: { passageId: 'GEN.1', loadAllRecordings: false } },
  );
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['gap']));
  expect(result.current.loading).toBe(true);
  expect(result.current.data).toBeNull();
  missingChapterResponse.resolve(null);
  await waitFor(() => expect(result.current.data?.activeRecording.recording).toEqual(untimed));
  expect(select).toHaveBeenCalledWith({ passageId: 'GEN.1', versionId: 111 }, [
    recording('slow'),
    untimed,
    recording('gap'),
    recording('excluded'),
  ]);
  expect(requestedIds(getChapter)).toEqual(['gap', 'plain']);
  rerender({ passageId: 'GEN.1', loadAllRecordings: true });
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['gap', 'plain', 'slow']));
  expect(result.current.data?.activeRecording.recording).toEqual(untimed);
  delayedChapterResponse.resolve(verseEight());
  await waitFor(() =>
    expect(result.current.data?.availableRecordings.map((choice) => choice.recording.id)).toEqual([
      'plain',
      'slow',
    ]),
  );
  rerender({ passageId: 'GEN.1.8', loadAllRecordings: true });
  await waitFor(() =>
    expect(result.current.data?.activeRecording).toMatchObject({
      recording: { id: 'slow' },
      start: 1,
      end: 3,
    }),
  );
  rerender({ passageId: 'GEN.1.8-9', loadAllRecordings: true });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBeNull();

  // An explicit refresh can discover new coverage even if no listing IDs rotate.
  const covered = audioChapter([{ passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: 4000 }]);
  const preferred = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockImplementation(async (id) => (id === 'gap' ? preferred.promise : covered));
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(result.current.data).toBeNull();
  preferred.resolve(covered);
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('gap'));
});

it('retains an unambiguous narrator across token rotation and falls back in retained order', async () => {
  const { getChapter, getAudioBibles } = stubCatalog('first', 'second', 'third');
  getChapter.mockImplementation(async (id, _, number) =>
    number === '2' && id === 'second' ? null : audioChapter(null),
  );
  const initialProps: SelectionProps = { passageId: 'GEN.1' };
  const { result, rerender } = renderHook(
    ({ passageId, ...selection }) =>
      useAudioBibleRecordings({ passageId, versionId: 111 }, { ...options, ...selection }),
    { wrapper: createYVWrapper(), initialProps },
  );
  await waitFor(() => expect(result.current.data?.availableRecordings).toHaveLength(3));
  const preferredRecordingKey = result.current.data?.availableRecordings[1]?.recordingKey;
  getChapter.mockClear();
  rerender({ passageId: 'GEN.3', preferredRecordingKey, loadAllRecordings: false });
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('second'));
  expect(requestedIds(getChapter)).toEqual(['second']);
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  rerender({
    passageId: 'GEN.3',
    preferredRecordingKey,
    select: (_, recordings) => recordings.slice(2),
  });
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('third'));
  getChapter.mockClear();
  rerender({
    passageId: 'GEN.2',
    preferredRecordingKey,
    loadAllRecordings: false,
    select: (_, recordings) => [...recordings].reverse(),
  });
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('third'));
  expect(requestedIds(getChapter)).toEqual(['second', 'third']);
  rerender({ passageId: 'GEN.1', preferredRecordingKey, select: () => [] });
  expect(result.current.data).toBeNull();
  rerender({ passageId: 'GEN.1', preferredRecordingKey });
  getChapter.mockClear();
  getAudioBibles.mockResolvedValue({
    data: [
      recording('first'),
      { ...recording('second'), id: 'rotated', copyright: 'Updated attribution' },
      recording('third'),
    ],
    next_page_token: null,
  });
  getChapter.mockResolvedValue(
    audioChapter(null, [{ format: 'mp3', url: 'https://example.test/refreshed.mp3' }]),
  );
  act(() => result.current.refetch());
  await waitFor(() =>
    expect(result.current.data?.activeRecording).toMatchObject({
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
  const select: AudioBibleSelection = vi.fn((_, recordings) => recordings);
  const { result } = renderHook(
    () => useAudioBibleRecordings({ versionId: 111, passageId: 'GEN.1' }, { ...options, select }),
    { wrapper: createYVWrapper() },
  );
  await waitFor(() => expect(result.current.data?.availableRecordings).toHaveLength(1));
  act(() => result.current.refetch());
  await waitFor(() => expect(select).toHaveBeenCalledTimes(2));
  expect(requestedIds(getChapter)).toEqual(['steady', 'old']);
  getAudioBibles.mockResolvedValue({
    data: [recording('steady'), { ...recording('old'), id: 'fresh' }],
    next_page_token: null,
  });
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.data?.availableRecordings).toHaveLength(2));
  await act(async () => pending.reject(forbidden()));
  expect(requestedIds(getChapter)).toEqual(['steady', 'old', 'fresh']);
  expect(result.current.data?.availableRecordings[1]?.recording.id).toBe('fresh');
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
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('original'));
  const key = result.current.data?.activeRecording.recordingKey;
  getAudioBibles.mockResolvedValueOnce({
    data: [{ ...recording('original'), id: 'other' }],
    next_page_token: null,
  });
  rerender(3034);
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('other'));
  getAudioBibles.mockReturnValueOnce(refreshed.promise);
  rerender(111);
  expect(result.current.data?.activeRecording.recording.id).toBe('original');
  expect(requestedIds(getChapter)).toEqual(['original', 'other']);
  refreshed.resolve({ data: [{ ...recording('original'), id: 'fresh' }], next_page_token: null });
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['original', 'other', 'fresh']));
  expect(result.current.data?.activeRecording.recordingKey).toBe(key);
});

it('retries a chapter waiting on a failed catalog refresh in one attempt', async () => {
  const { getAudioBibles, getChapter } = stubCatalog('original');
  getChapter.mockResolvedValue(verseEight());
  const { result, rerender } = renderHook(
    (reference) => useAudioBibleRecordings(reference, options),
    { wrapper: createYVWrapper(), initialProps: { versionId: 111, passageId: 'GEN.1' } },
  );
  await waitFor(() => expect(result.current.data).not.toBeNull());
  rerender({ versionId: 3034, passageId: 'GEN.1' });
  await waitFor(() => expect(getChapter).toHaveBeenCalledTimes(2));

  const failure = new Error('Catalog unavailable');
  getAudioBibles.mockRejectedValueOnce(failure);
  rerender({ versionId: 111, passageId: 'GEN.2' });
  await waitFor(() => expect(result.current.error).toBe(failure));
  await waitFor(() => expect(result.current.loading).toBe(false));
  const catalogRetry = Promise.withResolvers<{ data: AudioBible[]; next_page_token: null }>();
  const chapterRetry = Promise.withResolvers<AudioBibleChapter>();
  getAudioBibles.mockReturnValueOnce(catalogRetry.promise);
  getChapter.mockReturnValueOnce(chapterRetry.promise);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(getChapter).toHaveBeenCalledTimes(2);
  catalogRetry.resolve({
    data: [{ ...recording('original'), id: 'fresh' }],
    next_page_token: null,
  });
  await waitFor(() => expect(getChapter).toHaveBeenCalledWith('fresh', 'GEN', '2'));
  expect(result.current.loading).toBe(true);
  expect(result.current.data).toBeNull();
  chapterRetry.resolve(audioChapter(null));
  await waitFor(() => expect(result.current.data?.activeRecording.recording.id).toBe('fresh'));
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBeNull();
  expect(getChapter).toHaveBeenCalledTimes(3);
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
  await waitFor(() =>
    expect(result.current.reader.data?.activeRecording.recording.id).toBe('reader'),
  );
  const original = result.current.reader.data;
  getAudioBibles.mockResolvedValue({ data: [recording('card')], next_page_token: null });
  rerender(true);
  await waitFor(() => expect(result.current.card.data?.recordingId).toBe('card'));
  await waitFor(() => expect(result.current.other.data?.activeRecording.recording.id).toBe('card'));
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
  await waitFor(() => expect(result.current.data?.activeRecording.url).toBe(AUDIO_URL));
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
    expect(result.current.data?.activeRecording.url).toBe(available ? AUDIO_URL : undefined);
  }
  const retry = Promise.withResolvers<AudioBibleChapter>();
  getChapter.mockReturnValueOnce(retry.promise);
  act(() => result.current.refetch());
  await waitFor(() => expect(result.current.loading).toBe(true));
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  retry.resolve(verseEight());
  await waitFor(() => expect(result.current.data?.activeRecording.url).toBe(AUDIO_URL));
  expect(result.current.error).toBeNull();
});
