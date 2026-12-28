/**
 * @vitest-environment jsdom
 */
import i18n from '@/i18n';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState, type ReactElement } from 'react';
import userEvent from '@testing-library/user-event';

// ResizeObserver is used by VersionAbbreviationIcon and @floating-ui/dom (Radix Popover)
import { installResizeObserverStub } from '@/test/dom-stubs';

installResizeObserverStub();

import {
  BibleLanguagePickerContent,
  BibleVersionPicker,
  BibleVersionPickerLanguageTrigger,
  RECENT_VERSIONS_KEY,
} from './bible-version-picker';
import type { HookOverrides } from '@youversion/platform-react-hooks';
import {
  YouVersionPlatformConfiguration,
  type BibleVersion,
  type GetLanguagesOptions,
  type Language,
  type Organization,
} from '@youversion/platform-core';
import { HookOverrideProvider } from '@/test/hook-overrides';
import { InterfaceDirectionProvider } from '@/lib/direction';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';

const mockVersions: BibleVersion[] = [
  {
    id: 111,
    title: 'New International Version',
    abbreviation: 'NIV',
    localized_title: 'New International Version',
    localized_abbreviation: 'NIV',
    language_tag: 'en',
    books: ['GEN', 'EXO'],
    youversion_deep_link: 'https://bible.com/versions/111',
    organization_id: '05a9aa40-37b6-4e34-b9f1-a443fa4b1fff',
  },
  {
    id: 206,
    title: 'New Living Translation',
    abbreviation: 'NLT',
    localized_title: 'New Living Translation',
    localized_abbreviation: 'NLT',
    language_tag: 'en',
    books: ['GEN', 'EXO'],
    youversion_deep_link: 'https://bible.com/versions/206',
  },
];

const mockOrganization: Organization = {
  id: '05a9aa40-37b6-4e34-b9f1-a443fa4b1fff',
  name: 'Biblica',
};

const mockLanguages: Language[] = [
  {
    id: 'en',
    language: 'English',
    display_names: { en: 'English' },
    speaking_population: 1500000000,
  },
  {
    id: 'es',
    language: 'Spanish',
    display_names: { en: 'Spanish', es: 'Español' },
    speaking_population: 500000000,
  },
  {
    id: 'ko',
    language: 'Korean',
    display_names: { en: 'Korean', ko: '한국어' },
    speaking_population: 80000000,
  },
];

type OverrideSetup = {
  versionsLoading?: boolean;
  languagesLoading?: boolean;
  versionsLanguageInfoLoading?: boolean;
  filteredVersions?: BibleVersion[];
  allVersions?: BibleVersion[];
  languages?: Language[];
};

function defaultOverrides({
  versionsLoading = false,
  languagesLoading = false,
  versionsLanguageInfoLoading = false,
  filteredVersions = mockVersions,
  allVersions,
  languages = mockLanguages,
}: OverrideSetup = {}): HookOverrides {
  return {
    useVersions: (languageId) => {
      if (languageId === '*') {
        return {
          versions: versionsLanguageInfoLoading
            ? null
            : {
                data:
                  allVersions ??
                  languages.map((language, index) => ({
                    ...mockVersions[0]!,
                    id: language.id === 'en' ? 111 : language.id === 'es' ? 222 : 333 + index,
                    language_tag: language.id,
                    localized_abbreviation: language.id,
                    abbreviation: language.id,
                    title: language.language,
                    localized_title: language.language,
                    youversion_deep_link: `https://bible.com/versions/${index}`,
                  })),
                next_page_token: null,
              },
          loading: versionsLanguageInfoLoading,
          error: null,
          refetch: () => undefined,
        };
      }

      return {
        versions: versionsLoading ? null : { data: mockVersions, next_page_token: null },
        loading: versionsLoading,
        error: null,
        refetch: () => undefined,
      };
    },
    useVersion: () => ({
      version: mockVersions[0]!,
      loading: false,
      error: null,
      refetch: () => undefined,
    }),
    useLanguages: (params?: GetLanguagesOptions) => ({
      languages: languagesLoading
        ? null
        : {
            data: params && 'country' in params ? languages.slice(0, 1) : languages,
            next_page_token: null,
          },
      loading: languagesLoading,
      error: null,
      refetch: () => undefined,
    }),
    useLanguage: () => ({
      language: languages[0] ?? mockLanguages[0]!,
      loading: false,
      error: null,
      refetch: () => undefined,
    }),
    useFilteredVersions: () => filteredVersions,
    useOrganizations: () => ({
      organizations: new Map([[mockOrganization.id, mockOrganization]]),
    }),
  };
}

