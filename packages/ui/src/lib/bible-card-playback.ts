type Clip = Readonly<{ url: string; start: number; end: number }>;
type PlaybackEvent = 'started' | 'paused' | 'resumed' | 'completed' | 'stopped';
type PlaybackState = Readonly<{ playing: boolean; progress: number | null }>;

type PlaybackSession = { toggle: () => void; dispose: () => void };

const idle = { playing: false, progress: null };
const playingInDocument = new WeakMap<Document, () => void>();

/** One active clip per host document. A paused clip still owns its position. */
export function createBibleCardPlayback(
  media: HTMLAudioElement,
  clip: Clip,
  update: (state: PlaybackState) => void,
  report: (event: PlaybackEvent) => void,
): PlaybackSession {
  const document = media.ownerDocument;
  const window = document.defaultView;
  let phase: 'idle' | 'playing' | 'paused' = 'idle';
  let started = false;
  let revision = 0;
  let frame: number | undefined;

  function cancelFrame() {
    if (frame !== undefined) window?.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function finish(event: 'completed' | 'stopped') {
    if (phase === 'idle') return;
    phase = 'idle';
    revision++;
    cancelFrame();
    if (playingInDocument.get(document) === stop) playingInDocument.delete(document);
    media.pause();
    media.removeAttribute('src');
    media.load();
    update(idle);
    if (started) {
      started = false;
      report(event);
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
    update({ playing: true, progress });
  }

  function tick() {
    frame = undefined;
    updatePosition();
    if (phase === 'playing') frame = window?.requestAnimationFrame(tick);
  }

  function complete() {
    finish('completed');
  }

  function toggle() {
    if (phase === 'playing') {
      phase = 'paused';
      revision++;
      cancelFrame();
      media.pause();
      update(idle);
      if (started) report('paused');
      return;
    }

    const isFresh = phase === 'idle';
    if (isFresh) {
      playingInDocument.get(document)?.();
      playingInDocument.set(document, stop);
    }
    phase = 'playing';
    const attempt = ++revision;
    update({ playing: true, progress: 0 });

    try {
      if (isFresh) {
        media.src = clip.url;
        media.currentTime = clip.start;
      }
      void media.play().then(() => {
        if (attempt !== revision) return;
        const event = started ? 'resumed' : 'started';
        started = true;
        tick();
        if (phase === 'playing') report(event);
      }, () => {
        if (attempt === revision) stop();
      });
    } catch {
      stop();
    }
  }

  media.addEventListener('timeupdate', updatePosition);
  media.addEventListener('ended', complete);
  media.addEventListener('error', stop);
  window?.addEventListener('pagehide', stop);

  return {
    toggle,
    dispose(): void {
      media.removeEventListener('timeupdate', updatePosition);
      media.removeEventListener('ended', complete);
      media.removeEventListener('error', stop);
      window?.removeEventListener('pagehide', stop);
      stop();
    },
  };
}
