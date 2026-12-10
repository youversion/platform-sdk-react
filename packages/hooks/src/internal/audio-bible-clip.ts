import {
  parseUsfmReference,
  type AudioBibleChapter,
  type AudioBibleTiming,
  type UsfmReference,
} from '@youversion/platform-core';

export type AudioBibleClip = Readonly<{ url: string; start: number; end: number }>;

type Cue = { timing: AudioBibleTiming; verses: number[] };

function eligibleCue(
  timing: AudioBibleTiming,
  reference: UsfmReference,
  duration: number,
): Cue | null {
  const { start_ms: start, end_ms: end } = timing;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end > duration
  ) {
    return null;
  }
  const verses = new Set<number>();
  for (const id of timing.passage_id.split('+')) {
    const part = parseUsfmReference(id);
    if (
      part?.book !== reference.book ||
      part.chapter !== reference.chapter ||
      !part.verses.length
    ) {
      return null;
    }
    for (const verse of part.verses) {
      if (!reference.verses.includes(verse)) return null;
      verses.add(verse);
    }
  }
  return { timing, verses: [...verses].sort((a, b) => a - b) };
}

function coverVerses(cues: Cue[], requested: readonly number[]): Cue[] | null {
  const failed = new Set<string>();
  function search(remaining: readonly number[], after: number): Cue[] | null {
    if (!remaining.length) return [];
    const key = `${after}:${remaining.join(',')}`;
    if (failed.has(key)) return null;

    const previous = cues[after];
    for (const [index, cue] of cues.entries()) {
      if (
        cue.verses[0] !== remaining[0] ||
        !cue.verses.every((verse) => remaining.includes(verse))
      ) {
        continue;
      }
      if (
        previous &&
        (cue.timing.start_ms < previous.timing.start_ms ||
          cue.timing.end_ms <= previous.timing.end_ms)
      )
        continue;
      const tail = search(
        remaining.filter((verse) => !cue.verses.includes(verse)),
        index,
      );
      if (tail) return [cue, ...tail];
    }

    failed.add(key);
    return null;
  }
  return search(requested, -1);
}

export function resolveAudioBibleClip(
  reference: UsfmReference,
  chapter: AudioBibleChapter,
  supportsHls: boolean,
): AudioBibleClip | null {
  const source =
    chapter.playback_sources.find(({ format }) => format === 'mp3') ??
    (supportsHls ? chapter.playback_sources.find(({ format }) => format === 'hls') : undefined);
  if (!source || !chapter.timings || !Number.isFinite(chapter.duration_ms)) return null;

  const cues = chapter.timings
    .map((timing) => eligibleCue(timing, reference, chapter.duration_ms))
    .filter((cue) => cue !== null)
    .sort((a, b) => a.timing.start_ms - b.timing.start_ms);
  const whole = cues.find(({ verses }) => verses.length === reference.verses.length);
  const coverage = whole ? [whole] : coverVerses(cues, reference.verses);
  const first = coverage?.[0]?.timing;
  const last = coverage?.at(-1)?.timing;
  if (!first || !last) return null;

  return {
    url: source.url,
    start: reference.verses[0] === 1 ? 0 : first.start_ms / 1000,
    end: last.end_ms / 1000,
  };
}
