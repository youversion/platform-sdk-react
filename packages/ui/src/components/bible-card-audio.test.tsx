/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { BibleCard, type BibleCardProps } from './bible-card';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { renderWithHookOverrides } from '@/test/hook-overrides';
import type { HookOverrides } from '@youversion/platform-react-hooks';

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
  return renderWithHookOverrides(<ReuseShadowBoundary>{children}</ReuseShadowBoundary>, {
    useAudioBibleClip,
    useVersion: () => ({ version: null, loading: false, error: null, refetch: vi.fn() }),
    usePassage: (props) => ({
      passage: { id: props.usfm, content: '<p>Scripture</p>', reference: props.usfm },
      loading: false,
      error: null,
      refetch: vi.fn(),
    }),
  });
}

const url = 'https://example.test/chapter.mp3';

const resolveClip: NonNullable<HookOverrides['useAudioBibleClip']> = ({ passageId }) => ({
  data: {
    recordingId: 'a',
    url,
    ...(passageId === 'GEN.1.1' ? { start: 0, end: 4.5 } : { start: 5, end: 9.2 }),
  },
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
  rerender(
    <ReuseShadowBoundary>
      <Card reference="GEN.1.1" audioBibleSelection={select} />
    </ReuseShadowBoundary>,
  );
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
  const play = screen.getByRole('button', { name: 'Play' });
  expect(play.style.backgroundColor).toBe('navy');
  expect(play.style.color).toBe('var(--yv-bible-card-audio-custom-foreground)');
  rerender(
    <ReuseShadowBoundary>
      <Card reference="GEN.1.1" audio={{ foregroundColor: 'red' }} />
    </ReuseShadowBoundary>,
  );
  expect(play.style.backgroundColor).toBe('');
  expect(play.style.color).toBe('red');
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
  await act(async () => {
    fireEvent.click(first.getByRole('button', { name: 'Play' }));
  });
  expect(start).toHaveBeenCalledTimes(1);
  expect(first.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  await act(async () => {
    fireEvent.click(second.getByRole('button', { name: 'Play' }));
  });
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

it('finishes the current verse before switching to a refreshed recording', async () => {
  stubMedia();
  const lookup = vi.fn(resolveClip);
  const { container, rerender } = renderCards(<Card reference="GEN.1.1" />, lookup);
  const play = async () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
  await play();
  const media = container.querySelector('audio');
  if (!media) throw new Error('Missing audio');
  const next = url + '?new';
  lookup.mockReturnValue({
    data: { url: next, start: 1, end: 7, recordingId: 'b' },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  rerender(
    <ReuseShadowBoundary>
      <Card reference="GEN.1.1" />
    </ReuseShadowBoundary>,
  );
  expect(media).toHaveAttribute('src', url);
  media.currentTime = 2.5;
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  await play();
  expect(media).toHaveAttribute('src', url);
  expect(media.currentTime).toBe(2.5);
  media.currentTime = 4.5;
  fireEvent.timeUpdate(media);
  await play();
  expect(container.querySelector('audio')).toHaveAttribute('src', next);
});

it.each(['same render', 'playing', 'paused'])(
  'releases withdrawn audio when a fallback is available (%s)',
  async (state) => {
    stubMedia();
    const original = new AbortController();
    const lookup = vi.fn(resolveClip);
    lookup.mockReturnValue({
      data: { url, start: 0, end: 4, recordingId: 'a', withdrawal: original.signal },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const onStop = vi.fn();
    const card = () => <Card reference="GEN.1.1" audio={{ onStop }} />;
    const { container, rerender } = renderCards(card(), lookup);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    const media = container.querySelector('audio');
    expect(media).toHaveAttribute('src', url);
    const next = url + '?alternate';
    lookup.mockReturnValue({
      data: { url: next, start: 1, end: 7, recordingId: 'b' },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    if (state === 'same render') {
      act(() => {
        original.abort();
        rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
      });
    } else {
      rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
      expect(media).toHaveAttribute('src', url);
      if (state === 'paused') fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
      act(() => original.abort());
    }
    expect(media).not.toHaveAttribute('src');
    expect(onStop).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    expect(container.querySelector('audio')).toHaveAttribute('src', next);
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
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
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
  stubMedia();
  const lookup = vi.fn(resolveClip);
  const onStop = vi.fn();
  const card = () => <Card reference="GEN.1.1" audio={{ onStop }} />;
  const { container, rerender } = renderCards(card(), lookup);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  });
  const original = container.querySelector('audio');
  lookup.mockReturnValue({
    data: { recordingId: 'b', selectionKey: 'only-b', url: url + '?b', start: 0, end: 4 },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
  expect(original).not.toHaveAttribute('src');
  expect(onStop).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
});

it('keeps a paused narrator when a cached catalog drops another recording', async () => {
  stubMedia();
  const lookup = vi.fn(resolveClip);
  const original = new AbortController();
  const latest = new AbortController();
  const card = () => <Card reference="GEN.1.1" />;
  function catalog(
    selectionKey: string,
    recordingId: string,
    recordingKey: string,
    withdrawal: AbortSignal,
  ) {
    lookup.mockReturnValue({
      data: {
        url,
        start: 0,
        end: 4,
        recordingId,
        recordingKey,
        selectionKey,
        withdrawal,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  }
  catalog('b,a,c', 'original', 'id:original', original.signal);
  const { container, rerender } = renderCards(card(), lookup);
  const play = async () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
  await play();
  const media = container.querySelector('audio');
  if (!media) throw new Error('Missing audio');
  media.currentTime = 2;
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  // Dropping a duplicate title makes the existing ID unambiguous.
  catalog('b,a', 'original', 'narrator-a', new AbortController().signal);
  rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
  expect(media).toHaveAttribute('src', url);
  catalog('b,a', 'rotated', 'narrator-a', latest.signal);
  rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
  expect(media).toHaveAttribute('src', url);
  await play();
  expect(media.currentTime).toBe(2);
  catalog('b,a', 'preferred', 'narrator-b', new AbortController().signal);
  rerender(<ReuseShadowBoundary>{card()}</ReuseShadowBoundary>);
  expect(media).toHaveAttribute('src', url);
  act(() => latest.abort());
  expect(media).not.toHaveAttribute('src');
});
