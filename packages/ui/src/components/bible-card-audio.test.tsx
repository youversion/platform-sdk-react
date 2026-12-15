/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { BibleCard, type BibleCardProps } from './bible-card';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { renderWithHookOverrides } from '@/test/hook-overrides';
import { AudioBiblesClient, type AudioBibleChapter } from '@youversion/platform-core';
import {
  useAudioBibleClip,
  type HookOverrides,
  type ResolvedAudioBibleClip,
} from '@youversion/platform-react-hooks';

function stubMedia() {
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
}

function Card(props: BibleCardProps) {
  return <BibleCard versionId={111} audio {...props} />;
}

function renderCards(
  children: React.ReactNode,
  useAudioBibleClip: HookOverrides['useAudioBibleClip'],
) {
  const wrap = (cards: React.ReactNode) => <ReuseShadowBoundary>{cards}</ReuseShadowBoundary>;
  const view = renderWithHookOverrides(wrap(children), {
    useAudioBibleClip,
    useVersion: () => ({ version: null, loading: false, error: null, refetch: vi.fn() }),
    usePassage: (props) => ({
      passage: { id: props.usfm, content: '<p>Scripture</p>', reference: props.usfm },
      loading: false,
      error: null,
      refetch: vi.fn(),
    }),
  });
  return { ...view, rerender: (cards: React.ReactNode) => view.rerender(wrap(cards)) };
}

async function play(scope: Pick<typeof screen, 'getByRole'> = screen) {
  await act(async () => {
    fireEvent.click(scope.getByRole('button', { name: 'Play' }));
  });
}

const url = 'https://example.test/chapter.mp3';

const firstClip = { recordingId: 'a', url, start: 0, end: 4.5 };
const alternate = { recordingId: 'b', url: url + '?alternate', start: 1, end: 7 };

const resolveClip: NonNullable<HookOverrides['useAudioBibleClip']> = ({ passageId }) => ({
  data: passageId === 'GEN.1.1' ? firstClip : { ...firstClip, start: 5, end: 9.2 },
  loading: false,
  error: null,
  refetch: vi.fn(),
});

it('waits for audio opt-in and HLS detection before lookup and hides Play without coverage', () => {
  const canPlay = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
  onTestFinished(() => canPlay.mockRestore());
  const select = vi.fn(() => []);
  const lookup = vi.fn(resolveClip);
  const { rerender } = renderCards(<Card reference="GEN.1.1" audio={false} />, lookup);
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
  rerender(<Card reference="GEN.1.1" audioBibleSelection={select} />);
  expect(lookup).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ enabled: true, supportsHls: true, select }),
  );
  expect(lookup).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ enabled: true, supportsHls: false }),
  );
  expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
});

it('allows either button color to be overridden independently', () => {
  const { rerender } = renderCards(
    <Card reference="GEN.1.1" audio={{ backgroundColor: 'navy' }} />,
    resolveClip,
  );
  const button = screen.getByRole('button', { name: 'Play' });
  expect(button.style.backgroundColor).toBe('navy');
  expect(button.style.color).toBe('var(--yv-bible-card-audio-custom-foreground)');
  rerender(<Card reference="GEN.1.1" audio={{ foregroundColor: 'red' }} />);
  expect(button.style.backgroundColor).toBe('');
  expect(button.style.color).toBe('red');
});