function renderWithOverrides(ui: ReactElement, setup?: OverrideSetup) {
  return render(ui, {
    wrapper: ({ children }) => (
      <HookOverrideProvider overrides={defaultOverrides(setup)}>
        <ReuseShadowBoundary>{children}</ReuseShadowBoundary>
      </HookOverrideProvider>
    ),
  });
}

function renderPicker(setup?: OverrideSetup) {
  return renderWithOverrides(
    <BibleVersionPicker.Root versionId={111} onVersionChange={vi.fn()}>
      <BibleVersionPicker.Trigger>
        <button type="button">Open</button>
      </BibleVersionPicker.Trigger>
      <BibleVersionPicker.Content />
    </BibleVersionPicker.Root>,
    setup,
  );
}

async function openPicker() {
  const trigger = screen.getByRole('button', { name: /open/i });
  await userEvent.click(trigger);
}

async function openLanguagePanel() {
  await openPicker();
  await userEvent.click(screen.getByRole('button', { name: /^language /i }));
}

async function openLanguageSearch() {
  await openLanguagePanel();
  await userEvent.click(screen.getByRole('button', { name: /search languages/i }));
}

function getLanguageSearchInput() {
  return screen.getByRole('textbox', { name: /search languages/i });
}

function getVersionSearchInput() {
  return screen.getByRole('textbox', { name: i18n.t('searchVersions') });
}

/** Ready-to-run setup for new/edited picker workflows (see docs/testing.md). */
function resetPickerTestEnvironment() {
  vi.resetAllMocks();
  YouVersionPlatformConfiguration.permittedVersionIds = undefined;
  YouVersionPlatformConfiguration.excludedVersionIds = undefined;
  YouVersionPlatformConfiguration.permittedLanguageTags = undefined;
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
    },
    writable: true,
  });
}

