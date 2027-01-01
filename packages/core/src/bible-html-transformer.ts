const NON_BREAKING_SPACE = '\u00A0';

const FOOTNOTE_KEY_ATTR = 'data-footnote-key';

const TRANSFORMED_ATTR = 'data-yv-transformed';

const NEEDS_SPACE_BEFORE = /^[^\s.,;:!?)}\]'"'»›]/;

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

const ALLOWED_TAGS = new Set([
  'div',
  'p',
  'span',
  'sup',
  'sub',
  'em',
  'strong',
  'i',
  'b',
  'small',
  'br',
  'section',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
]);

const DROP_ENTIRELY_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'template',
  'link',
  'meta',
  'base',
  'noscript',
]);

const ALLOWED_ATTRS = new Set(['class', 'v', 'colspan', 'rowspan', 'dir', 'usfm']);

const FOOTNOTE_ANCHOR_ATTR = 'data-verse-footnote';

const FOOTNOTE_CONTENT_ATTR = 'data-verse-footnote-content';

const FOOTNOTE_DATA_ATTRS = new Set([FOOTNOTE_ANCHOR_ATTR, FOOTNOTE_CONTENT_ATTR]);

type SanitizeMode = 'passage' | 'footnote';

// Other data-* attributes stay because consumers style and query them (for
// example data-slot), and they carry no behavior. SDK-internal names are
// reserved so a passage cannot plant them. The transformed marker stays so
// re-transforming output is idempotent; footnote content is re-sanitized as
// HTML instead of trusted, and cannot nest further footnote anchors.
function isAllowedDataAttr(name: string, mode: SanitizeMode): boolean {
  if (!name.startsWith('data-')) return false;
  if (name === FOOTNOTE_KEY_ATTR) return false;
  if (name.startsWith('data-yv-') && name !== TRANSFORMED_ATTR) return false;
  if (mode === 'footnote' && (FOOTNOTE_DATA_ATTRS.has(name) || name === TRANSFORMED_ATTR)) {
    return false;
  }
  return true;
}

export type TextDirection = 'ltr' | 'rtl';

function topLevelElements(doc: Document): Element[] {
  return doc.body ? Array.from(doc.body.children) : [];
}

function resolveTextDirection(roots: Element[]): TextDirection | undefined {
  if (roots.length === 0) return undefined;

  const directions = roots.map((root) => root.getAttribute('dir'));
  if (directions.every((direction) => direction === 'ltr')) return 'ltr';
  if (directions.every((direction) => direction === 'rtl')) return 'rtl';
  return undefined;
}

function sanitizeBibleHtmlTree(root: ParentNode, mode: SanitizeMode): void {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    // SVG and MathML elements keep lowercase tag names and their own parsing
    // rules, so anything outside the HTML namespace is dropped with its text.
    if (el.namespaceURI !== HTML_NAMESPACE || DROP_ENTIRELY_TAGS.has(el.localName)) {
      el.remove();
      continue;
    }

    if (!ALLOWED_TAGS.has(el.localName)) {
      el.replaceWith(...Array.from(el.childNodes));
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (!ALLOWED_ATTRS.has(name) && !isAllowedDataAttr(name, mode)) {
        el.removeAttribute(attr.name);
      }
    }

    const footnoteContent = el.getAttribute(FOOTNOTE_CONTENT_ATTR);
    if (footnoteContent !== null) {
      el.setAttribute(
        FOOTNOTE_CONTENT_ATTR,
        sanitizeFootnoteHtml(footnoteContent, el.ownerDocument),
      );
    }
  }
}

// Footnote content is rendered as HTML by consumers, so it must pass the same
// allowlist as passage markup. An inert template avoids a full parse per note.
function sanitizeFootnoteHtml(html: string, doc: Document): string {
  const template = doc.createElement('template');
  template.innerHTML = html;
  sanitizeBibleHtmlTree(template.content, 'footnote');
  return template.innerHTML;
}

/**
 * Options for transforming Bible HTML. Requires DOM adapter functions
 * to parse and serialize HTML, making the transformer runtime-agnostic.
 */
export type TransformBibleHtmlOptions = {
  /** Parses an HTML string into a DOM Document */
  parseHtml: (html: string) => Document;
  /**
   * Serializes only the sanitized body contents, e.g. `doc.body.innerHTML`.
   * Do not include the head or document/body elements; they are not sanitized.
   */
  serializeHtml: (doc: Document) => string;
};

