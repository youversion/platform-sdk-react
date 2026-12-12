/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { createBibleCardPlayback } from './bible-card-playback';

function mockMedia() {
  const media = document.createElement('audio');
  media.play = vi.fn().mockResolvedValue(undefined);
  media.pause = vi.fn();
  media.load = vi.fn();
  return media;
}

it('distinguishes starting, pausing, resuming and reaching the end of a verse-one clip', async () => {
  const media = mockMedia();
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

it.each(['reject', 'cancel', 'dispose', 'handoff'])(
  'keeps the paused position and reports no extra stop when a pending resume ends by %s',
  async (action) => {
    const media = mockMedia();
    const update = vi.fn();
    const report = vi.fn();
    const clip = { url: 'https://example.test/chapter.mp3', start: 5, end: 9 };
    const playback = createBibleCardPlayback(media, clip, update, report);
    let next: ReturnType<typeof createBibleCardPlayback> | undefined;
    try {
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
      if (action === 'handoff') {
        next = createBibleCardPlayback(mockMedia(), clip, vi.fn(), vi.fn());
        next.toggle();
      }
      await Promise.resolve();
      expect(update).toHaveBeenLastCalledWith(null);
      expect(report.mock.calls).toEqual([['started'], ['paused']]);
    } finally {
      playback.dispose();
      next?.dispose();
    }
  },
);

it('starts the next card on the first click even when the previous stop callback throws', async () => {
  const error = new Error('Host callback failed');
  const reportError = vi.fn();
  vi.stubGlobal('reportError', reportError);
  const clip = { url: 'https://example.test/chapter.mp3', start: 1, end: 4 };
  const first = createBibleCardPlayback(mockMedia(), clip, vi.fn(), (event) => {
    if (event === 'stopped') throw error;
  });
  const report = vi.fn();
  const next = createBibleCardPlayback(mockMedia(), clip, vi.fn(), report);
  try {
    first.toggle();
    await Promise.resolve();
    next.toggle();
    await Promise.resolve();
    expect(report).toHaveBeenCalledExactlyOnceWith('started');
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error);
  } finally {
    vi.unstubAllGlobals();
    first.dispose();
    next.dispose();
  }
});

it('stops without reporting the recording unavailable or spending the retry while offline', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const clip = { url: 'https://example.test/chapter.mp3', start: 1, end: 4 };
  const media = mockMedia();
  const report = vi.fn();
  const playback = createBibleCardPlayback(media, clip, vi.fn(), report);
  function fail(code: number) {
    Object.defineProperty(media, 'error', {
      configurable: true,
      value: { code, MEDIA_ERR_NETWORK: 2 },
    });
    media.dispatchEvent(new Event('error'));
    Object.defineProperty(media, 'error', { configurable: true, value: null });
  }
  try {
    for (const code of [4, 2, 2]) {
      playback.toggle();
      await Promise.resolve();
      fail(code);
      expect(media).not.toHaveAttribute('src');
    }
    expect(report).not.toHaveBeenCalledWith('unavailable');

    // Back online, the network retry budget is still intact.
    onLine.mockReturnValue(true);
    playback.toggle();
    await Promise.resolve();
    fail(2);
    expect(report).not.toHaveBeenCalledWith('unavailable');
    playback.toggle();
    await Promise.resolve();
    fail(2);
    expect(report).toHaveBeenLastCalledWith('unavailable');
  } finally {
    onLine.mockRestore();
    playback.dispose();
  }
});

it.each(['handoff', 'pagehide'])(
  'renews the network retry after %s but only once per session',
  async (action) => {
    const clip = { url: 'https://example.test/chapter.mp3', start: 1, end: 4 };
    const media = mockMedia();
    const report = vi.fn();
    const playback = createBibleCardPlayback(media, clip, vi.fn(), report);
    let next: ReturnType<typeof createBibleCardPlayback> | undefined;
    function failNetwork() {
      Object.defineProperty(media, 'error', {
        configurable: true,
        value: { code: 2, MEDIA_ERR_NETWORK: 2 },
      });
      media.dispatchEvent(new Event('error'));
      Object.defineProperty(media, 'error', { configurable: true, value: null });
    }
    try {
      playback.toggle();
      await Promise.resolve();
      failNetwork();
      expect(report).not.toHaveBeenCalledWith('unavailable');
      playback.toggle();
      await Promise.resolve();
      if (action === 'handoff') {
        next = createBibleCardPlayback(mockMedia(), clip, vi.fn(), vi.fn());
        next.toggle();
        await Promise.resolve();
      } else {
        window.dispatchEvent(new Event('pagehide'));
      }
      expect(media).not.toHaveAttribute('src');
      playback.toggle();
      await Promise.resolve();
      failNetwork();
      expect(report).not.toHaveBeenCalledWith('unavailable');
      playback.toggle();
      await Promise.resolve();
      failNetwork();
      expect(report).toHaveBeenLastCalledWith('unavailable');
    } finally {
      playback.dispose();
      next?.dispose();
    }
  },
);