describe('BibleVersionPicker', () => {
  it('preserves the first-render default language when a parent mount effect changes it', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();
    const onVersionPickerPress = vi.fn();

    function PickerWithChangingDefault(): ReactElement {
      const [defaultLanguageId, setDefaultLanguageId] = useState('es');
      useEffect(() => setDefaultLanguageId('ko'), []);

      return (
        <BibleVersionPicker.Root
          versionId={111}
          defaultLanguageId={defaultLanguageId}
          onVersionPickerPress={onVersionPickerPress}
        >
          <BibleVersionPicker.Trigger />
        </BibleVersionPicker.Root>
      );
    }

    const { container } = render(
      <HookOverrideProvider overrides={defaultOverrides()}>
        <PickerWithChangingDefault />
      </HookOverrideProvider>,
    );
    const trigger = await waitFor(() => {
      const button = container
        .querySelector<HTMLElement>('[data-yv-shadow-host]')
        ?.shadowRoot?.querySelector<HTMLButtonElement>('button');
      if (!button) throw new Error('version picker trigger not mounted');
      return button;
    });

    await user.click(trigger);

    expect(onVersionPickerPress).toHaveBeenCalledWith({ versionId: 111, languageId: 'es' });
  });

  // Untouched cases keep suite-wide resets; new/edited workflows below use explicit setup only.
  describe('legacy', () => {
    beforeEach(() => {
      resetPickerTestEnvironment();
    });

    describe('loading state', () => {
      it('shows the version-list spinner even with recent versions while versions load', async () => {
        vi.spyOn(window.localStorage, 'getItem').mockImplementation((key) =>
          key === RECENT_VERSIONS_KEY
            ? JSON.stringify([
                { id: 1588, title: 'Amplified Bible', localized_abbreviation: 'AMP' },
              ])
            : null,
        );
        renderPicker({ versionsLoading: true, filteredVersions: [] });
        await openPicker();

        await waitFor(() => {
          const recentList = screen.getByTestId('recent-version-list');
          expect(within(recentList).getByText('Amplified Bible')).toBeInTheDocument();
          expect(recentList.parentElement?.querySelector('svg.yv\\:animate-spin')).not.toBeNull();
        });

        expect(screen.queryByText('No versions found')).toBeNull();
      });
    });

    describe('empty state', () => {
      it('should show "No versions found" when not loading and results are empty', async () => {
        renderPicker({ versionsLoading: false, filteredVersions: [] });
        await openPicker();

        await waitFor(() => {
          expect(screen.getByText('No versions found')).toBeInTheDocument();
        });

        const dialog = screen.getByRole('dialog');
        const spinners = dialog.querySelectorAll('svg.yv\\:animate-spin');
        expect(spinners).toHaveLength(0);
      });
    });

    describe('abbreviation tile', () => {
      it('splits a trailing-digit abbreviation onto a second line', async () => {
        renderPicker({
          versionsLoading: false,
          filteredVersions: [
            {
              ...mockVersions[0]!,
              id: 1995,
              title: 'New American Standard Bible',
              localized_abbreviation: 'NASB1995',
              abbreviation: 'NASB1995',
            },
          ],
        });
        await openPicker();

        const row = await screen.findByRole('listitem', { name: /new american standard bible/i });
        const media = row.querySelector('[data-slot="item-media"]');
        expect(media).not.toBeNull();
        // prefix + digits render as separate lines, not the raw concatenation
        const lines = Array.from(media!.querySelectorAll('div > div')).map((n) => n.textContent);
        expect(lines).toContain('NASB');
        expect(lines).toContain('1995');
      });

      it('renders the publisher name above the version title when available', async () => {
        renderPicker({ versionsLoading: false, filteredVersions: mockVersions });
        await openPicker();

        const row = await screen.findByRole('listitem', { name: /new international version/i });
        const description = row.querySelector('[data-slot="item-description"]');
        expect(description).not.toBeNull();
        expect(description!.textContent).toBe('Biblica');
      });

      it('omits the publisher name when the version has no organization', async () => {
        renderPicker({ versionsLoading: false, filteredVersions: mockVersions });
        await openPicker();

        const row = await screen.findByRole('listitem', { name: /new living translation/i });
        const description = row.querySelector('[data-slot="item-description"]');
        expect(description).toBeNull();
      });

      it('hides excluded recent versions without rewriting localStorage', async () => {
        const stored = [
          {
            id: 111,
            title: 'New International Version',
            localized_abbreviation: 'NIV',
            abbreviation: 'NIV',
          },
          {
            id: 206,
            title: 'New Living Translation',
            localized_abbreviation: 'NLT',
            abbreviation: 'NLT',
          },
        ];
        const setItem = vi.fn();
        vi.spyOn(window.localStorage, 'getItem').mockImplementation((key) =>
          key === RECENT_VERSIONS_KEY ? JSON.stringify(stored) : null,
        );
        vi.spyOn(window.localStorage, 'setItem').mockImplementation(setItem);

        YouVersionPlatformConfiguration.excludedVersionIds = [111];
        renderPicker({ versionsLoading: false, filteredVersions: mockVersions });
        await openPicker();

        const recentList = await screen.findByTestId('recent-version-list');
        expect(recentList.textContent).toContain('NLT');
        expect(recentList.textContent).not.toContain('NIV');
        expect(setItem).not.toHaveBeenCalled();
      });
    });

    describe('recent versions storage', () => {
      it('falls back to [] when localStorage contains [null]', async () => {
        vi.spyOn(window.localStorage, 'getItem').mockImplementation((key) =>
          key === RECENT_VERSIONS_KEY ? '[null]' : null,
        );

        expect(() => renderPicker()).not.toThrow();
        await openPicker();

        expect(screen.queryByTestId('recent-version-list')).not.toBeInTheDocument();
      });

      it('falls back to en when navigator exists but languages is missing', async () => {
        const user = userEvent.setup();
        const languagesDescriptor = Object.getOwnPropertyDescriptor(
          globalThis.navigator,
          'languages',
        );
        Object.defineProperty(globalThis.navigator, 'languages', {
          value: undefined,
          configurable: true,
        });

        try {
          const onVersionPickerPress = vi.fn();
          renderWithOverrides(
            <BibleVersionPicker.Root versionId={111} onVersionPickerPress={onVersionPickerPress}>
              <BibleVersionPicker.Trigger />
            </BibleVersionPicker.Root>,
          );

          await user.click(screen.getByRole('button'));

          expect(onVersionPickerPress).toHaveBeenCalledWith({
            versionId: 111,
            languageId: 'en',
          });
        } finally {
          if (languagesDescriptor) {
            Object.defineProperty(globalThis.navigator, 'languages', languagesDescriptor);
          }
        }
      });
    });

    describe('onVersionPickerPress override', () => {
      it('calls onVersionPickerPress with { versionId, languageId } when Trigger is clicked', async () => {
        const user = userEvent.setup();
        const onVersionPickerPress = vi.fn();

        renderWithOverrides(
          <BibleVersionPicker.Root versionId={111} onVersionPickerPress={onVersionPickerPress}>
            <BibleVersionPicker.Trigger />
          </BibleVersionPicker.Root>,
        );

        await user.click(screen.getByRole('button'));

        expect(onVersionPickerPress).toHaveBeenCalledTimes(1);
        expect(onVersionPickerPress).toHaveBeenCalledWith({
          versionId: 111,
          languageId: 'en',
        });
      });

      it('does NOT render popover content when onVersionPickerPress is provided', () => {
        renderWithOverrides(
          <BibleVersionPicker.Root versionId={111} onVersionPickerPress={vi.fn()}>
            <BibleVersionPicker.Trigger />
          </BibleVersionPicker.Root>,
        );

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.queryByPlaceholderText('Search')).not.toBeInTheDocument();
      });

      it('uses controlled languageId in onVersionPickerPress payload', async () => {
        const user = userEvent.setup();
        const onVersionPickerPress = vi.fn();

        renderWithOverrides(
          <BibleVersionPicker.Root
            versionId={111}
            languageId="es"
            onVersionPickerPress={onVersionPickerPress}
          >
            <BibleVersionPicker.Trigger />
          </BibleVersionPicker.Root>,
        );

        await user.click(screen.getByRole('button'));

        expect(onVersionPickerPress).toHaveBeenCalledWith({
          versionId: 111,
          languageId: 'es',
        });
      });

      it('does not call onVersionPickerPress when trigger click is prevented', async () => {
        const user = userEvent.setup();
        const onVersionPickerPress = vi.fn();

        renderWithOverrides(
          <BibleVersionPicker.Root versionId={111} onVersionPickerPress={onVersionPickerPress}>
            <BibleVersionPicker.Trigger onClick={(event) => event.preventDefault()} />
          </BibleVersionPicker.Root>,
        );

        await user.click(screen.getByRole('button'));

        expect(onVersionPickerPress).not.toHaveBeenCalled();
      });
    });

    it('renders version content and calls onRequestClose after version selection', async () => {
      const user = userEvent.setup();
      const onVersionChange = vi.fn();
      const onRequestClose = vi.fn();

      renderWithOverrides(
        <BibleVersionPicker.Root
          versionId={111}
          onVersionChange={onVersionChange}
          onVersionPickerPress={vi.fn()}
        >
          <BibleVersionPicker.Content onRequestClose={onRequestClose} />
        </BibleVersionPicker.Root>,
      );

      expect(screen.queryByRole('button', { name: /language/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('listitem', { name: /new living translation/i }));

      expect(onVersionChange).toHaveBeenCalledWith(206);
      expect(onRequestClose).toHaveBeenCalledTimes(1);
    });

    it('renders language content and calls onRequestClose after language selection', async () => {
      const user = userEvent.setup();
      const onLanguageChange = vi.fn();
      const onRequestClose = vi.fn();

      renderWithOverrides(
        <BibleVersionPicker.Root
          versionId={111}
          defaultLanguageId="es"
          onLanguageChange={onLanguageChange}
          onVersionPickerPress={vi.fn()}
        >
          <BibleLanguagePickerContent onRequestClose={onRequestClose} />
        </BibleVersionPicker.Root>,
      );

      expect(screen.queryByText('Select a Language')).not.toBeInTheDocument();
      expect(screen.getByText('Suggested')).toBeInTheDocument();
      await user.click(screen.getByRole('listitem', { name: /english/i }));

      expect(onLanguageChange).toHaveBeenCalledWith('en');
      expect(onRequestClose).toHaveBeenCalledTimes(1);
    });

    it('language trigger calls custom click handler without preventing default behavior', async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();

      renderWithOverrides(
        <BibleVersionPicker.Root versionId={111} onVersionPickerPress={vi.fn()}>
          <BibleVersionPickerLanguageTrigger onClick={onClick} />
        </BibleVersionPicker.Root>,
      );

      await user.click(screen.getByRole('button', { name: /select a language/i }));

      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('language trigger does not open default language view when click is prevented', async () => {
      const user = userEvent.setup();

      renderWithOverrides(
        <BibleVersionPicker.Root versionId={111}>
          <BibleVersionPicker.Trigger />
          <BibleVersionPickerLanguageTrigger onClick={(event) => event.preventDefault()} />
          <BibleVersionPicker.Content />
        </BibleVersionPicker.Root>,
      );

      await user.click(screen.getByRole('button', { name: 'NIV' }));
      await user.click(screen.getAllByRole('button', { name: /select a language/i })[0]!);

      expect(screen.queryByText('All Languages')).not.toBeInTheDocument();
    });

    it('open=false clears version search for pre-warmed standalone content', async () => {
      const user = userEvent.setup();

      const { rerender } = renderWithOverrides(
        <BibleVersionPicker.Root versionId={111} onVersionPickerPress={vi.fn()}>
          <BibleVersionPicker.Content open />
        </BibleVersionPicker.Root>,
      );

      await user.type(getVersionSearchInput(), 'nlt');
      expect(getVersionSearchInput()).toHaveValue('nlt');

      rerender(
        <BibleVersionPicker.Root versionId={111} onVersionPickerPress={vi.fn()}>
          <BibleVersionPicker.Content open={false} />
        </BibleVersionPicker.Root>,
      );

      expect(getVersionSearchInput()).toHaveValue('');
    });
  });

  it('open=false clears language search for pre-warmed standalone content', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    const rootProps = { versionId: 111, onVersionPickerPress: vi.fn() };
    const { rerender } = renderWithOverrides(
      <BibleVersionPicker.Root {...rootProps}>
        <BibleLanguagePickerContent open />
      </BibleVersionPicker.Root>,
    );

    await user.click(screen.getByRole('button', { name: /search languages/i }));
    await user.type(getLanguageSearchInput(), 'span');
    expect(getLanguageSearchInput()).toHaveValue('span');
    expect(screen.queryByRole('tab', { name: /suggested/i })).not.toBeInTheDocument();

    rerender(
      <BibleVersionPicker.Root {...rootProps}>
        <BibleLanguagePickerContent open={false} />
      </BibleVersionPicker.Root>,
    );

    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /suggested/i })).toBeInTheDocument();

    rerender(
      <BibleVersionPicker.Root {...rootProps}>
        <BibleLanguagePickerContent open />
      </BibleVersionPicker.Root>,
    );

    expect(screen.getByRole('tab', { name: /suggested/i })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();
  });

  it('filters languages globally when searching', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openLanguageSearch();

    await user.type(getLanguageSearchInput(), 'span');

    expect(screen.queryByRole('tab', { name: /suggested/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /all/i })).not.toBeInTheDocument();

    const results = screen.getByTestId('language-search-results');
    expect(within(results).getAllByRole('listitem')).toHaveLength(1);
    expect(within(results).getByRole('listitem', { name: /spanish/i })).toBeInTheDocument();
  });

  it('shows empty state when no languages match the search', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openLanguageSearch();

    await user.type(getLanguageSearchInput(), 'Koreanea');

    expect(
      screen.getByText("We're sorry, there are no results for this search."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('language-search-results')).not.toBeInTheDocument();
  });

  it('shows loading state instead of empty results while languages are loading', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker({ languagesLoading: true });
    await openLanguageSearch();

    await user.type(getLanguageSearchInput(), 'span');

    expect(
      screen.queryByText("We're sorry, there are no results for this search."),
    ).not.toBeInTheDocument();
    expect(
      screen
        .getByRole('textbox', { name: /search languages/i })
        .closest('[data-yv-sdk]')
        ?.querySelector('.yv\\:animate-spin'),
    ).toBeInTheDocument();
  });

  it('clears language search when navigating back to bible versions', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openLanguageSearch();

    await user.type(getLanguageSearchInput(), 'korean');
    expect(getLanguageSearchInput()).toHaveValue('korean');

    await user.click(screen.getByRole('button', { name: /^back$/i }));
    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /back to bible versions/i }));
    await user.click(screen.getByRole('button', { name: /^language /i }));
    await user.click(screen.getByRole('button', { name: /search languages/i }));

    expect(getLanguageSearchInput()).toHaveValue('');
  });

  it('preserves the selected tab after clearing language search', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openLanguagePanel();

    await user.click(screen.getByRole('tab', { name: /all/i }));
    await user.click(screen.getByRole('button', { name: /search languages/i }));
    await user.type(getLanguageSearchInput(), 'span');
    await user.clear(getLanguageSearchInput());

    expect(screen.getByRole('heading', { name: /regional/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /all/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^back$/i }));

    expect(screen.getByRole('tab', { name: /all/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('calls onLanguageChange and clears search after selecting a filtered language', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();
    const onLanguageChange = vi.fn();

    renderWithOverrides(
      <BibleVersionPicker.Root versionId={111} onLanguageChange={onLanguageChange}>
        <BibleVersionPicker.Trigger>
          <button type="button">Open</button>
        </BibleVersionPicker.Trigger>
        <BibleVersionPicker.Content />
      </BibleVersionPicker.Root>,
    );

    await openLanguageSearch();
    await user.type(getLanguageSearchInput(), 'korean');
    await user.click(screen.getByRole('listitem', { name: /korean/i }));

    expect(onLanguageChange).toHaveBeenCalledWith('ko');
    expect(screen.getByRole('heading', { name: /bible versions/i })).toBeInTheDocument();
  });

  it('puts the native language name before English and leaves English once', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();
    renderPicker();
    await openLanguagePanel();

    const english = screen.getByRole('listitem', { name: 'English' });
    expect(english).toHaveTextContent(/^English$/);
    expect(english.className.split(' ')).toContain('yv:bg-muted');

    await user.click(screen.getByRole('tab', { name: /all/i }));
    const spanish = screen.getByRole('listitem', { name: 'Español Spanish' });
    const spanishText = spanish.textContent ?? '';
    expect(spanishText.indexOf('Español')).toBeLessThan(spanishText.indexOf('Spanish'));
    expect(spanish.className.split(' ')).not.toContain('yv:bg-muted');
  });

  it('counts All from the languages that have versions', async () => {
    resetPickerTestEnvironment();
    renderPicker();
    await openLanguagePanel();

    expect(screen.getByRole('tab', { name: `All (${mockLanguages.length})` })).toBeInTheDocument();
  });

  it('keeps version search at the top and leaves the header pill out', async () => {
    resetPickerTestEnvironment();
    renderPicker();
    await openPicker();

    expect(screen.queryByRole('button', { name: /select a language/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^language /i })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: i18n.t('searchVersions') })).toHaveLength(1);
  });

  it('mounts one language view, then a search view, and returns to versions', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openPicker();

    expect(screen.getByRole('button', { name: 'Language English 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByTestId('version-list')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^language /i }));

    expect(screen.getByRole('heading', { name: /bible languages/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('version-list')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /back to bible versions/i })).toHaveFocus();
    });

    await user.click(screen.getByRole('button', { name: /search languages/i }));

    expect(screen.getByRole('heading', { name: /search languages/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(getLanguageSearchInput()).toHaveFocus();
    });
    expect(screen.getByRole('heading', { name: /regional/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /suggested/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^back$/i }));

    expect(screen.getByRole('tab', { name: /suggested/i })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /search languages/i })).toHaveFocus();
    });

    await user.click(screen.getByRole('button', { name: /back to bible versions/i }));

    expect(screen.getByRole('heading', { name: /bible versions/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /bible languages/i })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Language English 2' })).toHaveFocus();
    });
  });

  it('keeps view-change focus inside this picker when another popover-content is on the page', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderWithOverrides(
      <>
        <div data-slot="popover-content">
          <button type="button" data-slot="language-back">
            Outer Back
          </button>
          <button type="button" data-slot="language-entry">
            Outer Language
          </button>
        </div>
        <BibleVersionPicker.Root versionId={111} onVersionChange={vi.fn()}>
          <BibleVersionPicker.Trigger>
            <button type="button">Open</button>
          </BibleVersionPicker.Trigger>
          <BibleVersionPicker.Content />
        </BibleVersionPicker.Root>
      </>,
    );

    await openPicker();
    await user.click(screen.getByRole('button', { name: /^language /i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /back to bible versions/i })).toHaveFocus();
    });
    expect(screen.getByRole('button', { name: 'Outer Back' })).not.toHaveFocus();

    await user.click(screen.getByRole('button', { name: /back to bible versions/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Language English 2' })).toHaveFocus();
    });
    expect(screen.getByRole('button', { name: 'Outer Language' })).not.toHaveFocus();
  });

  it('does not let delayed view-change focus override language-tab focus', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openPicker();

    const frames: FrameRequestCallback[] = [];
    const requestAnimationFrameSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });

    try {
      await user.click(screen.getByRole('button', { name: /^language /i }));
      const suggestedTab = screen.getByRole('tab', { name: /suggested/i });
      suggestedTab.focus();
      expect(suggestedTab).toHaveFocus();
      expect(frames.length).toBeGreaterThan(0);

      act(() => {
        while (frames.length > 0) frames.shift()?.(performance.now());
      });

      expect(suggestedTab).toHaveFocus();
    } finally {
      requestAnimationFrameSpy.mockRestore();
    }
  });

  it('tabs from Close into version search, then Language, then versions', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderPicker();
    await openPicker();

    const close = screen.getByRole('button', { name: 'Close' });
    close.focus();
    expect(close).toHaveFocus();

    await user.tab();
    expect(getVersionSearchInput()).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('button', { name: 'Language English 2' })).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('listitem', { name: /new international version/i })).toHaveFocus();
  });

  it('returns standalone language search to tabs after selecting a result without onRequestClose', async () => {
    resetPickerTestEnvironment();
    const user = userEvent.setup();

    renderWithOverrides(
      <BibleVersionPicker.Root versionId={111} onVersionPickerPress={vi.fn()}>
        <BibleLanguagePickerContent open />
      </BibleVersionPicker.Root>,
    );

    await user.click(screen.getByRole('button', { name: /search languages/i }));
    await user.type(getLanguageSearchInput(), 'span');
    await user.click(screen.getByRole('listitem', { name: /spanish/i }));

    expect(screen.getByRole('tab', { name: /suggested/i })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /search languages/i })).not.toBeInTheDocument();
  });

  it('pluralizes version and language counts and falls back to versionsStatistics when plural keys are missing', async () => {
    resetPickerTestEnvironment();
    const previousLanguage = i18n.language;
    const previousAr: unknown = i18n.getResourceBundle('ar', 'translation');
    const previousEs: unknown = i18n.getResourceBundle('es', 'translation');

    const makeCatalog = (versionCount: number, languageCount: number): OverrideSetup => {
      const languages: Language[] = Array.from({ length: languageCount }, (_, index) => ({
        id: `lang-${index}`,
        language: `Language ${index}`,
        display_names: { en: `Language ${index}` },
        speaking_population: 1000,
      }));
      const allVersions: BibleVersion[] = Array.from({ length: versionCount }, (_, index) => ({
        ...mockVersions[0]!,
        id: 1000 + index,
        language_tag: languages[index % languageCount]!.id,
      }));
      return { allVersions, languages };
    };

    const assertHeaderStats = async (
      locale: string,
      versions: number,
      languages: number,
      expected: string,
      unexpected?: string,
    ) => {
      await act(async () => {
        await i18n.changeLanguage(locale);
      });
      const { unmount } = renderPicker(makeCatalog(versions, languages));
      await openPicker();
      expect(screen.getByText(expected)).toBeInTheDocument();
      if (unexpected) {
        expect(screen.queryByText(unexpected)).not.toBeInTheDocument();
      }
      unmount();
    };

    try {
      await assertHeaderStats('en', 1, 1, '1 Version in 1 Language');
      await assertHeaderStats('en', 2, 1, '2 Versions in 1 Language');
      await assertHeaderStats('en', 2, 2, '2 Versions in 2 Languages');
      await assertHeaderStats('en', 5, 5, '5 Versions in 5 Languages');

      // The shipped Portuguese bundle has a mistranslated versionsCount_other
      for (const locale of ['pt', 'pt-BR']) {
        await assertHeaderStats(
          locale,
          5,
          2,
          '5 versões em 2 idiomas',
          'Versões em 5 em 2 Idiomas',
        );
      }

      // The shipped Czech languagesCount forms use the wrong grammatical case after "v"
      for (const locale of ['cs', 'cs-CZ']) {
        await assertHeaderStats(locale, 5, 5, '5 překladů v 5 jazycích', 'Překlady – 5 v 5 jazyků');
      }

      // Exercise Arabic CLDR plural rules (one, two/dual, few) with distinct forms
      // so the test stays resilient to future Crowdin wording updates.
      i18n.removeResourceBundle('ar', 'translation');
      i18n.addResourceBundle(
        'ar',
        'translation',
        {
          bibleVersionsHeading: 'إصدارات الكتاب المقدس',
          versionsInLanguages: '{{versions}} في {{languages}}',
          versionsCount_one: 'إصدار واحد ({{count, number}})',
          versionsCount_two: 'إصداران ({{count, number}})',
          versionsCount_few: '{{count, number}} إصدارات',
          languagesCount_one: 'لغة واحدة ({{count, number}})',
          languagesCount_two: 'لغتان ({{count, number}})',
          languagesCount_few: '{{count, number}} لغات',
        },
        false,
        true,
      );
      await assertHeaderStats('ar', 1, 1, 'إصدار واحد (1) في لغة واحدة (1)');
      await assertHeaderStats('ar', 2, 2, 'إصداران (2) في لغتان (2)');
      await assertHeaderStats('ar', 5, 5, '5 إصدارات في 5 لغات');
      await assertHeaderStats('ar', 5, 2, '5 إصدارات في لغتان (2)');

      // Fallback when only the requested languagesCount category (two) is missing
      i18n.removeResourceBundle('ar', 'translation');
      i18n.addResourceBundle(
        'ar',
        'translation',
        {
          bibleVersionsHeading: 'إصدارات الكتاب المقدس',
          versionsStatistics: '{{versionsCount}} نسخة بـ {{languagesCount}} لغة',
          versionsInLanguages: '{{versions}} في {{languages}}',
          versionsCount_few: '{{count, number}} إصدارات',
          languagesCount_one: 'لغة واحدة ({{count, number}})',
          languagesCount_few: '{{count, number}} لغات',
          languagesCount_other: '{{count, number}} لغة',
        },
        false,
        true,
      );
      await assertHeaderStats('ar', 5, 2, '5 نسخة بـ 2 لغة');

      // Fallback when all three plural keys are missing (e.g. es awaiting Crowdin)
      i18n.removeResourceBundle('es', 'translation');
      i18n.addResourceBundle(
        'es',
        'translation',
        {
          bibleVersionsHeading: 'Versiones de la Biblia',
          versionsStatistics: '{{versionsCount}} Versiones en {{languagesCount}} idiomas',
        },
        false,
        true,
      );
      await assertHeaderStats('es', 1, 1, '1 Versiones en 1 idiomas');

      // Fallback when versionsInLanguages exists without count keys (e.g. ro)
      i18n.removeResourceBundle('es', 'translation');
      i18n.addResourceBundle(
        'es',
        'translation',
        {
          bibleVersionsHeading: 'Versiones de la Biblia',
          versionsStatistics: '{{versionsCount}} Versiones en {{languagesCount}} idiomas',
          versionsInLanguages: '{{versions}} en {{languages}}',
        },
        false,
        true,
      );
      await assertHeaderStats('es', 2, 2, '2 Versiones en 2 idiomas');

      // Fallback when count keys exist without versionsInLanguages
      i18n.removeResourceBundle('es', 'translation');
      i18n.addResourceBundle(
        'es',
        'translation',
        {
          bibleVersionsHeading: 'Versiones de la Biblia',
          versionsStatistics: '{{versionsCount}} Versiones en {{languagesCount}} idiomas',
          versionsCount_one: '{{count, number}} versión',
          versionsCount_other: '{{count, number}} versiones',
          languagesCount_one: '{{count, number}} idioma',
          languagesCount_other: '{{count, number}} idiomas',
        },
        false,
        true,
      );
      await assertHeaderStats('es', 5, 5, '5 Versiones en 5 idiomas');
    } finally {
      i18n.removeResourceBundle('ar', 'translation');
      i18n.addResourceBundle('ar', 'translation', previousAr, false, true);
      i18n.removeResourceBundle('es', 'translation');
      i18n.addResourceBundle('es', 'translation', previousEs, false, true);
      await act(async () => {
        await i18n.changeLanguage(previousLanguage);
      });
    }
  });
});

