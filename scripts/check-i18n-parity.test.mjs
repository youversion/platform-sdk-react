// Unit tests for i18n CLDR plural handling in check-i18n-parity.mjs
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, it } from 'node:test';
import {
  ORPHAN_KEY_ALLOWLIST,
  buildEnglishPluralFamilies,
  collectUsedKeys,
  compareInterpolationTokens,
  englishPluralReferenceValue,
  parseCldrPluralKey,
  runTranslationParityChecks,
  scanKeyReferences,
} from './check-i18n-parity.mjs';

const enVersionsCountOnly = {
  versionsCount_one: '{{count}} Version',
  versionsCount_other: '{{count}} Versions',
};

/**
 * @template T
 * @param {Record<string, string>} files
 * @param {(sourceRoot: string) => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withTempSourceTree(files, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'i18n-parity-scan-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content, 'utf8');
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} sourceRoot
 * @returns {ReturnType<typeof runTranslationParityChecks>}
 */
function parityForScannedSources(sourceRoot) {
  const { usedKeyReferences } = collectUsedKeys(sourceRoot);
  return runTranslationParityChecks({
    en: enVersionsCountOnly,
    translationLocales: [],
    localeBundles: {},
    usedKeyReferences,
  });
}

describe('CLDR plural helpers', () => {
  it('buildEnglishPluralFamilies detects bases from _one and _other in en.json', () => {
    const en = {
      versionsCount_one: '{{count}} version',
      versionsCount_other: '{{count}} versions',
      plainKey: 'hello',
    };
    const families = buildEnglishPluralFamilies(en);
    assert.equal(families.has('versionsCount'), true);
    assert.equal(families.has('plainKey'), false);
  });

  it('accepts underscore-containing and dot-separated bases when both _one and _other exist', () => {
    const en = {
      foo_bar_one: 'a',
      foo_bar_other: 'b',
      'audio.versionsCount_one': 'c',
      'audio.versionsCount_other': 'd',
    };
    const families = buildEnglishPluralFamilies(en);
    assert.equal(families.has('foo_bar'), true);
    assert.equal(families.has('audio.versionsCount'), true);
    assert.deepEqual(parseCldrPluralKey('foo_bar_few'), { base: 'foo_bar', suffix: 'few' });
    assert.deepEqual(parseCldrPluralKey('audio.versionsCount_few'), {
      base: 'audio.versionsCount',
      suffix: 'few',
    });
  });

  it('rejects empty base keys _one and _few', () => {
    assert.equal(parseCldrPluralKey('_one'), null);
    assert.equal(parseCldrPluralKey('_few'), null);
    const en = { _one: 'x', _other: 'y' };
    assert.equal(buildEnglishPluralFamilies(en).size, 0);
  });

  it('rejects incomplete English plural family (only _one or only _other)', () => {
    assert.equal(buildEnglishPluralFamilies({ onlyOne_one: 'a' }).has('onlyOne'), false);
    assert.equal(buildEnglishPluralFamilies({ onlyOther_other: 'b' }).has('onlyOther'), false);
    assert.equal(
      buildEnglishPluralFamilies({
        complete_one: 'a',
        complete_other: 'b',
      }).has('complete'),
      true,
    );
  });

  it('parseCldrPluralKey splits base and suffix', () => {
    assert.deepEqual(parseCldrPluralKey('versionsCount_few'), {
      base: 'versionsCount',
      suffix: 'few',
    });
    assert.equal(parseCldrPluralKey('notPlural'), null);
  });

  it('englishPluralReferenceValue prefers _other over _one', () => {
    const en = {
      versionsCount_one: 'one',
      versionsCount_other: 'other',
    };
    assert.equal(englishPluralReferenceValue(en, 'versionsCount'), 'other');
  });
});

