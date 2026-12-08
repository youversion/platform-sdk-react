import type { Meta, StoryObj } from '@storybook/react-vite';

import type { BibleVersion, Language, Organization } from '@youversion/platform-core';
import { YouVersionContext, type HookOverrides } from '@youversion/platform-react-hooks';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { expect, userEvent, within } from 'storybook/test';
import i18n from '@/i18n';
import { ReuseShadowBoundary } from '../lib/shadow-isolation';
import { ShadowRootHost } from '../lib/shadow-root-host';
import mockBibles from '../test/mock-data/bibles.json';
import mockLanguages from '../test/mock-data/languages.json';
import mockOrganizations from '../test/mock-data/organizations.json';
import {
  verifyNativeBrowserKey,
  waitFor,
  waitForElement,
  waitForShadowRoot,
} from '../test/storybook-dom';
import { BibleVersionPicker } from './bible-version-picker';

const VERSIONS = mockBibles.collections.default.data satisfies BibleVersion[];
const LANGUAGES = mockLanguages.data.map(({ id, display_names }) => ({
  id,
  language: display_names.en ?? id,
  display_names: { en: display_names.en ?? id },
})) satisfies Language[];
const ORGANIZATIONS = Object.values(mockOrganizations) satisfies Organization[];

const HOOK_OVERRIDES = {
  useVersion: (versionId) => ({
    version: VERSIONS.find((version) => version.id === versionId) ?? null,
    loading: false,
    error: null,
    refetch: () => undefined,
  }),
  useVersions: () => ({
    versions: { data: VERSIONS, next_page_token: null },
    loading: false,
    error: null,
    refetch: () => undefined,
  }),
  useLanguages: () => ({
    languages: { data: LANGUAGES, next_page_token: null },
    loading: false,
    error: null,
    refetch: () => undefined,
  }),
  useLanguage: (languageId) => ({
    language: LANGUAGES.find((language) => language.id === languageId) ?? null,
    loading: false,
    error: null,
    refetch: () => undefined,
  }),
  useOrganizations: (organizationIds) => ({
    organizations: new Map(
      ORGANIZATIONS.filter((organization) => organizationIds.includes(organization.id)).map(
        (organization) => [organization.id, organization],
      ),
    ),
  }),
} satisfies HookOverrides;

function FixtureProviders({ children }: { children: ReactNode }): ReactNode {
  const parentContext = useContext(YouVersionContext);
  const value = parentContext
    ? { ...parentContext, hookOverrides: HOOK_OVERRIDES }
    : { appKey: 'test', hookOverrides: HOOK_OVERRIDES };

  return <YouVersionContext.Provider value={value}>{children}</YouVersionContext.Provider>;
}

function AutomaticBibleVersionPicker({
  side = 'top',
}: {
  side?: 'top' | 'right' | 'bottom' | 'left';
}): React.ReactNode {
  const [versionId, setVersionId] = useState(111);

  return (
    <BibleVersionPicker.Root versionId={versionId} onVersionChange={setVersionId} side={side}>
      <BibleVersionPicker.Trigger />
      <BibleVersionPicker.Content />
    </BibleVersionPicker.Root>
  );
}

function CustomTriggerBibleVersionPicker(): React.ReactNode {
  const [versionId, setVersionId] = useState(111);

  return (
    <BibleVersionPicker.Root versionId={versionId} onVersionChange={setVersionId}>
      <BibleVersionPicker.Trigger>
        <button
          type="button"
          className="consumer-custom-trigger yv:rounded-full yv:px-4 yv:py-2"
          data-consumer-attribute="preserved"
          style={{ backgroundColor: 'rgb(12, 34, 56)', color: 'rgb(255, 255, 255)' }}
        >
          Open custom version picker
        </button>
      </BibleVersionPicker.Trigger>
      <BibleVersionPicker.Content />
    </BibleVersionPicker.Root>
  );
}

function StandaloneBibleVersionPicker(): React.ReactNode {
  const [versionId, setVersionId] = useState(111);

  return (
    <BibleVersionPicker.Root
      versionId={versionId}
      onVersionChange={setVersionId}
      onVersionPickerPress={() => undefined}
    >
      <div
        data-testid="standalone-version-panel"
        style={{ blockSize: '12rem', inlineSize: '20rem', overflow: 'hidden' }}
      >
        <BibleVersionPicker.Content open onRequestClose={() => undefined} />
      </div>
    </BibleVersionPicker.Root>
  );
}

function TwoPickersInOneIsland(): React.ReactNode {
  const [firstVersionId, setFirstVersionId] = useState(111);
  const [secondVersionId, setSecondVersionId] = useState(111);

  return (
    <ShadowRootHost portalStrategy="local-top-layer">
      <ReuseShadowBoundary>
        <div data-testid="first-picker">
          <BibleVersionPicker.Root versionId={firstVersionId} onVersionChange={setFirstVersionId}>
            <BibleVersionPicker.Trigger />
            <BibleVersionPicker.Content />
          </BibleVersionPicker.Root>
        </div>
        <div data-testid="second-picker">
          <BibleVersionPicker.Root versionId={secondVersionId} onVersionChange={setSecondVersionId}>
            <BibleVersionPicker.Trigger />
            <BibleVersionPicker.Content />
          </BibleVersionPicker.Root>
        </div>
      </ReuseShadowBoundary>
    </ShadowRootHost>
  );
}

function SameOriginIframeHarness(): React.ReactNode {
  const [iframeDocument, setIframeDocument] = useState<Document | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!iframeDocument) return;

    const portalContainer = iframeDocument.createElement('div');
    portalContainer.setAttribute('data-testid', 'iframe-portal-container');
    portalContainer.style.setProperty('display', 'grid');
    portalContainer.style.setProperty('min-block-size', '100vh');
    portalContainer.style.setProperty('place-items', 'center');
    iframeDocument.body.append(portalContainer);
    setContainer(portalContainer);

    return () => portalContainer.remove();
  }, [iframeDocument]);

  return (
    <>
      <iframe
        data-testid="iframe"
        srcDoc="<!doctype html><html><head></head><body></body></html>"
        title="same-origin picker target"
        style={{ inlineSize: 800, blockSize: 600 }}
        onLoad={(event) => setIframeDocument(event.currentTarget.contentDocument)}
      />
      {container ? createPortal(<AutomaticBibleVersionPicker />, container) : null}
    </>
  );
}

