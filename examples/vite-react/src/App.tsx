import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { BibleReaderNavigation } from '@youversion/platform-react-ui';
import { DesktopDestinationNav, MobileDestinationNav } from '@/components/destination-nav';
import { BibleCardPage } from '@/pages/BibleCardPage';
import { BibleReaderPage } from '@/pages/BibleReaderPage';
import { ExamplesPage } from '@/pages/ExamplesPage';
import { ImagesPage } from '@/pages/ImagesPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { VideoCardsPage } from '@/pages/VideoCardsPage';
import { VideosPage } from '@/pages/VideosPage';
import { VotdPage } from '@/pages/VotdPage';
import { MorphFocus, morphFocusFor, nextMorph, noteMorphClick, type Morph } from '@/morph-focus';
import { applyReaderCommand, SAMPLE_BIBLE_VERSION_ID, type ReaderCommand } from '@/reader-command';
import {
  formatHash,
  readAppRoute,
  sameRoute,
  screenIdFor,
  withRouteHash,
  type AppRoute,
  type ContentView,
  type ScreenId,
} from '@/routes';

type VideoView = Exclude<ContentView, { kind: 'images' }>;

interface ContentState {
  readonly videoView: VideoView;
  readonly imagesVisited: boolean;
  readonly imageId: string | null;
}

const screens = [
  'bible',
  'content',
  'examples',
  'profile',
  'votd',
  'bible-card',
  'video-cards',
] as const satisfies readonly ScreenId[];