describe('runTranslationParityChecks CLDR plurals', () => {
  const enPr558 = {
    versionsCount_one: '{{count}} Version',
    versionsCount_other: '{{count}} Versions',
    languagesCount_one: '{{count}} Language',
    languagesCount_other: '{{count}} Languages',
  };

  const csPlurals = {
    versionsCount_one: '{{count}} verze',
    versionsCount_few: '{{count}} verze',
    versionsCount_many: '{{count}} verzí',
    versionsCount_other: '{{count}} verzí',
    versionsCount_zero: '{{count}} verzí',
    languagesCount_one: '{{count}} jazyk',
    languagesCount_few: '{{count}} jazyky',
    languagesCount_other: '{{count}} jazyků',
  };

  it('allows valid CLDR plural forms for an English plural family', () => {
    const { errors } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['cs'],
      localeBundles: { cs: csPlurals },
      usedKeys: new Map(),
      keysWithoutDefault: new Set(),
    });
    assert.equal(
      errors.some((e) => e.includes('Extra key') && e.includes('versionsCount_few')),
      false,
    );
    assert.equal(errors.length, 0);
  });

  it('hard-fails a bogus *_few key that is not an English plural family', () => {
    const { errors } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['cs'],
      localeBundles: {
        cs: {
          ...csPlurals,
          bogus_few: '{{count}} bogus',
        },
      },
      usedKeys: new Map(),
      keysWithoutDefault: new Set(),
    });
    assert.equal(
      errors.some((e) => e === 'Extra key "bogus_few" in cs.json is not present in en.json'),
      true,
    );
  });

  it('hard-fails missing {{count}} on an extra CLDR plural form', () => {
    const collected = [];
    compareInterpolationTokens(
      '{{count}} Versions',
      '{{wrong}} verze',
      'cs',
      'versionsCount_few',
      collected,
    );
    assert.equal(
      collected.some((e) => e.includes('missing it') && e.includes('count')),
      true,
    );
    assert.equal(collected.filter((e) => e.includes('missing it')).length, 1);
  });

  it('hard-fails extra unknown token on an extra CLDR plural form', () => {
    const collected = [];
    compareInterpolationTokens(
      '{{count}} Versions',
      '{{count}} {{extra}} verze',
      'cs',
      'versionsCount_few',
      collected,
    );
    assert.equal(
      collected.some(
        (e) => e.includes('translation uses {{extra}}') && e.includes('en.json does not'),
      ),
      true,
    );
    assert.equal(collected.filter((e) => e.includes('en.json does not')).length, 1);
  });

  it('hard-fails interpolation mismatch on an extra CLDR plural form via parity', () => {
    const { errors } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['cs'],
      localeBundles: {
        cs: {
          versionsCount_one: '{{count}} verze',
          versionsCount_other: '{{count}} verzí',
          versionsCount_few: '{{wrong}} verze',
        },
      },
      usedKeys: new Map(),
      keysWithoutDefault: new Set(),
    });
    assert.equal(
      errors.some(
        (e) =>
          e.includes('versionsCount_few') &&
          e.includes('Interpolation mismatch') &&
          e.includes('wrong'),
      ),
      true,
    );
  });

  it('t(base) matches a plural family without missing-key or orphan warnings', () => {
    const { errors, warnings } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['cs'],
      localeBundles: { cs: csPlurals },
      usedKeyReferences: new Map([
        [
          'versionsCount',
          [{ file: 'packages/ui/src/components/example.tsx', hasDefault: false, hasCount: true }],
        ],
      ]),
    });
    assert.equal(errors.length, 0);
    assert.equal(
      warnings.some((w) => w.includes('versionsCount') && w.includes('missing from en.json')),
      false,
    );
    assert.equal(
      warnings.some((w) => w.startsWith('Orphan key "versionsCount_one"')),
      false,
    );
    assert.equal(
      warnings.some((w) => w.startsWith('Orphan key "versionsCount_other"')),
      false,
    );
  });

  it('t(versionsCount_one) leaves versionsCount_other as orphan and warns unused plural keys', () => {
    const { warnings } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['cs'],
      localeBundles: { cs: csPlurals },
      usedKeys: new Map([['versionsCount_one', ['packages/ui/src/components/example.tsx']]]),
      keysWithoutDefault: new Set(['versionsCount_one']),
    });
    assert.equal(
      warnings.some((w) => w.startsWith('Orphan key "versionsCount_other"')),
      true,
    );
    assert.equal(
      warnings.some((w) => w.startsWith('Orphan key "versionsCount_one"')),
      false,
    );
    assert.equal(
      warnings.some((w) => w.startsWith('Orphan key "languagesCount_one"')),
      true,
    );
  });

  it('allowlisted plural base suppresses orphan warnings for suffix keys', () => {
    const prev = [...ORPHAN_KEY_ALLOWLIST];
    ORPHAN_KEY_ALLOWLIST.add('versionsCount');
    try {
      const { warnings } = runTranslationParityChecks({
        en: enPr558,
        translationLocales: ['cs'],
        localeBundles: { cs: csPlurals },
        usedKeys: new Map(),
        keysWithoutDefault: new Set(),
      });
      assert.equal(
        warnings.some((w) => w.includes('versionsCount_one')),
        false,
      );
      assert.equal(
        warnings.some((w) => w.includes('versionsCount_other')),
        false,
      );
    } finally {
      ORPHAN_KEY_ALLOWLIST.clear();
      for (const k of prev) {
        ORPHAN_KEY_ALLOWLIST.add(k);
      }
    }
  });

  it('single-category CLDR locale (ja) with only _other produces no error or missing-key for _one', () => {
    const { errors, warnings } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: ['ja'],
      localeBundles: {
        ja: {
          versionsCount_other: '{{count}} バージョン',
          languagesCount_other: '{{count}} 言語',
        },
      },
      usedKeyReferences: new Map([
        [
          'versionsCount',
          [{ file: 'packages/ui/src/components/example.tsx', hasDefault: false, hasCount: true }],
        ],
      ]),
    });
    assert.equal(errors.length, 0);
    assert.equal(
      warnings.some((w) => w.includes('versionsCount_one') && w.includes('missing from ja.json')),
      false,
    );
  });

  it('replicates PR #558-style locales (cs, cy, ru, uk, ar) without extra-key errors', () => {
    const arPlurals = {
      versionsCount_zero: '{{count}} إصدارات',
      versionsCount_one: '{{count}} إصدار',
      versionsCount_two: '{{count}} إصدارات',
      versionsCount_few: '{{count}} إصدارات',
      versionsCount_many: '{{count}} إصدارًا',
      versionsCount_other: '{{count}} إصدار',
    };
    const locales = {
      cs: csPlurals,
      cy: {
        versionsCount_zero: '{{count}} fersiwn',
        versionsCount_one: '{{count}} fersiwn',
        versionsCount_two: '{{count}} fersion',
        versionsCount_few: '{{count}} fersiwn',
        versionsCount_many: '{{count}} fersion',
        versionsCount_other: '{{count}} fersiwn',
      },
      ru: {
        versionsCount_one: '{{count}} перевод',
        versionsCount_few: '{{count}} перевода',
        versionsCount_many: '{{count}} переводов',
        versionsCount_other: '{{count}} переводов',
      },
      uk: {
        versionsCount_one: '{{count}} переклад',
        versionsCount_few: '{{count}} переклади',
        versionsCount_many: '{{count}} перекладів',
        versionsCount_other: '{{count}} перекладів',
      },
      ar: arPlurals,
    };
    const { errors } = runTranslationParityChecks({
      en: enPr558,
      translationLocales: Object.keys(locales),
      localeBundles: locales,
      usedKeys: new Map(),
      keysWithoutDefault: new Set(),
    });
    assert.equal(errors.filter((e) => e.includes('Extra key')).length, 0);
  });
});

