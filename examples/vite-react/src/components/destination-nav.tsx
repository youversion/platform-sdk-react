import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Moon, Sun } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTheme } from '@/components/use-theme';
import { ExamplesTabIcon } from '@/components/examples-tab-icon';
import { destinations, formatHash, rootRoute, type AppRoute, type Destination } from '@/routes';

/** Wide-screen navigation rail from the Figma "Sample App / Side Nav" component (5537:6325). */
export function DesktopDestinationNav({ route }: { route: AppRoute }) {
  const nav = useRef<HTMLElement | null>(null);
  // Center of the active tab; null until measured so the indicator doesn't slide in from the top.
  const [indicatorY, setIndicatorY] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const active = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
      if (active) setIndicatorY(active.offsetTop + active.offsetHeight / 2);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [route.destination]);

  return (
    <nav
      ref={nav}
      aria-label="Primary"
      className="relative hidden w-20 shrink-0 flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground md:flex"
    >
      {indicatorY === null ? null : (
        <span
          aria-hidden="true"
          style={{ transform: `translateY(${indicatorY - 16}px)` }}
          className="rail-indicator pointer-events-none absolute end-0 top-0 h-8 w-1 rounded-full bg-[#f23b22]"
        />
      )}
      {destinations.map(({ id, label }) => {
        const active = route.destination === id;
        return (
          <a
            key={id}
            href={formatHash(rootRoute(id))}
            aria-current={active ? 'page' : undefined}
            className="relative mx-1 flex shrink-0 flex-col items-center gap-0.5 rounded-lg py-4 text-[11px]/tight font-medium hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-sidebar-ring [&_svg]:size-6"
          >
            {destinationIcon(id, active)}
            {label}
          </a>
        );
      })}
      <AppearanceRailItem />
    </nav>
  );
}

/** Theme menu styled as a rail tab, pinned to the bottom of the rail. */
function AppearanceRailItem() {
  const { setTheme } = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="mx-1 mt-auto mb-2 flex shrink-0 flex-col items-center gap-0.5 rounded-lg py-4 text-[11px]/tight font-medium hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-sidebar-ring"
        >
          <span className="relative size-6" aria-hidden="true">
            <Sun className="absolute size-6 scale-100 transition-transform dark:scale-0" />
            <Moon className="absolute size-6 scale-0 transition-transform dark:scale-100" />
          </span>
          Appearance
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end">
        <DropdownMenuItem onClick={() => setTheme('light')}>Light</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('dark')}>Dark</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme('system')}>System</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Narrow-screen tab bar from the Figma "Sample App / Tab Bar" (5458:10819): a frosted pill of
 * four tabs, with a gray selection that slides to the active one. It floats over the content,
 * which scrolls underneath it.
 */
export function MobileDestinationNav({ route }: { route: AppRoute }) {
  const activeIndex = destinations.findIndex(({ id }) => id === route.destination);
  return (
    <footer className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-8 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
      <nav
        aria-label="Primary"
        className="pointer-events-auto relative flex w-full max-w-[24rem] rounded-full bg-[rgba(247,247,247,0.8)] p-1 shadow-[0_8px_40px_rgba(0,0,0,0.08)] backdrop-blur-xl dark:bg-[rgba(38,38,38,0.8)]"
      >
        <span
          aria-hidden="true"
          style={selectionStyle(activeIndex)}
          className="tab-bar-selection pointer-events-none absolute inset-y-1 start-1 w-[calc((100%-0.5rem)/4)] rounded-full bg-[rgba(60,60,60,0.1)] dark:bg-white/15"
        />
        {destinations.map(({ id, label }) => {
          const active = route.destination === id;
          return (
            <a
              key={id}
              href={formatHash(rootRoute(id))}
              aria-current={active ? 'page' : undefined}
              className="relative flex h-[3.375rem] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full pt-px text-[10px]/3 font-medium tracking-[0.01em] text-foreground focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-6"
            >
              {destinationIcon(id, active)}
              <span className="max-w-full truncate">{label}</span>
            </a>
          );
        })}
      </nav>
    </footer>
  );
}

