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

export type Cue = { timing: AudioBibleTiming; verses: number[] };
export type RecordingClip = AudioBibleClip & { cues: Cue[] };

function parseCue(timing: AudioBibleTiming, reference: UsfmReference): Cue | null {
  const { start_ms: start, end_ms: end } = timing;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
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

function intersects(cues: readonly Cue[], startMs: number, endMs: number): boolean {
  if (startMs >= endMs) return false;
  return cues.some(({ timing }) => timing.start_ms < endMs && timing.end_ms > startMs);
}

function indexCuesByVerse(cues: readonly Cue[]): Map<number, Cue[]> {
  const byVerse = new Map<number, Cue[]>();
  for (const cue of cues) {
    for (const verse of cue.verses) {
      const candidates = byVerse.get(verse);
      if (candidates) candidates.push(cue);
      else byVerse.set(verse, [cue]);
    }
  }
  return byVerse;
}

// Malformed groups can produce exponentially many combinations. Give up after
// this many failed states so the caller can try another recording.
const MAX_CUE_SEARCH_STATES = 4096;

function coverVerses(
  cues: readonly Cue[],
  requested: readonly number[],
  blocking: readonly Cue[],
): Cue[] | null {
  const byVerse = indexCuesByVerse(cues);
  if (!requested.every((verse) => byVerse.has(verse))) return null;

  // Groups may overlap. Starts must stay in order, but an earlier group can
  // extend beyond the last one. Only gaps in coverage need a new overlap check.
  function canFollow(cue: Cue, previousStart: number | undefined, coveredThrough: number): boolean {
    if (previousStart === undefined) return true;
    const start = cue.timing.start_ms;
    return start >= previousStart && !intersects(blocking, coveredThrough, start);
  }

  const failed = new Set<string>();
  function search(
    remaining: readonly number[],
    previousStart: number | undefined,
    coveredThrough: number,
  ): Cue[] | null {
    const [first] = remaining;
    if (first === undefined) return [];
    const key = `${previousStart}:${coveredThrough}:${remaining.join(',')}`;
    if (failed.has(key) || failed.size >= MAX_CUE_SEARCH_STATES) return null;

    // Always cover the first missing verse. A grouped cue can also cover later verses.
    for (const cue of byVerse.get(first) ?? []) {
      if (!canFollow(cue, previousStart, coveredThrough)) continue;
      const tail = search(
        remaining.filter((verse) => !cue.verses.includes(verse)),
        cue.timing.start_ms,
        Math.max(coveredThrough, cue.timing.end_ms),
      );
      if (tail) return [cue, ...tail];
    }

    failed.add(key);
    return null;
  }

  return search(requested, undefined, 0);
}

function findBlockingCues(cues: readonly Cue[], requested: ReadonlySet<number>): Cue[] {
  const isOutside = ({ verses }: Cue) => verses.every((verse) => !requested.has(verse));
  const outsideOnly = cues.filter(isOutside);

  // A mixed cue blocks its entire span unless outside cues locate every unwanted verse.
  function blocksPlayback(cue: Cue): boolean {
    if (isOutside(cue)) return true;
    for (const verse of cue.verses) {
      if (requested.has(verse)) continue;
      const located = outsideOnly.some(
        ({ timing, verses }) =>
          verses.includes(verse) &&
          timing.start_ms >= cue.timing.start_ms &&
          timing.end_ms <= cue.timing.end_ms,
      );
      if (!located) return true;
    }
    return false;
  }

  return cues.filter(blocksPlayback);
}

// Verse one plays from zero, so its introduction must also be clear.
function clipStartMs(cue: Cue): number {
  return cue.verses[0] === 1 ? 0 : cue.timing.start_ms;
}

function findEligibleCues(
  cues: readonly Cue[],
  requested: ReadonlySet<number>,
  blocking: readonly Cue[],
): Cue[] {
  return cues
    .filter(
      (cue) =>
        cue.verses.every((verse) => requested.has(verse)) &&
        !intersects(blocking, clipStartMs(cue), cue.timing.end_ms),
    )
    .sort((a, b) => a.timing.start_ms - b.timing.start_ms);
}

export function resolveRecordingClip(
  reference: UsfmReference,
  chapter: AudioBibleChapter,
  supportsHls: boolean,
): RecordingClip | null {
  const source =
    chapter.playback_sources.find(({ format }) => format === 'mp3') ??
    (supportsHls ? chapter.playback_sources.find(({ format }) => format === 'hls') : undefined);
  if (!source || chapter.duration_ms <= 0 || !Number.isFinite(chapter.duration_ms)) return null;

  const cues = (chapter.timings ?? [])
    .map((timing) => parseCue(timing, reference))
    .filter((cue) => cue !== null);
  return reference.verses.length
    ? resolveVerseRange(source.url, chapter.duration_ms, cues, reference.verses)
    : resolveWholeChapter(source.url, chapter.duration_ms, cues);
}

function resolveWholeChapter(url: string, durationMs: number, cues: readonly Cue[]): RecordingClip {
  return {
    url,
    start: 0,
    end: durationMs / 1000,
    // Playback ends with the media, so a cue may extend past the chapter if it starts inside it.
    cues: cues
      .filter((cue) => cue.timing.start_ms < durationMs)
      .sort((a, b) => a.timing.start_ms - b.timing.start_ms),
  };
}

function resolveVerseRange(
  url: string,
  durationMs: number,
  cues: readonly Cue[],
  requestedVerses: readonly number[],
): RecordingClip | null {
  const requestedVerseSet = new Set(requestedVerses);
  // A cut needs an in-bounds end. Overlong cues can still block unwanted verses.
  const blockingCues = findBlockingCues(cues, requestedVerseSet);
  const inBoundsCues = cues.filter((cue) => cue.timing.end_ms <= durationMs);
  const eligibleCues = findEligibleCues(inBoundsCues, requestedVerseSet, blockingCues);

  const fullRangeCue = eligibleCues.find(({ verses }) => verses.length === requestedVerses.length);
  const coveringCues = fullRangeCue
    ? [fullRangeCue]
    : coverVerses(eligibleCues, requestedVerses, blockingCues);
  const firstCue = coveringCues?.[0];
  if (!coveringCues || !firstCue) return null;
  const clipEndMs = coveringCues.reduce((latest, { timing }) => Math.max(latest, timing.end_ms), 0);

  return {
    url,
    start: clipStartMs(firstCue) / 1000,
    end: clipEndMs / 1000,
    cues: coveringCues,
  };
}

export function resolveAudioBibleClip(
  reference: UsfmReference,
  chapter: AudioBibleChapter,
  supportsHls: boolean,
): AudioBibleClip | null {
  // Bible Card only plays explicit verse selections. Reader can play whole chapters.
  if (!reference.verses.length) return null;
  const clip = resolveRecordingClip(reference, chapter, supportsHls);
  return clip && { url: clip.url, start: clip.start, end: clip.end };
}
