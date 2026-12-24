/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { createClipPlayback } from './clip-playback';

const url = 'https://example.test/chapter.mp3';

function setup(
  range: Omit<Parameters<typeof createClipPlayback>[1], 'url'> = { start: 1, end: 4 },
  report: Parameters<typeof createClipPlayback>[3] = vi.fn(),
) {
  const media = document.createElement('audio');
  media.play = vi.fn().mockResolvedValue(undefined);
  media.pause = vi.fn();
  media.load = vi.fn();
  const update = vi.fn();
  const playback = createClipPlayback(media, { url, ...range }, update, report);
  onTestFinished(() => playback.dispose());
  return { media, update, report, playback };
}

async function toggleAndFlush(playback: ReturnType<typeof createClipPlayback>) {
  playback.toggle();
  await Promise.resolve();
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
  await toggleAndFlush(playback);
  media.currentTime = 2;
  media.dispatchEvent(new Event('timeupdate'));
  expect(update).toHaveBeenLastCalledWith(44);
  update.mockClear();
  media.currentTime = 2.001;
  media.dispatchEvent(new Event('timeupdate'));
  expect(update).not.toHaveBeenCalled();
  playback.toggle();
  await toggleAndFlush(playback);
  expect(media.currentTime).toBe(2.001);
  media.currentTime = 4.5;
  media.dispatchEvent(new Event('timeupdate'));
  expect(vi.mocked(report).mock.calls).toEqual([
    ['started'],
    ['paused'],
    ['resumed'],
    ['completed'],
  ]);
});

it.each(['reject', 'cancel', 'dispose', 'handoff'])(
  'reports no extra stop when a pending resume ends by %s',
  async (action) => {
    const range = { start: 5, end: 9 };
    const { media, update, report, playback } = setup(range);
    await toggleAndFlush(playback);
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
    expect(update).toHaveBeenLastCalledWith(action === 'cancel' ? 'paused' : null);
    expect(vi.mocked(report).mock.calls).toEqual([['started'], ['paused']]);
  },
);

it('prevents a stale session from reclaiming playback after disposal', async () => {
  const previous = setup();
  const current = setup();
  await toggleAndFlush(previous.playback);
  vi.mocked(previous.report).mockImplementationOnce(() => previous.playback.toggle());
  previous.playback.dispose();
  expect(previous.media).not.toHaveAttribute('src');
  await toggleAndFlush(current.playback);
  await toggleAndFlush(previous.playback);
  expect(previous.update).toHaveBeenLastCalledWith(null);
  expect(vi.mocked(previous.report).mock.calls).toEqual([['started'], ['stopped']]);
  expect(current.report).toHaveBeenCalledExactlyOnceWith('started');
});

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
  await toggleAndFlush(first.playback);
  await toggleAndFlush(next.playback);
  expect(next.report).toHaveBeenCalledExactlyOnceWith('started');
  expect(reportError).toHaveBeenCalledExactlyOnceWith(error);
});

async function expectOneNetworkRetry({ media, report, playback }: ReturnType<typeof setup>) {
  await toggleAndFlush(playback);
  failMedia(media, 2);
  expect(report).not.toHaveBeenCalledWith('unavailable');
  await toggleAndFlush(playback);
  failMedia(media, 2);
  expect(report).toHaveBeenLastCalledWith('unavailable');
}

it('stops without reporting the recording unavailable or spending the retry while offline', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onTestFinished(() => onLine.mockRestore());
  const session = setup();
  const { media, report, playback } = session;
  for (const code of [4, 2, 2]) {
    await toggleAndFlush(playback);
    failMedia(media, code);
    expect(media).not.toHaveAttribute('src');
  }
  expect(report).not.toHaveBeenCalledWith('unavailable');

  // Back online, the network retry budget is still intact.
  onLine.mockReturnValue(true);
  await expectOneNetworkRetry(session);
});

it.each(['handoff', 'pagehide'])(
  'renews the network retry after %s but only once per session',
  async (action) => {
    const session = setup();
    const { media, report, playback } = session;
    await toggleAndFlush(playback);
    failMedia(media, 2);
    expect(report).not.toHaveBeenCalledWith('unavailable');
    await toggleAndFlush(playback);
    if (action === 'handoff') {
      await toggleAndFlush(setup().playback);
    } else {
      window.dispatchEvent(new Event('pagehide'));
    }
    expect(media).not.toHaveAttribute('src');
    await expectOneNetworkRetry(session);
  },
);

it.each([0.9, 1, 2])(
  'releases a source with duration %s that cannot reach the clip',
  async (duration) => {
    const { media, playback, report } = setup();
    playback.toggle();
    Object.defineProperty(media, 'duration', { value: duration });
    media.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    expect(media).not.toHaveAttribute('src');
    expect(report).toHaveBeenCalledExactlyOnceWith('unavailable');
  },
);

it.each([
  [12, 12, 'completed'],
  [12, 10, 'unavailable'],
  [Infinity, 10, 'unavailable'],
] as const)(
  'checks a chapter ending at %s seconds with position %s',
  async (duration, position, event) => {
    const { media, playback, report } = setup({ start: 0, end: 12.5, endsAtMediaEnd: true });
    Object.defineProperty(media, 'duration', { value: duration });
    await toggleAndFlush(playback);
    media.currentTime = position;
    media.dispatchEvent(new Event('ended'));
    expect(report).toHaveBeenLastCalledWith(event);
  },
);