const meta = {
  title: 'Components/BibleVersionPicker/Shadow isolation',
  component: AutomaticBibleVersionPicker,
  tags: ['integration', 'shadow-dom'],
  parameters: {
    layout: 'centered',
  },
  decorators: [(Story) => <FixtureProviders>{Story()}</FixtureProviders>],
} satisfies Meta<typeof AutomaticBibleVersionPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

async function getTrigger(root: ShadowRoot): Promise<HTMLElement> {
  return waitForElement(root, '[data-slot="popover-trigger"]', 'picker trigger not rendered');
}

async function openPicker(container: ParentNode) {
  const root = await waitForShadowRoot(container);
  const trigger = await getTrigger(root);
  await waitFor(async () => await expect(trigger).toHaveTextContent('NIV'));
  await expect(root.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();
  await userEvent.click(trigger);
  const topLayer = await waitForElement<HTMLElement>(
    root,
    '[data-yv-shadow-local-overlay]',
    'local top-layer container not created',
  );
  const panel = await waitForElement<HTMLElement>(
    topLayer,
    '[data-slot="popover-content"]',
    'picker panel not rendered in local top layer',
  );
  await waitFor(async () => await expect(topLayer.matches(':popover-open')).toBe(true));
  return { root, trigger, topLayer, panel };
}

function styleSnapshot(element: HTMLElement) {
  const styles = getComputedStyle(element);
  return {
    backgroundColor: styles.backgroundColor,
    borderRadius: styles.borderRadius,
    color: styles.color,
    display: styles.display,
    fontFamily: styles.fontFamily,
    fontSize: styles.fontSize,
    padding: styles.padding,
  };
}

function geometrySnapshot(element: HTMLElement) {
  return {
    blockSize: element.offsetHeight,
    inlineSize: element.offsetWidth,
  };
}

function typographySnapshot(element: HTMLElement, ownerWindow: Window) {
  const style = ownerWindow.getComputedStyle(element);
  return {
    color: style.color,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
    wordSpacing: style.wordSpacing,
  };
}

async function expectLogicalPadding(
  element: HTMLElement,
  expected: { block: string; inline: string },
): Promise<void> {
  const style = getComputedStyle(element);
  await expect(style.paddingBlockStart).toBe(expected.block);
  await expect(style.paddingBlockEnd).toBe(expected.block);
  await expect(style.paddingInlineStart).toBe(expected.inline);
  await expect(style.paddingInlineEnd).toBe(expected.inline);
}

export const ConsumerSuppliedTriggerRemainsTheInteractiveElement: Story = {
  render: () => <CustomTriggerBibleVersionPicker />,
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const trigger = await waitForElement<HTMLButtonElement>(
      root,
      'button.consumer-custom-trigger',
      'consumer trigger not rendered',
    );
    await expect(trigger).toHaveAttribute('data-consumer-attribute', 'preserved');
    await expect(trigger).toHaveStyle({
      backgroundColor: 'rgb(12, 34, 56)',
      color: 'rgb(255, 255, 255)',
    });
    const triggerStyle = getComputedStyle(trigger);
    const embeddedBorderRadius = triggerStyle.borderRadius;
    await expect(triggerStyle.paddingBlockStart).toBe('8px');
    await expect(triggerStyle.paddingInlineStart).toBe('16px');
    await expect(embeddedBorderRadius).not.toBe('0px');

    const hostileStyle = canvasElement.ownerDocument.createElement('style');
    hostileStyle.textContent = `
      .consumer-custom-trigger {
        background-color: rgb(185, 28, 28) !important;
        border-radius: 0 !important;
        color: rgb(255, 255, 0) !important;
      }
    `;
    try {
      canvasElement.ownerDocument.head.append(hostileStyle);
      await expect(getComputedStyle(trigger).backgroundColor).toBe('rgb(12, 34, 56)');
      await expect(getComputedStyle(trigger).borderRadius).toBe(embeddedBorderRadius);
      await expect(getComputedStyle(trigger).color).toBe('rgb(255, 255, 255)');

      await userEvent.click(trigger);
      const overlay = await waitForElement<HTMLElement>(
        root,
        '[data-yv-shadow-local-overlay]',
        'custom-trigger picker overlay not rendered',
      );
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(within(overlay).getByRole('dialog')).toBeInTheDocument();
    } finally {
      hostileStyle.remove();
    }
  },
};

