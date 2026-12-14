'use client';

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { canPlayHls, createClipPlayback, seekTolerance } from '@/lib/bible-card-playback';
import { useResolvedScriptureDirection } from '@/lib/scripture-direction';
import { readerFontStack } from '@/lib/verse-html-utils';
import { useBibleReaderContext } from './bible-reader-context';
import { getCleanVerseText } from './verse';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { PlayIcon } from './icons/play';
import { ChevronBackwardIcon } from './icons/chevron-backward';
import { AudioDrawer, PlaybackPositionContext } from './reader-audio-drawer';

const preambleVerses = [1];

export function ReaderAudio({
  selection,
  chapterButton,
}: {
  selection?: AudioBibleSelection;
  chapterButton: React.RefObject<HTMLButtonElement | null>;
}): React.ReactNode {
  const { book, chapter, versionId, verseFocus, background } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const [audioVersion, setAudioVersion] = useState(versionId);
  const [open, setOpen] = useState(false);
  const [preferred, setPreferred] = useState<string>();
  const [supportsHls] = useState(canPlayHls);
  const trigger = useRef<HTMLButtonElement>(null);
  const range =
    verseFocus?.versionId === versionId &&
    verseFocus.book === book &&
    verseFocus.chapter === chapter &&
    verseFocus.verses.length > 0 &&
    !verseFocus.showsFullChapter;
  const passageId = range ? verseFocus.passageId : `${book}.${chapter}`;
  const [failed, setFailed] = useState<{ passageId: string; rows: string[] }>();
  const exclude = failed?.passageId === passageId && open ? failed.rows : undefined;
  if (failed && !exclude) setFailed(undefined);
  const onUnavailable = useCallback(
    (row: string) => {
      setFailed((previous) => ({ passageId, rows: [...(previous?.rows ?? []), row] }));
    },
    [passageId],
  );
  const { data, loading, error, refetch } = useAudioBibleRecordings(
    { versionId, passageId },
    { supportsHls, select: selection, preferred, exclude, all: open },
  );
  const retry = !data && !loading && error && getHttpStatus(error) !== 403 ? refetch : undefined;
  const recording = data?.active.recordingKey;
  // Reset the player without remounting the Reader's catalog owner.
  if (audioVersion !== versionId) {
    setAudioVersion(versionId);
    setOpen(false);
    setPreferred(undefined);
    setFailed(undefined);
  } else if (open && !loading && !data && !retry) setOpen(false);
  else if (open && recording && recording !== preferred) setPreferred(recording);
  return (
    <>
      {(data || open) && (
        <Button
          ref={trigger}
          type="button"
          size="icon"
          variant="secondary"
          aria-label={t('audio.play', 'Play')}
          onClick={() => setOpen(true)}
        >
          <PlayIcon className="yv:size-4" />
        </Button>
      )}
      <Dialog key={versionId} open={open} onOpenChange={setOpen}>
        <DialogContent
          theme={background}
          // Outside the shadow root the document scroll lock sees only the host.
          // Keep native scrolling inside the player and its attribution dialog.
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (trigger.current ?? chapterButton.current)?.focus({ preventScroll: true });
          }}
          className="yv:flex yv:flex-col yv:w-full yv:max-w-lg yv:h-dvh yv:max-h-[56rem] yv:overflow-hidden yv:overscroll-contain yv:p-0 yv:bg-[var(--yv-lyrics-canvas)] yv:rounded-[28px]"
        >
          {open && (
            <Lyrics
              passageId={passageId}
              wholeChapter={!range}
              clip={data?.active}
              retry={retry}
              choices={data?.choices ?? []}
              select={setPreferred}
              onUnavailable={onUnavailable}
              close={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Lyrics({
  passageId,
  wholeChapter,
  clip,
  choices,
  retry,
  select,
  onUnavailable,
  close,
}: {
  passageId: string;
  wholeChapter: boolean;
  clip?: AudioBibleRecording;
  choices: AudioBibleRecording[];
  retry?: () => void;
  select: (recording: string) => void;
  onUnavailable: (recording: string) => void;
  close: () => void;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const { book, chapter, booksData, booksLoading, versionId, setBook, setChapter } =
    useBibleReaderContext();
  const { version } = useVersion(versionId);
  // A controlled Reader can defer or decline a chapter request. Don't replay
  // the completed chapter while waiting for its adjacent destination.
  type Intent = { playing: boolean } | { completed: string } | { target: string };
  const [intent, setIntent] = useState<Intent>({ playing: true });
  const playing =
    'playing' in intent ? intent.playing : 'target' in intent && intent.target === passageId;
  if ('target' in intent && playing) setIntent({ playing: true });
  const player = useRef<ReturnType<typeof createClipPlayback>>(null);
  const [timer, setTimer] = useState<{ minutes: number; deadline: number } | null>(null);
  useLayoutEffect(() => {
    if (!timer) return;
    const timeout = window.setTimeout(
      () => {
        player.current?.setPlaying(false);
        setTimer(null);
        setIntent({ playing: false });
      },
      Math.max(0, timer.deadline - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [timer]);
  const [speed, setSpeed] = useState(1);
  const [offset, setOffset] = useState(clip?.start ?? 0);
  const media = useRef<HTMLAudioElement>(null);
  const { previous, next, title, chapterTitle } = useMemo(() => {
    const chapterTitle = (booksData.find((row) => row.id === book)?.title ?? book) + ' ' + chapter;
    const canNavigate = wholeChapter && !booksLoading;
    return {
      previous: canNavigate ? getAdjacentChapter(booksData, book, chapter, 'previous') : null,
      next: canNavigate ? getAdjacentChapter(booksData, book, chapter, 'next') : null,
      chapterTitle,
      title: (
        <DialogTitle className="yv:text-[13px] yv:font-bold yv:truncate">
          {chapterTitle}
        </DialogTitle>
      ),
    };
  }, [wholeChapter, booksLoading, booksData, book, chapter]);
  const navigate = useCallback(
    (target: NonNullable<typeof next>, nextIntent: Intent = { playing }) => {
      setIntent(nextIntent);
      setBook(target.bookId);
      setChapter(target.chapterId);
    },
    [playing, setBook, setChapter],
  );
  // The source can change through the picker, host selection or media fallback.
  // Keep a verse anchor across a pending replacement, never across passages.
  const anchor = useRef<{ passageId: string; verse: number; recording: string } | null>(null);
  const playback = useRef({ playing, cues: clip?.cues });
  useLayoutEffect(() => {
    if (anchor.current?.passageId !== passageId) anchor.current = null;
    playback.current = { playing, cues: clip?.cues };
    if (!('completed' in intent)) return;
    if (intent.completed !== passageId || (timer && Date.now() >= timer.deadline)) {
      setIntent({ playing: false });
      return;
    }
    // The independent book index can arrive after a short recording ends.
    if (wholeChapter && booksLoading) return;
    if (!next) return close();
    navigate(next, { target: next.bookId + '.' + next.chapterId });
  });

  const url = clip?.url;
  const start = clip?.start;
  const end = clip?.end;
  const recording = clip?.recordingKey;
  useLayoutEffect(() => {
    const audio = media.current;
    if (!audio || !url || start === undefined || end === undefined) return;
    const session = createClipPlayback(
      audio,
      { url, start, end, endsAtMediaEnd: wholeChapter },
      (value) => {
        if (value === null || value === 'paused') setIntent({ playing: false });
      },
      (event) => {
        if (event === 'completed') setIntent({ completed: passageId });
        if (event === 'started' || event === 'resumed') setIntent({ playing: true });
        if (event === 'unavailable' && recording) {
          onUnavailable(recording);
          setIntent({ playing: playback.current.playing });
        }
      },
    );
    player.current = session;
    // StrictMode replays setup for the same recording. Keep its announcement.
    const verse = anchor.current?.recording === recording ? undefined : anchor.current?.verse;
    const cue =
      verse === undefined
        ? undefined
        : playback.current.cues?.find((item) => item.verses.includes(verse));
    setOffset(session.seek(cue ? cue.timing.start_ms / 1000 : start));
    return () => {
      player.current = null;
      // Preserve playback intent when replacing a chapter or narrator.
      session.dispose({ silent: true });
    };
  }, [url, start, end, recording, passageId, wholeChapter, onUnavailable]);
  useLayoutEffect(() => {
    const audio = media.current;
    if (!audio) return;
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
  }, [speed, url, recording]);
  useLayoutEffect(() => {
    // Background tabs can deliver a pending chapter before an overdue timeout.
    player.current?.setPlaying(playing && (!timer || Date.now() < timer.deadline));
  });

  const cues = clip?.cues ?? [];
  // A chapter may have an announcement but no verse-one timing.
  const first = cues[0];
  const preamble = wholeChapter && first && offset < first.timing.start_ms / 1000;
  // Only a standalone verse-one cue can be skipped during the announcement.
  let index = preamble && first.verses.some((verse) => verse !== 1) ? -1 : 0;
  while (index + 1 < cues.length && cues[index + 1]!.timing.start_ms / 1000 <= offset) index++;
  const prevCue = cues[index - 1];
  const nextCue = cues[index + 1];
  const verses = preamble ? preambleVerses : cues[index]?.verses;
  const seek = useCallback((value: number) => {
    if (player.current) setOffset(player.current.seek(value));
  }, []);
  useLayoutEffect(() => {
    if (clip)
      anchor.current = verses?.[0]
        ? { passageId, verse: verses[0], recording: clip.recordingKey }
        : null;
  }, [clip, passageId, verses]);
  const controls = useMemo(
    () => ({
      select: (choice: AudioBibleRecording) => select(choice.recordingKey),
      toggle: () => setIntent({ playing: !playing }),
      previousVerse: prevCue ? () => seek(prevCue.timing.start_ms / 1000) : undefined,
      nextVerse: nextCue ? () => seek(nextCue.timing.start_ms / 1000) : undefined,
      previousChapter: previous ? () => navigate(previous) : undefined,
      nextChapter: next ? () => navigate(next) : undefined,
      setTimerMinutes: (minutes: number) =>
        setTimer(minutes ? { minutes, deadline: Date.now() + minutes * 60000 } : null),
    }),
    [select, playing, prevCue, nextCue, seek, previous, next, navigate],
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
        ref={media}
        preload="none"
        onTimeUpdate={(event) => {
          const audio = event.currentTarget;
          if (!audio.hasAttribute('src')) return;
          // A paused seek may land one audio frame before its requested cue.
          if (audio.paused && Math.abs(audio.currentTime - offset) <= seekTolerance) return;
          setOffset(audio.currentTime);
        }}
      />
      {retry ? (
        <LyricsError message={t('generic.requestErrorBody')} retry={retry} />
      ) : (
        <LyricsText passageId={passageId} verses={verses} chapterTitle={chapterTitle} />
      )}
      <PlaybackPositionContext.Provider value={offset}>
        <AudioDrawer
          {...controls}
          clip={clip}
          choices={choices}
          title={title}
          version={version?.localized_abbreviation ?? version?.abbreviation}
          playing={!!clip && playing}
          speed={speed}
          setSpeed={setSpeed}
          seek={seek}
          verses={verses}
          wholeChapter={wholeChapter}
          timerMinutes={timer?.minutes ?? 0}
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
  verses,
  chapterTitle,
}: {
  chapterTitle: string;
  passageId: string;
  verses?: number[];
}) {
  const { versionId, currentFontFamily, scriptureDirection } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const { passage, error, refetch } = usePassage({
    versionId,
    usfm: passageId,
    include_headings: true,
    include_notes: true,
    options: { keepPreviousData: false },
  });
  const content = passage?.content;
  const direction = useResolvedScriptureDirection(content, scriptureDirection);
  const text = useMemo(() => {
    if (!content) return [];
    const body = document.importNode(
      new DOMParser().parseFromString(content, 'text/html').body,
      true,
    );
    const numbers = new Set(
      Array.from(body.querySelectorAll('.yv-v[v]'), (el) => Number(el.getAttribute('v'))),
    );
    // Audio-only editions can supply a publisher notice instead of numbered text.
    if (!numbers.size) {
      for (const block of body.querySelectorAll('br, p, div, li, h1, h2, h3')) {
        block.before(' ');
        block.after(' ');
      }
      return [{ number: 0, text: body.textContent?.replace(/\s+/g, ' ').trim() }];
    }
    return Array.from(numbers, (number) => ({ number, text: getCleanVerseText(body, number) }));
  }, [content]);
  const region = useRef<HTMLDivElement>(null);
  const cue = verses?.join();
  useLayoutEffect(() => {
    if (region.current) region.current.scrollTop = 0;
  }, [passageId, cue]);
  if (error && !passage) return <LyricsError message={t('genericPassageError')} retry={refetch} />;
  return (
    <div
      ref={region}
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
        {text
          .filter((row) => !row.number || !verses || verses.includes(row.number))
          .map((row) => (
            <span key={row.number} style={{ fontFamily: 'inherit' }}>
              {row.number > 0 && (
                <sup className="yv:text-sm yv:text-muted-foreground yv:font-bold">{row.number}</sup>
              )}{' '}
              {row.text}{' '}
            </span>
          ))}
      </p>
    </div>
  );
});
