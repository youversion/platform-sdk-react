import React, { useCallback, useState, useSyncExternalStore } from 'react';

/**
 * Untitled Serif — font_id 1 / slug 'untitled-serif'.
 * See docs/adr/0004-adopt-untitled-serif-via-fonts-api.md.
 */
const UNTITLED_SERIF_FONT_ID = 1;
const GOOGLE_FONTS_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=Source+Serif+4:wght@400;700&display=swap';
const BASE_FONT_STYLE_HREF = 'yv-sdk-base-fonts';
const BRAND_FONT_FALLBACK_STYLE_HREF = 'yv-sdk-brand-font-fallback';

/*
 * Metric-matched fallbacks: local Arial and Times New Roman (or their
 * metric-compatible Liberation clones) resized so their text takes the same
 * space as Inter and Untitled Serif. When the web font swaps in, the letterforms
 * change but lines keep their width and height, so nothing shifts.
 *
 * Generated from the real font files, not guessed: `@capsizecss/unpack` reads
 * each web font, and `@capsizecss/core` `createFontStack` compares it with
 * `@capsizecss/metrics` for the local font, one face per weight the SDK renders.
 * Inter's 500 and 700 faces use the variable font's wght instances. Regenerate
 * these when a font file changes. The family names must match `--yv-font-sans` and
 * `--yv-font-serif` in packages/core/src/styles/theme.css.
 */
const INTER_FALLBACK_FONT_FACES = `
@font-face { font-family: 'YV Inter Fallback'; font-weight: 400; src: local('Arial'), local('ArialMT'), local('Liberation Sans'), local('LiberationSans'); ascent-override: 90.4365%; descent-override: 22.518%; line-gap-override: 0%; size-adjust: 107.1194%; }
@font-face { font-family: 'YV Inter Fallback'; font-weight: 500; src: local('Arial'), local('ArialMT'), local('Liberation Sans'), local('LiberationSans'); ascent-override: 89.5211%; descent-override: 22.29%; line-gap-override: 0%; size-adjust: 108.2147%; }
@font-face { font-family: 'YV Inter Fallback'; font-weight: 700; src: local('Arial Bold'), local('Arial-BoldMT'), local('Liberation Sans Bold'), local('LiberationSans-Bold'); ascent-override: 94.4723%; descent-override: 23.5229%; line-gap-override: 0%; size-adjust: 102.5432%; }`;
const UNTITLED_SERIF_FALLBACK_FONT_FACES = `
@font-face { font-family: 'YV Untitled Serif Fallback'; font-weight: 400; src: local('Times New Roman'), local('TimesNewRomanPSMT'), local('Liberation Serif'), local('LiberationSerif'); ascent-override: 92.8175%; descent-override: 23.7827%; line-gap-override: 0%; size-adjust: 105.5288%; }
@font-face { font-family: 'YV Untitled Serif Fallback'; font-weight: 500; src: local('Times New Roman'), local('TimesNewRomanPSMT'), local('Liberation Serif'), local('LiberationSerif'); ascent-override: 88.5802%; descent-override: 22.697%; line-gap-override: 0%; size-adjust: 110.5769%; }
@font-face { font-family: 'YV Untitled Serif Fallback'; font-weight: 700; src: local('Times New Roman Bold'), local('TimesNewRomanPS-BoldMT'), local('Liberation Serif Bold'), local('LiberationSerif-Bold'); ascent-override: 91.1586%; descent-override: 23.3577%; line-gap-override: 0%; size-adjust: 107.4492%; }`;

const GOOGLE_FONTS_IMPORT = `@import url('${GOOGLE_FONTS_STYLESHEET}') layer(yv-sdk-fonts);${INTER_FALLBACK_FONT_FACES}`;

