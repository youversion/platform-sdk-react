/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { transformBibleHtml, transformBibleHtmlForBrowser } from './bible-html-transformer';

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function toAttr(html: string): string {
  return html.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function footnoteContent(doc: Document, key: string): string | null | undefined {
  return doc
    .querySelector(`[data-verse-footnote="${key}"]`)
    ?.getAttribute('data-verse-footnote-content');
}

function createAdapters() {
  return {
    parseHtml: (html: string) => new DOMParser().parseFromString(html, 'text/html'),
    serializeHtml: (doc: Document) => doc.body.innerHTML,
  };
}

it('collapses whitespace-only introduction markers without altering labels or inline markup', () => {
  const html =
    '<div class="ie"> &nbsp; </div><div class="ie">A&nbsp;B</div><div class="ie"><span class="it">C</span></div>';
  const doc = parse(transformBibleHtmlForBrowser(html).html);
  const markers = doc.querySelectorAll('.ie');
  expect(Array.from(markers, (marker) => marker.textContent)).toEqual(['', 'A\u00a0B', 'C']);
  expect(doc.querySelector('.ie .it')?.textContent).toBe('C');

  const previous = '<div class="ie" data-yv-transformed=""><span class="it">&nbsp;</span></div>';
  expect(
    parse(transformBibleHtmlForBrowser(previous).html).querySelector('.ie .it')?.textContent,
  ).toBe('');
});

it('keeps mixed footnotes and endnotes in source order without extracting cross-references', () => {
  const html = `<div class="p">
    <span class="yv-v" v="1"></span>First<span class="yv-n fe"><span class="fr">5.1 </span><span class="ft" onclick="unused()">Endnote</span></span>
    and second<span class="yv-n f"><span class="fr">5.1 </span><span class="ft">Footnote</span></span>.
    <span class="yv-n x"><span class="xt">Rev 1:1</span></span>
    <span class="yv-v" v="2"></span>Next verse<span class="yv-n fe"><span class="ft">Outside range</span></span>.
  </div>`;

  const doc = parse(transformBibleHtmlForBrowser(html).html);
  const notes = doc.querySelectorAll('.yv-v[v="1"] [data-verse-footnote]');
  expect(Array.from(notes, (note) => note.getAttribute('data-verse-footnote-content'))).toEqual([
    '<span class="fr">5.1 </span><span class="ft">Endnote</span>',
    '<span class="fr">5.1 </span><span class="ft">Footnote</span>',
  ]);
  expect(doc.querySelector('.yv-n.x .xt')?.textContent).toBe('Rev 1:1');
  expect(Array.from(notes, (note) => note.getAttribute('data-verse-footnote'))).toEqual(['1', '1']);
  expect(footnoteContent(doc, '2')).toBe('<span class="ft">Outside range</span>');
});

describe('transformBibleHtml - intro chapter footnotes', () => {
  it('should create data-verse-footnote anchors with intro keys for orphaned footnotes', () => {
    const html = `
      <div>
        <div class="ip">Some intro text<span class="yv-n f"><span class="ft">First note</span></span> and more text<span class="yv-n f"><span class="ft">Second note</span></span>.</div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote="intro-0"');
    expect(result.html).toContain('data-verse-footnote="intro-1"');
    expect(result.html).not.toContain('yv-n f');
  });

  it('should preserve footnote content in data-verse-footnote-content attribute', () => {
    const html = `
      <div>
        <div class="ip">Text<span class="yv-n f"><span class="ft">See Rashi</span></span> more.</div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote-content=');
    expect(result.html).toContain('See Rashi');
  });

  it('should not interfere with regular verse footnotes when mixed', () => {
    const html = `
      <div>
        <div class="ip">Intro text<span class="yv-n f"><span class="ft">Intro note</span></span>.</div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text<span class="yv-n f"><span class="ft">Verse note</span></span>.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote="intro-0"');
    expect(result.html).toContain('data-verse-footnote="1"');
    expect(result.html).toContain('Intro note');
    expect(result.html).toContain('Verse note');
  });

  it('should insert space when orphaned footnote is between two words', () => {
    const html = `
      <div>
        <div class="ip">overcome<span class="yv-n f"><span class="ft">Note</span></span>it.</div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('overcome ');
    expect(result.html).not.toMatch(/overcome<span data-verse-footnote/);
  });

  it('should not insert space when orphaned footnote is followed by punctuation', () => {
    const html = `
      <div>
        <div class="ip">overcome<span class="yv-n f"><span class="ft">Note</span></span>.</div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('overcome .');
  });
});

describe('transformBibleHtml - verse wrapping', () => {
  it('assigns poetry continuation lines to their verse without swallowing headings or the next verse', () => {
    const html = `<div>
      <div class="d"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>A Psalm of David.</div>
      <div class="q1">The Lord is my shepherd;</div>
      <div class="q2">I shall not want.</div>
      <div class="q1"><span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>He makes me lie down</div>
      <div class="q2">beside quiet waters.</div>
      <div class="s1">A heading</div>
      <div class="q1"><span class="yv-v" v="3"></span><span class="yv-vlbl">3</span>He restores my soul.</div>
      <div class="q2">He guides me.</div>
    </div>`;
    const result = transformBibleHtml(html, createAdapters());
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(
      [...doc.querySelectorAll('.yv-v[v]')].map((node) => [
        node.getAttribute('v'),
        node.textContent?.trim(),
      ]),
    ).toEqual([
      ['1', '1\u00a0A Psalm of David.'],
      ['1', 'The Lord is my shepherd;'],
      ['1', 'I shall not want.'],
      ['2', '2\u00a0He makes me lie down'],
      ['2', 'beside quiet waters.'],
      ['3', '3\u00a0He restores my soul.'],
      ['3', 'He guides me.'],
    ]);
    expect(doc.querySelector('.s1')?.closest('.yv-v')).toBeNull();
  });

  it('should wrap verse content in .yv-v[v] elements', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse one text.
        </div>
        <div class="p">
          <span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>Verse two text.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toMatch(/<span class="yv-v" v="1">/);
    expect(result.html).toMatch(/<span class="yv-v" v="2">/);
    expect(result.html).not.toContain('<span class="yv-v" v="1"></span>');
  });

  it('should not wrap heading elements inside verse content', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Text before heading
        </div>
        <div class="s1">A Heading</div>
        <div class="p">
          <span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>Text after heading
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const heading = doc.querySelector('.s1');
    expect(heading).not.toBeNull();
    expect(heading!.closest('.yv-v')).toBeNull();
  });
});

describe('transformBibleHtml - addNbspToVerseLabels', () => {
  it('should add non-breaking space after verse labels', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const label = doc.querySelector('.yv-vlbl');
    expect(label).not.toBeNull();
    expect(label!.textContent).toContain('\u00A0');
  });

  it('adds non-breaking space after alternate verse labels', () => {
    const result = transformBibleHtml(
      '<div><div class="p"><span class="yv-v" v="2"></span><span class="va">2a</span>Text.</div></div>',
      createAdapters(),
    );

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelector('.va')?.textContent).toBe('2a\u00A0');
  });

  it('should not duplicate non-breaking space if already present', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1\u00A0</span>Verse text.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const label = doc.querySelector('.yv-vlbl');
    const text = label!.textContent ?? '';
    const count = (text.match(/\u00A0/g) || []).length;
    expect(count).toBeLessThanOrEqual(1);
  });
});

describe('transformBibleHtml - fixIrregularTables', () => {
  it('should set colspan on single-cell rows in multi-column tables', () => {
    const html = `
      <div>
        <table>
          <tr><td>Header Col 1</td><td>Header Col 2</td></tr>
          <tr><td>Single cell spanning full width</td></tr>
        </table>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const singleCell = doc.querySelector('tr:nth-child(2) td');
    expect(singleCell).not.toBeNull();
    expect(singleCell!.getAttribute('colspan')).toBe('2');
  });
});

describe('transformBibleHtml - data attributes', () => {
  it('should include data-verse-footnote attribute with verse key', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text<span class="yv-n f"><span class="ft">Note</span></span>.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote="1"');
  });

  it('should include data-verse-footnote-content attribute with footnote HTML', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text<span class="yv-n f"><span class="ft">See Rashi</span></span>.
        </div>
      </div>
    `;

    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote-content=');
    expect(result.html).toContain('See Rashi');
  });

  it('should still run parseHtml when sanitize is not provided', () => {
    const html = '<div>Test</div>';
    let called = false;

    transformBibleHtml(html, {
      parseHtml: (h) => {
        called = true;
        return new DOMParser().parseFromString(h, 'text/html');
      },
      serializeHtml: (doc) => doc.body.innerHTML,
    });

    expect(called).toBe(true);
  });
});

describe('transformBibleHtmlForBrowser', () => {
  it('should transform HTML using native DOMParser', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text<span class="yv-n f"><span class="ft">Note</span></span>.
        </div>
      </div>
    `;

    const result = transformBibleHtmlForBrowser(html);

    expect(result.html).toBeDefined();
    expect(result.html).toContain('data-verse-footnote="1"');
  });

  it('should return same result as transformBibleHtml with browser adapters', () => {
    const html = `
      <div>
        <div class="p">
          <span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text.
        </div>
      </div>
    `;

    const result1 = transformBibleHtmlForBrowser(html);
    const result2 = transformBibleHtml(html, createAdapters());

    expect(result1.html).toBe(result2.html);
  });

  it('should handle empty HTML', () => {
    const result = transformBibleHtmlForBrowser('');

    expect(result.html).toBeDefined();
  });
});

