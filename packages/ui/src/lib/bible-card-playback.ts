import type { ResolvedAudioBibleClip } from '@youversion/platform-react-hooks';

type Clip = Pick<ResolvedAudioBibleClip, 'url' | 'start' | 'end'>;
type PlaybackEvent = 'started' | 'paused' | 'resumed' | 'completed' | 'stopped' | 'unavailable';

type PlaybackSession = { toggle: () => void; dispose: () => void };

const playingInDocument = new WeakMap<Document, () => void>();

/** One active clip per host document. A paused clip still owns its position. */
export function createBibleCardPlayback(
  media: HTMLAudioElement,
  clip: Clip,
  update: (percent: number | null) => void,
  report: (event: PlaybackEvent) => void,
): PlaybackSession {
  const document = media.ownerDocument;
  const window = document.defaultView;
  let phase: 'idle' | 'playing' | 'paused' = 'idle';
  let started = false;
  let networkRetryUsed = false;
  let revision = 0;
  let frame: number | undefined;
  let lastPercent: number | null = null;

  function setProgress(percent: number | null) {
    if (percent === lastPercent) return;
    lastPercent = percent;
    update(percent);
  }

  function cancelFrame() {
    if (frame !== undefined) window?.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function finish(event: 'completed' | 'stopped') {
    if (phase === 'idle') return;
    if (event === 'completed') networkRetryUsed = false;
    const wasPlaying = phase === 'playing';
    phase = 'idle';
    revision++;
    cancelFrame();
    if (playingInDocument.get(document) === stop) playingInDocument.delete(document);
    media.pause();
    media.removeAttribute('src');
    media.load();
    setProgress(null);
    if (started) {
      started = false;
      if (wasPlaying) report(event);
    }
  }

  function stop() {
    finish('stopped');
  }

  function updatePosition() {
    if (phase !== 'playing' || !started) return;
    if (media.currentTime >= clip.end) {
      finish('completed');
      return;
    }
    const progress = Math.max(0, (media.currentTime - clip.start) / (clip.end - clip.start));
    setProgress(Math.round(progress * 100));
  }

  function tick() {
    frame = undefined;
    updatePosition();
    if (phase === 'playing') frame = window?.requestAnimationFrame(tick);
  }

  function complete() {
    finish('completed');
  }

  function paused() {
    if (phase !== 'playing' || media.ended) return;
    phase = 'paused';
    revision++;
    cancelFrame();
    setProgress(null);
    if (started) report('paused');
  }

  function mediaPaused() {
    if (media.paused) paused();
  }

  function reportPlaying() {
    const event = started ? 'resumed' : 'started';
    started = true;
    tick();
    if (phase === 'playing') report(event);
  }

  function mediaPlayed() {
    if (media.paused) return;
    if (phase === 'paused' && playingInDocument.get(document) === stop) {
      phase = 'playing';
      reportPlaying();
    } else if (phase === 'idle') {
      media.pause();
    }
  }

  function unavailable() {
    if (phase === 'idle') return;
    const error = media.error;
    const canRetry = !networkRetryUsed && !!error && error.code === error.MEDIA_ERR_NETWORK;
    if (canRetry) networkRetryUsed = true;
    stop();
    if (!canRetry) report('unavailable');
  }

  async function handlePlaybackStart(play: Promise<void>, attempt: number) {
    try {
      await play;
    } catch (error) {
      if (attempt !== revision) return;
      if (media.error || (error instanceof DOMException && error.name === 'NotSupportedError')) {
        unavailable();
      } else {
        stop();
      }
      return;
    }
    if (attempt === revision) reportPlaying();
  }

  function toggle() {
    if (phase === 'playing') {
      media.pause();
      paused();
      return;
    }

    const isFresh = phase === 'idle';
    phase = 'playing';
    const attempt = ++revision;
    if (isFresh) {
      const previous = playingInDocument.get(document);
      playingInDocument.set(document, stop);
      previous?.();
      if (attempt !== revision) return;
    }
    setProgress(0);

    try {
      if (isFresh) {
        media.src = clip.url;
        media.currentTime = clip.start;
      }
      void handlePlaybackStart(media.play(), attempt);
    } catch {
      stop();
    }
  }

  media.addEventListener('timeupdate', updatePosition);
  media.addEventListener('pause', mediaPaused);
  media.addEventListener('playing', mediaPlayed);
  media.addEventListener('ended', complete);
  media.addEventListener('error', unavailable);
  window?.addEventListener('pagehide', stop);

  return {
    toggle,
    dispose(): void {
      media.removeEventListener('timeupdate', updatePosition);
      media.removeEventListener('pause', mediaPaused);
      media.removeEventListener('playing', mediaPlayed);
      media.removeEventListener('ended', complete);
      media.removeEventListener('error', unavailable);
      window?.removeEventListener('pagehide', stop);
      stop();
    },
  };
}
