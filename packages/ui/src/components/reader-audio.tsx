'use client';

import { createPortal } from 'react-dom';
import { ReadAlong } from './read-along';
import { AudioProgressRing } from './audio-progress-ring';
import {
  memo,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { getAdjacentChapter, getHttpStatus } from '@youversion/platform-core';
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
import { useBibleReaderContext } from './bible-reader-context';
import { Dialog, DialogContent } from './ui/dialog';
import { Button } from './ui/button';
import { ChevronDownIcon } from './icons/chevron-down';
import { PlayIcon } from './icons/play';
import { ChevronBackwardIcon } from './icons/chevron-backward';
import { AudioDrawer, getPlaybackProgress, PlaybackPositionContext } from './reader-audio-drawer';

const preambleVerses = [1];
type ChapterRequest = {
  book: string;
  chapter: string;
  targetBook: string;
  targetChapter: string;
};

export function ReaderAudio({
  chapterRequest,
  audioMode,
  audioBibleSelection,
  chapterButtonRef,
}: {
  chapterRequest?: React.Ref<(book: string, chapter: string) => void>;
  audioMode?: 'lyrics' | 'drawer';
  audioBibleSelection?: AudioBibleSelection;
  chapterButtonRef: React.RefObject<HTMLButtonElement | null>;
}): React.ReactNode {
  const { book, chapter, versionId, verseFocus, background } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const [playbackVersionId, setPlaybackVersionId] = useState(versionId);
  const [hasSession, setHasSession] = useState(false);
  const [preferredRecordingKey, setPreferredRecordingKey] = useState<string>();
  const [supportsHls] = useState(canPlayHls);
  const playButtonRef = useRef<HTMLButtonElement>(null);
  // A controlled host can commit book and chapter separately. Look up the
  // requested chapter, but wait for both fields before playing or closing.
  const [pendingChapter, setPendingChapter] = useState<ChapterRequest>();
  const requestChapter = useCallback(
    (targetBook: string, targetChapter: string) => {
      if (hasSession) setPendingChapter({ book, chapter, targetBook, targetChapter });
    },
    [book, chapter, hasSession],
  );
  useImperativeHandle(chapterRequest, () => requestChapter, [requestChapter]);
  const chapterReference = `${book}.${chapter}`;
  if (pendingChapter) {
    const { targetBook, targetChapter } = pendingChapter;
    // A third value is a new host destination, not a partially committed step.
    if (
      !hasSession ||
      verseFocus ||
      (book === targetBook && chapter === targetChapter) ||
      (book !== pendingChapter.book && book !== targetBook) ||
      (chapter !== pendingChapter.chapter && chapter !== targetChapter)
    )
      setPendingChapter(undefined);
  }
  const awaitingFocus =
    verseFocus !== null &&
    (verseFocus.versionId !== versionId ||
      verseFocus.book !== book ||
      verseFocus.chapter !== chapter);
  const awaitingNavigation = !!pendingChapter || awaitingFocus;
  const isVerseRange = verseFocus && verseFocus.verses.length > 0 && !verseFocus.showsFullChapter;
  const passageId = pendingChapter
    ? pendingChapter.targetBook + '.' + pendingChapter.targetChapter
    : isVerseRange
      ? verseFocus.passageId
      : chapterReference;
  const [playbackFailures, setPlaybackFailures] = useState<{
    passageId: string;
    recordingKeys: string[];
  }>();
  const excludedRecordingKeys =
    playbackFailures?.passageId === passageId && hasSession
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
      select: audioBibleSelection,
      preferredRecordingKey,
      excludedRecordingKeys,
      loadAllRecordings: hasSession,
    },
  );
  const data = awaitingNavigation ? null : recordings.data;
  const loading = awaitingNavigation || recordings.loading;
  const retryRecordingLoad =
    !data && !loading && recordings.error && getHttpStatus(recordings.error) !== 403
      ? recordings.refetch
      : undefined;
  const activeRecordingKey = data?.activeRecording.recordingKey;
  // Reset the player without remounting the Reader's catalog owner.
  if (playbackVersionId !== versionId) {
    setPlaybackVersionId(versionId);
    setHasSession(false);
    setPreferredRecordingKey(undefined);
    setPlaybackFailures(undefined);
  } else if (hasSession && !loading && !data && !retryRecordingLoad) setHasSession(false);
  else if (hasSession && activeRecordingKey && activeRecordingKey !== preferredRecordingKey)
    setPreferredRecordingKey(activeRecordingKey);
  const [lastAvailable, setLastAvailable] = useState(false);
  const available = loading || (hasSession && retryRecordingLoad) ? lastAvailable : !!data;
  if (available !== lastAvailable) setLastAvailable(available);
  const drawer = audioMode === 'drawer';
  // React focus events include the portaled controls. Loading the next chapter
  // can disable the focused control before we know that playback has ended.
  const drawerHadFocus = useRef(false);
  useLayoutEffect(() => {
    if (hasSession || !drawerHadFocus.current) return;
    drawerHadFocus.current = false;
    const play = playButtonRef.current;
    if (!play || play.ownerDocument.activeElement !== play.ownerDocument.body) return;
    (play.disabled ? chapterButtonRef.current : play)?.focus({ preventScroll: true });
  }, [hasSession, chapterButtonRef]);
  const player = hasSession && (
    <ReaderPlayer
      awaitingChapter={!!pendingChapter}
      chapterButtonRef={chapterButtonRef}
      drawerButtonRef={drawer ? playButtonRef : undefined}
      passageId={awaitingNavigation ? '' : passageId}
      isWholeChapter={!isVerseRange}
      clip={data?.activeRecording}
      retryRecordingLoad={retryRecordingLoad}
      availableRecordings={data?.availableRecordings ?? []}
      onChapterRequest={requestChapter}
      onRecordingKeyChange={setPreferredRecordingKey}
      onRecordingUnavailable={handleRecordingUnavailable}
      close={() => setHasSession(false)}
    />
  );
  return (
    <>
      <div
        data-yv-audio={available ? 'available' : 'hidden'}
        aria-hidden={!available}
        inert={!available}
        onFocusCapture={() => {
          drawerHadFocus.current = drawer && hasSession;
        }}
        onBlurCapture={(event) => {
          if (event.relatedTarget || !event.target.matches(':disabled'))
            drawerHadFocus.current = false;
        }}
      >
        {drawer && hasSession ? (
          player
        ) : (
          <Button
            ref={playButtonRef}
            type="button"
            size="icon"
            variant="secondary"
            disabled={!data}
            aria-haspopup={drawer ? undefined : 'dialog'}
            aria-label={t('audio.play', 'Play')}
            onClick={() => setHasSession(true)}
          >
            <PlayIcon className="yv:size-4" />
          </Button>
        )}
      </div>
      {!drawer && (
        <Dialog key={versionId} open={hasSession} onOpenChange={setHasSession}>
          <DialogContent
            theme={background}
            // Outside the shadow root the document scroll lock sees only the host.
            // Keep native scrolling inside the player and its attribution dialog.
            onWheel={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (playButtonRef.current?.disabled
                ? chapterButtonRef.current
                : playButtonRef.current
              )?.focus({ preventScroll: true });
            }}
            className="yv:flex yv:flex-col yv:w-full yv:max-w-lg yv:h-dvh yv:max-h-[56rem] yv:overflow-hidden yv:overscroll-contain yv:p-0 yv:bg-[var(--yv-lyrics-canvas)] yv:rounded-[28px]"
          >
            {player}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function ReaderPlayer({
  awaitingChapter,
  chapterButtonRef,
  drawerButtonRef,
  passageId,
  isWholeChapter,
  clip,
  availableRecordings,
  retryRecordingLoad,
  onChapterRequest,
  onRecordingKeyChange,
  onRecordingUnavailable,
  close,
}: {
  chapterButtonRef: React.RefObject<HTMLButtonElement | null>;
  awaitingChapter: boolean;
  drawerButtonRef?: React.RefObject<HTMLButtonElement | null>;
  passageId: string;
  isWholeChapter: boolean;
  clip?: AudioBibleRecording;
  availableRecordings: AudioBibleRecording[];
  retryRecordingLoad?: () => void;
  onChapterRequest: (book: string, chapter: string) => void;
  onRecordingKeyChange: (recordingKey: string) => void;
  onRecordingUnavailable: (recordingKey: string) => void;
  close: () => void;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const [expanded, setExpanded] = useState(true);
  useLayoutEffect(() => {
    drawerButtonRef?.current?.focus({ preventScroll: true });
  }, [drawerButtonRef]);
  const {
    drawerHost,
    book,
    chapter,
    booksData,
    booksLoading,
    versionId,
    setBook,
    setChapter,
    verseFocus,
  } = useBibleReaderContext();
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
      onChapterRequest(targetChapter.bookId, targetChapter.chapterId);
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
  const latestPlaybackState = useRef({ shouldPlay, cues: clip?.cues });
  useLayoutEffect(() => {
    if (resumeAnchor.current?.passageId !== passageId) resumeAnchor.current = null;
    latestPlaybackState.current = { shouldPlay, cues: clip?.cues };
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
        : latestPlaybackState.current.cues?.find((candidateCue) =>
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
  }, [url, start, end, activeRecordingKey, passageId, isWholeChapter, onRecordingUnavailable]);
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
  // Search displays the full chapter. Seek once per request, including repeat
  // searches in the same chapter. Without a cue, leave the viewport at the result.
  const jump =
    drawerButtonRef &&
    verseFocus?.showsFullChapter &&
    verseFocus.scrollsToVerse &&
    verseFocus.verses.length > 0 &&
    passageId === book + '.' + chapter
      ? verseFocus
      : null;
  const jumpCue = jump && cues.find((cue) => cue.verses.includes(jump.verses[0]!));
  const handledJump = useRef<typeof jump>(null);
  useLayoutEffect(() => {
    if (!jump || !jumpCue || handledJump.current === jump) return;
    handledJump.current = jump;
    seekToSeconds(jumpCue.start);
  }, [jump, jumpCue, seekToSeconds]);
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
      onRecordingSelect: (recording: AudioBibleRecording) =>
        onRecordingKeyChange(recording.recordingKey),
      onTogglePlayback: () => setPlaybackIntent({ shouldPlay: !shouldPlay }),
      onPreviousVerse: previousCue ? () => seekToSeconds(previousCue.start) : undefined,
      onNextVerse: nextCue ? () => seekToSeconds(nextCue.start) : undefined,
      onPreviousChapter: previousChapter ? () => navigateToChapter(previousChapter) : undefined,
      onNextChapter: nextChapter ? () => navigateToChapter(nextChapter) : undefined,
      setTimerMinutes: (minutes: number) =>
        setSleepTimer(minutes ? { minutes, expiresAtMs: Date.now() + minutes * 60000 } : null),
    }),
    [
      onRecordingKeyChange,
      shouldPlay,
      previousCue,
      nextCue,
      seekToSeconds,
      previousChapter,
      nextChapter,
      navigateToChapter,
    ],
  );
  const collapse = useCallback(() => {
    setExpanded(false);
    const trigger = drawerButtonRef?.current;
    (trigger?.disabled ? chapterButtonRef.current : trigger)?.focus({ preventScroll: true });
  }, [drawerButtonRef, chapterButtonRef]);
  const recordingError = retryRecordingLoad && (
    <ReaderLoadError message={t('generic.requestErrorBody')} retry={retryRecordingLoad} />
  );
  const controls = (
    <PlaybackPositionContext.Provider value={playbackPositionSeconds}>
      <AudioDrawer
        onDismissDrawer={drawerButtonRef ? collapse : undefined}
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
  );
  return (
    <>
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
      {drawerButtonRef ? (
        <>
          <Button
            type="button"
            ref={drawerButtonRef}
            variant="secondary"
            size="icon"
            className="yv:relative yv:rounded-full"
            disabled={!clip && !retryRecordingLoad && !awaitingChapter}
            aria-expanded={expanded}
            aria-label={expanded ? t('audio.collapseControls') : t('audio.expandControls')}
            onClick={() => setExpanded(!expanded)}
          >
            {clip && (
              <AudioProgressRing
                progress={getPlaybackProgress(clip, playbackPositionSeconds).playedPercent}
              />
            )}
            {awaitingChapter ? (
              <ChevronDownIcon
                aria-hidden="true"
                className={expanded ? undefined : 'yv:rotate-180'}
              />
            ) : clip && shouldPlay ? (
              <span aria-hidden="true" className="yv:flex yv:items-center yv:gap-0.5">
                {[12, 18, 10].map((height, index) => (
                  <span
                    key={height}
                    className="yv:rounded-full yv:w-0.75 yv:bg-current yv:motion-safe:animate-[yv-speaking_420ms_ease-in-out_infinite_alternate]"
                    style={{ height, animationDelay: -index * 160 + 'ms' }}
                  />
                ))}
              </span>
            ) : (
              <PlayIcon className="yv:size-4" />
            )}
          </Button>
          {drawerHost &&
            expanded &&
            createPortal(
              <div
                role="group"
                aria-label={chapterTitle}
                className="yv:mx-auto yv:max-w-lg yv:bg-background yv:rounded-t-3xl yv:border yv:border-border"
              >
                {/* A delayed host commit and a declined one look identical. Only
                    explicit cancellation should discard the pending session. */}
                {awaitingChapter && (
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => {
                      close();
                      chapterButtonRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    {t('cancel')}
                  </Button>
                )}
                {recordingError}
                {controls}
              </div>,
              drawerHost,
            )}
          <ReadAlong verses={activeVerseNumbers} follow={!jump || !!jumpCue} />
        </>
      ) : (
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
          {recordingError ??
            (passageId ? (
              <LyricsText
                passageId={passageId}
                activeVerseNumbers={activeVerseNumbers}
                chapterTitle={chapterTitle}
              />
            ) : (
              <div className="yv:flex-1" />
            ))}
          {controls}
        </>
      )}
    </>
  );
}

function ReaderLoadError({ message, retry }: { message: string; retry: () => void }) {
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
  if (error && !passage)
    return <ReaderLoadError message={t('genericPassageError')} retry={refetch} />;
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