/**
 * The result of transforming Bible HTML.
 *
 * The returned HTML is self-contained — footnote data is embedded as attributes:
 * - `data-verse-footnote="KEY"` marks the footnote position
 * - `data-verse-footnote-content="HTML"` contains the footnote's inner HTML
 *
 * Consumers can access verse context by walking up from a footnote anchor
 * to `.closest('.yv-v[v]')`.
 *
 * Sanitization: when the serializer returns only the sanitized body contents,
 * `html` and every `data-verse-footnote-content` value pass the same tag and
 * attribute allowlist, so both are safe to inject as HTML. Input
 * `data-footnote-key` and `data-yv-*` attributes (except `data-yv-transformed`)
 * are removed; footnote content also has no `data-verse-footnote`,
 * `data-verse-footnote-content`, or `data-yv-transformed` attributes.
 */
export type TransformedBibleHtml = {
  /** The transformed HTML with footnotes replaced by marker elements */
  html: string;
  /** The shared direction of every top-level Bible content root, when explicit. */
  direction?: TextDirection;
};

function wrapVerseContent(doc: Document): void {
  const verseBlockSelector =
    '.p, p, .d, .q, .q1, .q2, .q3, .q4, .qm, .qm1, .qm2, .qm3, .qm4, .qr, .qc, .m, .mi, .pi, .pi1, .pi2, .pi3, .pi4, .pc, .pr, .pm, .pmo, .pmc, .pmr, .li, .li1, .li2, .li3, .li4';
  function wrapParagraphContent(doc: Document, paragraph: Element, verseNum: string): void {
    const children = Array.from(paragraph.childNodes);
    if (children.length === 0) return;

    const wrapper = doc.createElement('span');
    wrapper.className = 'yv-v';
    wrapper.setAttribute('v', verseNum);

    const firstChild = children[0];
    if (firstChild) {
      paragraph.insertBefore(wrapper, firstChild);
    }
    children.forEach((child) => {
      wrapper.appendChild(child);
    });
  }

  function wrapParagraphsUntilBoundary(
    doc: Document,
    verseNum: string,
    startParagraph: Element | null,
    endParagraph?: Element | null,
  ): void {
    if (!startParagraph) return;

    let currentParagraph: Element | null = startParagraph.nextElementSibling;

    while (currentParagraph && currentParagraph !== endParagraph) {
      const isHeading =
        currentParagraph.classList.contains('yv-h') ||
        currentParagraph.matches(
          '.s1, .s2, .s3, .s4, .ms, .ms1, .ms2, .ms3, .ms4, .mr, .sp, .sr, .qa, .r',
        );
      if (isHeading) {
        currentParagraph = currentParagraph.nextElementSibling;
        continue;
      }

      if (currentParagraph.querySelector('.yv-v[v]')) break;

      if (currentParagraph.matches(verseBlockSelector)) {
        wrapParagraphContent(doc, currentParagraph, verseNum);
      }

      currentParagraph = currentParagraph.nextElementSibling;
    }
  }

  function handleParagraphWrapping(
    doc: Document,
    currentParagraph: Element | null,
    nextParagraph: Element | null,
    verseNum: string,
  ): void {
    if (!currentParagraph) return;

    if (!nextParagraph) {
      wrapParagraphsUntilBoundary(doc, verseNum, currentParagraph);
      return;
    }

    if (currentParagraph !== nextParagraph) {
      wrapParagraphsUntilBoundary(doc, verseNum, currentParagraph, nextParagraph);
    }
  }

  function processVerseMarker(marker: Element, index: number, markers: Element[]): void {
    const verseNum = marker.getAttribute('v');
    if (!verseNum) return;

    const nextMarker = markers[index + 1];

    const nodesToWrap = collectNodesBetweenMarkers(marker, nextMarker);
    if (nodesToWrap.length === 0) return;

    const currentParagraph = marker.closest(verseBlockSelector);
    const nextParagraph = nextMarker?.closest(verseBlockSelector) || null;
    const doc = marker.ownerDocument;

    wrapNodesInVerse(marker, verseNum, nodesToWrap);
    handleParagraphWrapping(doc, currentParagraph, nextParagraph, verseNum);
  }

  function wrapNodesInVerse(marker: Element, verseNum: string, nodes: Node[]): void {
    const wrapper = marker.ownerDocument.createElement('span');
    wrapper.className = 'yv-v';
    wrapper.setAttribute('v', verseNum);

    const firstNode = nodes[0];
    if (firstNode) {
      marker.parentNode?.insertBefore(wrapper, firstNode);
    }

    nodes.forEach((node) => {
      wrapper.appendChild(node);
    });
    marker.remove();
  }

  function asElement(node: Node): Element | null {
    // SAFETY: nodeType 1 is an Element. TypeScript's Node union does not narrow
    // on nodeType, and instanceof Element fails across JSDOM/window realms.
    return node.nodeType === 1 ? (node as Element) : null;
  }

  function shouldStopCollecting(node: Node, endMarker: Element | undefined): boolean {
    if (node === endMarker) return true;
    const element = asElement(node);
    if (endMarker && element?.contains(endMarker)) return true;
    return false;
  }

  function shouldSkipNode(node: Node): boolean {
    return asElement(node)?.classList.contains('yv-h') === true;
  }

  function collectNodesBetweenMarkers(
    startMarker: Element,
    endMarker: Element | undefined,
  ): Node[] {
    const nodes: Node[] = [];
    let current: Node | null = startMarker.nextSibling;

    while (current && !shouldStopCollecting(current, endMarker)) {
      if (shouldSkipNode(current)) {
        current = current.nextSibling;
        continue;
      }
      nodes.push(current);
      current = current.nextSibling;
    }

    return nodes;
  }

  const verseMarkers = Array.from(doc.querySelectorAll('.yv-v[v]'));
  verseMarkers.forEach(processVerseMarker);
}

