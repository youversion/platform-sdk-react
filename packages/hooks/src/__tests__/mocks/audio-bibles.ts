import { AudioBiblesClient, type AudioBibleChapter } from '@youversion/platform-core';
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
