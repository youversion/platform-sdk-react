/** @vitest-environment jsdom */
import { expect, it, onTestFinished, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { BibleCard, type AudioBibleSelection, type BibleCardProps } from './bible-card';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { renderWithHookOverrides } from '@/test/hook-overrides';
import { deferred } from '@/test/highlights-test-utils';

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

function mockAudioApi() {
  const server = setupServer();
  server.listen({ onUnhandledRequest: 'error' });
  onTestFinished(() => server.close());
  return server;
}

it('plays the first host-selected recording that covers the whole passage across catalog pages', async () => {
  const candidates: string[] = [];
  const completeUrl = 'https://example.test/complete.mp3';
  const server = mockAudioApi();
  server.use(
    http.get(catalog, ({ request }) => {
      const page = new URL(request.url).searchParams.get('page_token');
      return HttpResponse.json({
        data: page ? [recording('partial')] : [recording('excluded'), recording('complete')],
        next_page_token: page ? null : 'second',
        total_size: 3,
      });
    }),
    http.get(`${catalog}/:id/books/GEN/chapters/1`, ({ params }) => {
      candidates.push(String(params.id));
      const partial = params.id === 'partial';
      return HttpResponse.json({
        id: '1',
        passage_id: 'GEN.1',
        duration_ms: 10000,
        playback_sources: [{ format: 'mp3', url: `https://example.test/${String(params.id)}.mp3` }],
        timings: [
          partial
            ? { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 2000 }
            : { passage_id: 'GEN.1.8-9', start_ms: 2000, end_ms: 5000 },
        ],
      });
    }),
  );
  const pick = vi.fn<AudioBibleSelection>((_, recordings) => [
    ...recordings.filter(({ id }) => id === 'partial'),
    ...recordings.filter(({ id }) => id === 'complete'),
  ]);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const { container } = renderCards(<Card reference="GEN.1.8-9" audioBibleSelection={pick} />);
  const playButton = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(playButton);
  });

  const audio = container.querySelector('audio');
  expect(play).toHaveBeenCalledTimes(1);
  expect(audio).toHaveAttribute('src', completeUrl);
  expect(audio?.currentTime).toBe(2);
  expect(pick).toHaveBeenCalledWith({ passageId: 'GEN.1.8-9', versionId: 111 }, [
    recording('excluded'),
    recording('complete'),
    recording('partial'),
  ]);
  expect(candidates).toEqual(['partial', 'complete']);
});

function Card(props: BibleCardProps) {
  return <BibleCard versionId={111} audio {...props} />;
}

function renderCards(children: React.ReactNode) {
  return renderWithHookOverrides(<ReuseShadowBoundary>{children}</ReuseShadowBoundary>, {
    useVersion: () => ({ version: null, loading: false, error: null, refetch: vi.fn() }),
    usePassage: (props) => ({
      passage: { id: props.usfm, content: '<p>Scripture</p>', reference: props.usfm },
      loading: false,
      error: null,
      refetch: vi.fn(),
    }),
  });
}

function mockCatalog(server: ReturnType<typeof mockAudioApi>) {
  server.use(http.get(catalog, () => HttpResponse.json({ data: [recording('a')], total_size: 1 })));
}

function chapter(timings: { passage_id: string; start_ms: number; end_ms: number }[]) {
  return HttpResponse.json({
    id: '1',
    passage_id: 'GEN.1',
    duration_ms: 12000,
    playback_sources: [{ format: 'mp3', url: 'https://example.test/chapter.mp3' }],
    timings,
  });
}