export const TopLayerEscapesClippingAndPreservesSemantics: Story = {
  render: () => (
    <div
      data-testid="clipping-container"
      style={{ inlineSize: 180, blockSize: 56, overflow: 'hidden', transform: 'translateZ(0)' }}
    >
      <AutomaticBibleVersionPicker side="bottom" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const clippingContainer = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="clipping-container"]',
      'clipping container not rendered',
    );
    const { root, trigger, topLayer, panel } = await openPicker(clippingContainer);

    await expect(topLayer.getRootNode()).toBe(root);
    await expect(panel.getRootNode()).toBe(root);
    const header = await waitForElement<HTMLElement>(
      panel,
      'section',
      'picker header not rendered',
    );
    const dialogHeading = header.querySelector<HTMLElement>('h2');
    if (!dialogHeading) throw new Error('picker dialog heading not rendered');
    const dialogLabelId = panel.getAttribute('aria-labelledby');
    await expect(dialogLabelId).toBeTruthy();
    await expect(root.getElementById(dialogLabelId!)).toBe(dialogHeading);
    await waitFor(async () => await expect(dialogHeading).toBeVisible());
    const versionHeading = await waitForElement<HTMLElement>(
      panel,
      '[data-testid="version-list"] h3',
      'version heading not rendered',
    );
    const firstVersion = await waitForElement<HTMLElement>(
      panel,
      '[data-testid="version-list"] [data-slot="item"]',
      'version row not rendered',
    );
    await expectLogicalPadding(header, { block: '12px', inline: '16px' });
    await expectLogicalPadding(versionHeading, { block: '8px', inline: '16px' });
    await expectLogicalPadding(firstVersion, { block: '12px', inline: '16px' });
    await expect(
      canvasElement.ownerDocument.body.querySelector('[data-yv-shadow-overlay-host]'),
    ).toBeNull();

    const clippingRect = clippingContainer.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    await expect(panelRect.bottom).toBeGreaterThan(clippingRect.bottom + 1);
    const viewport = canvasElement.ownerDocument.defaultView;
    if (!viewport) throw new Error('story window not available');
    await expect(panelRect.top).toBeGreaterThanOrEqual(16);
    await expect(panelRect.left).toBeGreaterThanOrEqual(16);
    await expect(panelRect.bottom).toBeLessThanOrEqual(viewport.innerHeight - 16);
    await expect(panelRect.right).toBeLessThanOrEqual(viewport.innerWidth - 16);

    const sampleX = panelRect.left + panelRect.width / 2;
    const sampleY = Math.max(panelRect.top + 2, clippingRect.bottom + 2);
    if (sampleY >= panelRect.bottom) throw new Error('panel did not extend beyond its ancestor');
    const hit = root.elementFromPoint(sampleX, sampleY);
    await expect(hit === panel || (hit !== null && panel.contains(hit))).toBe(true);

    // SAFETY: The reflected-ARIA property is still a draft; verify browser support before use.
    const reflectedControls = (
      trigger as HTMLElement & { ariaControlsElements?: readonly Element[] }
    ).ariaControlsElements;
    if (!reflectedControls) throw new Error('browser did not expose ariaControlsElements');
    await expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    await expect(reflectedControls).toEqual([panel]);
    if (!__YV_STORYBOOK_VITEST__) return;

    await expect(getComputedStyle(panel).overflowY).toBe('auto');
    panel.style.blockSize = '8rem';
    panel.style.inlineSize = '18rem';
    const closeButton = within(panel).getByRole('button', { name: /close/i });
    const versionSearch = within(panel).getByRole('textbox', { name: i18n.t('searchVersions') });
    const languageEntry = within(panel).getByRole('button', { name: /^language /i });
    const list = await waitForElement(
      panel,
      '[data-testid="version-list"]',
      'version list not rendered',
    );
    await waitFor(async () => await expect(list.querySelector('button')).not.toBeNull());
    const buttons = Array.from(list.querySelectorAll('button'));
    const versionButton = buttons.find((button) =>
      button.textContent?.includes('New International Version (Anglicized) 2011'),
    );
    if (!versionButton) throw new Error('two-line version row not rendered');
    panel.focus({ preventScroll: true });
    const forwardTraversalKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? '{Alt>}{Tab}{/Alt}'
      : '{Tab}';
    for (const expected of [
      closeButton,
      versionSearch,
      languageEntry,
      ...buttons.slice(0, buttons.indexOf(versionButton) + 1),
    ]) {
      const nativeKeyAvailable = await verifyNativeBrowserKey(forwardTraversalKey, async () => {
        await expect(root.activeElement).toBe(expected);
      });
      if (!nativeKeyAvailable) return;
    }
    await expect(panel.scrollTop).toBeGreaterThan(0);
    const focusedVersionRect = versionButton.getBoundingClientRect();
    await expect(focusedVersionRect.height).toBeGreaterThan(74);
    const constrainedPanelRect = panel.getBoundingClientRect();
    const constrainedScrollRegion = versionButton.closest(
      '[data-testid="version-list"]',
    )?.parentElement;
    if (!constrainedScrollRegion) throw new Error('constrained version scroll region not found');
    const constrainedScrollRect = constrainedScrollRegion.getBoundingClientRect();
    await expect(focusedVersionRect.top).toBeGreaterThanOrEqual(constrainedPanelRect.top - 1);
    await expect(focusedVersionRect.bottom).toBeLessThanOrEqual(constrainedPanelRect.bottom + 1);
    await expect(focusedVersionRect.top).toBeGreaterThanOrEqual(constrainedScrollRect.top - 1);
    await expect(focusedVersionRect.bottom).toBeLessThanOrEqual(constrainedScrollRect.bottom + 1);
    await expect(getComputedStyle(versionButton).boxShadow).toContain('inset');
  },
};