function assignFootnoteKeys(footnotes: Element[]): void {
  let introIdx = 0;
  footnotes.forEach((fn) => {
    const verseNum = fn.closest('.yv-v[v]')?.getAttribute('v');
    fn.setAttribute(FOOTNOTE_KEY_ATTR, verseNum ?? `intro-${introIdx++}`);
  });
}

function replaceFootnotesWithAnchors(doc: Document, footnotes: Element[]): void {
  for (const fn of footnotes) {
    const key = fn.getAttribute(FOOTNOTE_KEY_ATTR);
    if (!key) continue;

    const prev = fn.previousSibling;
    const next = fn.nextSibling;

    const prevText = prev?.textContent ?? '';
    const nextText = next?.textContent ?? '';

    const prevNeedsSpace = prevText.length > 0 && !/\s$/.test(prevText);
    const nextNeedsSpace = nextText.length > 0 && NEEDS_SPACE_BEFORE.test(nextText);

    if (prevNeedsSpace && nextNeedsSpace && fn.parentNode) {
      fn.parentNode.insertBefore(doc.createTextNode(' '), fn);
    }

    const anchor = doc.createElement('span');
    anchor.setAttribute(FOOTNOTE_ANCHOR_ATTR, key);
    anchor.setAttribute(FOOTNOTE_CONTENT_ATTR, sanitizeFootnoteHtml(fn.innerHTML, doc));
    fn.replaceWith(anchor);
  }
}

function addNbspToVerseLabels(doc: Document): void {
  doc.querySelectorAll('.yv-vlbl, .va').forEach((label) => {
    const text = label.textContent || '';
    if (!text.endsWith(NON_BREAKING_SPACE)) {
      label.textContent = text + NON_BREAKING_SPACE;
    }
  });
}

function fixIrregularTables(doc: Document): void {
  doc.querySelectorAll('table').forEach((table) => {
    const rows = table.querySelectorAll('tr');
    if (rows.length === 0) return;

    let maxColumns = 0;
    rows.forEach((row) => {
      let count = 0;
      row.querySelectorAll('td, th').forEach((cell) => {
        count += parseInt(cell.getAttribute('colspan') || '1', 10);
      });
      maxColumns = Math.max(maxColumns, count);
    });

    if (maxColumns > 1) {
      rows.forEach((row) => {
        const cells = row.querySelectorAll('td, th');
        if (cells.length === 1) {
          const existing = parseInt(cells[0]!.getAttribute('colspan') || '1', 10);
          if (existing < maxColumns) {
            cells[0]!.setAttribute('colspan', maxColumns.toString());
          }
        }
      });
    }
  });
}

