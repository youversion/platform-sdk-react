'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getAdjacentChapter, type AudioBible } from '@youversion/platform-core';
import {
  useAudioBibleRecordings,
  usePassage,
  useVersion,
  type AudioBibleRecording,
  type AudioBibleSelection,
} from '@youversion/platform-react-hooks';
import i18n from '@/i18n';
import { createBibleCardPlayback } from '@/lib/bible-card-playback';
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
  const [preferred, setPreferred] = useState<AudioBible>();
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
  const { data, loading } = useAudioBibleRecordings(
    { versionId, passageId },
    { supportsHls, select: selection, preferred },
  );
  const recording = data?.active.recording;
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
          className="yv:flex yv:flex-col yv:w-full yv:max-w-lg yv:h-dvh yv:max-h-[56rem] yv:overflow-hidden yv:p-0 yv:bg-[var(--yv-lyrics-canvas)] yv:rounded-[28px] yv:motion-reduce:animate-none!"
        >
          {open && (
            <Lyrics
              passageId={passageId}
              wholeChapter={!range}
              clip={data?.active}
              choices={data?.choices ?? []}
              select={setPreferred}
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
  close,
}: {
  passageId: string;
  wholeChapter: boolean;
  clip?: AudioBibleRecording;
  choices: AudioBibleRecording[];
  select: (recording: AudioBible) => void;
  close: () => void;
}) {
  const { t } = useTranslation(undefined, { i18n });
  const { book, chapter, booksData, versionId, setBook, setChapter } = useBibleReaderContext();
  const { version } = useVersion(versionId);
  // A controlled Reader can defer or decline a chapter request. Don't replay
  // the completed chapter while waiting for its adjacent destination.
  const [intent, setPlaying] = useState<boolean | string>(true);
  const playing = intent === true || intent === passageId;
  if (intent === passageId) setPlaying(true);
  const pause = useCallback(() => setPlaying(false), []);
  const [speed, setSpeed] = useState(1);
  const [offset, setOffset] = useState(clip?.start ?? 0);
  const media = useRef<HTMLAudioElement>(null);
  const player = useRef<ReturnType<typeof createBibleCardPlayback>>(null);
  const previous = wholeChapter ? getAdjacentChapter(booksData, book, chapter, 'previous') : null;
  const next = wholeChapter ? getAdjacentChapter(booksData, book, chapter, 'next') : null;
  function navigate(target: NonNullable<typeof next>) {
    setBook(target.bookId);
    setChapter(target.chapterId);
  }
  const narratorSeek = useRef<{
    recording: AudioBible;
    passageId: string;
    position: number;
  } | null>(null);
  const complete = useRef<() => void>(close);
  useLayoutEffect(() => {
    complete.current = () => {
      if (!next) return close();
      setPlaying(next.bookId + '.' + next.chapterId);
      navigate(next);
    };
  });

  const url = clip?.url;
  const start = clip?.start;
  const end = clip?.end;
  const recording = clip?.recording;
  useLayoutEffect(() => {
    const audio = media.current;
    if (!audio || !url || start === undefined || end === undefined) return;
    const session = createBibleCardPlayback(
      audio,
      { url, start, end, wholeChapter },
      (value) => {
        if (player.current !== session) return;
        if (value === null || value === 'paused') setPlaying(false);
      },
      (event) => {
        if (player.current === session && event === 'completed') {
          complete.current();
        }
      },
    );
    player.current = session;
    const target = narratorSeek.current;
    narratorSeek.current = null;
    const position =
      target && target.recording === recording && target.passageId === passageId
        ? target.position
        : start;
    setOffset(session.seek(position));
    return () => {
      player.current = null;
      session.dispose();
    };
  }, [url, start, end, recording, passageId, wholeChapter]);
  useLayoutEffect(() => {
    const audio = media.current;
    if (!audio) return;
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
  }, [speed, url, recording]);
  useLayoutEffect(() => {
    player.current?.setPlaying(playing);
  });

  const cues = clip?.cues ?? [];
  // A chapter may have an announcement but no verse-one timing.
  const first = cues[0];
  const preamble = wholeChapter && first && offset * 1000 < first.timing.start_ms;
  let index = preamble && !first.verses.includes(1) ? -1 : 0;
  while (index + 1 < cues.length && cues[index + 1]!.timing.start_ms <= offset * 1000) index++;
  const verses = preamble ? [1] : cues[index]?.verses;
  function seek(value: number) {
    if (player.current) setOffset(player.current.seek(value));
  }
  function switchNarrator(choice: AudioBibleRecording) {
    const first = verses?.[0];
    const cue =
      first === undefined ? undefined : choice.cues.find((item) => item.verses.includes(first));
    const position = cue ? cue.timing.start_ms / 1000 : choice.start;
    narratorSeek.current = { recording: choice.recording, passageId, position };
    select(choice.recording);
  }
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
          if (event.currentTarget.hasAttribute('src')) setOffset(event.currentTarget.currentTime);
        }}
      />
      <LyricsText passageId={passageId} verses={verses} />
      <AudioDrawer
        clip={clip}
        choices={choices}
        select={switchNarrator}
        title={
          <DialogTitle className="yv:text-[13px] yv:font-bold yv:truncate">
            {booksData.find((row) => row.id === book)?.title ?? book} {chapter}
          </DialogTitle>
        }
        version={version?.localized_abbreviation ?? version?.abbreviation}
        playing={playing}
        toggle={() => setPlaying(!playing)}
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
        pause={pause}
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