function selectionStyle(index: number): CSSProperties & Record<'--segment', number> {
  return { '--segment': Math.max(0, index) };
}

function destinationIcon(id: Destination, active: boolean) {
  switch (id) {
    case 'bible':
      return <BibleTabIcon active={active} />;
    case 'content':
      return <ContentTabIcon active={active} />;
    case 'examples':
      return <ExamplesTabIcon active={active} />;
    case 'profile':
      return <ProfileTabIcon active={active} />;
  }
}

function ProfileTabIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-5" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d={
          active
            ? 'M12 1.25C17.9371 1.25 22.75 6.06294 22.75 12C22.75 17.9371 17.9371 22.75 12 22.75C6.06294 22.75 1.25 17.9371 1.25 12C1.25 6.06294 6.06294 1.25 12 1.25ZM12.001 5C9.79184 5 8.00098 6.90279 8.00098 9.25C8.00098 10.8168 8.79868 12.1849 9.98633 12.9219C10.1448 13.0203 10.2508 13.1894 10.251 13.376V13.582C10.2509 13.8063 10.1004 14.0029 9.88477 14.0645C8.40385 14.4851 7.24455 14.8699 6.49121 15.1348C5.86789 15.354 5.41487 15.8863 5.27148 16.5312L5.23047 16.7129C6.72129 18.8503 9.19642 20.25 12 20.25C14.8039 20.25 17.2788 18.8497 18.7695 16.7119L18.7295 16.5312C18.5862 15.8864 18.1328 15.3541 17.5098 15.1348C16.7567 14.8699 15.5977 14.4851 14.1172 14.0645C13.9012 14.0031 13.751 13.8066 13.751 13.582V13.375C13.7511 13.1884 13.8561 13.0194 14.0146 12.9209C15.2018 12.1839 16.001 10.8163 16.001 9.25C16.001 6.90318 14.2096 5.00063 12.001 5Z'
            : 'M12 1.25C17.9371 1.25 22.75 6.06294 22.75 12C22.75 17.9371 17.9371 22.75 12 22.75C6.06294 22.75 1.25 17.9371 1.25 12C1.25 6.06294 6.06294 1.25 12 1.25ZM12 3.25C7.16751 3.25 3.25 7.16751 3.25 12C3.25 16.8325 7.16751 20.75 12 20.75C16.8325 20.75 20.75 16.8325 20.75 12C20.75 7.16751 16.8325 3.25 12 3.25ZM12 5C14.2089 5.00028 16 6.90296 16 9.25C16 10.8165 15.202 12.1849 14.0146 12.9219C13.856 13.0203 13.7502 13.1893 13.75 13.376V13.5811C13.75 13.8056 13.9002 14.0021 14.1162 14.0635C15.4245 14.4352 16.4815 14.7795 17.2295 15.0371C17.634 15.1765 17.9619 15.4449 18.1836 15.7852C16.9089 17.8629 14.6171 19.2497 12.001 19.25C9.38431 19.25 7.09121 17.8633 5.81641 15.7852C6.03844 15.4448 6.3668 15.1765 6.77148 15.0371C7.51933 14.7795 8.57612 14.436 9.88379 14.0645C10.0995 14.0029 10.25 13.8064 10.25 13.582V13.375C10.2499 13.1885 10.1438 13.0194 9.98535 12.9209C8.7982 12.1839 8 10.8163 8 9.25C8 6.90292 9.79103 5.00021 12 5Z'
        }
      />
    </svg>
  );
}

function BibleTabIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-5" aria-hidden="true">
      <path
        d={
          active
            ? 'M12 2.00001C13.8289 2.00001 15.4018 1.99559 16.6553 2.16407C17.9663 2.34034 19.2229 2.73851 20.2422 3.75782C21.2615 4.77714 21.6597 6.03371 21.8359 7.34474C22.0044 8.59818 22 10.1711 22 12C22 13.8289 22.0044 15.4018 21.8359 16.6553C21.6597 17.9663 21.2615 19.2229 20.2422 20.2422C19.2229 21.2615 17.9663 21.6597 16.6553 21.8359C15.4018 22.0044 13.8289 22 12 22C10.1711 22 8.59818 22.0044 7.34474 21.8359C6.03371 21.6597 4.77714 21.2615 3.75782 20.2422C2.73851 19.2229 2.34034 17.9663 2.16407 16.6553C1.99559 15.4018 2.00001 13.8289 2.00001 12C2.00001 10.1711 1.99559 8.59818 2.16407 7.34474C2.34034 6.03371 2.7385 4.77715 3.75782 3.75782C4.77715 2.7385 6.03371 2.34034 7.34474 2.16407C8.59818 1.99559 10.1711 2.00001 12 2.00001ZM19.4932 13.8008C19.0974 15.1147 17.9474 15.9999 15.9229 16H6.93068C6.12909 16 5.30823 16.3338 5.20314 17.2188C5.11001 18.0049 5.61224 18.6486 6.05763 18.8828C6.89038 19.3207 8.16628 19.5 10.2432 19.5H13.2402C14.5425 19.5 16.1289 19.4727 17.0391 19.2266C17.9492 18.9805 18.707 18.5273 19.0977 17.4688C19.3959 16.6607 19.4932 15.1989 19.4932 13.8008Z'
            : 'M12 2.00001C13.8289 2.00001 15.4018 1.99559 16.6553 2.16407C17.9663 2.34034 19.2229 2.73852 20.2422 3.75782C21.2615 4.77714 21.6597 6.03371 21.8359 7.34474C22.0044 8.59818 22 10.1711 22 12C22 13.8289 22.0044 15.4018 21.8359 16.6553C21.6597 17.9663 21.2615 19.2229 20.2422 20.2422C19.2229 21.2615 17.9663 21.6597 16.6553 21.8359C15.4018 22.0044 13.8289 22 12 22C10.1711 22 8.59818 22.0044 7.34474 21.8359C6.03371 21.6597 4.77714 21.2615 3.75782 20.2422C2.73852 19.2229 2.34034 17.9663 2.16407 16.6553C1.99559 15.4018 2.00001 13.8289 2.00001 12C2.00001 10.1711 1.99559 8.59818 2.16407 7.34474C2.34034 6.03371 2.7385 4.77714 3.75782 3.75782C4.77714 2.7385 6.03371 2.34034 7.34474 2.16407C8.59818 1.99559 10.1711 2.00001 12 2.00001ZM12 4.00001C8.22879 4.00001 6.34346 4.00032 5.17189 5.17189L5.06544 5.28321C4.00001 6.46249 4.00001 8.3463 4.00001 12C4.00001 15.7712 4.00034 17.6566 5.17189 18.8281C6.34346 19.9997 8.22879 20 12 20C15.7712 20 17.6566 19.9997 18.8281 18.8281C19.9997 17.6566 20 15.7712 20 12C20 8.3463 20 6.46249 18.9346 5.28321L18.8281 5.17189C17.6566 4.00034 15.7712 4.00001 12 4.00001ZM18.4922 14.4414C18.434 15.8521 18.4211 17.2447 17.6846 17.8486C16.9965 18.4124 15.5699 18.5 13.709 18.5C13.709 18.5 12.1266 18.5 10.0479 18.5C8.49358 18.5 7.08632 18.4005 6.42384 17.9268C5.4547 17.2335 5.54307 15.7363 6.93068 15.7363H14.9893C16.0868 15.7364 17.7182 15.7854 18.4922 14.4414Z'
        }
      />
    </svg>
  );
}