it('applies interface direction to its portaled content and Radix tabs', async () => {
  YouVersionPlatformConfiguration.permittedVersionIds = undefined;
  YouVersionPlatformConfiguration.excludedVersionIds = undefined;
  YouVersionPlatformConfiguration.permittedLanguageTags = undefined;
  localStorage.clear();

  renderWithOverrides(
    <InterfaceDirectionProvider direction="rtl">
      <BibleVersionPicker.Root versionId={111} onVersionChange={vi.fn()}>
        <BibleVersionPicker.Trigger dir="ltr" />
        <BibleVersionPicker.Content />
      </BibleVersionPicker.Root>
    </InterfaceDirectionProvider>,
  );

  const trigger = screen.getByRole('button', { name: 'NIV' });
  expect(trigger.querySelector('bdi')).toHaveAttribute('dir', 'auto');
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole('button', { name: /^language /i }));

  expect(trigger).toHaveAttribute('dir', 'rtl');
  expect(screen.getByRole('dialog')).toHaveAttribute('dir', 'rtl');
  expect(screen.getByRole('tablist').parentElement).toHaveAttribute('dir', 'rtl');
  expect(screen.getAllByText('English')[0]?.closest('bdi')).toHaveAttribute('dir', 'auto');
  await userEvent.click(screen.getByRole('button', { name: /search languages/i }));
  expect(getLanguageSearchInput()).toHaveAttribute('dir', 'auto');
});
