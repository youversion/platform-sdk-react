import type { ResolvedAudioBibleClip } from '@youversion/platform-react-hooks';

type Clip = Pick<ResolvedAudioBibleClip, 'url' | 'start' | 'end'> & { endsAtMediaEnd?: boolean };
type PlaybackEvent = 'started' | 'paused' | 'resumed' | 'completed' | 'stopped' | 'unavailable';

type PlaybackSession = {
  setPlaying: (playing: boolean) => void;
  seek: (seconds: number) => number;
  toggle: () => void;
  dispose: (options?: { suppressCallbacks?: boolean }) => void;
};

// Native media clocks may round a seek down to the nearest audio frame.
export const seekToleranceSeconds = 0.025;

const playingInDocument = new WeakMap<Document, () => void>();

export function canPlayHls(): boolean {
  return (
    typeof document !== 'undefined' &&
    !!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl')
  );
}

/** One active clip per host document. A paused clip still owns its position. */
export function createClipPlayback(
  media: HTMLAudioElement,
  clip: Clip,
  update: (percent: number | null | 'paused') => void,
  onEvent: (event: PlaybackEvent) => void,
): PlaybackSession {
  const enforceClipEnd = !clip.endsAtMediaEnd;
  // Encoded duration and API duration may differ by several MP3 frames.
  const endToleranceSeconds = enforceClipEnd ? seekToleranceSeconds : 0.25;
  const document = media.ownerDocument;
  const window = document.defaultView;
  let phase: 'idle' | 'pending' | 'playing' | 'paused' = 'idle';
  let disposalState: 'stopping' | 'disposed' | undefined;
  let hasPlayed = false;
  let requestedStartSeconds = clip.start;
  let networkRetryUsed = false;
  // Ignore late play() results after a pause, stop, or ownership change.
  let playbackRevision = 0;
  let correctingSeek = false;
  let restoreSound = false;
  let deadline: number | undefined;
  let frame: number | undefined;
  let lastPercent: number | null | 'paused' = null;

  function report(event: PlaybackEvent) {
    if (disposalState === 'disposed') return;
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

  function setProgress(percent: number | null | 'paused') {
    if (disposalState === 'disposed' || percent === lastPercent) return;
    lastPercent = percent;
    update(percent);
  }

  function restoreVolume() {
    if (restoreSound) media.muted = false;
    restoreSound = false;
  }

  function cancelTracking() {
    restoreVolume();
    window?.clearTimeout(deadline);
    deadline = undefined;
    if (frame !== undefined) window?.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function finish(event: 'completed' | 'stopped') {
    if (phase === 'idle') return;
    if (event === 'completed') networkRetryUsed = false;
    const wasPlaying = phase === 'playing';
    phase = 'idle';
    correctingSeek = false;
    playbackRevision++;
    cancelTracking();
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
    if (phase === 'idle') return false;
    if (
      Number.isFinite(media.duration) &&
      (media.duration <= clip.start ||
        (enforceClipEnd && media.duration + seekToleranceSeconds < clip.end))
    ) {
      unavailable();
      return false;
    }
    // The media clock can advance while play() waits for the main thread.
    // Check where playback actually began before rejecting a clamped seek.
    if (
      !hasPlayed &&
      media.currentTime > requestedStartSeconds + 0.25 &&
      (!media.played.length || media.played.start(0) > requestedStartSeconds + 0.25)
    ) {
      unavailable();
      return false;
    }
    if (enforceClipEnd && media.currentTime >= clip.end) {
      if (!hasPlayed) unavailable();
      else finish('completed');
      return false;
    }
    // An End seek on a paused, unloaded chapter used the catalog duration.
    // Reapply the exclusive bound once the native duration is known.
    const pastMediaEnd = !enforceClipEnd && requestedStartSeconds >= media.duration;
    if (pastMediaEnd) requestedStartSeconds = Math.max(clip.start, media.duration - 0.001);
    // A seek may land just short of the requested frame. Never start a
    // second correction while the browser is processing the first one.
    if (
      (pastMediaEnd || media.currentTime < requestedStartSeconds - seekToleranceSeconds) &&
      !correctingSeek
    ) {
      correctingSeek = true;
      try {
        media.currentTime = requestedStartSeconds;
      } catch {
        unavailable();
        return false;
      }
    }
    return true;
  }

  function missedStart() {
    // Allow one frame of rounding, but never play earlier verses if a
    // native stream silently ignores even the post-metadata correction.
    return (
      correctingSeek &&
      !media.seeking &&
      media.currentTime < requestedStartSeconds - seekToleranceSeconds
    );
  }

  function seeked() {
    if (missedStart()) {
      unavailable();
      return;
    }
    correctingSeek = false;
    scheduleEnd();
  }

  // Animation frames can stop in background tabs. Recheck the media clock
  // at the deadline in case buffering delayed playback.
  function scheduleEnd() {
    if (phase !== 'playing') return;
    window?.clearTimeout(deadline);
    if (!enforceClipEnd || media.playbackRate <= 0) return;
    const remaining = (clip.end - media.currentTime) / media.playbackRate;
    if (remaining <= 0) {
      finish('completed');
      return;
    }
    deadline = window?.setTimeout(scheduleEnd, Math.max(16, remaining * 1000));
  }

  function progressPercent() {
    const fraction = (media.currentTime - clip.start) / (clip.end - clip.start);
    return Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  }

  function updatePosition() {
    if (phase !== 'playing') return;
    if (enforceClipEnd && media.currentTime >= clip.end) {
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

  // Whole chapters follow the native duration. Keep the API boundary for
  // verse clips and streams that never expose a finite duration.
  function getPlaybackEndSeconds() {
    return !enforceClipEnd && Number.isFinite(media.duration) && media.duration > 0
      ? media.duration
      : clip.end;
  }

  function complete() {
    if (media.currentTime + endToleranceSeconds < getPlaybackEndSeconds()) unavailable();
    else finish('completed');
  }

  function paused() {
    if ((phase !== 'playing' && phase !== 'pending') || media.ended) return;
    const wasPlaying = phase === 'playing';
    phase = 'paused';
    playbackRevision++;
    cancelTracking();
    setProgress('paused');
    if (wasPlaying) report('paused');
  }

  function mediaPaused() {
    if (media.paused) paused();
  }

  function reportPlaying(retries = 10) {
    // Firefox can resolve play() before it exposes a seekable range.
    // Keep early audio muted and bound retries even on an unseekable stream.
    if (!hasPlayed && !media.seeking) correctingSeek = false;
    if (!handleSeek()) return;
    if (missedStart()) {
      if (window && !hasPlayed && retries > 0) {
        deadline = window.setTimeout(() => reportPlaying(retries - 1), 50);
      } else unavailable();
      return;
    }
    restoreVolume();
    const event = hasPlayed ? 'resumed' : 'started';
    hasPlayed = true;
    // Consume the requested seek only once playback actually starts.
    requestedStartSeconds = clip.start;
    phase = 'playing';
    setProgress(progressPercent());
    // Whole chapters use native timeupdate and ended events. Only a bounded clip
    // needs frame-accurate stopping between those events.
    if (enforceClipEnd) {
      frame = window?.requestAnimationFrame(tick);
      scheduleEnd();
    }
    report(event);
  }

  function mediaPlayed() {
    if (media.paused) return;
    if (phase === 'pending' && deadline === undefined) {
      // Start tracking and unmute at native playback even if a host wraps
      // play() with a slower promise. Ignore that promise's later result.
      playbackRevision++;
      reportPlaying();
    } else if (phase === 'paused' && playingInDocument.get(document) === stop) {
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

  function isPlayingOrPending() {
    return phase === 'playing' || phase === 'pending';
  }

  function setPlaying(playing: boolean) {
    if (disposalState || playing === isPlayingOrPending()) return;
    if (!playing) {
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
      if (!hasPlayed && requestedStartSeconds > 0 && !media.muted) {
        restoreSound = true;
        media.muted = true;
      }
      if (isFresh) media.src = clip.url;
      if (!hasPlayed && media.readyState === 0) {
        // Native HLS may ignore or reject a seek until metadata arrives.
        // Keep play() in the user gesture and verify the start on metadata.
        try {
          media.currentTime = requestedStartSeconds;
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
        }
      } else if (!handleSeek()) return;
      void handlePlaybackStart(media.play(), attempt);
    } catch {
      stop();
    }
  }

  media.addEventListener('seeking', handleSeek);
  media.addEventListener('loadedmetadata', handleSeek);
  media.addEventListener('seeked', seeked);
  media.addEventListener('ratechange', scheduleEnd);
  if (enforceClipEnd) media.addEventListener('timeupdate', updatePosition);
  media.addEventListener('pause', mediaPaused);
  media.addEventListener('playing', mediaPlayed);
  media.addEventListener('ended', complete);
  media.addEventListener('error', unavailable);
  window?.addEventListener('pagehide', stop);

  return {
    toggle: () => setPlaying(!isPlayingOrPending()),
    setPlaying,
    seek(seconds) {
      // The scrubber includes its maximum, but clip bounds are exclusive.
      seconds = Math.max(clip.start, Math.min(seconds, getPlaybackEndSeconds() - 0.001));
      if (!hasPlayed) requestedStartSeconds = seconds;
      if (phase !== 'idle') {
        try {
          media.currentTime = seconds;
        } catch (error) {
          // A pending native stream retries requestedStartSeconds when its metadata arrives.
          if (hasPlayed || !(error instanceof DOMException && error.name === 'InvalidStateError')) {
            unavailable();
          }
        }
      }
      return seconds;
    },
    dispose({ suppressCallbacks = false } = {}): void {
      if (disposalState) return;
      // Block reentrant playback even while delivering the final stop to the host.
      disposalState = suppressCallbacks ? 'disposed' : 'stopping';
      media.removeEventListener('seeking', handleSeek);
      media.removeEventListener('loadedmetadata', handleSeek);
      media.removeEventListener('seeked', seeked);
      media.removeEventListener('ratechange', scheduleEnd);
      media.removeEventListener('timeupdate', updatePosition);
      media.removeEventListener('pause', mediaPaused);
      media.removeEventListener('playing', mediaPlayed);
      media.removeEventListener('ended', complete);
      media.removeEventListener('error', unavailable);
      window?.removeEventListener('pagehide', stop);
      stop();
      disposalState = 'disposed';
    },
  };
}
