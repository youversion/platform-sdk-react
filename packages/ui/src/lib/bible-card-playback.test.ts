/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { createBibleCardPlayback } from './bible-card-playback';

it('distinguishes starting, pausing, resuming and reaching the end of a verse-one clip', async () => {
  const media = document.createElement('audio');
  media.play = vi.fn().mockResolvedValue(undefined);
  media.pause = vi.fn();
  media.load = vi.fn();
  const update = vi.fn();
  const report = vi.fn();
  const playback = createBibleCardPlayback(
    media,
    { url: 'https://example.test/chapter.mp3', start: 0, end: 4.5 },
    update,
    report,
  );
  try {
    playback.toggle();
    await Promise.resolve();
    media.currentTime = 2;
    media.dispatchEvent(new Event('timeupdate'));
    expect(update).toHaveBeenLastCalledWith(44);
    update.mockClear();
    media.currentTime = 2.001;
    media.dispatchEvent(new Event('timeupdate'));
    expect(update).not.toHaveBeenCalled();
    playback.toggle();
    playback.toggle();
    await Promise.resolve();
    expect(media.currentTime).toBe(2.001);
    media.currentTime = 4.5;
    media.dispatchEvent(new Event('timeupdate'));
    expect(report.mock.calls).toEqual([['started'], ['paused'], ['resumed'], ['completed']]);
  } finally {
    playback.dispose();
  }
});