it('tracks frames only for playback with a clip boundary', async () => {
  const frame = vi.spyOn(window, 'requestAnimationFrame');
  onTestFinished(() => frame.mockRestore());
  const chapter = setup({ start: 0, end: 12, endsAtMediaEnd: true });
  await toggleAndFlush(chapter.playback);
  chapter.playback.setPlaying(false);
  await toggleAndFlush(chapter.playback);
  expect(frame).not.toHaveBeenCalled();
  const range = setup();
  await toggleAndFlush(range.playback);
  expect(frame).toHaveBeenCalledTimes(1);
});

it('retries a blocked narrator start at the requested verse', async () => {
  const { media, playback } = setup({ start: 0, end: 12, endsAtMediaEnd: true });
  playback.seek(4);
  media.play = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
    .mockResolvedValue(undefined);
  await toggleAndFlush(playback);
  expect(media).not.toHaveAttribute('src');
  media.currentTime = 0;
  await toggleAndFlush(playback);
  expect(media.currentTime).toBe(4);
});

it('keeps a paused scrub inside the native chapter when the API overstates its length', async () => {
  const { media, playback } = setup({ start: 0, end: 12.5, endsAtMediaEnd: true });
  Object.defineProperty(media, 'duration', { value: 12 });
  await toggleAndFlush(playback);
  playback.setPlaying(false);
  playback.seek(12.5);
  expect(media.currentTime).toBeCloseTo(11.999, 3);
});

it('rejects an early end even when the original duration covered the clip', async () => {
  const { media, playback, report } = setup();
  Object.defineProperty(media, 'duration', { value: 5 });
  await toggleAndFlush(playback);
  media.currentTime = 2;
  media.dispatchEvent(new Event('ended'));
  expect(vi.mocked(report).mock.calls).toEqual([['started'], ['stopped'], ['unavailable']]);
});

it('does not repeat a seek rounded just below the start', async () => {
  const { media, playback } = setup();
  await toggleAndFlush(playback);
  let position = 0;
  const seek = vi.fn((time: number) => {
    position = time - 0.001;
  });
  Object.defineProperty(media, 'currentTime', { get: () => position, set: seek });
  media.dispatchEvent(new Event('seeking'));
  media.dispatchEvent(new Event('seeking'));
  media.dispatchEvent(new Event('seeked'));
  media.dispatchEvent(new Event('seeking'));
  media.dispatchEvent(new Event('seeked'));
  expect(seek).toHaveBeenCalledExactlyOnceWith(1);
  expect(media).toHaveAttribute('src');
});

it.each(['throws', 'ignores'])(
  'starts play synchronously when the browser %s an early seek',
  async (behavior) => {
    const { media, playback, report } = setup();
    const play = vi.fn().mockResolvedValue(undefined);
    media.play = play;
    let position = 0;
    Object.defineProperty(media, 'currentTime', {
      get: () => position,
      set: (time: number) => {
        if (media.readyState) position = time;
        else if (behavior === 'throws') throw new DOMException('Not ready', 'InvalidStateError');
      },
    });
    playback.toggle();
    expect(play).toHaveBeenCalledOnce();
    // Pause and resume before metadata arrives. The first play promise is now stale.
    playback.toggle();
    playback.toggle();
    expect(play).toHaveBeenCalledTimes(2);
    Object.defineProperty(media, 'readyState', { value: 1 });
    media.dispatchEvent(new Event('loadedmetadata'));
    expect(position).toBe(1);
    await Promise.resolve();
    expect(report).toHaveBeenCalledExactlyOnceWith('started');
  },
);

it('ends at the adjusted deadline without animation frames or time updates', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { media, playback, report } = setup();
  await toggleAndFlush(playback);
  media.currentTime = 2;
  media.dispatchEvent(new Event('seeked'));
  media.playbackRate = 2;
  media.dispatchEvent(new Event('ratechange'));
  vi.advanceTimersByTime(999);
  expect(media).toHaveAttribute('src');
  media.currentTime = 4;
  vi.advanceTimersByTime(1);
  expect(report).toHaveBeenLastCalledWith('completed');
  expect(media).not.toHaveAttribute('src');
});

it('retries a cold seek at playback readiness when metadata was too early', async () => {
  const { media, playback, report } = setup();
  let ready = false;
  let position = 0;
  Object.defineProperty(media, 'currentTime', {
    get: () => position,
    set: (time: number) => {
      if (ready) position = time;
    },
  });
  playback.toggle();
  media.dispatchEvent(new Event('loadedmetadata'));
  ready = true;
  await Promise.resolve();
  expect(position).toBe(1);
  expect(report).toHaveBeenCalledExactlyOnceWith('started');
});

it('falls back when the initial seek is clamped beyond the entire clip', async () => {
  const { media, playback, report } = setup();
  playback.toggle();
  media.currentTime = 6;
  media.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(report).toHaveBeenCalledExactlyOnceWith('unavailable');
});

it('keeps a cold source silent until the browser can apply the initial seek', async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { media, playback, report } = setup();
  let ready = false;
  let position = 0;
  Object.defineProperty(media, 'currentTime', {
    get: () => position,
    set: (time: number) => {
      if (ready) position = time;
    },
  });
  playback.toggle();
  media.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(media.muted).toBe(true);
  expect(report).not.toHaveBeenCalled();
  ready = true;
  vi.advanceTimersByTime(100);
  expect(position).toBe(1);
  expect(media.muted).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith('started');
});

it('unmutes a range on native playback without waiting for a delayed play promise', async () => {
  const { media, playback, report } = setup();
  Object.defineProperty(media, 'paused', { value: false });
  playback.toggle();
  expect(media.muted).toBe(true);
  media.dispatchEvent(new Event('playing'));
  expect(media.muted).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith('started');
  media.currentTime = 1.5;
  await Promise.resolve();
  expect(report).toHaveBeenCalledOnce();
});
