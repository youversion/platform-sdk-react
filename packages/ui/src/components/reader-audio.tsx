'use client';

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getAdjacentChapter,
  getHttpStatus,
  getLocalStorage,
  setStorageItem,
} from '@youversion/platform-core';
import {
  useAudioBibleRecordings,
  usePassage,
  useVersion,
  type AudioBibleRecording,
  type AudioBibleSelection,
} from '@youversion/platform-react-hooks';
import i18n from '@/i18n';
import { getChapterLabel } from '@/lib/chapter-label';
import { canPlayHls, createClipPlayback, seekToleranceSeconds } from '@/lib/clip-playback';
import { useResolvedScriptureDirection } from '@/lib/scripture-direction';
import { extractLyricsLines } from '@/lib/verse-text';
import { readerFontStack } from '@/lib/verse-html-utils';
import { READER_STORAGE_KEYS } from './bible-reader-storage';
import { useBibleReaderContext } from './bible-reader-context';
import { Dialog, DialogContent } from './ui/dialog';
import { Button } from './ui/button';
import { PlayIcon } from './icons/play';
import { ChevronBackwardIcon } from './icons/chevron-backward';
import { AudioDrawer, PlaybackPositionContext } from './reader-audio-drawer';

const preambleVerses = [1];

function readPreferredStableId(): string | undefined {
  try {
    const saved = getLocalStorage()?.getItem(READER_STORAGE_KEYS.audioBibleStableId);
    return saved?.trim() ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function ReaderAudio({
  audioBibleSelection,
  chapterButtonRef,
}: {
  audioBibleSelection?: AudioBibleSelection;
  chapterButtonRef: React.RefObject<HTMLButtonElement | null>;
}): React.ReactNode {
  const { book, chapter, versionId, verseFocus, background } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const [playbackVersionId, setPlaybackVersionId] = useState(versionId);
  const [isLyricsOpen, setIsLyricsOpen] = useState(false);
  const [supportsHls] = useState(canPlayHls);
  const playButtonRef = useRef<HTMLButtonElement>(null);
  // A controlled host can commit book and chapter separately. Look up the
  // requested chapter, but wait for both fields before playing or closing.
  const [pendingChapter, setPendingChapter] = useState<string>();
  const chapterReference = `${book}.${chapter}`;
  if (pendingChapter && (!isLyricsOpen || pendingChapter === chapterReference || verseFocus))
    setPendingChapter(undefined);
  const awaitingFocus =
    verseFocus !== null &&
    (verseFocus.versionId !== versionId ||
      verseFocus.book !== book ||
      verseFocus.chapter !== chapter);
  const awaitingNavigation = !!pendingChapter || awaitingFocus;
  const isVerseRange = verseFocus && verseFocus.verses.length > 0 && !verseFocus.showsFullChapter;
  const passageId = pendingChapter ?? (isVerseRange ? verseFocus.passageId : chapterReference);
  const [preferredStableId, setPreferredStableId] = useState(readPreferredStableId);
  // The catalog key distinguishes explicit picks even when stable IDs are blank or duplicated.
  const [selectedRecordingKey, setSelectedRecordingKey] = useState<string>();
  // Pin the choice while this passage is open, even during a reconnect.
  const [passageChoice, setPassageChoice] = useState<{
    passageId: string;
    recordingKey: string;
  }>();
  // A chapter response alone cannot tell us whether the media will play.
  const [lastPlayed, setLastPlayed] =
    useState<Pick<AudioBibleRecording, 'recordingKey' | 'recording'>>();
  const currentStableId = lastPlayed?.recording.stable_id;
  const currentRouteId = lastPlayed?.recording.id;
  const selectRecordings = useCallback<AudioBibleSelection>(
    (reference, catalog) => {
      const allowed = audioBibleSelection ? audioBibleSelection(reference, catalog) : catalog;
      // If the exact pick misses, prefer the saved choice, then the voice already in use.
      const priority = ({ stable_id, id }: AudioBibleRecording['recording']) => {
        // Within one listing, the route distinguishes voices sharing a stable ID.
        if (stable_id === preferredStableId) return id === currentRouteId ? 0 : 1;
        if (stable_id === currentStableId) {
          if (id === currentRouteId) return 2;
          if (stable_id.trim()) return 3;
        }
        return 4;
      };
      return [...allowed].sort((a, b) => priority(a) - priority(b));
    },
    [audioBibleSelection, preferredStableId, currentStableId, currentRouteId],
  );
  const handleRecordingSelect = useCallback(
    ({ recording, recordingKey }: AudioBibleRecording) => {
      setSelectedRecordingKey(recordingKey);
      setPassageChoice({ passageId, recordingKey });
      if (recording.stable_id.trim()) {
        setPreferredStableId(recording.stable_id);
        setStorageItem(
          getLocalStorage(),
          READER_STORAGE_KEYS.audioBibleStableId,
          recording.stable_id,
        );
      }
    },
    [passageId],
  );
  const [playbackFailures, setPlaybackFailures] = useState<{
    passageId: string;
    recordingKeys: string[];
  }>();
  const excludedRecordingKeys =
    playbackFailures?.passageId === passageId && isLyricsOpen
      ? playbackFailures.recordingKeys
      : undefined;
  if (playbackFailures && !excludedRecordingKeys) setPlaybackFailures(undefined);
  const handleRecordingUnavailable = useCallback(
    (recordingKey: string) => {
      setPlaybackFailures((previous) => ({
        passageId,
        recordingKeys: [...(previous?.recordingKeys ?? []), recordingKey],
      }));
    },
    [passageId],
  );
  const recordings = useAudioBibleRecordings(
    { versionId, passageId: awaitingFocus ? '' : passageId },
    {
      supportsHls,
      select: preferredStableId || selectedRecordingKey ? selectRecordings : audioBibleSelection,
      preferredRecordingKey:
        passageChoice?.recordingKey ??
        selectedRecordingKey ??
        (preferredStableId ? undefined : lastPlayed?.recordingKey),
      excludedRecordingKeys,
      loadAllRecordings: isLyricsOpen,
    },
  );
  const data = awaitingNavigation ? null : recordings.data;
  const loading = awaitingNavigation || recordings.loading;
  const retryRecordingLoad =
    !data && !loading && recordings.error && getHttpStatus(recordings.error) !== 403
      ? recordings.refetch
      : undefined;
  const active = data?.activeRecording;
  // Reset the player without remounting the Reader's catalog owner.
  if (playbackVersionId !== versionId) {
    setPlaybackVersionId(versionId);
    setIsLyricsOpen(false);
    setSelectedRecordingKey(undefined);
    setPassageChoice(undefined);
    setLastPlayed(undefined);
    setPlaybackFailures(undefined);
  } else if (passageChoice && passageChoice.passageId !== passageId) {
    setPassageChoice(undefined);
  } else if (isLyricsOpen && !loading && !data && !retryRecordingLoad) setIsLyricsOpen(false);
  else if (isLyricsOpen && active && passageChoice?.recordingKey !== active.recordingKey) {
    setPassageChoice({ passageId, recordingKey: active.recordingKey });
  }
  return (
    <>
      {(data || isLyricsOpen) && (
        <Button
          ref={playButtonRef}
          type="button"
          size="icon"
          variant="secondary"
          aria-haspopup="dialog"
          aria-label={t('audio.play', 'Play')}
          onClick={() => setIsLyricsOpen(true)}
        >
          <PlayIcon className="yv:size-4" />
        </Button>
      )}
      <Dialog key={versionId} open={isLyricsOpen} onOpenChange={setIsLyricsOpen}>
        <DialogContent
          theme={background}
          // Outside the shadow root the document scroll lock sees only the host.
          // Keep native scrolling inside the player and its attribution dialog.
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (playButtonRef.current ?? chapterButtonRef.current)?.focus({ preventScroll: true });
          }}
          className="yv:flex yv:flex-col yv:w-full yv:max-w-lg yv:h-dvh yv:max-h-[56rem] yv:overflow-hidden yv:overscroll-contain yv:p-0 yv:bg-[var(--yv-lyrics-canvas)] yv:rounded-[28px]"
        >
          {isLyricsOpen && (
            <Lyrics
              passageId={awaitingNavigation ? '' : passageId}
              isWholeChapter={!isVerseRange}
              clip={data?.activeRecording}
              retryRecordingLoad={retryRecordingLoad}
              availableRecordings={data?.availableRecordings ?? []}
              onChapterRequest={setPendingChapter}
              onRecordingSelect={handleRecordingSelect}
              onRecordingStarted={setLastPlayed}
              onRecordingUnavailable={handleRecordingUnavailable}
              close={() => setIsLyricsOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Lyrics({
  passageId,
  isWholeChapter,
  clip,
  availableRecordings,
  retryRecordingLoad,
  onChapterRequest,
  onRecordingSelect,
  onRecordingStarted,
  onRecordingUnavailable,
  close,
}: {
  passageId: string;
  isWholeChapter: boolean;
  clip?: AudioBibleRecording;
  availableRecordings: AudioBibleRecording[];
  retryRecordingLoad?: () => void;
  onChapterRequest: (passageId: string) => void;
  onRecordingSelect: (recording: AudioBibleRecording) => void;
  onRecordingStarted: (recording: Pick<AudioBibleRecording, 'recordingKey' | 'recording'>) => void;
  onRecordingUnavailable: (recordingKey: string) => void;
  close: () => void;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const { book, chapter, booksData, booksLoading, versionId, setBook, setChapter } =
    useBibleReaderContext();
  const { version } = useVersion(versionId, { reuseActiveData: true });
  type PlaybackIntent = { shouldPlay: boolean } | { completedPassageId: string };
  const [playbackIntent, setPlaybackIntent] = useState<PlaybackIntent>({ shouldPlay: true });
  const shouldPlay = 'shouldPlay' in playbackIntent && playbackIntent.shouldPlay;
  const playbackSessionRef = useRef<ReturnType<typeof createClipPlayback>>(null);
  const [sleepTimer, setSleepTimer] = useState<{ minutes: number; expiresAtMs: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    if (!sleepTimer) return;
    const timeout = window.setTimeout(
      () => {
        playbackSessionRef.current?.setPlaying(false);
        setSleepTimer(null);
        setPlaybackIntent({ shouldPlay: false });
      },
      Math.max(0, sleepTimer.expiresAtMs - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [sleepTimer]);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [playbackPositionSeconds, setPlaybackPositionSeconds] = useState(clip?.start ?? 0);
  const audioElementRef = useRef<HTMLAudioElement>(null);
  const { previousChapter, nextChapter, chapterTitle } = useMemo(() => {
    const bookData = booksData.find((entry) => entry.id === book);
    const chapterTitle = (bookData?.title ?? book) + ' ' + getChapterLabel(bookData, chapter);
    const canNavigate = !!passageId && isWholeChapter && !booksLoading;
    return {
      previousChapter: canNavigate
        ? getAdjacentChapter(booksData, book, chapter, 'previous')
        : null,
      nextChapter: canNavigate ? getAdjacentChapter(booksData, book, chapter, 'next') : null,
      chapterTitle,
    };
  }, [passageId, isWholeChapter, booksLoading, booksData, book, chapter]);
  const navigateToChapter = useCallback(
    (targetChapter: NonNullable<typeof nextChapter>) => {
      onChapterRequest(targetChapter.bookId + '.' + targetChapter.chapterId);
      setBook(targetChapter.bookId);
      setChapter(targetChapter.chapterId);
    },
    [onChapterRequest, setBook, setChapter],
  );
  // The source can change through the picker, host selection or media fallback.
  // Keep the offset for a refreshed source and the displayed verse for a new narrator.
  const resumeAnchor = useRef<{
    passageId: string;
    verse: number | undefined;
    positionSeconds: number;
    recordingKey: string;
  } | null>(null);
  const latestPlaybackState = useRef({ shouldPlay, clip });
  useLayoutEffect(() => {
    if (resumeAnchor.current?.passageId !== passageId) resumeAnchor.current = null;
    latestPlaybackState.current = { shouldPlay, clip };
    if (!('completedPassageId' in playbackIntent)) return;
    if (
      playbackIntent.completedPassageId !== passageId ||
      (sleepTimer && Date.now() >= sleepTimer.expiresAtMs)
    ) {
      setPlaybackIntent({ shouldPlay: false });
      return;
    }
    // The independent book index can arrive after a short recording ends.
    if (isWholeChapter && booksLoading) return;
    if (!nextChapter) return close();
    setPlaybackIntent({ shouldPlay: true });
    navigateToChapter(nextChapter);
  });

  const url = clip?.url;
  const start = clip?.start;
  const end = clip?.end;
  const activeRecordingKey = clip?.recordingKey;
  useLayoutEffect(() => {
    const audio = audioElementRef.current;
    if (!audio || !url || start === undefined || end === undefined) return;
    const session = createClipPlayback(
      audio,
      { url, start, end, endsAtMediaEnd: isWholeChapter },
      (playbackProgress) => {
        if (playbackProgress === null || playbackProgress === 'paused')
          setPlaybackIntent({ shouldPlay: false });
      },
      (event) => {
        if (event === 'started' && latestPlaybackState.current.clip) {
          const { recordingKey, recording } = latestPlaybackState.current.clip;
          onRecordingStarted({ recordingKey, recording });
        }
        if (event === 'completed') setPlaybackIntent({ completedPassageId: passageId });
        if (event === 'started' || event === 'resumed') setPlaybackIntent({ shouldPlay: true });
        if (event === 'unavailable' && activeRecordingKey) {
          onRecordingUnavailable(activeRecordingKey);
          setPlaybackIntent({ shouldPlay: latestPlaybackState.current.shouldPlay });
        }
      },
    );
    playbackSessionRef.current = session;
    const anchor = resumeAnchor.current;
    const verse = anchor?.verse;
    const cue =
      verse === undefined
        ? undefined
        : latestPlaybackState.current.clip?.cues?.find((candidateCue) =>
            candidateCue.verses.includes(verse),
          );
    const resumeAt =
      anchor && anchor.recordingKey === activeRecordingKey
        ? anchor.positionSeconds
        : cue
          ? cue.timing.start_ms / 1000
          : start;
    setPlaybackPositionSeconds(session.seek(resumeAt));
    return () => {
      playbackSessionRef.current = null;
      // The native clock can be ahead of the most recent timeupdate.
      if (resumeAnchor.current && !audio.paused && audio.readyState > 0) {
        resumeAnchor.current.positionSeconds = audio.currentTime;
      }
      // Preserve playback intent when replacing a chapter or narrator.
      session.dispose({ suppressCallbacks: true });
    };
  }, [
    url,
    start,
    end,
    activeRecordingKey,
    passageId,
    isWholeChapter,
    onRecordingStarted,
    onRecordingUnavailable,
  ]);
  useLayoutEffect(() => {
    const audio = audioElementRef.current;
    if (!audio) return;
    audio.defaultPlaybackRate = playbackRate;
    audio.playbackRate = playbackRate;
  }, [playbackRate, url, activeRecordingKey]);
  useLayoutEffect(() => {
    // Background tabs can deliver a pending chapter before an overdue timeout.
    playbackSessionRef.current?.setPlaying(
      shouldPlay && (!sleepTimer || Date.now() < sleepTimer.expiresAtMs),
    );
  });

  // Exact range resolution may need multiple rows at one offset. Present them
  // together so Previous and Next always move to a different time.
  const cues = useMemo(() => {
    const byStart = new Map<number, Set<number>>();
    for (const { timing, verses } of clip?.cues ?? []) {
      const group = byStart.get(timing.start_ms);
      if (group) {
        for (const verse of verses) group.add(verse);
      } else byStart.set(timing.start_ms, new Set(verses));
    }
    return Array.from(byStart, ([startMs, verses]) => ({
      start: startMs / 1000,
      verses: [...verses].sort((a, b) => a - b),
    }));
  }, [clip?.cues]);
  // A chapter may have an announcement but no verse-one timing.
  const firstCue = cues[0];
  const isBeforeFirstCue = isWholeChapter && firstCue && playbackPositionSeconds < firstCue.start;
  // Only a standalone verse-one cue can be skipped during the announcement.
  let currentCueIndex = isBeforeFirstCue && firstCue.verses.some((verse) => verse !== 1) ? -1 : 0;
  while (
    currentCueIndex + 1 < cues.length &&
    cues[currentCueIndex + 1]!.start <= playbackPositionSeconds
  )
    currentCueIndex++;
  const previousCue = cues[currentCueIndex - 1];
  const nextCue = cues[currentCueIndex + 1];
  const activeVerseNumbers = isBeforeFirstCue ? preambleVerses : cues[currentCueIndex]?.verses;
  const seekToSeconds = useCallback((positionSeconds: number) => {
    if (playbackSessionRef.current)
      setPlaybackPositionSeconds(playbackSessionRef.current.seek(positionSeconds));
  }, []);
  useLayoutEffect(() => {
    if (clip)
      resumeAnchor.current = {
        passageId,
        verse: activeVerseNumbers?.[0],
        recordingKey: clip.recordingKey,
        positionSeconds: playbackPositionSeconds,
      };
  }, [clip, passageId, activeVerseNumbers, playbackPositionSeconds]);
  const playbackControls = useMemo(
    () => ({
      onRecordingSelect,
      onTogglePlayback: () => setPlaybackIntent({ shouldPlay: !shouldPlay }),
      onPreviousVerse: previousCue ? () => seekToSeconds(previousCue.start) : undefined,
      onNextVerse: nextCue ? () => seekToSeconds(nextCue.start) : undefined,
      onPreviousChapter: previousChapter ? () => navigateToChapter(previousChapter) : undefined,
      onNextChapter: nextChapter ? () => navigateToChapter(nextChapter) : undefined,
      setTimerMinutes: (minutes: number) =>
        setSleepTimer(minutes ? { minutes, expiresAtMs: Date.now() + minutes * 60000 } : null),
    }),
    [
      onRecordingSelect,
      shouldPlay,
      previousCue,
      nextCue,
      seekToSeconds,
      previousChapter,
      nextChapter,
      navigateToChapter,
    ],
  );
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="yv:absolute yv:top-6 yv:short:top-2 yv:start-4 yv:z-10"
        aria-label={t('back')}
        onClick={close}
      >
        <ChevronBackwardIcon aria-hidden="true" />
      </Button>
      <audio
        hidden
        ref={audioElementRef}
        preload="none"
        onTimeUpdate={(event) => {
          const audio = event.currentTarget;
          if (!audio.hasAttribute('src')) return;
          // A paused seek may land one audio frame before its requested cue.
          if (
            audio.paused &&
            Math.abs(audio.currentTime - playbackPositionSeconds) <= seekToleranceSeconds
          )
            return;
          setPlaybackPositionSeconds(audio.currentTime);
        }}
      />
      {retryRecordingLoad ? (
        <LyricsError message={t('generic.requestErrorBody')} retry={retryRecordingLoad} />
      ) : passageId ? (
        <LyricsText
          passageId={passageId}
          activeVerseNumbers={activeVerseNumbers}
          chapterTitle={chapterTitle}
        />
      ) : (
        <div className="yv:flex-1" />
      )}
      <PlaybackPositionContext.Provider value={playbackPositionSeconds}>
        <AudioDrawer
          {...playbackControls}
          clip={clip}
          availableRecordings={availableRecordings}
          chapterTitle={chapterTitle}
          versionAbbreviation={version?.localized_abbreviation ?? version?.abbreviation}
          shouldPlay={!!clip && shouldPlay}
          playbackRate={playbackRate}
          setPlaybackRate={setPlaybackRate}
          seekToSeconds={seekToSeconds}
          activeVerseNumbers={activeVerseNumbers}
          isWholeChapter={isWholeChapter}
          timerMinutes={sleepTimer?.minutes ?? 0}
        />
      </PlaybackPositionContext.Provider>
    </>
  );
}

function LyricsError({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <div className="yv:flex yv:flex-1 yv:min-h-0 yv:flex-col yv:items-center yv:overflow-y-auto yv:overscroll-contain yv:gap-2 yv:px-14 yv:py-2 yv:text-center">
      <p className="yv:mt-auto" role="alert">
        {message}
      </p>
      <Button className="yv:mb-auto" type="button" onClick={retry}>
        {t('retry')}
      </Button>
    </div>
  );
}

const LyricsText = memo(function LyricsText({
  passageId,
  activeVerseNumbers,
  chapterTitle,
}: {
  chapterTitle: string;
  passageId: string;
  activeVerseNumbers?: number[];
}) {
  const { versionId, currentFontFamily, scriptureDirection } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const { passage, error, refetch } = usePassage({
    versionId,
    usfm: passageId,
    include_headings: true,
    include_notes: true,
    options: { keepPreviousData: false, reuseActiveData: true },
  });
  const content = passage?.content;
  const direction = useResolvedScriptureDirection(content, scriptureDirection);
  const lyricsLines = useMemo(() => (content ? extractLyricsLines(content) : []), [content]);
  const lyricsRegionRef = useRef<HTMLDivElement>(null);
  const activeVerseKey = activeVerseNumbers?.join();
  useLayoutEffect(() => {
    if (lyricsRegionRef.current) lyricsRegionRef.current.scrollTop = 0;
  }, [passageId, activeVerseKey]);
  if (error && !passage) return <LyricsError message={t('genericPassageError')} retry={refetch} />;
  return (
    <div
      ref={lyricsRegionRef}
      role="region"
      aria-label={chapterTitle}
      tabIndex={0}
      className="yv:min-h-0 yv:flex-1 yv:overflow-y-auto yv:overscroll-contain yv:flex yv:flex-col yv:px-[14.4%] yv:py-16 yv:short:py-2 yv:short:px-14"
    >
      <p
        className="yv:my-auto yv:text-[25px] yv:leading-[1.48] yv:wrap-anywhere"
        dir={direction}
        style={{ fontFamily: readerFontStack(currentFontFamily) }}
      >
        {lyricsLines
          .filter(
            (lyricsLine) =>
              !lyricsLine.number ||
              !activeVerseNumbers ||
              activeVerseNumbers.includes(lyricsLine.number),
          )
          .map((lyricsLine) => (
            <span key={lyricsLine.number} style={{ fontFamily: 'inherit' }}>
              {lyricsLine.number > 0 && (
                <sup className="yv:text-sm yv:text-muted-foreground yv:font-bold">
                  {lyricsLine.number}
                </sup>
              )}{' '}
              {lyricsLine.text}{' '}
            </span>
          ))}
      </p>
    </div>
  );
});