export const ForwardTabSkipsScrollableVersionList: Story = {
  play: async ({ canvasElement }) => {
    const { userEvent: browserUserEvent } = await import('vitest/browser');
    const { root, panel } = await openPicker(canvasElement);
    const closeButton = within(panel).getByRole('button', { name: /close/i });
    const versionSearch = within(panel).getByRole('textbox', { name: i18n.t('searchVersions') });
    const languageEntry = within(panel).getByRole('button', { name: /^language /i });
    const firstVersion = await waitForElement<HTMLButtonElement>(
      panel,
      '[data-testid="version-list"] button',
      'version row not rendered',
    );
    const versionButtons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[data-testid="version-list"] button'),
    );
    const lastVersion = versionButtons.at(-1);
    if (!lastVersion) throw new Error('last version row not rendered');
    const scrollRegion = firstVersion.closest('[data-testid="version-list"]')?.parentElement;
    if (!scrollRegion) throw new Error('version list scroll region not found');
    await expect(scrollRegion.scrollHeight).toBeGreaterThan(scrollRegion.clientHeight);
    scrollRegion.scrollTop = 0;
    const clippedVersionRect = lastVersion.getBoundingClientRect();
    const initialPanelRect = panel.getBoundingClientRect();
    await expect(clippedVersionRect.top).toBeGreaterThanOrEqual(initialPanelRect.bottom);
    const forwardKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? '{Alt>}{Tab}{/Alt}'
      : '{Tab}';
    await userEvent.click(versionSearch);
    for (const control of [languageEntry, ...versionButtons]) {
      await browserUserEvent.keyboard(forwardKey);
      await expect(root.activeElement).toBe(control);
    }
    await waitFor(async () => {
      await expect(root.activeElement).toBe(lastVersion);
      const versionRect = lastVersion.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const scrollRect = scrollRegion.getBoundingClientRect();
      await expect(versionRect.top).toBeGreaterThanOrEqual(panelRect.top - 1);
      await expect(versionRect.bottom).toBeLessThanOrEqual(panelRect.bottom + 1);
      await expect(versionRect.top).toBeGreaterThanOrEqual(scrollRect.top - 1);
      await expect(versionRect.bottom).toBeLessThanOrEqual(scrollRect.bottom + 1);
      await expect(getComputedStyle(lastVersion).boxShadow).toContain('inset');
    });
    panel.focus({ preventScroll: true });
    await waitFor(async () => await expect(root.activeElement).toBe(panel));
    const forwardTraversalKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? '{Alt>}{Tab}{/Alt}'
      : '{Tab}';
    await browserUserEvent.keyboard(forwardTraversalKey);
    await expect(root.activeElement).toBe(closeButton);

    await browserUserEvent.keyboard(forwardTraversalKey);
    await expect(root.activeElement).toBe(versionSearch);

    await browserUserEvent.keyboard(forwardTraversalKey);
    await expect(root.activeElement).toBe(languageEntry);

    await browserUserEvent.keyboard(forwardTraversalKey);
    await expect(root.activeElement).toBe(firstVersion);
  },
};

export const LanguageTabsKeepFocusAndSelectionTogether: Story = {
  play: async ({ canvasElement }) => {
    const { userEvent: browserUserEvent } = await import('vitest/browser');
    const { root, panel } = await openPicker(canvasElement);
    await userEvent.click(within(panel).getByRole('button', { name: /^language /i }));
    const searchLanguages = within(panel).getByRole('button', { name: /search languages/i });
    const tabs = within(panel).getAllByRole('tab');
    const [suggestedTab, allTab] = tabs;
    if (!suggestedTab || !allTab) throw new Error('language tabs not rendered');

    searchLanguages.focus();
    await browserUserEvent.keyboard('{Tab}');
    await expect(root.activeElement).toBe(suggestedTab);
    await expect(suggestedTab).toHaveAttribute('aria-selected', 'true');

    await browserUserEvent.keyboard('{ArrowRight}');
    await expect(root.activeElement).toBe(allTab);
    await expect(allTab).toHaveAttribute('aria-selected', 'true');
  },
};

export const StylingFocusDismissalAndRapidReopen: Story = {
  render: () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
      <button type="button" data-testid="outside-control">
        Outside control
      </button>
      <AutomaticBibleVersionPicker />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const outsideControl = await waitForElement<HTMLButtonElement>(
      canvasElement,
      '[data-testid="outside-control"]',
      'outside control not rendered',
    );
    const initialScrollTop = canvasElement.ownerDocument.scrollingElement?.scrollTop ?? 0;
    const root = await waitForShadowRoot(canvasElement);
    const trigger = await getTrigger(root);
    await waitFor(async () => await expect(trigger).toHaveTextContent('NIV'));
    await expect(root.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();
    const exitAnimationStyle = canvasElement.ownerDocument.createElement('style');
    exitAnimationStyle.textContent = `
      @keyframes yv-test-retain-on-close {
        from { opacity: 1; }
        to { opacity: 0.99; }
      }
      [data-slot='popover-content'][data-state='closed'] {
        animation: yv-test-retain-on-close 2000ms linear !important;
      }
    `;
    root.append(exitAnimationStyle);

    trigger.click();
    await Promise.resolve();
    const topLayer = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!topLayer) throw new Error('local top-layer container not created synchronously');
    const panel = topLayer.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!panel) throw new Error('version picker panel not rendered synchronously');

    const openingPanelWindow = panel.ownerDocument.defaultView;
    if (!openingPanelWindow) throw new Error('version picker window not available');
    await new Promise<void>((resolve) => openingPanelWindow.requestAnimationFrame(() => resolve()));
    trigger.click();
    await waitFor(async () => {
      await expect(panel).toHaveAttribute('data-state', 'closed');
      await expect(topLayer).toContainElement(panel);
    });
    const panelWindow = panel.ownerDocument.defaultView;
    if (!panelWindow) throw new Error('version picker window not available');
    await new Promise<void>((resolve) =>
      panelWindow.requestAnimationFrame(() => panelWindow.requestAnimationFrame(() => resolve())),
    );
    trigger.click();
    await waitFor(async () => {
      await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBe(panel);
      await expect(panel).toHaveAttribute('data-state', 'open');
      await expect(root.activeElement).toBe(panel);
    });
    await expect(canvasElement.ownerDocument.scrollingElement?.scrollTop ?? 0).toBe(
      initialScrollTop,
    );
    exitAnimationStyle.remove();

    const baseline = styleSnapshot(panel);
    const hostileStyle = canvasElement.ownerDocument.createElement('style');
    hostileStyle.textContent = `
      button, input, [role='dialog'] {
        background: rgb(185, 28, 28) !important;
        border: 10px dashed lime !important;
        border-radius: 0 !important;
        color: yellow !important;
        font: 32px/1 fantasy !important;
        padding: 40px !important;
      }
    `;
    try {
      canvasElement.ownerDocument.head.append(hostileStyle);
      await waitFor(
        async () =>
          await expect(getComputedStyle(outsideControl).backgroundColor).toBe('rgb(185, 28, 28)'),
      );
      await expect(styleSnapshot(panel)).toEqual(baseline);
    } finally {
      hostileStyle.remove();
    }

    const dismissOutsideKeepsOutsideFocus = async (dismissedPanel: HTMLElement) => {
      // Observe retention when closing starts; the click can finish after the animation ends.
      let closingSnapshot: { contained: boolean; open: boolean } | undefined;
      const observeClosing = (event: AnimationEvent) => {
        if (event.target !== dismissedPanel || dismissedPanel.dataset.state !== 'closed') return;
        closingSnapshot = {
          contained: topLayer.contains(dismissedPanel),
          open: topLayer.matches(':popover-open'),
        };
      };
      dismissedPanel.addEventListener('animationstart', observeClosing);
      try {
        await userEvent.click(outsideControl);
        await waitFor(async () => {
          await expect(closingSnapshot).toEqual({ contained: true, open: true });
        });
      } finally {
        dismissedPanel.removeEventListener('animationstart', observeClosing);
      }
      await new Promise<void>((resolve) => panelWindow.requestAnimationFrame(() => resolve()));
      await expect(canvasElement.ownerDocument.activeElement).toBe(outsideControl);
      await waitFor(async () => {
        await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBeNull();
        await expect(topLayer.matches(':popover-open')).toBe(false);
      });
    };
    const reopenPicker = async () => {
      await userEvent.click(trigger);
      const reopenedPanel = await waitForElement<HTMLElement>(
        topLayer,
        '[data-slot="popover-content"]',
        'picker panel did not reopen',
      );
      await waitFor(async () => {
        const activeElement = root.activeElement;
        await expect(activeElement !== null && reopenedPanel.contains(activeElement)).toBe(true);
      });
      return reopenedPanel;
    };

    await userEvent.click(within(panel).getByRole('button', { name: /^language /i }));
    await expect(within(panel).getByRole('heading', { name: /bible languages/i })).toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: /search languages/i }));
    await expect(within(panel).getByRole('heading', { name: /search languages/i })).toBeVisible();
    await dismissOutsideKeepsOutsideFocus(panel);

    const languagesPanel = await reopenPicker();
    await userEvent.click(within(languagesPanel).getByRole('button', { name: /^language /i }));
    await waitFor(async () => {
      await expect(
        within(languagesPanel).getByRole('heading', { name: /bible languages/i }),
      ).toBeVisible();
    });
    await dismissOutsideKeepsOutsideFocus(languagesPanel);

    await reopenPicker();

    const focused = root.activeElement;
    if (!(focused instanceof HTMLElement)) throw new Error('picker focus not available');
    focused.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }),
    );
    trigger.click();
    await waitFor(async () => {
      await expect(topLayer.matches(':popover-open')).toBe(true);
      await expect(topLayer.querySelectorAll('[data-slot="popover-content"]')).toHaveLength(1);
    });

    await userEvent.keyboard('{Escape}');
    await waitFor(async () => {
      await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBeNull();
      await expect(topLayer.matches(':popover-open')).toBe(false);
      await expect(root.activeElement).toBe(trigger);
    });
  },
};