describe('transformBibleHtml - return type', () => {
  it('should return html property', () => {
    const html = '<div>Test</div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result).toHaveProperty('html');
    expect(result.html).toEqual(expect.any(String));
  });

  it('should not have notes or rawHtml properties', () => {
    const html = '<div>Test</div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result).not.toHaveProperty('notes');
    expect(result).not.toHaveProperty('rawHtml');
  });
});

it.each([
  ['ltr', 'ltr'],
  ['rtl', 'rtl'],
] as const)('resolves a shared valid %s root direction', (dir, direction) => {
  const result = transformBibleHtml(`<div dir="${dir}"><p>Text</p></div>`, createAdapters());

  expect(result.direction).toBe(direction);
});

it.each([
  ['missing', '<div><p>Text</p></div>'],
  ['invalid', '<div dir="auto"><p>Text</p></div>'],
  ['mixed', '<div dir="ltr">One</div><div dir="rtl">Two</div>'],
])('does not resolve %s root directions', (_label, html) => {
  const result = transformBibleHtml(html, createAdapters());

  expect(result.direction).toBeUndefined();
});

it('preserves direction when transforming an already transformed fragment', () => {
  const first = transformBibleHtml('<div dir="rtl"><p>Text</p></div>', createAdapters());
  const second = transformBibleHtml(first.html, createAdapters());

  expect(second.direction).toBe('rtl');
});