function App() {
  const [navigation] = useState(() => new BibleReaderNavigation());
  const [route, setRoute] = useState<AppRoute>(() => readAppRoute(window.location.href));
  const activeScreen = screenIdFor(route);
  const [visited, setVisited] = useState<ReadonlySet<ScreenId>>(() => new Set([activeScreen]));
  const [contentImageId, setContentImageId] = useState<string | null>(null);
  const [videoView, setVideoView] = useState<VideoView>({ kind: 'videos' });
  const [imagesVisited, setImagesVisited] = useState(false);
  const pendingRead = useRef<ReaderCommand | null>(null);
  const [morphFocus, setMorphFocus] = useState<Morph>({ name: null, origin: null });
  const previousScreen = useRef(activeScreen);
  const currentRoute = useRef(route);
  useEffect(() => {
    currentRoute.current = route;
  });

  if (!visited.has(activeScreen)) {
    const next = new Set(visited);
    next.add(activeScreen);
    setVisited(next);
  }
  if (route.destination === 'content') {
    const view = route.view;
    if (view.kind === 'images') {
      if (view.imageId !== contentImageId) setContentImageId(view.imageId);
      if (!imagesVisited) setImagesVisited(true);
    } else if (formatHash(route) !== formatHash({ destination: 'content', view: videoView })) {
      setVideoView(view);
    }
  }
  const content: ContentState = { videoView, imagesVisited, imageId: contentImageId };

  useEffect(() => {
    const sync = () => {
      const href = window.location.href;
      const next = readAppRoute(href);
      const canonical = withRouteHash(href, next);
      if (canonical !== href) window.history.replaceState(window.history.state, '', canonical);
      const current = currentRoute.current;
      if (sameRoute(current, next)) return;
      // Switching Videos and Images morphs the tab underline; opening or leaving a collection
      // morphs its artwork between the grid and the collection page.
      const morphs = morphsContent(current, next);
      // Name only the artwork that morphs before the old page is captured. This render resets
      // currentRoute, so the route is recorded after it.
      if (morphs)
        flushSync(() =>
          setMorphFocus((previous) => nextMorph(morphFocusFor(current, next), previous)),
        );
      // hashchange and popstate both fire for one navigation; the second must see this route.
      currentRoute.current = next;
      if (morphs) {
        document.startViewTransition(() => flushSync(() => setRoute(next)));
      } else {
        setRoute(next);
      }
    };
    sync();
    // Links run their click handlers before the hash changes, so the origin is known in sync.
    const noteClick = (event: MouseEvent) => noteMorphClick(event.target);
    document.addEventListener('click', noteClick, true);
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      document.removeEventListener('click', noteClick, true);
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  useEffect(() => {
    if (route.destination !== 'bible') {
      pendingRead.current = null;
      return;
    }
    const command = pendingRead.current;
    if (command === null) return;
    pendingRead.current = null;
    applyReaderCommand(navigation, command);
  }, [navigation, route]);

  useEffect(() => {
    if (previousScreen.current === activeScreen) return;
    previousScreen.current = activeScreen;
    const node = document.querySelector('[data-active-screen="true"]');
    if (node instanceof HTMLElement) node.focus();
  }, [activeScreen]);

  function openBible(command: ReaderCommand) {
    pendingRead.current = command;
    window.location.hash = formatHash({ destination: 'bible' });
  }

  function readImageInBible(passageId: string) {
    openBible({
      kind: 'show-passage',
      passageId,
      versionId: SAMPLE_BIBLE_VERSION_ID,
      showsFullChapter: true,
    });
  }

  return (
    // On narrow screens the tab bar floats over the content; --tab-bar-space is its height, so
    // screens can scroll their last item clear of it.
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground [--tab-bar-space:calc(4.625rem+max(0.75rem,env(safe-area-inset-bottom)))] md:flex-row md:[--tab-bar-space:0px]">
      <DesktopDestinationNav route={route} />
      <main className="relative min-h-0 min-w-0 flex-1">
        <MorphFocus value={morphFocus}>
          {screens.map((screen) =>
            visited.has(screen) ? (
              <KeptScreen key={screen} active={screen === activeScreen} scroll={screen !== 'bible'}>
                {screenBody(screen, route, navigation, content, openBible, readImageInBible)}
              </KeptScreen>
            ) : null,
          )}
        </MorphFocus>
      </main>
      <MobileDestinationNav route={route} />
    </div>
  );
}

function screenBody(
  screen: ScreenId,
  route: AppRoute,
  navigation: BibleReaderNavigation,
  content: ContentState,
  openBible: (command: ReaderCommand) => void,
  readImageInBible: (passageId: string) => void,
): ReactNode {
  switch (screen) {
    case 'bible':
      return <BibleReaderPage navigation={navigation} />;
    case 'content': {
      const showImages = route.destination === 'content' && route.view.kind === 'images';
      return (
        <>
          <div hidden={showImages} className="tab-panel">
            <VideosPage view={content.videoView} onReadInBible={readImageInBible} />
          </div>
          {content.imagesVisited ? (
            <div hidden={!showImages} className="tab-panel">
              <ImagesPage
                imageId={content.imageId}
                active={showImages}
                onReadInBible={readImageInBible}
              />
            </div>
          ) : null}
        </>
      );
    }
    case 'examples':
      return (
        <ExamplesPage
          showNavigation={route.destination === 'examples' && route.exampleId === 'navigation'}
          onReadInBible={openBible}
        />
      );
    case 'profile':
      return <ProfilePage />;
    case 'votd':
      return <VotdPage />;
    case 'video-cards':
      return <VideoCardsPage />;
    case 'bible-card':
      return <BibleCardPage />;
    default: {
      const unreachable: never = screen;
      return unreachable;
    }
  }
}

function KeptScreen({
  active,
  scroll,
  children,
}: {
  active: boolean;
  scroll: boolean;
  children: ReactNode;
}) {
  const screen = useRef<HTMLDivElement | null>(null);
  // Screens stay mounted while hidden, so stop any video or audio playing on one when it is left.
  useEffect(() => {
    if (active) return;
    for (const media of screen.current?.querySelectorAll('video, audio') ?? []) {
      if (media instanceof HTMLMediaElement) media.pause();
    }
  }, [active]);
  return (
    <div
      ref={screen}
      data-active-screen={active ? 'true' : undefined}
      hidden={active ? undefined : true}
      inert={active ? undefined : true}
      tabIndex={active ? -1 : undefined}
      className={
        scroll
          ? 'absolute inset-0 overflow-auto pb-(--tab-bar-space) outline-none'
          : 'absolute inset-x-0 top-0 bottom-(--tab-bar-space) overflow-hidden outline-none'
      }
    >
      {children}
    </div>
  );
}

function morphsContent(from: AppRoute, to: AppRoute): boolean {
  if (from.destination !== 'content' || to.destination !== 'content') return false;
  const kinds = new Set([from.view.kind, to.view.kind]);
  const tabSwitch = (from.view.kind === 'images') !== (to.view.kind === 'images');
  // Moving between the Videos grid, a collection, and a video morphs their shared artwork.
  const videoFlow = !kinds.has('images') && formatHash(from) !== formatHash(to);
  return (
    (tabSwitch || videoFlow) &&
    'startViewTransition' in document &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export default App;
