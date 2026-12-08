// Beta entry point: `@youversion/platform-core/beta`. Exports here wrap
// `/v1-beta` API routes and may change in a minor release. See ADR 0012.
export { AudioBiblesClient, type GetAudioBiblesOptions } from './audio-bibles';
export type {
  AudioBible,
  AudioBibleChapter,
  AudioBibleIndex,
  AudioBiblePlaybackSource,
  AudioBibleTiming,
} from './schemas/audio-bible';
