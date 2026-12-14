import { act, renderHook, waitFor } from '@testing-library/react';
import type { AudioBible, AudioBibleChapter } from '@youversion/platform-core';
import { expect, it, vi } from 'vitest';
import {
  AUDIO_URL as url,
  audioChapter as chapter,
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

const options = { supportsHls: false };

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
  gap.resolve(null);
  await waitFor(() => expect(result.current.data?.active.recording).toEqual(untimed));
  expect(select).toHaveBeenCalledWith({ passageId: 'GEN.1', versionId: 111 }, [
    recording('slow'),
    untimed,
    recording('gap'),
    recording('excluded'),
  ]);
  expect(requestedIds(getChapter)).toEqual(['gap', 'plain']);
  rerender({ passageId: 'GEN.1', loadAllRecordings: true });
  await waitFor(() => expect(requestedIds(getChapter)).toEqual(['gap', 'plain', 'slow']));
  expect(result.current.data?.active.recording).toEqual(untimed);
  slow.resolve(verseEight());
  await waitFor(() =>
    expect(result.current.data?.choices.map((choice) => choice.recording.id)).toEqual([
      'plain',
      'slow',
    ]),
  );
  rerender({ passageId: 'GEN.1.8', loadAllRecordings: true });
  await waitFor(() =>
    expect(result.current.data?.active).toMatchObject({
      recording: { id: 'slow' },
      start: 1,
      end: 3,
    }),
  );
  rerender({ passageId: 'GEN.1.8-9', loadAllRecordings: true });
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
    loadAllRecordings?: boolean;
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
  rerender({ passageId: 'GEN.3', preferred, loadAllRecordings: false });
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('second'));
  expect(requestedIds(getChapter)).toEqual(['second']);
  expect(getAudioBibles).toHaveBeenCalledTimes(1);
  rerender({ passageId: 'GEN.3', preferred, select: (_, rows) => rows.slice(2) });
  await waitFor(() => expect(result.current.data?.active.recording.id).toBe('third'));
  getChapter.mockClear();
  rerender({
    passageId: 'GEN.2',
    preferred,
    loadAllRecordings: false,
    select: (_, rows) => [...rows].reverse(),
  });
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