export const ProviderDirectionRejectsHostVisualValues: Story = {
  globals: { interfaceDirection: 'rtl' },
  render: () => (
    <div
      data-testid="hostile-inheritance-container"
      dir="ltr"
      style={{ display: 'flex', alignItems: 'center', gap: 24 }}
    >
      <span data-testid="hostile-inheritance-control">Host control</span>
      <AutomaticBibleVersionPicker />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const ownerDocument = canvasElement.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow) throw new Error('story owner window not available');

    const hostControl = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="hostile-inheritance-control"]',
      'hostile inheritance control not rendered',
    );

    const { root, trigger, panel } = await openPicker(canvasElement);
    await waitFor(async () => await expect(trigger).toHaveTextContent('NIV'));
    await ownerDocument.fonts.ready;
    const wrapper = root.querySelector<HTMLElement>('[data-yv-shadow-content-wrapper]');
    const heading = panel.querySelector<HTMLElement>('h2');
    const inputGroup = panel.querySelector<HTMLElement>('[data-slot="input-group"]');
    if (!wrapper || !heading || !inputGroup) throw new Error('picker landmarks not rendered');

    const triggerGeometry = geometrySnapshot(trigger);
    const inputGeometry = geometrySnapshot(inputGroup);
    const headingTypography = typographySnapshot(heading, ownerWindow);
    await expect(headingTypography.fontFamily).toContain('Inter');
    await expect(ownerWindow.getComputedStyle(trigger).direction).toBe('rtl');
    await expect(ownerWindow.getComputedStyle(wrapper).direction).toBe('ltr');

    await userEvent.click(within(panel).getByRole('button', { name: /^language /i }));
    const languageTabs = await waitForElement<HTMLElement>(
      panel,
      '[data-slot="tabs-list"]',
      'language tabs did not render',
    );
    const languageTabsContainer = languageTabs.parentElement;
    if (!languageTabsContainer) throw new Error('language tabs container not rendered');
    const languageTabsInlineSize = languageTabs.offsetWidth;
    const panelInlineSize = panel.offsetWidth;
    await expect(languageTabsInlineSize).toBe(languageTabsContainer.clientWidth - 32);

    await userEvent.click(within(panel).getByRole('button', { name: /search languages/i }));
    const baselineLanguageInputGroup = await waitForElement<HTMLElement>(
      panel,
      '[data-slot="input-group"]',
      'language search input group did not render',
    );
    const languageInputRadius = ownerWindow.getComputedStyle(
      baselineLanguageInputGroup,
    ).borderRadius;
    await expect(Number.parseFloat(languageInputRadius)).toBeGreaterThanOrEqual(
      baselineLanguageInputGroup.offsetHeight / 2,
    );
    await userEvent.click(within(panel).getByRole('button', { name: /^back$/i }));
    const languageTabsAfterSearchRoundTrip = await waitForElement<HTMLElement>(
      panel,
      '[data-slot="tabs-list"]',
      'language tabs did not return',
    );
    await expect(languageTabsAfterSearchRoundTrip.offsetWidth).toBe(languageTabsInlineSize);

    const hostileStyle = ownerDocument.createElement('style');
    hostileStyle.textContent = `
      [data-testid='hostile-inheritance-container'] {
        --spacing: 6rem;
        --yv-spacing: 6rem;
        --radius: 0;
        --yv-radius: 0;
        writing-mode: vertical-rl;
        text-orientation: upright;
        color: rgb(185, 28, 28);
        font-family: fantasy;
        font-size: 32px;
        letter-spacing: 0.5em;
        line-height: 3;
        word-spacing: 1em;
      }

      [data-testid='hostile-inheritance-control'] {
        border-radius: var(--radius);
      }
    `;

    try {
      ownerDocument.head.append(hostileStyle);
      await waitFor(async () => {
        const controlStyle = ownerWindow.getComputedStyle(hostControl);
        await expect(controlStyle.writingMode).toBe('vertical-rl');
        await expect(controlStyle.textOrientation).toBe('upright');
        await expect(controlStyle.color).toBe('rgb(185, 28, 28)');
        await expect(controlStyle.fontFamily).toContain('fantasy');
        await expect(controlStyle.fontSize).toBe('32px');
        await expect(controlStyle.letterSpacing).toBe('16px');
        await expect(controlStyle.lineHeight).toBe('96px');
        await expect(controlStyle.wordSpacing).toBe('32px');
        await expect(controlStyle.borderRadius).toBe('0px');
      });

      const wrapperStyle = ownerWindow.getComputedStyle(wrapper);
      const headingStyle = ownerWindow.getComputedStyle(heading);
      const panelStyle = ownerWindow.getComputedStyle(panel);
      await expect(wrapperStyle.direction).toBe('ltr');
      await expect(wrapperStyle.writingMode).toBe('horizontal-tb');
      await expect(wrapperStyle.textOrientation).toBe('mixed');
      await expect(headingStyle.direction).toBe('rtl');
      await expect(headingStyle.writingMode).toBe('horizontal-tb');
      await expect(headingStyle.textOrientation).toBe('mixed');
      await expect(typographySnapshot(heading, ownerWindow)).toEqual(headingTypography);
      await expect(panelStyle.getPropertyValue('--yv-spacing').trim()).toBe('.25rem');
      await expect(panelStyle.getPropertyValue('--spacing').trim()).toBe('.25rem');
      await expect(panelStyle.getPropertyValue('--yv-radius').trim()).toBe('2rem');
      await expect(languageTabsAfterSearchRoundTrip.offsetWidth).toBe(languageTabsInlineSize);

      await userEvent.click(within(panel).getByRole('button', { name: /search languages/i }));
      const languageInputGroup = await waitForElement<HTMLElement>(
        panel,
        '[data-slot="input-group"]',
        'language search input group did not render',
      );
      await expect(ownerWindow.getComputedStyle(languageInputGroup).borderRadius).toBe(
        languageInputRadius,
      );

      await userEvent.click(within(panel).getByRole('button', { name: /^back$/i }));
      const restoredLanguageTabs = await waitForElement<HTMLElement>(
        panel,
        '[data-slot="tabs-list"]',
        'language tabs did not return',
      );
      await expect(restoredLanguageTabs.offsetWidth).toBe(languageTabsInlineSize);

      await userEvent.click(within(panel).getByRole('button', { name: /back to bible versions/i }));
      const restoredVersionInputGroup = await waitForElement<HTMLElement>(
        panel,
        '[data-slot="input-group"]',
        'version search input group did not return',
      );
      await waitFor(async () => {
        await expect(geometrySnapshot(trigger)).toEqual(triggerGeometry);
        await expect(panel.offsetWidth).toBe(panelInlineSize);
        await expect(geometrySnapshot(restoredVersionInputGroup)).toEqual(inputGeometry);
      });
    } finally {
      hostileStyle.remove();
    }
  },
};

