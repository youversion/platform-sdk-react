import {
  AudioBiblesClient,
  type AudioBible,
  type AudioBibleChapter,
} from '@youversion/platform-core';
import { type MockInstance, onTestFinished, vi } from 'vitest';

type AudioClientStub = {
  getAudioBibles: MockInstance<AudioBiblesClient['getAudioBibles']>;
  getChapter: MockInstance<AudioBiblesClient['getChapter']>;
};

export function stubAudioClient(): AudioClientStub {
  const getAudioBibles = vi.spyOn(AudioBiblesClient.prototype, 'getAudioBibles');
  const getChapter = vi.spyOn(AudioBiblesClient.prototype, 'getChapter');
  onTestFinished(() => {
    getAudioBibles.mockRestore();
    getChapter.mockRestore();
  });
  return { getAudioBibles, getChapter };
}

export const AUDIO_URL = 'https://example.test/genesis.mp3';

export function audioChapter(
  timings: AudioBibleChapter['timings'],
  playback_sources: AudioBibleChapter['playback_sources'] = [{ format: 'mp3', url: AUDIO_URL }],
): AudioBibleChapter {
  return { id: '1', passage_id: 'GEN.1', duration_ms: 10000, playback_sources, timings };
}

export function recording(id: string): AudioBible {
  return {
    id,
    stable_id: `stable-${id}`,
    title: id,
    dramatized: false,
    has_timings: true,
    copyright: null,
    organization_id: null,
    bible_ids: [111],
    language_tag: 'en',
  };
}

export function verseEight(endMs = 3000): AudioBibleChapter {
  return audioChapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: endMs }]);
}

export function requestedIds(getChapter: AudioClientStub['getChapter']): string[] {
  return getChapter.mock.calls.map(([id]) => id);
}

export function forbidden(): Error & { status: number } {
  return Object.assign(new Error('Forbidden'), { status: 403 });
}

export function stubCatalog(...ids: string[]): AudioClientStub {
  const client = stubAudioClient();
  client.getAudioBibles.mockResolvedValue({ data: ids.map(recording), next_page_token: null });
  return client;
}