function insertFontResource(ownerDocument: Document, resource: HTMLElement): void {
  const precedenceResources = ownerDocument.head.querySelectorAll(
    'link[rel="stylesheet"][data-precedence="yv-sdk-fonts"], style[data-precedence="yv-sdk-fonts"], style[data-yv-font-faces]',
  );
  const lastPrecedenceResource = precedenceResources.item(precedenceResources.length - 1);
  if (lastPrecedenceResource) {
    lastPrecedenceResource.after(resource);
    return;
  }

  const firstStylesheet = ownerDocument.head.querySelector('link[rel="stylesheet"], style');
  ownerDocument.head.insertBefore(resource, firstStylesheet);
}

function hasServerStyle(ownerDocument: Document, serverStyleHref: string): boolean {
  return ownerDocument.head.querySelector(`style[data-href~="${serverStyleHref}"]`) !== null;
}

function ensureFontStylesheet(
  ownerDocument: Document,
  href: string,
  serverStyleHref?: string,
): HTMLLinkElement | undefined {
  const existing = Array.from(
    ownerDocument.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ).find((link) => link.getAttribute('href') === href);
  if (existing) return existing;
  if (serverStyleHref && hasServerStyle(ownerDocument, serverStyleHref)) return undefined;

  const link = ownerDocument.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  insertFontResource(ownerDocument, link);
  return link;
}

/**
 * Installs `@font-face` rules once per document. Font faces declared inside a
 * shadow root are ignored, so these must live in the owning document.
 */
function ensureFontFaces(ownerDocument: Document, key: string, serverStyleHref: string, css: string): void {
  if (
    ownerDocument.head.querySelector(`style[data-yv-font-faces="${key}"]`) ||
    hasServerStyle(ownerDocument, serverStyleHref)
  ) {
    return;
  }

  const style = ownerDocument.createElement('style');
  style.dataset.yvFontFaces = key;
  style.textContent = css;
  insertFontResource(ownerDocument, style);
}

/** @internal Installs the base-font resources in a specific owning document. */
export function ensureBaseFonts(ownerDocument: Document): void {
  ensureFontStylesheet(ownerDocument, GOOGLE_FONTS_STYLESHEET, BASE_FONT_STYLE_HREF);
  ensureFontFaces(ownerDocument, 'inter-fallback', BASE_FONT_STYLE_HREF, INTER_FALLBACK_FONT_FACES);
}

function ensureBrandFontFallback(ownerDocument: Document): void {
  ensureFontFaces(
    ownerDocument,
    'untitled-serif-fallback',
    BRAND_FONT_FALLBACK_STYLE_HREF,
    UNTITLED_SERIF_FALLBACK_FONT_FACES,
  );
}

function removeBrandFontFallback(ownerDocument: Document): void {
  ownerDocument.head
    .querySelectorAll(
      `style[data-yv-font-faces="untitled-serif-fallback"], style[data-href~="${BRAND_FONT_FALLBACK_STYLE_HREF}"]`,
    )
    .forEach((style) => style.remove());
}

/**
 * The metric-matched Times fallback sits before Source Serif 4 in
 * `--yv-font-serif`, so it only stands in while Untitled Serif loads. When the
 * gated stylesheet or its font fails, remove the fallback so Source Serif 4
 * renders, as documented in ADR 0004. The failure is recorded on the link so
 * later mounts do not reinstall the fallback.
 */
function watchBrandFont(ownerDocument: Document, link: HTMLLinkElement): void {
  if (link.dataset.yvFontWatched !== undefined) return;
  link.dataset.yvFontWatched = '';

  const fail = () => {
    link.dataset.yvFontFailed = '';
    removeBrandFontFallback(ownerDocument);
  };
  const checkFontLoads = () => {
    ownerDocument.fonts?.load("1em 'Untitled Serif'").then((faces) => {
      if (!faces.some((face) => face.status === 'loaded')) fail();
    }, fail);
  };

  if (link.sheet) {
    checkFontLoads();
    return;
  }
  link.addEventListener('load', checkFontLoads, { once: true });
  link.addEventListener('error', fail, { once: true });
}

export interface YvFontsProps {
  /** Authorizes the optional Untitled Serif request; base fonts do not require it. */
  appKey?: string;
  /** Mirrors `ApiClient`'s `config.apiHost ?? 'api.youversion.com'` so staging keeps working. */
  apiHost?: string;
}