describe('transformBibleHtml - sanitization', () => {
  it('should remove script tags entirely', () => {
    const html = '<p>Safe text</p><script>alert("XSS")</script>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('script');
    expect(result.html).not.toContain('alert');
    expect(result.html).toContain('Safe text');
  });

  it('should remove img tags (not in allowlist)', () => {
    const html = '<p>Text</p><img src="x" onerror="alert(\'XSS\')" />';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('img');
    expect(result.html).not.toContain('onerror');
    expect(result.html).toContain('Text');
  });

  it('should strip onclick attribute but preserve element and text', () => {
    const html = '<p onclick="alert(\'XSS\')">Click me</p>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('onclick');
    // Tag-boundary match so we don't accept a false positive like `<pre`.
    expect(result.html).toMatch(/<p(?:\s[^>]*)?>Click me<\/p>/);
  });

  it('should unwrap anchor tags (not in allowlist) preserving text', () => {
    const html = '<p><a href="javascript:alert(\'XSS\')">Link</a></p>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('<a');
    expect(result.html).not.toContain('href');
    expect(result.html).toContain('Link');
  });

  it('should remove svg tags entirely', () => {
    const html = '<p>Text</p><svg onload="alert(1)"><circle></circle></svg>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('svg');
    expect(result.html).not.toContain('onload');
    expect(result.html).not.toContain('circle');
    expect(result.html).toContain('Text');
  });

  it('should strip style attribute from allowed tags', () => {
    const html = '<div style="background:url(javascript:alert(1))">text</div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('style');
    expect(result.html).toContain('<div');
    expect(result.html).toContain('text');
  });

  it('should preserve safe Bible HTML with allowed tags, classes, and attributes', () => {
    const html = `
      <div class="p">
        <span class="wj">Jesus said</span>
      </div>
      <table><tr><td colspan="2">Cell</td></tr></table>
    `;
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('class="p"');
    expect(result.html).toContain('class="wj"');
    expect(result.html).toContain('colspan="2"');
    expect(result.html).toMatch(/<table(?:\s[^>]*)?>/);
  });

  it('should unwrap unknown custom elements preserving text', () => {
    const html = '<p><custom-element>text</custom-element></p>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('custom-element');
    expect(result.html).toContain('text');
  });

  it('should remove iframe tags entirely', () => {
    const html = '<p>Text</p><iframe src="https://evil.com"></iframe>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).not.toContain('iframe');
    expect(result.html).toContain('Text');
  });

  it('should preserve data-* attributes', () => {
    const html = '<div data-slot="verse-container" data-custom="value">Content</div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-slot="verse-container"');
    expect(result.html).toContain('data-custom="value"');
  });

  it('should sanitize planted footnote content and strip reserved attributes from raw and transformed input', () => {
    const raw = `<div class="p" data-footnote-key="1" data-yv-sdk="" data-yv-shadow-host="" data-slot="keep"><span class="yv-v" v="1"></span>Text<span data-verse-footnote="1" data-verse-footnote-content="${toAttr('<img src=x onerror=alert(1)>Planted')}"></span></div>`;
    const rawDoc = parse(transformBibleHtml(raw, createAdapters()).html);
    const rawRoot = rawDoc.body.firstElementChild;

    expect(footnoteContent(rawDoc, '1')).toBe('Planted');
    expect(rawRoot?.hasAttribute('data-footnote-key')).toBe(false);
    expect(rawRoot?.hasAttribute('data-yv-sdk')).toBe(false);
    expect(rawRoot?.hasAttribute('data-yv-shadow-host')).toBe(false);
    expect(rawRoot?.getAttribute('data-slot')).toBe('keep');
    expect(rawRoot?.hasAttribute('data-yv-transformed')).toBe(true);

    const plantedNote =
      '<span class="ft" onclick="alert(1)" data-yv-transformed="" data-slot="n">Note</span><script>alert(1)</script><img src=x onerror=alert(1)><span data-verse-footnote="2" data-verse-footnote-content="x" data-footnote-key="2">Nested</span>';
    const transformed = `<div data-yv-transformed=""><span class="yv-v" v="1">Text<span data-verse-footnote="1" data-verse-footnote-content="${toAttr(plantedNote)}"></span></span></div>`;
    const transformedDoc = parse(transformBibleHtml(transformed, createAdapters()).html);

    expect(footnoteContent(transformedDoc, '1')).toBe(
      '<span class="ft" data-slot="n">Note</span><span>Nested</span>',
    );
    expect(transformedDoc.querySelectorAll('[data-verse-footnote]')).toHaveLength(1);
  });

  it('should block footnote content bypasses and stay stable when transformed again', () => {
    const bypasses: Array<[payload: string, expected: string]> = [
      ['<svg><script>alert(1)</script></svg>Safe', 'Safe'],
      ['<math><mtext><img src=x onerror=alert(1)></mtext><mi>x</mi></math>Safe', 'Safe'],
      ['<span ONCLICK="alert(1)" OnMouseOver="alert(1)">Safe</span>', '<span>Safe</span>'],
      ['<span &#111;nclick="alert(1)">Safe</span>', '<span>Safe</span>'],
      ['&lt;img src=x onerror=alert(1)&gt;', '&lt;img src=x onerror=alert(1)&gt;'],
      ['<a href="javascript:alert(1)">Safe</a>', 'Safe'],
      [
        '<span class="ft" style="background:url(javascript:alert(1))" href="javascript:alert(1)" src="data:text/html,x">Safe</span>',
        '<span class="ft">Safe</span>',
      ],
      ['<img src="data:image/svg+xml,<svg onload=alert(1)>">Safe', 'Safe'],
    ];

    for (const [payload, expected] of bypasses) {
      const html = `<div data-yv-transformed=""><span data-verse-footnote="1" data-verse-footnote-content="${toAttr(payload)}"></span></div>`;
      const first = transformBibleHtml(html, createAdapters());
      const second = transformBibleHtml(first.html, createAdapters());

      expect(footnoteContent(parse(first.html), '1'), payload).toBe(expected);
      expect(second.html, payload).toBe(first.html);
    }

    const genuine =
      '<div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Text<span class="yv-n f"><span class="fr">1:1 </span><span class="ft">A <em>note</em> <span data-verse-footnote="9">n</span></span></span>.</div>';
    const first = transformBibleHtml(genuine, createAdapters());
    const second = transformBibleHtml(first.html, createAdapters());

    expect(footnoteContent(parse(first.html), '1')).toBe(
      '<span class="fr">1:1 </span><span class="ft">A <em>note</em> <span>n</span></span>',
    );
    expect(second.html).toBe(first.html);
  });

  it('should preserve dir attribute for RTL support', () => {
    const html = '<div dir="rtl"><p class="p">Hebrew text</p></div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('dir="rtl"');
  });
});

