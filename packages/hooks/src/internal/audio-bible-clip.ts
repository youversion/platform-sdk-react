import {
  parseUsfmReference,
  type AudioBibleChapter,
  type AudioBibleTiming,
  type UsfmReference,
} from '@youversion/platform-core';

export type AudioBibleClip = Readonly<{
  url: string;
  /** Asset offset in seconds, including the chapter introduction for verse one. */
  start: number;
  /** Exclusive asset end offset in seconds. */
  end: number;
}>;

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
  const byVerse = new Map<number, number[]>();
  cues.forEach(({ verses }, index) => {
    for (const verse of verses) {
      const indices = byVerse.get(verse) ?? [];
      indices.push(index);
      byVerse.set(verse, indices);
    }
  });
  if (!requested.every((verse) => byVerse.has(verse))) return null;

  const failed = new Set<string>();
  function search(
    remaining: readonly number[],
    previousIndex: number,
    coveredThrough: number,
  ): Cue[] | null {
    const [first] = remaining;
    if (first === undefined) return [];
    const key = `${previousIndex}:${coveredThrough}:${remaining.join(',')}`;
    if (failed.has(key) || failed.size >= MAX_CUE_SEARCH_STATES) return null;

    const previous = cues[previousIndex]?.timing;
    for (const index of byVerse.get(first) ?? []) {
      const cue = cues[index];
      if (!cue) continue;
      if (previous) {
        if (cue.timing.start_ms < previous.start_ms) continue;
        if (intersects(outside, coveredThrough, cue.timing.start_ms)) continue;
      }
      const tail = search(
        remaining.filter((verse) => !cue.verses.includes(verse)),
        index,
        Math.max(coveredThrough, cue.timing.end_ms),
      );
      if (tail) return [cue, ...tail];
    }

    failed.add(key);
    return null;
  }
  return search(requested, -1, 0);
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
  const isOutside = ({ verses }: Cue) => verses.every((verse) => !requested.has(verse));
  const outsideOnly = timings.filter(isOutside);
  const blockingCues = timings.filter((candidate) => {
    if (isOutside(candidate)) return true;
    const { timing, verses } = candidate;
    return verses.some((verse) => {
      if (requested.has(verse)) return false;
      // A precise outside cue locates that verse within an overlapping aggregate cue.
      return !outsideOnly.some(
        (cue) =>
          cue.verses.includes(verse) &&
          cue.timing.start_ms >= timing.start_ms &&
          cue.timing.end_ms <= timing.end_ms,
      );
    });
  });
  const startsAtBeginning = reference.verses[0] === 1;
  const cues = timings
    .filter(({ timing, verses }) => {
      if (verses.some((verse) => !requested.has(verse))) return false;
      const start = startsAtBeginning && verses[0] === 1 ? 0 : timing.start_ms;
      return !intersects(blockingCues, start, timing.end_ms);
    })
    .sort((a, b) => a.timing.start_ms - b.timing.start_ms);
  const fullRangeCue = cues.find(({ verses }) => verses.length === reference.verses.length);
  const coverage = fullRangeCue
    ? [fullRangeCue]
    : coverVerses(cues, reference.verses, blockingCues);
  const first = coverage?.[0]?.timing;
  if (!coverage || !first) return null;
  const end = coverage.reduce((latest, { timing }) => Math.max(latest, timing.end_ms), 0);

  return {
    url: source.url,
    start: startsAtBeginning ? 0 : first.start_ms / 1000,
    end: end / 1000,
  };
}