function ClientFontResource({
  resourceKey,
  install,
}: {
  resourceKey: string;
  install: (ownerDocument: Document) => void;
}): React.ReactElement | null {
  const [installedKey, setInstalledKey] = useState<string>();
  const installFromProbe = useCallback(
    (probe: HTMLTemplateElement | null) => {
      if (probe) {
        install(probe.ownerDocument);
        setInstalledKey(resourceKey);
      }
    },
    [install, resourceKey],
  );
  if (installedKey === resourceKey) return null;
  return <template ref={installFromProbe} />;
}

function subscribeToHydration(): () => void {
  return () => undefined;
}

function FontResource({
  resourceKey,
  install,
  serverResource,
}: {
  resourceKey: string;
  install: (ownerDocument: Document) => void;
  serverResource: React.ReactElement;
}): React.ReactElement | null {
  const serverOrHydrating = useSyncExternalStore(
    subscribeToHydration,
    () => false,
    () => true,
  );

  return serverOrHydrating ? (
    serverResource
  ) : (
    <ClientFontResource resourceKey={resourceKey} install={install} />
  );
}

/** Loads the public base fonts, and Inter's metric-matched fallback, for standalone and Provider-owned UI. */
export function YvBaseFonts(): React.ReactElement | null {
  return (
    <FontResource
      resourceKey={GOOGLE_FONTS_STYLESHEET}
      install={ensureBaseFonts}
      serverResource={
        <style href={BASE_FONT_STYLE_HREF} precedence="yv-sdk-fonts">
          {GOOGLE_FONTS_IMPORT}
        </style>
      }
    />
  );
}

function BrandFonts({ href }: { href: string }): React.ReactElement {
  const install = useCallback(
    (ownerDocument: Document) => {
      const link = ensureFontStylesheet(ownerDocument, href);
      if (!link) return;
      if (link.dataset.yvFontFailed === undefined) ensureBrandFontFallback(ownerDocument);
      watchBrandFont(ownerDocument, link);
    },
    [href],
  );
  return (
    <FontResource
      resourceKey={href}
      install={install}
      serverResource={
        <>
          <link rel="stylesheet" href={href} precedence="yv-sdk-fonts" />
          {/*
            Own precedence: React merges same-precedence styles into one tag, and
            removeBrandFontFallback must not delete the base fonts with it.
          */}
          <style href={BRAND_FONT_FALLBACK_STYLE_HREF} precedence="yv-sdk-brand-font-fallback">
            {UNTITLED_SERIF_FALLBACK_FONT_FACES}
          </style>
        </>
      }
    />
  );
}

/**
 * Loads the SDK's document-owned fonts. Inter and Source Serif 4 come from the
 * public Google Fonts stylesheet; Untitled Serif comes from the gated Fonts API
 * stylesheet when an app key is available.
 *
 * Sibling to `<YvStyles />` and the SDK's first runtime-value-dependent
 * stylesheet: the URL needs the app key, which is only known at render time, so
 * it cannot live in the build-time-frozen `__YV_STYLES__` blob.
 *
 * Server rendering and hydration use React resources so late Suspense segments
 * carry the gated dependency while the public base-font import stays
 * non-blocking. Fresh client mounts switch to an ordinary document-owned
 * stylesheet, deduped by `href`. The inert probe discovers the correct owner
 * document for same-origin iframes without creating React's stylesheet-
 * suspension promise.
 */
export function YvFonts({
  appKey,
  apiHost = 'api.youversion.com',
}: YvFontsProps): React.ReactElement {
  const brandFontHref = appKey?.trim()
    ? `https://${apiHost}/v1/fonts/${UNTITLED_SERIF_FONT_ID}/stylesheet?app_key=${encodeURIComponent(appKey)}`
    : undefined;

  return (
    <>
      <YvBaseFonts />
      {brandFontHref ? <BrandFonts href={brandFontHref} /> : null}
    </>
  );
}
