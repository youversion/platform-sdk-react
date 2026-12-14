/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { BibleCard, type BibleCardProps } from './bible-card';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { renderWithHookOverrides } from '@/test/hook-overrides';
import type { HookOverrides, ResolvedAudioBibleClip } from '@youversion/platform-react-hooks';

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
    return options.select ? { ...result, data: null } : result;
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