it('hides play for an empty host selection without requesting a chapter', async () => {
  const server = mockAudioApi();
  mockCatalog(server);
  const select = vi.fn<AudioBibleSelection>(() => []);
  renderCards(<Card reference="GEN.1.8" audioBibleSelection={select} />);
  await waitFor(() => expect(select).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
});

it('skips partial coverage and known out-of-range cues before choosing a recording', async () => {
  const candidates: string[] = [];
  const server = mockAudioApi();
  server.use(
    http.get(catalog, () =>
      HttpResponse.json({ data: [recording('a'), recording('b'), recording('c')], total_size: 3 }),
    ),
    http.get(`${catalog}/:id/books/GEN/chapters/1`, ({ params }) => {
      candidates.push(String(params.id));
      const verseEight = { passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 };
      if (params.id === 'a') return chapter([verseEight]);
      const verseNine = { passage_id: 'GEN.1.9', start_ms: 4000, end_ms: 5000 };
      if (params.id === 'b') {
        return chapter([
          verseEight,
          { passage_id: 'GEN.1.10', start_ms: 3000, end_ms: 4000 },
          verseNine,
        ]);
      }
      return chapter([
        verseEight,
        verseNine,
        { passage_id: 'GEN.1.8-10', start_ms: 1000, end_ms: 6000 },
        { passage_id: 'GEN.1.10', start_ms: 5000, end_ms: 6000 },
      ]);
    }),
  );
  renderCards(<Card reference="GEN.1.8-9" />);
  expect(await screen.findByRole('button', { name: 'Play' })).toBeEnabled();
  expect(candidates).toEqual(['a', 'b', 'c']);
});

it('only plays the current clip and releases the old card when ownership transfers', async () => {
  const server = mockAudioApi();
  mockCatalog(server);
  server.use(
    http.get(`${catalog}/a/books/GEN/chapters/1`, () =>
      chapter([
        { passage_id: 'GEN.1.1', start_ms: 1300, end_ms: 4500 },
        { passage_id: 'GEN.1.8', start_ms: 5000, end_ms: 6900 },
        { passage_id: 'GEN.1.9', start_ms: 6900, end_ms: 9200 },
      ]),
    ),
  );
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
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
  );
  const first = within(screen.getByTestId('first'));
  const second = within(screen.getByTestId('second'));
  const firstPlay = await first.findByRole('button', { name: 'Play' });
  const secondPlay = await second.findByRole('button', { name: 'Play' });
  const [firstAudio, secondAudio] = container.querySelectorAll('audio');
  if (!firstAudio || !secondAudio) throw new Error('Expected both media elements');
  await act(async () => {
    fireEvent.click(firstPlay);
  });
  expect(firstAudio.currentTime).toBe(0);
  expect(start).toHaveBeenCalledTimes(1);
  firstAudio.currentTime = 2;
  await act(async () => {
    fireEvent.click(first.getByRole('button', { name: 'Pause' }));
  });
  await act(async () => {
    fireEvent.click(first.getByRole('button', { name: 'Play' }));
  });
  expect(firstAudio.currentTime).toBe(2);
  expect(start).toHaveBeenCalledTimes(2);
  await act(async () => {
    fireEvent.click(secondPlay);
  });
  expect(firstAudio).not.toHaveAttribute('src');
  expect(stop).toHaveBeenCalledTimes(2);
  expect(secondAudio.currentTime).toBe(5);
  secondAudio.currentTime = 7.1;
  fireEvent.timeUpdate(secondAudio);
  expect(second.getByRole('progressbar')).toHaveAttribute('value', '50');
  secondAudio.currentTime = 9.2;
  fireEvent.timeUpdate(secondAudio);
  expect(secondAudio).not.toHaveAttribute('src');
  await act(async () => {
    fireEvent.click(second.getByRole('button', { name: 'Play' }));
  });
  unmount();
  expect(secondAudio).not.toHaveAttribute('src');
});

it('ignores a delayed response when the card changes passages', async () => {
  const server = mockAudioApi();
  mockCatalog(server);
  const oldRequest = deferred<void>();
  const oldResponse = deferred<void>();
  const newRequest = deferred<void>();
  server.use(
    http.get(`${catalog}/a/books/GEN/chapters/1`, async () => {
      oldRequest.resolve();
      await oldResponse.promise;
      return chapter([{ passage_id: 'GEN.1.8', start_ms: 1000, end_ms: 3000 }]);
    }),
    http.get(`${catalog}/a/books/GEN/chapters/2`, () => {
      newRequest.resolve();
      return chapter([{ passage_id: 'GEN.2.1', start_ms: 1000, end_ms: 3000 }]);
    }),
  );
  const view = renderCards(<Card reference="GEN.1.8" />);
  await oldRequest.promise;
  view.rerender(
    <ReuseShadowBoundary>
      <Card reference="GEN.2.8-9" />
    </ReuseShadowBoundary>,
  );
  await newRequest.promise;
  await act(async () => oldResponse.resolve());
  expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
});

it('falls back to the next recording after a media failure', async () => {
  const server = mockAudioApi();
  server.use(
    http.get(catalog, () =>
      HttpResponse.json({ data: [recording('a'), recording('b')], total_size: 2 }),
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
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new DOMException('Unavailable media', 'NotSupportedError'))
    .mockResolvedValue(undefined);
  const { container } = renderCards(<Card reference="GEN.1.8" />);
  const firstPlay = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(firstPlay);
  });
  const nextPlay = await screen.findByRole('button', { name: 'Play' });
  await act(async () => {
    fireEvent.click(nextPlay);
  });
  expect(play).toHaveBeenCalledTimes(2);
  expect(container.querySelector('audio')).toHaveAttribute('src', 'https://example.test/b.mp3');
});