export const MultiplePickersCreateIndependentLazyContainers: Story = {
  render: () => (
    <div>
      <div data-testid="first-picker">
        <AutomaticBibleVersionPicker />
      </div>
      <div data-testid="second-picker">
        <AutomaticBibleVersionPicker />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const first = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="first-picker"]',
      'first picker harness not rendered',
    );
    const second = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="second-picker"]',
      'second picker harness not rendered',
    );
    const firstRoot = await waitForShadowRoot(first);
    const secondRoot = await waitForShadowRoot(second);
    await expect(firstRoot.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();
    await expect(secondRoot.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();

    const firstTrigger = await getTrigger(firstRoot);
    const secondTrigger = await getTrigger(secondRoot);
    await userEvent.click(firstTrigger);
    const firstTopLayer = await waitForElement<HTMLElement>(
      firstRoot,
      '[data-yv-shadow-local-overlay]',
      'first local container not created',
    );
    await expect(secondRoot.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();

    await userEvent.click(secondTrigger);
    const secondTopLayer = await waitForElement<HTMLElement>(
      secondRoot,
      '[data-yv-shadow-local-overlay]',
      'second local container not created',
    );
    await waitFor(async () => {
      await expect(firstTopLayer.matches(':popover-open')).toBe(false);
      await expect(secondTopLayer.matches(':popover-open')).toBe(true);
      await expect(secondTopLayer.querySelectorAll('[data-slot="popover-content"]')).toHaveLength(
        1,
      );
    });
  },
};

export const MultiplePopoversShareOneIslandContainer: Story = {
  render: () => <TwoPickersInOneIsland />,
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const triggers = await waitFor(async () => {
      const elements = Array.from(
        root.querySelectorAll<HTMLElement>('[data-slot="popover-trigger"]'),
      );
      await expect(elements).toHaveLength(2);
      return elements;
    });
    const [firstTrigger, secondTrigger] = triggers;
    if (!firstTrigger || !secondTrigger) throw new Error('picker triggers not rendered');
    await expect(root.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();

    await userEvent.click(firstTrigger);
    const topLayer = await waitForElement<HTMLElement>(
      root,
      '[data-yv-shadow-local-overlay]',
      'shared island container not created',
    );
    await waitFor(async () => {
      await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');
      await expect(topLayer.querySelectorAll('[data-slot="popover-content"]')).toHaveLength(1);
    });

    await userEvent.click(secondTrigger);
    await waitFor(async () => {
      await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
      await expect(secondTrigger).toHaveAttribute('aria-expanded', 'true');
      await expect(topLayer.matches(':popover-open')).toBe(true);
      await expect(topLayer.querySelectorAll('[data-slot="popover-content"]')).toHaveLength(1);
      await expect(root.querySelectorAll('[data-yv-shadow-local-overlay]')).toHaveLength(1);
    });

    const panel = topLayer.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!panel) throw new Error('second picker panel not rendered');
    const panelRect = panel.getBoundingClientRect();
    const viewport = canvasElement.ownerDocument.defaultView;
    if (!viewport) throw new Error('story window not available');
    await expect(panelRect.top).toBeGreaterThanOrEqual(16);
    await expect(panelRect.bottom).toBeLessThanOrEqual(viewport.innerHeight - 16);
  },
};

