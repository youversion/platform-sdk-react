import { onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  AudioBiblesClient,
  type AudioBible,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import { expect, it, onTestFinished, vi } from 'vitest';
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

function stubAudioClient() {
  const getAudioBibles = vi.spyOn(AudioBiblesClient.prototype, 'getAudioBibles');
  const getChapter = vi.spyOn(AudioBiblesClient.prototype, 'getChapter');
  onTestFinished(() => {
    getAudioBibles.mockRestore();
    getChapter.mockRestore();
  });
  return { getAudioBibles, getChapter };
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

it('recovers after reconnect when every recording request fails and still tries alternatives', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  const wasOnline = onlineManager.isOnline();
  onTestFinished(() => onlineManager.setOnline(wasOnline));
  onlineManager.setOnline(false);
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

it('plays a range whose grouped cues overlap and together cover every verse', async () => {
  const { getAudioBibles, getChapter } = stubAudioClient();
  getAudioBibles.mockResolvedValue({ data: [recording('first')], next_page_token: null });
  getChapter.mockResolvedValue(
    chapter([
      { passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: 3000 },
      { passage_id: 'GEN.1.9-10', start_ms: 2500, end_ms: 5000 },
    ]),
  );

  const { result } = renderClip('GEN.1.8-10');

  await waitFor(() =>
    expect(result.current.data).toEqual({ recordingId: 'first', url, start: 1, end: 5 }),
  );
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
});
