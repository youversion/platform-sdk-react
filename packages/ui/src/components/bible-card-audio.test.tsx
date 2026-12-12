/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { BibleCard, type BibleCardProps } from './bible-card';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { renderWithHookOverrides } from '@/test/hook-overrides';
import type { HookOverrides } from '@youversion/platform-react-hooks';

const catalog = 'https://api.youversion.com/v1/audio-bibles';

const recording = (id: string) => ({
  id,
  title: id,
  dramatized: false,
  has_timings: true,
  copyright: null,
  organization_id: null,
  bible_ids: [111],
  language_tag: 'en',
});

function serveRecordings(ids: string[]) {
  const server = setupServer(
    http.get(catalog, () =>
      HttpResponse.json({ data: ids.map(recording), total_size: ids.length }),
    ),
    http.get(`${catalog}/:id/books/GEN/chapters/1`, ({ params }) =>
      HttpResponse.json({
        id: '1',
        passage_id: 'GEN.1',
        duration_ms: 12000,
        playback_sources: [{ format: 'mp3', url: `https://example.test/${String(params.id)}.mp3` }],
        timings: [{ passage_id: 'GEN.1.8', start_ms: 2000, end_ms: 4000 }],
      }),
    ),
  );
  server.listen({ onUnhandledRequest: 'error' });
  onTestFinished(() => server.close());
}

function stubMedia() {
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  return vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
}

function Card(props: BibleCardProps) {
  return <BibleCard versionId={111} audio {...props} />;
}

function renderCards(
  children: React.ReactNode,
  useAudioBibleClip?: HookOverrides['useAudioBibleClip'],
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
  const lookup = vi.fn(resolveClip);
  const { rerender } = renderCards(<Card reference="GEN.1.1" audio={false} />, lookup);
  expect(lookup).not.toHaveBeenCalled();
  lookup.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
  rerender(
    <ReuseShadowBoundary>
      <Card reference="GEN.1.1" />
    </ReuseShadowBoundary>,
  );
  expect(lookup).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ enabled: true, supportsHls: true }),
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
  unmount();
  expect(secondAudio).not.toHaveAttribute('src');
});

it('reconsiders excluded recordings when the network returns and none remain', async () => {
  serveRecordings(['a']);
  stubMedia().mockRejectedValueOnce(new DOMException('Unavailable media', 'NotSupportedError'));
  renderCards(<Card reference="GEN.1.8" />);
  const play = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(play);
  });
  expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();

  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(await screen.findByRole('button', { name: 'Play' })).toBeInTheDocument();
});

// Exercise the media error → hook selection boundary with the real catalog.
it.each([
  { failure: 'unsupported media', retries: 0 },
  { failure: 'repeated network errors', retries: 1 },
])('falls back to the next recording after $failure', async ({ retries }) => {
  serveRecordings(['a', 'b']);
  const attemptedSources: string[] = [];
  const play = stubMedia().mockImplementation(function (this: HTMLMediaElement) {
    attemptedSources.push(this.src);
    return Promise.resolve();
  });
  const firstSource = 'https://example.test/a.mp3';
  const nextSource = 'https://example.test/b.mp3';
  if (!retries) {
    play.mockImplementationOnce(function (this: HTMLMediaElement) {
      attemptedSources.push(this.src);
      return Promise.reject(new DOMException('Unavailable media', 'NotSupportedError'));
    });
  }
  const { container } = renderCards(<Card reference="GEN.1.8" />);
  const firstPlay = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(firstPlay);
  });
  if (retries) {
    const media = container.querySelector('audio');
    if (!media) throw new Error('Expected the first recording');
    const networkError = { code: 2, MEDIA_ERR_NETWORK: 2 };
    Object.defineProperty(media, 'error', { configurable: true, value: networkError });
    fireEvent.error(media);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    });
    fireEvent.error(media);
  }
  const nextPlay = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(nextPlay);
  });
  expect(attemptedSources).toEqual(
    retries ? [firstSource, firstSource, nextSource] : [firstSource, nextSource],
  );
  expect(container.querySelector('audio')).toHaveAttribute('src', nextSource);
});