export const PanelTracksAncestorScrollAndVersionListScrollsInternally: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 32 }}>
      <div
        data-testid="scroll-ancestor"
        style={{ inlineSize: 320, blockSize: 220, overflow: 'auto', border: '1px solid #ccc' }}
      >
        <div style={{ blockSize: 400 }} />
        <div data-testid="scroll-picker">
          <AutomaticBibleVersionPicker side="bottom" />
        </div>
        <div style={{ blockSize: 400 }} />
      </div>
      <div data-testid="list-picker">
        <AutomaticBibleVersionPicker side="bottom" />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    // Part 1: the panel repositions when its ancestor scrolls. Radix's
    // Popper still recalculates position for content living in the native
    // top-layer container, even though that container itself sits outside
    // normal document flow.
    const scrollAncestor = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="scroll-ancestor"]',
      'scroll ancestor not rendered',
    );
    scrollAncestor.scrollTop = 350;
    scrollAncestor.dispatchEvent(new Event('scroll', { bubbles: true }));

    const scrollPickerContainer = canvasElement.querySelector<HTMLElement>(
      '[data-testid="scroll-picker"]',
    );
    if (!scrollPickerContainer) throw new Error('scroll picker container not rendered');
    const { trigger, panel } = await openPicker(scrollPickerContainer);

    const triggerRectBefore = trigger.getBoundingClientRect();
    const panelRectBefore = panel.getBoundingClientRect();
    // The trigger→panel offset, not raw position — collision middleware can
    // legitimately re-flip/re-offset the panel near viewport edges, so
    // asserting the two move in exact lockstep would be flaky. The scroll
    // distance below is kept well clear of any collision-flip threshold.
    const offsetBefore = panelRectBefore.top - triggerRectBefore.bottom;

    const scrollDelta = 80;
    scrollAncestor.scrollTop += scrollDelta;
    scrollAncestor.dispatchEvent(new Event('scroll', { bubbles: true }));

    await waitFor(async () => {
      const triggerRectAfter = trigger.getBoundingClientRect();
      const panelRectAfter = panel.getBoundingClientRect();
      await expect(
        Math.abs(triggerRectAfter.top - (triggerRectBefore.top - scrollDelta)),
      ).toBeLessThan(2);
      const offsetAfter = panelRectAfter.top - triggerRectAfter.bottom;
      await expect(Math.abs(offsetAfter - offsetBefore)).toBeLessThanOrEqual(8);
    });

    // Part 2: the version list scrolls internally within the panel. Locate
    // the scroll region via the unconditional "All Versions" marker's
    // parent — not the "recently used" section, which only renders given
    // prior usage state a fresh story never has.
    const listPickerContainer = canvasElement.querySelector<HTMLElement>(
      '[data-testid="list-picker"]',
    );
    if (!listPickerContainer) throw new Error('list picker container not rendered');
    const { root: listRoot, panel: listPanel } = await openPicker(listPickerContainer);

    const versionList = await waitForElement<HTMLElement>(
      listPanel,
      '[data-testid="version-list"]',
      'version list not rendered',
    );
    const scrollRegion = versionList.parentElement;
    if (!scrollRegion) throw new Error('version list scroll region not found');

    const items = Array.from(versionList.querySelectorAll<HTMLElement>('[role="listitem"]'));
    if (items.length < 4) {
      throw new Error('fixture does not provide enough versions to exercise scrolling');
    }
    const lastItem = items[items.length - 1];
    if (!lastItem) throw new Error('no version items rendered');

    const initialScrollTop = scrollRegion.scrollTop;
    scrollRegion.scrollTop = scrollRegion.scrollHeight;
    scrollRegion.dispatchEvent(new Event('scroll', { bubbles: true }));

    await waitFor(async () => {
      await expect(scrollRegion.scrollTop).toBeGreaterThan(initialScrollTop);
    });

    const lastItemRect = lastItem.getBoundingClientRect();
    const hit = listRoot.elementFromPoint(
      lastItemRect.left + lastItemRect.width / 2,
      lastItemRect.top + lastItemRect.height / 2,
    );
    await expect(hit === lastItem || (hit !== null && lastItem.contains(hit))).toBe(true);
  },
};