describe('transformBibleHtml - idempotency', () => {
  it('backfills alternate labels in marked legacy output without changing existing spacing or anchors', () => {
    const html =
      '<div data-yv-transformed dir="rtl"><span class="yv-v" v="2"><span class="yv-vlbl">2&nbsp;</span><span class="va">2a</span>Text<span data-verse-footnote="2" data-verse-footnote-content="A note"></span></span></div>' +
      '<span class="va" data-yv-transformed dir="rtl">3a</span>';
    const first = transformBibleHtml(html, createAdapters());

    expect(first.html).toBe(
      '<div data-yv-transformed="" dir="rtl"><span class="yv-v" v="2"><span class="yv-vlbl">2&nbsp;</span><span class="va">2a&nbsp;</span>Text<span data-verse-footnote="2" data-verse-footnote-content="A note"></span></span></div>' +
        '<span class="va" data-yv-transformed="" dir="rtl">3a&nbsp;</span>',
    );
    expect(first.direction).toBe('rtl');
    expect(transformBibleHtml(first.html, createAdapters())).toEqual(first);
  });

  it('should add data-yv-transformed marker after transforming', () => {
    const html =
      '<div><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Text.</div></div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-yv-transformed');
  });

  it('should short-circuit when HTML is already transformed', () => {
    const html =
      '<div><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Text.</div></div>';
    const first = transformBibleHtml(html, createAdapters());
    const second = transformBibleHtml(first.html, createAdapters());

    expect(second.html).toBe(first.html);
  });

  it('should produce identical output when transformed twice (idempotent)', () => {
    const html =
      '<div><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Verse text<span class="yv-n f"><span class="ft">A note</span></span>.</div></div>';
    const first = transformBibleHtml(html, createAdapters());
    const second = transformBibleHtml(first.html, createAdapters());

    expect(second.html).toBe(first.html);
  });

  it('should not short-circuit on untrusted nested data-yv-transformed', () => {
    const html =
      '<div><span data-yv-transformed></span><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Text<span class="yv-n f"><span class="ft">A note</span></span>.</div></div>';
    const result = transformBibleHtml(html, createAdapters());

    expect(result.html).toContain('data-verse-footnote');
    expect(result.html).toMatch(/^<div\b[^>]*\bdata-yv-transformed\b/);
  });

  it('should transform raw siblings when only the first top-level element is marked', () => {
    const raw =
      '<div class="p"><span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>Second<span class="yv-n f"><span class="ft">Sibling note</span></span>.</div>';
    const transformed = transformBibleHtml(
      '<div><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>First.</div></div>',
      createAdapters(),
    );

    const result = transformBibleHtml(transformed.html + raw, createAdapters());

    expect(result.html).toContain('data-verse-footnote');
    expect(result.html).toContain('Sibling note');
  });

  it('should mark every top-level element so a multi-root fragment stays idempotent', () => {
    const html =
      '<div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>One.</div>' +
      '<div class="p"><span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>Two.</div>';
    const first = transformBibleHtml(html, createAdapters());
    const second = transformBibleHtml(first.html, createAdapters());

    expect(first.html.match(/data-yv-transformed/g)).toHaveLength(2);
    expect(second.html).toBe(first.html);
  });
});

describe('transformBibleHtmlForBrowser - DOMParser fallback', () => {
  it('should throw when DOMParser is unavailable', () => {
    const original = globalThis.DOMParser;
    try {
      // @ts-expect-error - intentionally removing DOMParser
      globalThis.DOMParser = undefined;
      expect(() => transformBibleHtmlForBrowser('<p>test</p>')).toThrow(
        'DOMParser is required to transform Bible HTML in browser environments',
      );
    } finally {
      globalThis.DOMParser = original;
    }
  });
});
