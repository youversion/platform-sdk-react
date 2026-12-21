// Unit tests for i18n CLDR plural handling in check-i18n-parity.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ORPHAN_KEY_ALLOWLIST,
  buildEnglishPluralFamilies,
  compareInterpolationTokens,
  englishPluralReferenceValue,
  parseCldrPluralKey,
  runTranslationParityChecks,
} from './check-i18n-parity.mjs';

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
      usedKeys: new Map([['versionsCount', ['packages/ui/src/components/example.tsx']]]),
      keysWithoutDefault: new Set(['versionsCount']),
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
      usedKeys: new Map([['versionsCount', ['packages/ui/src/components/example.tsx']]]),
      keysWithoutDefault: new Set(['versionsCount']),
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