describe('compareInterpolationTokens', () => {
  it('reports missing and extra tokens into the provided array', () => {
    const collected = [];
    compareInterpolationTokens('{{count}} x', '{{wrong}} x', 'xx', 'key', collected);
    assert.equal(collected.length, 2);
  });
});

/**
 * @param {string} content
 * @param {string} [file]
 */
function scan(content, file = 'Example.tsx') {
  return scanKeyReferences([{ file, content }]);
}

describe('scanKeyReferences', () => {
  it('classifies bare, default, and counted t() calls', () => {
    const refs = scan(`
      t('bare');
      t('withDefault', 'Versions');
      t('withCount', { count: 2 });
      t('quotedCount', { 'count': 2 });
      t('computedQuotedCount', { ['count']: 2 });
      t('shorthand', { count });
      t('both', 'Versions', { count });
      t('defaultInObject', { defaultValue: 'Versions' });
      t('noCount', { other: 1 });
      t(
        'multiLine',
        {
          foo: 1,
          count: n,
        },
      );
      i18n.t('viaProperty', { count });
      t(\`noSubstitutionTemplate\`);
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['bare', false, false],
        ['withDefault', false, true],
        ['withCount', true, false],
        ['quotedCount', true, false],
        ['computedQuotedCount', true, false],
        ['shorthand', true, false],
        ['both', true, true],
        ['defaultInObject', false, true],
        ['noCount', false, false],
        ['multiLine', true, false],
        ['viaProperty', true, false],
        ['noSubstitutionTemplate', false, false],
      ],
    );
  });

  it('classifies i18nKey elements', () => {
    const refs = scan(`
      const a = <Trans i18nKey="counted" count={2} />;
      const b = <Trans i18nKey="bare" />;
      const c = <Trans i18nKey={'expressionKey'} count={n}>text</Trans>;
      const d = <Trans i18nKey="withDefaults" defaults="Versions" />;
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['counted', true, false],
        ['bare', false, false],
        ['expressionKey', true, true],
        ['withDefaults', false, true],
      ],
    );
  });

  it('ignores dynamic keys, other callees, and keys in comments or strings', () => {
    const refs = scan(`
      t(\`action_\${type}\`);
      t(key);
      format('notT');
      // t('lineComment')
      /* <Trans i18nKey="blockComment" /> */
      const s = "t('inString')";
      const j = <Trans i18nKey={key} />;
    `);
    assert.deepEqual(refs, []);
  });

  it('parses .ts files as TypeScript rather than TSX', () => {
    const refs = scan(`const x = <string>value; t('afterAssertion');`, 'example.ts');
    assert.deepEqual(
      refs.map((ref) => ref.key),
      ['afterAssertion'],
    );
  });

  it('finds t() calls nested in arguments, JSX, and callbacks', () => {
    const refs = scan(`
      t('outer', { count, defaultValue: \`\${t('inTemplate')} x\` });
      const a = <Trans i18nKey="element" title={t('inAttribute')}>{t('inChildren')}</Trans>;
      items.map((item) => t('inCallback'));
    `);
    assert.deepEqual(
      refs.map((ref) => ref.key),
      ['outer', 'inTemplate', 'element', 'inAttribute', 'inChildren', 'inCallback'],
    );
  });

  it('treats explicit undefined as missing count or defaultValue', () => {
    const refs = scan(`
      t('versionsCount', { count: undefined });
      t('versionsCount', { defaultValue: undefined });
      t('versionsCount', { count: undefined as any });
      t('versionsCount', ({ count: (undefined) }));
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['versionsCount', false, false],
        ['versionsCount', false, false],
        ['versionsCount', false, false],
        ['versionsCount', false, false],
      ],
    );
  });

  it('still counts numeric zero and unwraps option-object wrappers', () => {
    const refs = scan(`
      t('versionsCount', { count: 0 });
      t('versionsCount', ({ count: 2 }));
      t('versionsCount', { count: 2 } as const);
      t('versionsCount', { count: 2 } satisfies Record<string, unknown>);
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount }) => [key, hasCount]),
      [
        ['versionsCount', true],
        ['versionsCount', true],
        ['versionsCount', true],
        ['versionsCount', true],
      ],
    );
  });

  it('treats explicit undefined on Trans count, defaults, and values.count', () => {
    const refs = scan(`
      const a = <Trans i18nKey="versionsCount" count={undefined} />;
      const b = <Trans i18nKey="versionsCount" defaults={undefined} />;
      const c = <Trans i18nKey="versionsCount" values={{ count: undefined }} />;
      const d = <Trans i18nKey="versionsCount" count={0} />;
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['versionsCount', false, false],
        ['versionsCount', false, false],
        ['versionsCount', false, false],
        ['versionsCount', true, false],
      ],
    );
  });

  it('reads wrapped static i18n keys', () => {
    const refs = scan(`
      t(('versionsCount'), { count: 0 });
      t('versionsCount' as const, { count: 2 });
      const a = <Trans i18nKey={('versionsCount')} count={0} />;
      const b = <Trans i18nKey={'versionsCount' as const} count={2} />;
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount }) => [key, hasCount]),
      [
        ['versionsCount', true],
        ['versionsCount', true],
        ['versionsCount', true],
        ['versionsCount', true],
      ],
    );
  });

  it('returns an empty list when given no sources', () => {
    assert.deepEqual(scanKeyReferences([]), []);
  });

  it('rejects statically visible non-numeric counts while keeping numeric zero', () => {
    const refs = scan(`
      <Trans i18nKey="versionsCount" count={2} values={{ count: '2' }} />;
      t('versionsCount', { count: '2' });
      <Trans i18nKey="versionsCount" count={0} />;
      t('versionsCount', { count: 0 });
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount }) => [key, hasCount]),
      [
        ['versionsCount', false],
        ['versionsCount', false],
        ['versionsCount', true],
        ['versionsCount', true],
      ],
    );
  });

  it('follows Trans default fallback: defaults, tOptions.defaultValue, children', () => {
    const refs = scan(`
      <Trans i18nKey="versionsCount" defaults="" />;
      <Trans i18nKey="versionsCount" defaults={""} />;
      <Trans i18nKey="versionsCount" tOptions={{ defaultValue: 'Versions' }} />;
      <Trans i18nKey="versionsCount" tOptions={{ defaultValue: '' }} />;
      <Trans i18nKey="versionsCount" tOptions={{ count: 2 }} />;
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['versionsCount', false, false],
        ['versionsCount', false, false],
        ['versionsCount', false, true],
        ['versionsCount', false, false],
        ['versionsCount', false, false],
      ],
    );
  });

  it('treats empty second-arg string as non-default and reads third-arg options', () => {
    const refs = scan(`
      t('versionsCount', '');
      t('versionsCount', '', { count: 2 });
      t('versionsCount', '', { defaultValue: 'Versions' });
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount, hasDefault }) => [key, hasCount, hasDefault]),
      [
        ['versionsCount', false, false],
        ['versionsCount', true, false],
        ['versionsCount', false, true],
      ],
    );
  });

  it('count={undefined} falls through to child {{ count }}; string count prop does not', () => {
    const refs = scan(`
      <Trans i18nKey="versionsCount" count={undefined}>{{ count: 2 }}</Trans>;
      <Trans i18nKey="versionsCount" count={'2'}>{{ count: 2 }}</Trans>;
    `);
    assert.deepEqual(
      refs.map(({ key, hasCount }) => [key, hasCount]),
      [
        ['versionsCount', true],
        ['versionsCount', false],
      ],
    );
  });

  it('does not treat {0} or {true} as Trans fallback children', () => {
    const refs = scan(`
      <Trans i18nKey="versionsCount">{0}</Trans>;
      <Trans i18nKey="versionsCount">{true}</Trans>;
    `);
    assert.deepEqual(
      refs.map(({ key, hasDefault }) => [key, hasDefault]),
      [
        ['versionsCount', false],
        ['versionsCount', false],
      ],
    );
  });

  it('reads count inside a JSX element nested in a child expression', () => {
    const refs = scan(`<Trans i18nKey="versionsCount">{<strong>{{ count: 2 }}</strong>}</Trans>;`);
    assert.deepEqual(refs, [
      { file: 'Example.tsx', key: 'versionsCount', hasCount: true, hasDefault: false },
    ]);
  });
});

describe('plural-family references in scanned sources', () => {
  const BARE_ERROR =
    /^Key "versionsCount" is a plural family in en\.json \(versionsCount_one\/versionsCount_other\) and requires a `count` option \(/;

  /**
   * @param {string} content
   * @returns {Promise<ReturnType<typeof runTranslationParityChecks>>}
   */
  function parityForSource(content) {
    return withTempSourceTree({ 'Example.tsx': content }, parityForScannedSources);
  }

  for (const source of [
    `t('versionsCount', { count: 0 });`,
    `<Trans i18nKey="versionsCount" count={0} />;`,
    `t('versionsCount', ({ count: 2 }));`,
    `t('versionsCount', { count: 2 } as const);`,
    `t('versionsCount', { count: 2 });`,
    `t('versionsCount', '', { count: 2 });`,
    `t('versionsCount', { 'count': 2 });`,
    `t('versionsCount', { ['count']: 2 });`,
    `t('versionsCount', { count });`,
    `t('versionsCount', { other: { a: 1 }, count: items.length });`,
    `t('versionsCount', 'Versions', { count });`,
    `<Trans i18nKey="versionsCount" count={n} />;`,
    `<Trans i18nKey="versionsCount" components={{ b: <b /> }} count={n} />;`,
    `<Trans count={a > b ? a : b} i18nKey="versionsCount" />;`,
    `<Trans i18nKey="versionsCount" values={{ count: n }} />;`,
    `<Trans i18nKey="versionsCount" values={{ count }} />;`,
    `<Trans i18nKey="versionsCount">{{ count: 2 }}</Trans>;`,
    `<Trans i18nKey="versionsCount" count={2}>{{ count: undefined }}</Trans>;`,
    `<Trans i18nKey="versionsCount" values={{ count: 2 }}>{{ count: undefined }}</Trans>;`,
    `<Trans i18nKey="versionsCount"><strong>{{ count }}</strong> Versions</Trans>;`,
    `t(('versionsCount'), { count: 0 });`,
    `t('versionsCount' as const, { count: 2 });`,
    `<Trans i18nKey={('versionsCount')} count={0} />;`,
    `<Trans i18nKey={'versionsCount' as const} count={2} />;`,
    `<Trans i18nKey="versionsCount" count={undefined}>{{ count: 2 }}</Trans>;`,
    `<Trans i18nKey="versionsCount">{<strong>{{ count: 2 }}</strong>}</Trans>;`,
  ]) {
    it(`passes: ${source}`, async () => {
      const { errors, warnings } = await parityForSource(source);
      assert.deepEqual(errors, []);
      assert.deepEqual(warnings, []);
    });
  }

  for (const source of [
    `t('versionsCount', { count: undefined });`,
    `t('versionsCount', { defaultValue: undefined });`,
    `<Trans i18nKey="versionsCount" count={undefined} />;`,
    `<Trans i18nKey="versionsCount" defaults={undefined} />;`,
    `<Trans i18nKey="versionsCount" values={{ count: undefined }} />;`,
    `<Trans i18nKey="versionsCount" count={2} values={{ count: undefined }} />;`,
    `<Trans i18nKey="versionsCount" count={2} values={{ ['count']: undefined }} />;`,
    `<Trans i18nKey="versionsCount" values={{ count: undefined }}>{{ count: 2 }}</Trans>;`,
    `<Trans i18nKey="versionsCount">{undefined}</Trans>;`,
    `<Trans i18nKey="versionsCount">{""}</Trans>;`,
    `t('versionsCount', { count: void 0 });`,
    `t('versionsCount');`,
    `t('versionsCount', { other: 1 });`,
    `t('versionsCount', { discount: 5 });`,
    `t('versionsCount', { account });`,
    `t('versionsCount', { total: count });`,
    `t('versionsCount', { total: x.count });`,
    `t('versionsCount', { a: [count, 1] });`,
    `t('versionsCount', { replace: { count } });`,
    `t('versionsCount', { s: \`count: 1\` });`,
    `t('versionsCount', { /* count: n */ other: 1 });`,
    `t('versionsCount', { mydefaultValue: 'x' });`,
    `t('versionsCount', { defaultValue: \`it's\`, count }); t('versionsCount');`,
    `// don't\nt('versionsCount', { count }); t('versionsCount');`,
    `<Trans i18nKey="versionsCount" />;`,
    `<Trans i18nKey="versionsCount"></Trans>;`,
    `<Trans i18nKey="versionsCount">   </Trans>;`,
    `<Trans i18nKey="versionsCount" data-count={n} />;`,
    `<Trans i18nKey="versionsCount" x={count === 1} />;`,
    `<Trans i18nKey="versionsCount" values={{ total: count }} />;`,
    `<Trans i18nKey="versionsCount" components={{ b: <Badge count={n} /> }} />;`,
    `<Trans i18nKey="versionsCount" count={2} values={{ count: '2' }} />;`,
    `t('versionsCount', { count: '2' });`,
    `<Trans i18nKey="versionsCount" defaults="" />;`,
    `<Trans i18nKey="versionsCount" defaults={""} />;`,
    `<Trans i18nKey="versionsCount" tOptions={{ defaultValue: '' }} />;`,
    `<Trans i18nKey="versionsCount">{0}</Trans>;`,
    `<Trans i18nKey="versionsCount">{true}</Trans>;`,
    `t('versionsCount', '');`,
    `<Trans i18nKey="versionsCount" tOptions={{ count: 2 }} />;`,
    `<Trans i18nKey="versionsCount" count={'2'}>{{ count: 2 }}</Trans>;`,
  ]) {
    it(`fails as missing count: ${source}`, async () => {
      const { errors, warnings } = await parityForSource(source);
      assert.equal(errors.length, 1);
      assert.match(errors[0], BARE_ERROR);
      assert.equal(
        warnings.some((w) => w.includes('English default')),
        false,
      );
    });
  }

  for (const source of [
    `t('versionsCount', 'Versions');`,
    `t('versionsCount', { defaultValue: 'Versions' });`,
    `<Trans i18nKey="versionsCount" defaults="Versions" />;`,
    `<Trans i18nKey="versionsCount">Versions</Trans>;`,
    `<Trans i18nKey="versionsCount"><>Versions</></Trans>;`,
    `<Trans i18nKey="versionsCount" tOptions={{ defaultValue: 'Versions' }} />;`,
    `t('versionsCount', '', { defaultValue: 'Versions' });`,
  ]) {
    it(`warns about missing count, not a missing base key: ${source}`, async () => {
      const { errors, warnings } = await parityForSource(source);
      assert.deepEqual(errors, []);
      const [warning, ...rest] = warnings.filter((w) => w.startsWith('Key "versionsCount"'));
      assert.deepEqual(rest, []);
      assert.match(warning, /plural family .* no `count` option \(.*Example\.tsx\)/);
      assert.doesNotMatch(warning, /missing from en\.json|platform-localization/);
    });
  }

  it('reports a missing key nested inside another t() call', async () => {
    const { errors } = await parityForSource(
      `t('versionsCount', { count, label: t('missingKey') });`,
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^Key "missingKey" used in source but missing from en\.json/);
  });

  for (const [order, source] of [
    ['counted then bare', `t('versionsCount', { count: 2 }); t('versionsCount');`],
    ['bare then counted', `t('versionsCount'); t('versionsCount', { count: 2 });`],
  ]) {
    it(`fails for ${order} in one file`, async () => {
      const { errors } = await parityForSource(source);
      assert.equal(errors.length, 1);
      assert.match(errors[0], BARE_ERROR);
    });
  }

  // Each case also asserts the walk order, so neither silently repeats the other.
  for (const [order, files, bareFile] of [
    [
      'counted then bare',
      {
        'A_Counted.tsx': `t('versionsCount', { count: 2 });`,
        'B_Bare.tsx': `t('versionsCount');`,
      },
      'B_Bare.tsx',
    ],
    [
      'bare then counted',
      {
        'A_Bare.tsx': `t('versionsCount');`,
        'B_Counted.tsx': `t('versionsCount', { count: 2 });`,
      },
      'A_Bare.tsx',
    ],
  ]) {
    it(`fails for ${order} across files and names only the bare file`, async () => {
      await withTempSourceTree(files, (root) => {
        const references = collectUsedKeys(root).usedKeyReferences.get('versionsCount');
        assert.deepEqual(
          references.map((ref) => basename(ref.file)),
          Object.keys(files),
        );
        const { errors } = parityForScannedSources(root);
        assert.equal(errors.length, 1);
        assert.match(errors[0], BARE_ERROR);
        assert.match(errors[0], new RegExp(`\\([^,]*${bareFile}\\)$`));
      });
    });
  }
});