/**
 * Transforms Bible HTML by cleaning up verse structure, extracting footnotes,
 * and replacing them with self-contained anchor elements.
 *
 * Footnote data is embedded directly in the HTML via attributes:
 * - `data-verse-footnote="KEY"` — the footnote key (verse number or `intro-N`)
 * - `data-verse-footnote-content="HTML"` — the footnote's inner HTML content
 *
 * Verse context is available by walking up from a footnote anchor:
 * `anchor.closest('.yv-v[v]')` returns the verse wrapper (null for intro footnotes).
 *
 * Sanitization: input is treated as untrusted. Disallowed tags, SVG/MathML,
 * `on*` handlers, and non-allowlisted attributes are removed. Footnote content
 * already present in input (`data-verse-footnote-content`) is sanitized the same
 * way. With a serializer that returns only the sanitized body contents, the output
 * and its footnote content are safe to inject as HTML. The head and document/body
 * elements are not sanitized and must not be included in the serialized output. Input
 * `data-footnote-key` and `data-yv-*` attributes (except `data-yv-transformed`)
 * are removed. Other `data-*` attributes are kept.
 *
 * @param html - The raw Bible HTML from the YouVersion API
 * @param options - DOM adapter options for parsing and serializing HTML
 * @returns The transformed HTML
 *
 * @example
 * ```ts
 * import { transformBibleHtml } from '@youversion/platform-core';
 *
 * const result = transformBibleHtml(rawHtml, {
 *   parseHtml: (html) => new DOMParser().parseFromString(html, 'text/html'),
 *   serializeHtml: (doc) => doc.body.innerHTML,
 * });
 *
 * console.log(result.html); // Clean HTML with self-contained footnote anchors
 * ```
 */
export function transformBibleHtml(
  html: string,
  options: TransformBibleHtmlOptions,
): TransformedBibleHtml {
  const doc = options.parseHtml(html);

  sanitizeBibleHtmlTree(doc.body ?? doc.documentElement, 'passage');

  // A nonbreaking space would give an empty introduction end marker a full line.
  for (const marker of doc.querySelectorAll('.ie')) {
    if (marker.textContent.trim() !== '') continue;
    // Clear only text so inline elements and footnote anchors survive.
    const walker = doc.createTreeWalker(marker);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === node.TEXT_NODE) node.nodeValue = '';
    }
  }

  // Only trust the marker when every top-level element carries it. A nested or
  // partially-marked fragment (transformed HTML concatenated with raw HTML, or
  // an untrusted data-yv-transformed preserved by the data-* allowlist) must
  // still run verse wrapping and footnote extraction.
  const roots = topLevelElements(doc);
  if (roots.length > 0 && roots.every((el) => el.hasAttribute(TRANSFORMED_ATTR))) {
    // Older transformed output predates alternate-label spacing. Backfill it
    // without repeating verse wrapping or footnote extraction.
    addNbspToVerseLabels(doc);
    return { html: options.serializeHtml(doc), direction: resolveTextDirection(roots) };
  }

  wrapVerseContent(doc);

  const footnotes = Array.from(doc.querySelectorAll('.yv-n.f, .yv-n.fe'));
  assignFootnoteKeys(footnotes);
  replaceFootnotesWithAnchors(doc, footnotes);

  addNbspToVerseLabels(doc);
  fixIrregularTables(doc);

  // Mark every top-level element so a later re-transform can tell the whole
  // fragment came from here, not just its first sibling.
  for (const el of topLevelElements(doc)) {
    el.setAttribute(TRANSFORMED_ATTR, '');
  }

  const transformedHtml = options.serializeHtml(doc);
  return { html: transformedHtml, direction: resolveTextDirection(topLevelElements(doc)) };
}

/**
 * Transforms Bible HTML for browser environments using the native DOMParser API.
 *
 * @param html - The raw Bible HTML from the YouVersion API
 * @returns The transformed HTML
 *
 * @example
 * ```ts
 * import { transformBibleHtmlForBrowser } from '@youversion/platform-core/browser';
 *
 * const result = transformBibleHtmlForBrowser(rawHtml);
 * console.log(result.html); // Clean HTML with self-contained footnote anchors
 * ```
 */
export function transformBibleHtmlForBrowser(html: string): TransformedBibleHtml {
  if (!globalThis.DOMParser) {
    throw new Error('DOMParser is required to transform Bible HTML in browser environments');
  }

  return transformBibleHtml(html, {
    parseHtml: (h) => new DOMParser().parseFromString(h, 'text/html'),
    serializeHtml: (doc) => doc.body.innerHTML,
  });
}