export const StandaloneContentKeepsInternalScroll: Story = {
  render: () => <StandaloneBibleVersionPicker />,
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const shell = await waitForElement<HTMLElement>(
      root,
      '[data-testid="standalone-version-panel"]',
      'standalone version panel not rendered',
    );
    const versionList = await waitForElement<HTMLElement>(
      shell,
      '[data-testid="version-list"]',
      'standalone version list not rendered',
    );
    const scrollRegion = versionList.parentElement;
    if (!scrollRegion) throw new Error('standalone version scroll region not rendered');
    await expect(scrollRegion.scrollHeight).toBeGreaterThan(scrollRegion.clientHeight);

    const versionButtons = Array.from(versionList.querySelectorAll<HTMLButtonElement>('button'));
    const lastVersion = versionButtons.at(-1);
    if (!lastVersion) throw new Error('standalone version row not rendered');
    const shellRectBeforeFocus = shell.getBoundingClientRect();
    await expect(lastVersion.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      shellRectBeforeFocus.bottom,
    );
    const initialScrollTop = scrollRegion.scrollTop;
    const forwardKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? '{Alt>}{Tab}{/Alt}'
      : '{Tab}';
    const search = within(shell).getByRole('textbox', { name: i18n.t('searchVersions') });
    await userEvent.click(search);
    for (const control of versionButtons) {
      const nativeKeyAvailable = await verifyNativeBrowserKey(forwardKey, async () => {
        await expect(root.activeElement).toBe(control);
      });
      if (!nativeKeyAvailable) return;
    }
    await waitFor(async () => {
      await expect(root.activeElement).toBe(lastVersion);
      await expect(scrollRegion.scrollTop).toBeGreaterThan(initialScrollTop);
      const rowRect = lastVersion.getBoundingClientRect();
      const scrollRect = scrollRegion.getBoundingClientRect();
      const shellRect = shell.getBoundingClientRect();
      await expect(rowRect.top).toBeGreaterThanOrEqual(scrollRect.top - 1);
      await expect(rowRect.bottom).toBeLessThanOrEqual(scrollRect.bottom + 1);
      await expect(rowRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
      await expect(rowRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
      await expect(getComputedStyle(lastVersion).boxShadow).toContain('inset');
    });
    await expect(shell.scrollTop).toBe(0);
  },
};

export const SameOriginIframeTopLayerRemainsInteractive: Story = {
  render: () => <SameOriginIframeHarness />,
  play: async ({ canvasElement }) => {
    const { iframe, iframeDocument } = await waitFor(async () => {
      const currentIframe =
        canvasElement.querySelector<HTMLIFrameElement>('[data-testid="iframe"]');
      const currentDocument = currentIframe?.contentDocument;
      if (!currentIframe || !currentDocument) {
        throw new Error('same-origin iframe document not available');
      }
      if (!currentDocument.querySelector('[data-testid="iframe-portal-container"]')) {
        throw new Error('same-origin iframe portal container not mounted');
      }
      return { iframe: currentIframe, iframeDocument: currentDocument };
    });
    const componentRoot = await waitForShadowRoot(iframeDocument);
    const trigger = await getTrigger(componentRoot);
    iframe.contentWindow?.focus();
    trigger.focus();
    await waitFor(async () => await expect(componentRoot.activeElement).toBe(trigger));
    const triggerWindow = trigger.ownerDocument.defaultView;
    if (!triggerWindow) throw new Error('iframe trigger window not available');
    await waitFor(async () => {
      const triggerStyles = triggerWindow.getComputedStyle(trigger);
      await expect(triggerStyles.getPropertyValue('--tw-ring-offset-width')).toBe('0px');
      await expect(triggerStyles.getPropertyValue('--tw-ring-shadow')).not.toBe('');
    });
    await userEvent.click(trigger);
    const topLayer = await waitForElement<HTMLElement>(
      componentRoot,
      '[data-yv-shadow-local-overlay]',
      'iframe top-layer container not created',
    );
    const portalWrapper = await waitFor(async () => {
      const element = topLayer.firstElementChild;
      // SAFETY: A same-origin iframe exposes its realm's HTMLElement constructor on its Window.
      const frameWindow = iframe.contentWindow as
        | (Window & { HTMLElement: typeof HTMLElement })
        | null;
      if (!frameWindow || !(element instanceof frameWindow.HTMLElement)) {
        throw new Error('iframe portal wrapper not rendered in its owner realm');
      }
      return element;
    });
    const portalWindow = portalWrapper.ownerDocument.defaultView;
    if (!portalWindow) throw new Error('iframe portal window not available');
    await expect(portalWindow.getComputedStyle(portalWrapper).pointerEvents).toBe('auto');

    const input = await waitForElement<HTMLInputElement>(
      topLayer,
      'input',
      'iframe picker input not rendered',
    );
    await userEvent.click(input);
    await new Promise<void>((resolve) =>
      portalWindow.requestAnimationFrame(() => portalWindow.requestAnimationFrame(() => resolve())),
    );
    await expect(componentRoot.activeElement).toBe(input);

    const panel = topLayer.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!panel) throw new Error('iframe picker panel not rendered');
    await expect(portalWindow.getComputedStyle(panel).boxShadow).not.toBe('none');
    const closeButton = within(panel).getByRole('button', { name: /close/i });
    const closeButtonStyles = portalWindow.getComputedStyle(closeButton);
    await expect(Number.parseFloat(closeButtonStyles.borderTopWidth)).toBeGreaterThan(0);
    await expect(closeButtonStyles.borderTopStyle).toBe('solid');
    const versionSearch = within(panel).getByRole('textbox', { name: i18n.t('searchVersions') });
    const languageEntry = within(panel).getByRole('button', { name: /^language /i });
    const versionList = await waitForElement<HTMLElement>(
      panel,
      '[data-testid="version-list"]',
      'iframe version list not rendered',
    );
    const scrollRegion = versionList.parentElement;
    if (!scrollRegion) throw new Error('iframe version scroll region not rendered');
    const chromeBefore = [closeButton, versionSearch, languageEntry].map(
      (element) => element.getBoundingClientRect().top,
    );
    scrollRegion.scrollTop = scrollRegion.scrollHeight;
    scrollRegion.dispatchEvent(new Event('scroll', { bubbles: true }));
    await waitFor(async () => await expect(scrollRegion.scrollTop).toBeGreaterThan(0));
    const chromeAfter = [closeButton, versionSearch, languageEntry].map(
      (element) => element.getBoundingClientRect().top,
    );
    for (const [index, top] of chromeAfter.entries()) {
      await expect(Math.abs(top - chromeBefore[index]!)).toBeLessThanOrEqual(1);
    }
    const panelRect = panel.getBoundingClientRect();
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) throw new Error('iframe window not available');
    await expect(panelRect.top).toBeGreaterThanOrEqual(16);
    await expect(panelRect.bottom).toBeLessThanOrEqual(frameWindow.innerHeight - 16);
  },
};
