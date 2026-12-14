import type { AudioBibleChapter } from '@youversion/platform-core';
import { expect, it } from 'vitest';
import { AUDIO_URL as mp3, audioChapter } from '../__tests__/mocks/audio-bibles';
import { resolveAudioBibleClip } from './audio-bible-clip';

const hls = 'https://example.test/genesis.m3u8';

const chapter = (timings: AudioBibleChapter['timings']) =>
  audioChapter(timings, [
    { format: 'hls', url: hls },
    { format: 'mp3', url: mp3 },
  ]);

it('requires every unwanted verse in a grouped cue to be located outside the clip', () => {
  const reference = { book: 'GEN', chapter: '1', verses: [8, 9] };
  const group = { passage_id: 'GEN.1.7-10', start_ms: 1000, end_ms: 6000 };
  const range = { passage_id: 'GEN.1.8-9', start_ms: 2000, end_ms: 5000 };
  const before = { passage_id: 'GEN.1.7', start_ms: 1000, end_ms: 2000 };
  const after = { passage_id: 'GEN.1.10', start_ms: 5000, end_ms: 6000 };
  const resolve = (timings: AudioBibleChapter['timings']) =>
    resolveAudioBibleClip(reference, chapter(timings), true);

  expect(resolve([group, before, range])).toBeNull();
  expect(resolve([group, before, range, { ...after, start_ms: 4999 }])).toBeNull();
  expect(resolve([group, before, range, { ...after, end_ms: 6001 }])).toBeNull();
  expect(resolve([group, before, range, after])).toEqual({ url: mp3, start: 2, end: 5 });
});

it('checks the chapter introduction for unwanted audio and requires a supported source', () => {
  const reference = { book: 'GEN', chapter: '1', verses: [1] };
  const first = { passage_id: 'GEN.1.1', start_ms: 1000, end_ms: 3500 };
  const audio: AudioBibleChapter = {
    ...chapter([first]),
    playback_sources: [{ format: 'hls', url: hls }],
  };

  expect(resolveAudioBibleClip(reference, audio, false)).toBeNull();
  expect(resolveAudioBibleClip(reference, audio, true)).toEqual({ url: hls, start: 0, end: 3.5 });
  const other = { passage_id: 'GEN.1.2', start_ms: 0, end_ms: 1000 };
  expect(resolveAudioBibleClip(reference, { ...audio, timings: [other, first] }, true)).toBeNull();
});

it('finds a later clip even when duplicate cues would play an unwanted verse in the gap', () => {
  const reference = { book: 'GEN', chapter: '1', verses: [8, 9, 10] };
  const early = { passage_id: 'GEN.1.8', start_ms: 500, end_ms: 1000 };
  const outside = { passage_id: 'GEN.1.7', start_ms: 1000, end_ms: 1500 };
  const later = { passage_id: 'GEN.1.8+GEN.1.10', start_ms: 1500, end_ms: 5000 };
  const nine = { passage_id: 'GEN.1.9', start_ms: 1500, end_ms: 3000 };

  // Identical dead ends should only count once toward the search limit.
  const duplicates = Array.from({ length: 4100 }, () => early);
  const audio = chapter([...duplicates, outside, later, nine]);
  expect(resolveAudioBibleClip(reference, audio, false)).toEqual({
    url: mp3,
    start: 1.5,
    end: 5,
  });
});

it('rejects out-of-order timings even when many grouped alternatives cover every verse', () => {
  const verses = Array.from({ length: 33 }, (_, index) => index + 1);
  const reference = { book: 'GEN', chapter: '1', verses };
  // Each choice leaves a different set of verses, but verse 33 only occurs before verse one.
  const alternatives = verses.slice(0, 16).flatMap((verse) => {
    const span = { start_ms: verse * 100, end_ms: (verse + 1) * 100 };
    return [
      { ...span, passage_id: `GEN.1.${verse}` },
      { ...span, passage_id: `GEN.1.${verse}+GEN.1.${verse + 16}` },
    ];
  });
  const timings = [
    { passage_id: 'GEN.1.33', start_ms: 0, end_ms: 100 },
    ...alternatives,
    { passage_id: 'GEN.1.17-32', start_ms: 1700, end_ms: 3000 },
  ];

  expect(resolveAudioBibleClip(reference, chapter(timings), false)).toBeNull();
});

it.each([
  [3000, 5000],
  [5000, 5000],
  [5000, 4500],
])('resolves overlapping groups with ends at %i and %i ms', (firstEnd, secondEnd) => {
  const reference = { book: 'GEN', chapter: '1', verses: [8, 9, 10] };
  const timings = [
    { passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: firstEnd },
    { passage_id: 'GEN.1.9-10', start_ms: 2500, end_ms: secondEnd },
  ];
  expect(resolveAudioBibleClip(reference, chapter(timings), false)).toEqual({
    url: mp3,
    start: 1,
    end: 5,
  });
});

it('rejects empty cues and a clip containing another verse with duplicate cues', () => {
  const reference = { book: 'GEN', chapter: '1', verses: [8, 9] };
  const ten = { passage_id: 'GEN.1.10', start_ms: 2000, end_ms: 3000 };
  const timings = [
    { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 2000 },
    ten,
    ten,
    { passage_id: 'GEN.1.9', start_ms: 3000, end_ms: 5000 },
  ];
  expect(resolveAudioBibleClip(reference, chapter(timings), false)).toBeNull();
  const empty = [{ passage_id: 'GEN.1.8-9', start_ms: 1000, end_ms: 1000 }];
  expect(resolveAudioBibleClip(reference, chapter(empty), false)).toBeNull();
});

it('keeps an overlapping outside verse as a blocker even when its end exceeds the file', () => {
  const timings = [
    { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 6000 },
    { passage_id: 'GEN.1.9', start_ms: 5000, end_ms: 10001 },
  ];
  expect(
    resolveAudioBibleClip({ book: 'GEN', chapter: '1', verses: [8] }, chapter(timings), false),
  ).toBeNull();
});
