import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, './bible-reader.css'), 'utf8');
const themeCss = readFileSync(resolve(import.meta.dirname, './theme.css'), 'utf8');
const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

function rulesForExactClass(cls: string): string {
  const bodies: string[] = [];
  for (const match of cssWithoutComments.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const rawSel = match[1];
    const body = match[2];
    if (rawSel === undefined || body === undefined) continue;
    const sels = rawSel.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (sels.some((s) => s === `& .${cls}`)) {
      bodies.push(body);
    }
  }
  return bodies.join('\n');
}

describe('bible-reader Swift-aligned typography', () => {
  it('styles body, s1, and q1 with Swift rhythm and logical spacing', () => {
    const p = rulesForExactClass('p');
    expect(p).toContain('text-indent: 1em');
    expect(p).toContain('margin-block-end: 0.6em');
    expect(p).not.toContain('margin-bottom:');

    const s1 = rulesForExactClass('s1');
    expect(s1).toContain('font-size: 1.17em');
    expect(s1).toContain('font-weight: 500');
    expect(s1).toContain('margin-block-start: 0');
    expect(s1).toContain('margin-block-end: 0.25em');

    const q1 = rulesForExactClass('q1');
    expect(q1).toContain('padding-inline-start: 1em');
    expect(q1).toContain('text-indent: 0');
    expect(q1).not.toContain('text-indent: -');

    const q = rulesForExactClass('q');
    expect(q).not.toBe(q1);
    expect(q).toContain('text-indent: -');
  });

  it('raises verse labels 0.2em at 0.65em without changing family', () => {
    const labels = rulesForExactClass('yv-vlbl');
    expect(labels).toContain('font-size: calc(var(--yv-reader-font-size) * 0.65)');
    expect(labels).toContain('top: -0.2em');
    expect(labels).not.toContain('top: -0.3em');
    expect(labels).toContain('font-family: var(--yv-font-sans)');
  });

  it('applies Swift-adjusted heading, poetry, paragraph, and list values', () => {
    expect(rulesForExactClass('s2')).toContain('font-weight: 500');
    expect(rulesForExactClass('s2')).toContain('font-style: italic');
    expect(rulesForExactClass('s2')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('s2')).toContain('margin-block-end: 0.5em');

    expect(rulesForExactClass('ms')).toContain('text-align: center');
    expect(rulesForExactClass('ms')).toContain('font-weight: 500');
    expect(rulesForExactClass('ms')).toContain('margin-block-end: 0.6em');
    expect(rulesForExactClass('ms1')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('ms1')).toContain('font-weight: 500');
    expect(rulesForExactClass('mr')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('mr')).toContain('font-style: italic');
    expect(rulesForExactClass('mr')).toContain('text-align: center');

    expect(rulesForExactClass('d')).toContain('text-align: center');
    expect(rulesForExactClass('d')).toContain('font-style: italic');
    expect(rulesForExactClass('d')).toContain('margin-block-start: 0.6em');
    expect(rulesForExactClass('d')).toContain('margin-block-end: 1.2em');

    expect(rulesForExactClass('sp')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('sp')).toContain('font-weight: 500');
    expect(rulesForExactClass('sp')).toContain('font-style: italic');
    expect(rulesForExactClass('qa')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('qa')).toContain('font-weight: 500');
    expect(rulesForExactClass('qa')).toContain('font-style: italic');

    expect(rulesForExactClass('is')).toContain('font-weight: 500');
    expect(rulesForExactClass('is')).toContain('text-align: center');
    expect(rulesForExactClass('imt')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('imt')).toContain('font-weight: 500');
    expect(rulesForExactClass('imt')).toContain('text-align: center');

    expect(rulesForExactClass('q2')).toContain('padding-inline-start: 2em');
    expect(rulesForExactClass('q2')).toContain('text-indent: 0');
    expect(rulesForExactClass('q3')).toContain('padding-inline-start: 3em');
    expect(rulesForExactClass('q4')).toContain('padding-inline-start: 4em');
    expect(rulesForExactClass('iq1')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('iq1')).toContain('text-indent: 0');
    expect(rulesForExactClass('iex')).toContain('text-indent: 1em');
    expect(rulesForExactClass('ipi')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('im')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('qc')).toContain('text-align: center');
    expect(rulesForExactClass('qc')).toContain('margin-block-start: 0');
    expect(rulesForExactClass('qc')).toContain('margin-block-end: 0');
    expect(rulesForExactClass('qr')).toContain('text-align: end');
    expect(rulesForExactClass('qr')).toContain('font-style: italic');

    expect(rulesForExactClass('qm1')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('qm1')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('qm1')).toContain('margin-block-end: 0.5em');
    expect(rulesForExactClass('qm1')).toContain('text-indent: 0');

    expect(rulesForExactClass('m')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('m')).toContain('margin-block-end: 0.5em');
    expect(rulesForExactClass('m')).toContain('text-indent: 0');
    expect(rulesForExactClass('nb')).toContain('text-indent: 0');
    expect(rulesForExactClass('ip')).toContain('margin-block-end: 0.6em');
    expect(rulesForExactClass('ip')).toContain('text-indent: 1em');

    expect(rulesForExactClass('pi')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('pi')).toContain('text-indent: 0');
    expect(rulesForExactClass('pi1')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('pi1')).toContain('text-indent: 1em');
    expect(rulesForExactClass('pi1')).toContain('margin-block-end: 0.6em');
    expect(rulesForExactClass('pi2')).toContain('padding-inline-start: 2em');
    expect(rulesForExactClass('pi2')).toContain('text-indent: 1em');
    expect(rulesForExactClass('pi3')).toContain('padding-inline-start: 3em');

    expect(rulesForExactClass('pm')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('pm')).toContain('margin-block-start: 0.5em');
    expect(rulesForExactClass('pmr')).toContain('text-align: end');
    expect(rulesForExactClass('pc')).toContain('text-align: center');
    expect(rulesForExactClass('pc')).toContain('font-variant: small-caps');
    expect(rulesForExactClass('pc')).toContain('margin-block-end: 0.6em');

    expect(rulesForExactClass('li1')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('li1')).toContain('text-indent: 0');
    expect(rulesForExactClass('li2')).toContain('padding-inline-start: 2em');
    expect(rulesForExactClass('li3')).toContain('padding-inline-start: 3em');
    expect(rulesForExactClass('li4')).toContain('padding-inline-start: 4em');
    expect(rulesForExactClass('ili1')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('ili1')).toContain('text-indent: 0');
  });

  it('applies Swift inline styles and drops phase-1 sibling combinators', () => {
    expect(rulesForExactClass('bdit')).toContain('font-size: var(--yv-reader-font-size)');
    expect(rulesForExactClass('bdit')).toContain('font-weight: 500');
    expect(rulesForExactClass('bdit')).toContain('font-style: italic');
    expect(rulesForExactClass('bdit')).not.toContain('font-weight: bold');

    expect(rulesForExactClass('ord')).toContain(
      'font-size: calc(var(--yv-reader-font-size) * 0.65)',
    );
    expect(rulesForExactClass('ord')).toContain('top: -0.2em');
    expect(rulesForExactClass('fv')).toContain(
      'font-size: calc(var(--yv-reader-font-size) * 0.65)',
    );
    expect(rulesForExactClass('fv')).toContain('top: -0.2em');
    expect(rulesForExactClass('sup')).toContain(
      'font-size: calc(var(--yv-reader-font-size) * 0.65)',
    );
    expect(rulesForExactClass('sup')).toContain('top: -0.2em');
    expect(css).not.toMatch(/&\s*\.note\s+\.fv\s*\{/);

    expect(rulesForExactClass('nd')).toContain('font-variant: small-caps');
    expect(rulesForExactClass('wj')).toContain('color: var(--yv-wj)');
    expect(rulesForExactClass('wj')).not.toContain('color: var(--yv-red)');
    expect(rulesForExactClass('it')).toContain('font-style: italic');
    expect(rulesForExactClass('add')).toContain('font-style: italic');
    expect(rulesForExactClass('qs')).toContain('font-style: italic');
    expect(rulesForExactClass('qs')).not.toContain('display: block');

    for (const cls of ['bk', 'add', 'it', 'tl', 'fq', 'fqa', 'qt', 'qs']) {
      expect(rulesForExactClass(cls)).toContain('font-size: var(--yv-reader-font-size)');
      expect(rulesForExactClass(cls)).toContain('font-weight: normal');
    }

    expect(css).not.toMatch(/&\s*\.p\s*\+\s*\.s1\b/);
    expect(css).not.toMatch(/&\s*\.q1\s*\+\s*\.p\b/);
    expect(css).not.toMatch(/&\s*\.p\s*\+\s*\.q1\b/);
  });

  it('keeps WOC text unmixed: #94000c light / #e4bfc2 dark', () => {
    expect(themeCss).toContain('--yv-wj: #94000c;');
    expect(themeCss).toContain('--yv-wj: #e4bfc2;');
  });

  it('sets highlight mix p to 1 in light and 0.2 in dark', () => {
    expect(themeCss).toContain('--yv-highlight-mix-p: 1;');
    expect(themeCss).toContain('--yv-highlight-mix-p: 0.2;');
  });

  it('applies phase-2 and phase-3 heading metrics without scaled margins or inherited indents', () => {
    expect(rulesForExactClass('imt1')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('imt1')).toContain('font-weight: bold');
    expect(rulesForExactClass('imt1')).toContain('text-align: center');
    expect(rulesForExactClass('imt1')).toContain('margin-block-start: var(--yv-reader-font-size)');
    expect(rulesForExactClass('imt1')).toContain('text-indent: 0');

    expect(rulesForExactClass('imt2')).toContain('font-size: 1.08em');
    expect(rulesForExactClass('imt2')).toContain(
      'margin-block-start: calc(var(--yv-reader-font-size) * 0.5)',
    );
    expect(rulesForExactClass('mt1')).toContain('font-weight: 500');
    expect(rulesForExactClass('mt1')).toContain('text-align: center');
    expect(rulesForExactClass('mt2')).toContain('font-style: italic');
    expect(rulesForExactClass('is1')).toContain('font-size: 1.17em');
    expect(rulesForExactClass('is1')).toContain('font-weight: bold');
    expect(rulesForExactClass('sr')).toContain('font-weight: 500');
    expect(rulesForExactClass('sr')).toContain('text-align: center');
    expect(rulesForExactClass('r')).toContain('text-align: center');

    expect(rulesForExactClass('yv-h.r')).toContain('font-weight: 500');
  });

  it('applies phase-2 and phase-3 block and inline styles', () => {
    expect(rulesForExactClass('imq')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('imq')).toContain('margin-block: var(--yv-reader-font-size)');
    expect(rulesForExactClass('li')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('li')).toContain('text-indent: 0');
    expect(rulesForExactClass('lim')).toContain('padding-inline-start: 1em');
    expect(rulesForExactClass('lh')).toContain('text-indent: 1em');
    expect(rulesForExactClass('po')).toContain(
      'margin-block-start: calc(var(--yv-reader-font-size) * 0.25)',
    );

    expect(rulesForExactClass('rq')).toContain(
      'font-size: calc(var(--yv-reader-font-size) * 0.83)',
    );
    expect(rulesForExactClass('fk')).toContain('font-weight: 500');
    expect(rulesForExactClass('fk')).toContain('font-style: italic');
    expect(rulesForExactClass('fl')).toContain('font-weight: 500');
    expect(rulesForExactClass('pn')).toContain('font-weight: normal');
    expect(rulesForExactClass('bd')).toContain('font-weight: bold');
    expect(rulesForExactClass('fp')).toContain('display: block');
    expect(rulesForExactClass('fp')).toContain('margin: 0');
    expect(rulesForExactClass('fp')).toContain('text-indent: 0');
  });

  it('matches Swift phase-3 heading, outline, list and inline styles', () => {
    const readerFontSize = 'var(--yv-reader-font-size)';
    for (const cls of ['imt4', 'imte', 'imte1', 'imte2', 'iot', 'is2']) {
      expect(rulesForExactClass(cls)).toContain('text-align: center');
      expect(rulesForExactClass(cls)).not.toContain('line-height');
    }
    expect(rulesForExactClass('imt4')).toContain('font-style: italic');
    expect(rulesForExactClass('imt4')).toContain(`margin-block: calc(${readerFontSize} * 0.15)`);
    expect(rulesForExactClass('imte1')).toContain('font-weight: bold');
    expect(rulesForExactClass('imte')).toBe(rulesForExactClass('imte1'));
    expect(rulesForExactClass('imte1')).toContain('font-size: 1.6em');
    expect(rulesForExactClass('imte2')).toContain('font-size: 1.3em');
    expect(rulesForExactClass('imte2')).toContain('font-style: italic');
    expect(rulesForExactClass('imte1')).toContain(`margin-block-start: ${readerFontSize}`);
    expect(rulesForExactClass('imte2')).toContain(
      `margin-block-end: calc(${readerFontSize} * 0.15)`,
    );
    expect(rulesForExactClass('iot')).toContain(`margin-block: calc(${readerFontSize} * 0.5)`);
    expect(rulesForExactClass('is2')).toContain(`margin-block: calc(${readerFontSize} * 0.5)`);
    expect(rulesForExactClass('mt')).toBe(rulesForExactClass('mt1'));

    // Swift indent units are 8pt (0.5em); first-line indents are 1em.
    const outline: Array<[string, string]> = [
      ['io', '1em'],
      ['io1', '1em'],
      ['io2', '1.5em'],
      ['io3', '2em'],
      ['io4', '2.5em'],
      ['imi', '1em'],
      ['ipq', '1em'],
      ['lim1', '1em'],
    ];
    for (const [cls, indent] of outline) {
      expect(rulesForExactClass(cls)).toContain(`padding-inline-start: ${indent}`);
    }
    expect(cssWithoutComments).not.toMatch(/\.io1?:(not|has)\(/);
    expect(rulesForExactClass('imi')).toContain('text-indent: 0');
    expect(rulesForExactClass('imi')).toContain('margin-block-end: 0.6em');
    expect(rulesForExactClass('ipq')).toContain('text-indent: 1em');
    expect(rulesForExactClass('lim1')).toContain('text-indent: 0');
    expect(rulesForExactClass('ipr')).toContain('text-align: end');
    expect(rulesForExactClass('ipr')).not.toContain('margin-inline');
    expect(rulesForExactClass('pr')).toContain('text-align: end');
    expect(rulesForExactClass('pr')).not.toContain('margin');
    expect(rulesForExactClass('qd')).toContain('font-style: italic');
    expect(rulesForExactClass('qd')).not.toContain('margin');
    expect(rulesForExactClass('lf')).not.toContain('margin');

    expect(rulesForExactClass('cd')).toContain('font-style: italic');
    expect(rulesForExactClass('cd')).not.toContain('margin');
    expect(rulesForExactClass('yv-h.cd')).toContain('font-weight: 500');

    // lh tracks the computed line height even when the variable has a unit.
    // The 1em fallback sits outside @supports so minifiers cannot merge it away.
    expect(rulesForExactClass('b')).toContain('min-block-size: 1em');
    expect(rulesForExactClass('b')).not.toContain('1lh');
    expect(cssWithoutComments).toMatch(
      /@supports \(min-block-size: 1lh\) \{\s*& \.b \{\s*min-block-size: 1lh;\s*\}\s*\}/,
    );
    expect(rulesForExactClass('b')).not.toMatch(/(^|[^-])height:/);

    for (const cls of ['sls', 'iqt']) {
      expect(rulesForExactClass(cls)).toContain('font-style: italic');
      expect(rulesForExactClass(cls)).toContain('font-weight: normal');
    }
    expect(rulesForExactClass('k')).toContain('font-weight: bold');
    expect(rulesForExactClass('k')).toContain('font-style: normal');

    // Swift has no sibling override; is1 keeps its own 0.5× top margin after imt1.
    expect(cssWithoutComments).not.toMatch(/\.imt1\s*\+\s*\.is1/);
  });

  it('treats va consistently as a visible, hideable alternate verse label', () => {
    const va = rulesForExactClass('va');
    expect(va).toContain('font-size: calc(var(--yv-reader-font-size) * 0.65)');
    expect(va).toContain('font-family: var(--yv-font-sans)');
    expect(css).toContain("&[data-show-verse-numbers='false'] .va");
    expect(css).toContain('& .va:not([data-yv-transformed], [data-yv-transformed] *)::after');
  });

  it('uses logical table borders for both directions', () => {
    expect(css).toContain('border-inline-end: 1px solid var(--yv-border)');
    expect(css).toContain('border-inline-end: none');
    expect(css).not.toContain('border-right: 1px solid var(--yv-border)');
  });
});
