import {
  parseUsfmReference,
  type AudioBibleChapter,
  type AudioBibleTiming,
  type UsfmReference,
} from '@youversion/platform-core';

export type AudioBibleClip = Readonly<{ url: string; start: number; end: number }>;

type Cue = { timing: AudioBibleTiming; verses: number[] };

function parseCue(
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
    for (const verse of part.verses) verses.add(verse);
  }
  return { timing, verses: [...verses].sort((a, b) => a - b) };
}

function intersects(cues: Cue[], start: number, end: number): boolean {
  return start < end && cues.some(({ timing }) => timing.start_ms < end && timing.end_ms > start);
}

// Alternative grouped cues can form many unusable combinations on malformed data.
const MAX_CUE_SEARCH_STATES = 4096;

function coverVerses(cues: Cue[], requested: readonly number[], outside: Cue[]): Cue[] | null {
  const covered = new Set(cues.flatMap(({ verses }) => verses));
  if (!requested.every((verse) => covered.has(verse))) return null;

  const byFirstVerse = new Map<number, number[]>();
  cues.forEach(({ verses: [first] }, index) => {
    if (first === undefined) return;
    const indices = byFirstVerse.get(first) ?? [];
    indices.push(index);
    byFirstVerse.set(first, indices);
  });

  const failed = new Set<string>();
  function search(remaining: readonly number[], previousIndex: number): Cue[] | null {
    const [first] = remaining;
    if (first === undefined) return [];
    const key = `${previousIndex}:${remaining.join(',')}`;
    if (failed.has(key) || failed.size >= MAX_CUE_SEARCH_STATES) return null;

    const previous = cues[previousIndex]?.timing;
    for (const index of byFirstVerse.get(first) ?? []) {
      const cue = cues[index];
      if (!cue || !cue.verses.every((verse) => remaining.includes(verse))) continue;
      if (previous) {
        if (cue.timing.start_ms < previous.start_ms || cue.timing.end_ms <= previous.end_ms)
          continue;
        if (intersects(outside, previous.end_ms, cue.timing.start_ms)) continue;
      }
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

  const timings = chapter.timings
    .map((timing) => parseCue(timing, reference, chapter.duration_ms))
    .filter((cue) => cue !== null);
  const requested = new Set(reference.verses);
  const separateOutside = timings.filter(({ verses }) =>
    verses.every((verse) => !requested.has(verse)),
  );
  const outside = timings.filter(({ timing, verses }) =>
    verses.some((verse) => {
      if (requested.has(verse)) return false;
      // A precise outside cue locates that verse within an overlapping aggregate cue.
      return !separateOutside.some(
        (cue) =>
          cue.timing !== timing &&
          cue.verses.includes(verse) &&
          cue.timing.start_ms >= timing.start_ms &&
          cue.timing.end_ms <= timing.end_ms,
      );
    }),
  );
  const startsAtBeginning = reference.verses[0] === 1;
  const cues = timings
    .filter(({ timing, verses }) => {
      if (verses.some((verse) => !requested.has(verse))) return false;
      const start = startsAtBeginning && verses[0] === 1 ? 0 : timing.start_ms;
      return !intersects(outside, start, timing.end_ms);
    })
    .sort((a, b) => a.timing.start_ms - b.timing.start_ms);
  const whole = cues.find(({ verses }) => verses.length === reference.verses.length);
  const coverage = whole ? [whole] : coverVerses(cues, reference.verses, outside);
  const first = coverage?.[0]?.timing;
  const last = coverage?.at(-1)?.timing;
  if (!first || !last) return null;

  return {
    url: source.url,
    start: startsAtBeginning ? 0 : first.start_ms / 1000,
    end: last.end_ms / 1000,
  };
}
