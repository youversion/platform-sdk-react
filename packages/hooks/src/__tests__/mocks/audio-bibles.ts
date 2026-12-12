import { AudioBiblesClient } from '@youversion/platform-core';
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