it('wires Play, progress and host callbacks and releases the previous card', async () => {
  stubMedia();
  const start = vi.fn();
  const stop = vi.fn();
  const { container, unmount } = renderCards(
    <>
      <div data-testid="first">
        <Card reference="GEN.1.1" audio={{ onStart: start, onStop: stop }} />
      </div>
      <div data-testid="second">
        <Card reference="GEN.1.8-9" />
      </div>
    </>,
    resolveClip,
  );
  const first = within(screen.getByTestId('first'));
  const second = within(screen.getByTestId('second'));
  const [firstAudio, secondAudio] = container.querySelectorAll('audio');
  if (!firstAudio || !secondAudio) throw new Error('Expected both media elements');
  await play(first);
  expect(start).toHaveBeenCalledTimes(1);
  expect(first.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  await play(second);
  expect(firstAudio).not.toHaveAttribute('src');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(secondAudio.currentTime).toBe(5);
  secondAudio.currentTime = 7.1;
  fireEvent.timeUpdate(secondAudio);
  expect(second.getByRole('progressbar')).toHaveAttribute('value', '50');
  expect(
    second.getByRole('button', { name: 'Pause' }).querySelector('circle[pathLength]'),
  ).toHaveAttribute('stroke-dasharray', '50 100');
  unmount();
  expect(secondAudio).not.toHaveAttribute('src');
});

async function startCard(initial: ResolvedAudioBibleClip = firstClip) {
  stubMedia();
  const onStop = vi.fn();
  const card = () => <Card reference="GEN.1.1" audio={{ onStop }} />;
  let clip = initial;
  const { container, rerender } = renderCards(card(), () => ({
    data: clip,
    loading: false,
    error: null,
    refetch: vi.fn(),
  }));
  await play();
  const media = container.querySelector('audio');
  if (!media) throw new Error('Missing audio');
  expect(media).toHaveAttribute('src', initial.url);
  function refresh(data: ResolvedAudioBibleClip) {
    clip = data;
    rerender(card());
  }
  return { media, onStop, refresh };
}

it('finishes the current verse before switching to a refreshed recording', async () => {
  const { media, refresh } = await startCard();
  refresh(alternate);
  expect(media).toHaveAttribute('src', url);
  media.currentTime = 2.5;
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await play();
  expect(media).toHaveAttribute('src', url);
  expect(media.currentTime).toBe(2.5);
  media.currentTime = firstClip.end;
  fireEvent.timeUpdate(media);
  await play();
  expect(media).toHaveAttribute('src', alternate.url);
});

it.each(['same render', 'playing', 'paused'])(
  'releases withdrawn audio when a fallback is available (%s)',
  async (state) => {
    const original = new AbortController();
    const { media, onStop, refresh } = await startCard({
      ...firstClip,
      withdrawal: original.signal,
    });
    if (state === 'same render') {
      act(() => {
        original.abort();
        refresh(alternate);
      });
    } else {
      refresh(alternate);
      expect(media).toHaveAttribute('src', url);
      if (state === 'paused') fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      act(() => original.abort());
    }
    expect(media).not.toHaveAttribute('src');
    expect(onStop).toHaveBeenCalledTimes(1);
    await play();
    expect(media).toHaveAttribute('src', alternate.url);
  },
);

it('offers one delayed retry after exhausting the catalog while online', async () => {
  stubMedia();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { container } = renderCards(<Card reference="GEN.1.1" />, (reference, options) => {
    const result = resolveClip(reference, options);
    return options.exclude?.length ? { ...result, data: null } : result;
  });
  async function exhaust() {
    await play();
    const media = container.querySelector('audio');
    if (!media) throw new Error('Missing audio');
    fireEvent.error(media);
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  }
  await exhaust();
  act(() => {
    vi.advanceTimersByTime(30_000);
  });
  await exhaust();
  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
});

it('ends the session when a cached host selection replaces the active narrator', async () => {
  const { media, onStop, refresh } = await startCard();
  refresh({ ...alternate, selectionKey: 'only-b' });
  expect(media).not.toHaveAttribute('src');
  expect(onStop).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
});

it('keeps a paused narrator when a cached catalog drops another recording', async () => {
  const latest = new AbortController();
  const { media, refresh } = await startCard({
    ...firstClip,
    selectionKey: 'b,a,c',
    recordingKey: 'id:a',
    withdrawal: new AbortController().signal,
  });
  media.currentTime = 2;
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  // Dropping a duplicate title makes the existing ID unambiguous.
  const retained = { ...firstClip, selectionKey: 'b,a', recordingKey: 'narrator-a' };
  refresh({ ...retained, withdrawal: new AbortController().signal });
  expect(media).toHaveAttribute('src', url);
  refresh({ ...retained, recordingId: 'rotated', withdrawal: latest.signal });
  expect(media).toHaveAttribute('src', url);
  await play();
  expect(media.currentTime).toBe(2);
  refresh({
    ...alternate,
    selectionKey: 'b,a',
    recordingKey: 'narrator-b',
    withdrawal: new AbortController().signal,
  });
  expect(media).toHaveAttribute('src', url);
  act(() => latest.abort());
  expect(media).not.toHaveAttribute('src');
});

function catalog(suffix = '') {
  return {
    data: ['a', 'b'].map((title) => ({
      id: title + suffix,
      stable_id: `stable-${title}`,
      title,
      dramatized: false,
      has_timings: true,
      copyright: null,
      organization_id: null,
      bible_ids: [111],
      language_tag: 'en',
    })),
    next_page_token: null,
  };
}

function chapter(source: string): AudioBibleChapter {
  return {
    id: '1',
    passage_id: 'GEN.1',
    duration_ms: 10000,
    playback_sources: [{ format: 'mp3', url: source }],
    timings: [{ passage_id: 'GEN.1.1', start_ms: 0, end_ms: 7000 }],
  };
}

function stubRecordings() {
  stubMedia();
  const listings = vi
    .spyOn(AudioBiblesClient.prototype, 'getAudioBibles')
    .mockResolvedValue(catalog());
  const chapters = vi.spyOn(AudioBiblesClient.prototype, 'getChapter');
  return { listings, chapters };
}

function Subscriber({ catalogOnly = false }) {
  const { data, loading, refetch } = useAudioBibleClip(
    { passageId: 'GEN.1.1', versionId: 111 },
    { enabled: true, supportsHls: false, select: catalogOnly ? () => [] : undefined },
  );
  return <button onClick={refetch}>{data?.recordingId ?? (loading ? 'pending' : 'empty')}</button>;
}

it('keeps playing the alternate after a media failure and a catalog ID rotation', async () => {
  const { listings, chapters } = stubRecordings();
  chapters.mockImplementation(async (id) => chapter(id.startsWith('a') ? url : alternate.url));
  const onStop = vi.fn();
  const card = <Card reference="GEN.1.1" audio={{ onStop }} />;
  const view = renderCards(card, undefined);
  await screen.findByRole('button', { name: 'Play' });
  await play();
  const first = view.container.querySelector('audio');
  if (!first) throw new Error('Missing audio');
  fireEvent.error(first);
  await screen.findByRole('button', { name: 'Play' });
  await play();
  const media = view.container.querySelector('audio');
  expect(media).toHaveAttribute('src', alternate.url);
  onStop.mockClear();
  listings.mockResolvedValue(catalog('-new'));
  view.rerender(
    <>
      {card}
      <Subscriber catalogOnly />
    </>,
  );
  await waitFor(() => expect(chapters).toHaveBeenCalledWith('b-new', 'GEN', '1'));
  expect(chapters).not.toHaveBeenCalledWith('a-new', 'GEN', '1');
  expect(media).toHaveAttribute('src', alternate.url);
  expect(onStop).not.toHaveBeenCalled();
});

it.each(['success', '503'])(
  'keeps the active fallback after preferred narrator withdrawal and a %s refresh',
  async (outcome) => {
    const { chapters } = stubRecordings();
    let finishLookup!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishLookup = resolve;
    });
    chapters.mockImplementation(async (id) => (id === 'a' ? null : chapter(alternate.url)));
    const onStop = vi.fn();
    const view = renderCards(
      <>
        <Card reference="GEN.1.1" audio={{ onStop }} />
        <Subscriber />
      </>,
      undefined,
    );
    await screen.findByText('b');
    await play();
    const media = view.container.querySelector('audio');
    if (!media) throw new Error('Missing audio');
    media.currentTime = 2;
    chapters
      .mockResolvedValueOnce(chapter(url))
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        await pending;
        if (outcome === '503') throw Object.assign(new Error('Unavailable'), { status: 503 });
        return chapter(alternate.url);
      });
    fireEvent.click(screen.getByText('b'));
    fireEvent.click(await screen.findByText('a'));
    await screen.findByText('pending');
    expect(media).toHaveAttribute('src', alternate.url);
    expect(onStop).not.toHaveBeenCalled();
    finishLookup();
    await screen.findByText(outcome === '503' ? 'empty' : 'b');
    expect(media).toHaveAttribute('src', alternate.url);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    expect(media.currentTime).toBe(2);
    expect(onStop).not.toHaveBeenCalled();
  },
);
