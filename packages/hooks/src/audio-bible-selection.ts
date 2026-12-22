import type { AudioBible } from '@youversion/platform-core';

export type AudioBibleReference = Readonly<{ passageId: string; versionId: number }>;

/** Return a subset of the catalog in playback preference order. The catalog is in server order. */
export type AudioBibleSelection = (
  reference: AudioBibleReference,
  recordings: readonly AudioBible[],
) => readonly AudioBible[];
