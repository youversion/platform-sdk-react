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
  onEvent: (event: PlaybackEvent) => void,
): PlaybackSession {
  const document = media.ownerDocument;
  const window = document.defaultView;
  let phase: 'idle' | 'pending' | 'playing' | 'paused' = 'idle';
  let hasPlayed = false;
  let networkRetryUsed = false;
  // Ignore late play() results after a pause, stop, or ownership change.
  let playbackRevision = 0;
  let frame: number | undefined;
  let lastPercent: number | null = null;

  function report(event: PlaybackEvent) {
    try {
      onEvent(event);
    } catch (error) {
      // Surface host callback failures without interrupting handoff or fallback.
      if (window?.reportError) window.reportError(error);
      else
        queueMicrotask(() => {
          throw error;
        });
    }
  }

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
    playbackRevision++;
    cancelFrame();
    if (playingInDocument.get(document) === stop) playingInDocument.delete(document);
    media.pause();
    media.removeAttribute('src');
    media.load();
    setProgress(null);
    hasPlayed = false;
    if (wasPlaying) report(event);
  }

  function stop() {
    networkRetryUsed = false;
    finish('stopped');
  }

  function claimPlayback() {
    const previous = playingInDocument.get(document);
    playingInDocument.set(document, stop);
    previous?.();
  }

  function handleSeek() {
    if (phase === 'idle') return;
    if (media.currentTime < clip.start) media.currentTime = clip.start;
    else if (media.currentTime >= clip.end) finish('completed');
  }

  function progressPercent() {
    const fraction = (media.currentTime - clip.start) / (clip.end - clip.start);
    return Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  }

  function updatePosition() {
    if (phase !== 'playing') return;
    if (media.currentTime >= clip.end) {
      finish('completed');
      return;
    }
    setProgress(progressPercent());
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
    if ((phase !== 'playing' && phase !== 'pending') || media.ended) return;
    const wasPlaying = phase === 'playing';
    phase = 'paused';
    playbackRevision++;
    cancelFrame();
    setProgress(null);
    if (wasPlaying) report('paused');
  }

  function mediaPaused() {
    if (media.paused) paused();
  }

  function reportPlaying() {
    if (media.currentTime >= clip.end) {
      finish('completed');
      return;
    }
    const event = hasPlayed ? 'resumed' : 'started';
    hasPlayed = true;
    phase = 'playing';
    setProgress(progressPercent());
    frame = window?.requestAnimationFrame(tick);
    report(event);
  }

  function mediaPlayed() {
    if (media.paused) return;
    if (phase === 'paused' && playingInDocument.get(document) === stop) {
      reportPlaying();
    } else if (phase === 'idle') {
      media.pause();
    }
  }

  function unavailable() {
    if (phase === 'idle') return;
    // Offline, a failed load says nothing about the recording. Browsers often
    // report it as an unsupported source, so stop without spending the retry.
    if (window?.navigator.onLine === false) {
      finish('stopped');
      return;
    }
    const error = media.error;
    const canRetry = !networkRetryUsed && !!error && error.code === error.MEDIA_ERR_NETWORK;
    // Only a retry of this failed source carries its retry budget forward.
    networkRetryUsed = canRetry;
    finish('stopped');
    if (!canRetry) report('unavailable');
  }

  async function handlePlaybackStart(play: Promise<void>, attempt: number) {
    try {
      await play;
    } catch (error) {
      if (attempt !== playbackRevision) return;
      if (media.error || (error instanceof DOMException && error.name === 'NotSupportedError')) {
        unavailable();
      } else {
        stop();
      }
      return;
    }
    if (attempt === playbackRevision) reportPlaying();
  }

  function toggle() {
    if (phase === 'playing' || phase === 'pending') {
      media.pause();
      paused();
      return;
    }

    const isFresh = phase === 'idle';
    phase = 'pending';
    const attempt = ++playbackRevision;
    if (isFresh) {
      claimPlayback();
      // The previous owner's onStop can synchronously start a third card.
      if (attempt !== playbackRevision) return;
    }
    setProgress(isFresh ? 0 : progressPercent());

    try {
      if (isFresh) media.src = clip.url;
      if (isFresh || media.currentTime < clip.start) media.currentTime = clip.start;
      void handlePlaybackStart(media.play(), attempt);
    } catch {
      stop();
    }
  }

  media.addEventListener('seeking', handleSeek);
  media.addEventListener('timeupdate', updatePosition);
  media.addEventListener('pause', mediaPaused);
  media.addEventListener('playing', mediaPlayed);
  media.addEventListener('ended', complete);
  media.addEventListener('error', unavailable);
  window?.addEventListener('pagehide', stop);

  return {
    toggle,
    dispose(): void {
      media.removeEventListener('seeking', handleSeek);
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
