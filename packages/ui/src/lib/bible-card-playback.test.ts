/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { createBibleCardPlayback } from './bible-card-playback';

const url = 'https://example.test/chapter.mp3';

function setup(
  range = { start: 1, end: 4 },
  report: Parameters<typeof createBibleCardPlayback>[3] = vi.fn(),
) {
  const media = document.createElement('audio');
  media.play = vi.fn().mockResolvedValue(undefined);
  media.pause = vi.fn();
  media.load = vi.fn();
  const update = vi.fn();
  const playback = createBibleCardPlayback(media, { url, ...range }, update, report);
  onTestFinished(() => playback.dispose());
  return { media, update, report, playback };
}

function failMedia(media: HTMLAudioElement, code: number) {
  Object.defineProperty(media, 'error', {
    configurable: true,
    value: { code, MEDIA_ERR_NETWORK: 2 },
  });
  media.dispatchEvent(new Event('error'));
  Object.defineProperty(media, 'error', { configurable: true, value: null });
}

it('distinguishes starting, pausing, resuming and reaching the end of a verse-one clip', async () => {
  const { media, update, report, playback } = setup({ start: 0, end: 4.5 });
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
  expect(vi.mocked(report).mock.calls).toEqual([['started'], ['paused'], ['resumed'], ['completed']]);
});

it.each(['reject', 'cancel', 'dispose', 'handoff'])(
  'keeps the paused position and reports no extra stop when a pending resume ends by %s',
  async (action) => {
    const range = { start: 5, end: 9 };
    const { media, update, report, playback } = setup(range);
    playback.toggle();
    await Promise.resolve();
    media.currentTime = 7;
    playback.toggle();
    if (action === 'reject') {
      media.play = vi.fn().mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'));
    }
    playback.toggle();
    expect(update).toHaveBeenLastCalledWith(50);
    if (action === 'cancel') playback.toggle();
    if (action === 'dispose') playback.dispose();
    if (action === 'handoff') setup(range).playback.toggle();
    await Promise.resolve();
    expect(update).toHaveBeenLastCalledWith(null);
    expect(vi.mocked(report).mock.calls).toEqual([['started'], ['paused']]);
  },
);

it('starts the next card on the first click even when the previous stop callback throws', async () => {
  const error = new Error('Host callback failed');
  const reportError = vi.fn();
  vi.stubGlobal('reportError', reportError);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const first = setup(undefined, (event) => {
    if (event === 'stopped') throw error;
  });
  const next = setup();
  first.playback.toggle();
  await Promise.resolve();
  next.playback.toggle();
  await Promise.resolve();
  expect(next.report).toHaveBeenCalledExactlyOnceWith('started');
  expect(reportError).toHaveBeenCalledExactlyOnceWith(error);
});

it('stops without reporting the recording unavailable or spending the retry while offline', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onTestFinished(() => onLine.mockRestore());
  const { media, report, playback } = setup();
  for (const code of [4, 2, 2]) {
    playback.toggle();
    await Promise.resolve();
    failMedia(media, code);
    expect(media).not.toHaveAttribute('src');
  }
  expect(report).not.toHaveBeenCalledWith('unavailable');

  // Back online, the network retry budget is still intact.
  onLine.mockReturnValue(true);
  playback.toggle();
  await Promise.resolve();
  failMedia(media, 2);
  expect(report).not.toHaveBeenCalledWith('unavailable');
  playback.toggle();
  await Promise.resolve();
  failMedia(media, 2);
  expect(report).toHaveBeenLastCalledWith('unavailable');
});

it.each(['handoff', 'pagehide'])(
  'renews the network retry after %s but only once per session',
  async (action) => {
    const { media, report, playback } = setup();
    playback.toggle();
    await Promise.resolve();
    failMedia(media, 2);
    expect(report).not.toHaveBeenCalledWith('unavailable');
    playback.toggle();
    await Promise.resolve();
    if (action === 'handoff') {
      setup().playback.toggle();
      await Promise.resolve();
    } else {
      window.dispatchEvent(new Event('pagehide'));
    }
    expect(media).not.toHaveAttribute('src');
    playback.toggle();
    await Promise.resolve();
    failMedia(media, 2);
    expect(report).not.toHaveBeenCalledWith('unavailable');
    playback.toggle();
    await Promise.resolve();
    failMedia(media, 2);
    expect(report).toHaveBeenLastCalledWith('unavailable');
  },
);