function ContentTabIcon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-5" aria-hidden="true">
      <path
        d={
          active
            ? 'M16 3.75C16.8862 3.75 17.7521 3.74555 18.461 3.84082C19.2274 3.94386 20.1017 4.1955 20.8282 4.92188C21.5546 5.64828 21.8062 6.52268 21.9092 7.28906C22.0045 7.99789 22 8.86381 22 9.75V14.25C22 15.1362 22.0045 16.0021 21.9092 16.7109C21.8062 17.4773 21.5546 18.3517 20.8282 19.0781C20.1017 19.8046 19.2274 20.0561 18.461 20.1592C17.7521 20.2545 16.8862 20.25 16 20.25H8.00003C7.11384 20.25 6.24793 20.2545 5.5391 20.1592C4.77271 20.0561 3.89832 19.8045 3.17191 19.0781C2.44553 18.3517 2.19389 17.4773 2.09085 16.7109C1.99558 16.0021 2.00003 15.1362 2.00003 14.25V9.75C2.00003 8.86381 1.99557 7.99789 2.09085 7.28906C2.1939 6.52267 2.4455 5.64829 3.17191 4.92188C3.89832 4.19547 4.7727 3.94387 5.5391 3.84082C6.24793 3.74554 7.11384 3.75 8.00003 3.75H16ZM11.6368 9.62891C10.6369 9.05166 10.1367 8.76301 9.76175 8.97949C9.38715 9.19617 9.38675 9.77351 9.38675 10.9277V13.0723C9.38675 14.2265 9.38716 14.8038 9.76175 15.0205C10.1367 15.237 10.6369 14.9484 11.6368 14.3711L13.4942 13.2988C14.4941 12.7215 14.9942 12.433 14.9942 12C14.9942 11.567 14.4941 11.2785 13.4942 10.7012L11.6368 9.62891Z'
            : 'M16 3.75003C16.8862 3.75003 17.7521 3.74557 18.461 3.84085C19.2274 3.94389 20.1017 4.1955 20.8282 4.92191C21.5546 5.64833 21.8062 6.5227 21.9092 7.2891C22.0045 7.99793 22 8.86383 22 9.75003V14.25C22 15.1362 22.0045 16.0021 21.9092 16.711C21.8062 17.4774 21.5546 18.3517 20.8282 19.0782C20.1017 19.8046 19.2274 20.0562 18.461 20.1592C17.7521 20.2545 16.8862 20.25 16 20.25H8.00003C7.11383 20.25 6.24793 20.2545 5.5391 20.1592C4.7727 20.0562 3.89833 19.8046 3.17191 19.0782C2.4455 18.3517 2.19389 17.4774 2.09085 16.711C1.99557 16.0021 2.00003 15.1362 2.00003 14.25V9.75003C2.00003 8.86383 1.99557 7.99793 2.09085 7.2891C2.1939 6.5227 2.44549 5.64833 3.17191 4.92191C3.89833 4.19549 4.7727 3.9439 5.5391 3.84085C6.24793 3.74557 7.11383 3.75003 8.00003 3.75003H16ZM8.00003 5.75003C6.11444 5.75003 5.17175 5.75019 4.58597 6.33597C4.00019 6.92175 4.00003 7.86444 4.00003 9.75003V14.25C4.00003 16.1356 4.00022 17.0783 4.58597 17.6641C5.17175 18.2499 6.11444 18.25 8.00003 18.25H16C17.8857 18.25 18.8283 18.2499 19.4141 17.6641C19.9999 17.0783 20 16.1356 20 14.25V9.75003C20 7.86444 19.9999 6.92175 19.4141 6.33597C18.9748 5.89672 18.3349 5.7863 17.2471 5.75882L16 5.75003H8.00003ZM9.81058 9.06351C10.1856 8.84701 10.6857 9.13563 11.6856 9.71292L13.3975 10.7012C14.3972 11.2784 14.8975 11.5671 14.8975 12C14.8975 12.433 14.3972 12.7217 13.3975 13.2989L11.6856 14.2871C10.6857 14.8644 10.1856 15.1531 9.81058 14.9366C9.43576 14.72 9.43558 14.1427 9.43558 12.9883V11.0118C9.43558 9.85738 9.43574 9.28005 9.81058 9.06351Z'
        }
      />
    </svg>
  );
}
