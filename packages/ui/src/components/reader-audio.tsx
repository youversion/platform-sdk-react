'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getAdjacentChapter } from '@youversion/platform-core';
import {
  useAudioBibleRecordings,
  usePassage,
  useVersion,
  type AudioBibleRecording,
  type AudioBibleSelection,
} from '@youversion/platform-react-hooks';
import i18n from '@/i18n';
import { createBibleCardPlayback, seekTolerance } from '@/lib/bible-card-playback';
import { useResolvedScriptureDirection } from '@/lib/scripture-direction';
import { readerFontStack } from '@/lib/verse-html-utils';
import { useBibleReaderContext } from './bible-reader-context';
import { getCleanVerseText } from './verse';
import { Dialog, DialogContent, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { PlayIcon } from './icons/play';
import back from './icons/audio/back.svg';
import { AudioDrawer } from './reader-audio-drawer';

export function ReaderAudio({
  selection,
  chapterButton,
}: {
  selection?: AudioBibleSelection;
  chapterButton: React.RefObject<HTMLButtonElement | null>;
}): React.ReactNode {
  const { book, chapter, versionId, verseFocus, background } = useBibleReaderContext();
  const { t } = useTranslation(undefined, { i18n });
  const [open, setOpen] = useState(false);
  const [preferred, setPreferred] = useState<string>();
  const [supportsHls] = useState(
    () =>
      typeof document !== 'undefined' &&
      !!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl'),
  );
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
  const { data, loading } = useAudioBibleRecordings(
    { versionId, passageId },
    { supportsHls, select: selection, preferred, exclude },
  );
  const recording = data?.active.recordingKey;
  if (open && !loading && !data) setOpen(false);
  if (open && recording && recording !== preferred) setPreferred(recording);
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
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          theme={background}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (trigger.current ?? chapterButton.current)?.focus({ preventScroll: true });
          }}
          className="yv:flex yv:flex-col yv:w-full yv:max-w-lg yv:h-dvh yv:max-h-[56rem] yv:overflow-hidden yv:p-0 yv:bg-[var(--yv-lyrics-canvas)] yv:rounded-[28px] yv:motion-reduce:[--tw-enter-scale:1]! yv:motion-reduce:[--tw-exit-scale:1]!"
        >
          {open && (
            <Lyrics
              passageId={passageId}
              wholeChapter={!range}
              clip={data?.active}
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
  select,
  onUnavailable,
  close,
}: {
  passageId: string;
  wholeChapter: boolean;
  clip?: AudioBibleRecording;
  choices: AudioBibleRecording[];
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
  const player = useRef<ReturnType<typeof createBibleCardPlayback>>(null);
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
  const previous =
    wholeChapter && !booksLoading ? getAdjacentChapter(booksData, book, chapter, 'previous') : null;
  const next =
    wholeChapter && !booksLoading ? getAdjacentChapter(booksData, book, chapter, 'next') : null;
  function navigate(target: NonNullable<typeof next>, nextIntent: Intent = { playing }) {
    setIntent(nextIntent);
    setBook(target.bookId);
    setChapter(target.chapterId);
  }
  // The source can change through the picker, host selection or media fallback.
  // Keep a verse anchor across a pending replacement, never across passages.
  const anchor = useRef<{ passageId: string; verse: number } | null>(null);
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
    const session = createBibleCardPlayback(
      audio,
      { url, start, end, wholeChapter },
      (value) => {
        if (player.current !== session) return;
        if (value === null || value === 'paused') setIntent({ playing: false });
      },
      (event) => {
        if (player.current !== session) return;
        if (event === 'completed') setIntent({ completed: passageId });
        if (event === 'started' || event === 'resumed') setIntent({ playing: true });
        if (event === 'unavailable' && recording) {
          onUnavailable(recording);
          setIntent({ playing: playback.current.playing });
        }
      },
    );
    player.current = session;
    const verse = anchor.current?.verse;
    const cue =
      verse === undefined
        ? undefined
        : playback.current.cues?.find((item) => item.verses.includes(verse));
    setOffset(session.seek(cue ? cue.timing.start_ms / 1000 : start));
    return () => {
      player.current = null;
      session.dispose();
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
  const verses = preamble ? [1] : cues[index]?.verses;
  function seek(value: number) {
    if (player.current) setOffset(player.current.seek(value));
  }
  useLayoutEffect(() => {
    if (clip) anchor.current = verses?.[0] ? { passageId, verse: verses[0] } : null;
  });
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="yv:absolute yv:top-6 yv:start-4 yv:z-10"
        aria-label={t('back')}
        onClick={close}
      >
        <img alt="" src={back} className="yv:rtl:rotate-180 yv:dark:invert" />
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
      <LyricsText passageId={passageId} verses={verses} />
      <AudioDrawer
        clip={clip}
        choices={choices}
        select={(choice) => select(choice.recordingKey)}
        title={
          <DialogTitle className="yv:text-[13px] yv:font-bold yv:truncate">
            {booksData.find((row) => row.id === book)?.title ?? book} {chapter}
          </DialogTitle>
        }
        version={version?.localized_abbreviation ?? version?.abbreviation}
        playing={playing}
        toggle={() => setIntent({ playing: !playing })}
        speed={speed}
        setSpeed={setSpeed}
        position={offset}
        seek={seek}
        verses={verses}
        previousVerse={cues[index - 1]?.timing.start_ms}
        nextVerse={cues[index + 1]?.timing.start_ms}
        previousChapter={previous ? () => navigate(previous) : undefined}
        nextChapter={next ? () => navigate(next) : undefined}
        wholeChapter={wholeChapter}
        timerMinutes={timer?.minutes ?? 0}
        setTimerMinutes={(minutes) =>
          setTimer(minutes ? { minutes, deadline: Date.now() + minutes * 60000 } : null)
        }
      />
    </>
  );
}

function LyricsText({ passageId, verses }: { passageId: string; verses?: number[] }) {
  const { versionId, currentFontFamily, scriptureDirection } = useBibleReaderContext();
  const { passage } = usePassage({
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
    if (!numbers.size)
      return [
        {
          number: 0,
          text: Array.from(body.children, (node) => node.textContent).join(' ') || body.textContent,
        },
      ];
    return Array.from(numbers, (number) => ({ number, text: getCleanVerseText(body, number) }));
  }, [content]);
  return (
    <div
      key={passageId + verses?.join()}
      className="yv:min-h-0 yv:flex-1 yv:overflow-y-auto yv:flex yv:flex-col yv:px-[14.4%] yv:py-16"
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
}
