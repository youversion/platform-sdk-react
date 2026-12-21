#!/usr/bin/env node
/**
 * i18n parity checker for @youversion/platform-react-ui locale bundles.
 *
 * Hard-fail (exit 1): invalid JSON, t()/i18nKey references missing from en.json
 * (unless every t() call for that key passes an inline English defaultValue),
 * extra translation locale keys not in en.json, interpolation token mismatches,
 * stale resources.generated.ts (run pnpm generate:i18n).
 *
 * i18next v4 CLDR plural keys: when en.json defines both `${base}_one` and `${base}_other`,
 * `${base}` is an English plural family. Translation locales may include other CLDR plural
 * suffixes (`_zero`, `_two`, `_few`, `_many`) for that base without counting as extra keys;
 * interpolation is checked against en’s `_other` or `_one` form. UI code should call
 * t('base', …) with count — the checker treats `base` as present when it is a plural family
 * and does not warn that `${base}_one` / `${base}_other` are orphan keys when `base` is used.
 *
 * Warn-only (exit 0): en.json keys missing from translation locales (upstream Crowdin sync),
 * orphan en.json keys unused in UI source (static scan misses dynamic t() patterns;
 * add intentional dynamic keys to ORPHAN_KEY_ALLOWLIST), t() keys that ship an
 * English defaultValue ahead of a platform-localization sync.
 */
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const localesDir = resolve(repoRoot, 'packages/ui/src/i18n/locales');
const uiSrcDir = resolve(repoRoot, 'packages/ui/src');
const generatedResourcesPath = resolve(repoRoot, 'packages/ui/src/i18n/resources.generated.ts');
const generateScriptPath = resolve(repoRoot, 'packages/ui/scripts/generate-i18n-resources.mjs');

/** i18next v4 CLDR plural categories (key suffix after underscore). */
export const I18NEXT_CLDR_PLURAL_SUFFIXES = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

const CLDR_PLURAL_KEY_RE = /^(.+)_(zero|one|two|few|many|other)$/;

/**
 * Bases for which en.json defines both `${base}_one` and `${base}_other`.
 *
 * @param {Record<string, string>} en
 * @returns {Set<string>}
 */
export function buildEnglishPluralFamilies(en) {
  const hasOne = new Set();
  const hasOther = new Set();
  for (const key of Object.keys(en)) {
    const match = key.match(CLDR_PLURAL_KEY_RE);
    if (!match) {
      continue;
    }
    const [, base, suffix] = match;
    if (suffix === 'one') {
      hasOne.add(base);
    } else if (suffix === 'other') {
      hasOther.add(base);
    }
  }
  const families = new Set();
  for (const base of hasOne) {
    if (hasOther.has(base)) {
      families.add(base);
    }
  }
  return families;
}

/**
 * @param {string} key
 * @returns {{ base: string, suffix: string } | null}
 */
export function parseCldrPluralKey(key) {
  const match = key.match(CLDR_PLURAL_KEY_RE);
  if (!match) {
    return null;
  }
  const [, base, suffix] = match;
  return { base, suffix };
}

/**
 * @param {Record<string, string>} en
 * @param {string} base
 * @returns {string | undefined}
 */
export function englishPluralReferenceValue(en, base) {
  if (Object.hasOwn(en, `${base}_other`)) {
    return en[`${base}_other`];
  }
  if (Object.hasOwn(en, `${base}_one`)) {
    return en[`${base}_one`];
  }
  return undefined;
}

/**
 * @param {Record<string, string>} en
 * @param {string} key
 * @param {Set<string>} [englishPluralFamilies]
 * @returns {boolean}
 */
export function isKeyPresentInEnglish(
  en,
  key,
  englishPluralFamilies = buildEnglishPluralFamilies(en),
) {
  if (Object.hasOwn(en, key)) {
    return true;
  }
  return englishPluralFamilies.has(key);
}

/**
 * @param {string} locale
 * @returns {readonly string[] | null}
 */
function pluralCategoriesForLocale(locale) {
  try {
    return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  } catch {
    return null;
  }
}

/**
 * @param {string} path
 * @returns {string}
 */
function canonicalPath(path) {
  try {
    if (existsSync(path)) {
      return realpathSync(path);
    }
  } catch {
    // fall through
  }
  return resolve(path);
}

function discoverTranslationLocales() {
  return readdirSync(localesDir)
    .filter((file) => file.endsWith('.json') && file !== 'en.json')
    .map((file) => file.replace(/\.json$/, ''))
    .sort((a, b) => a.localeCompare(b));
}

// i18next allows whitespace and formatter args: {{ count }}, {{count, number}}
const INTERPOLATION_TOKEN_RE = /\{\{\s*(\w+)[^}]*\}\}/g;
// Matches t('key') and t('key', 'English default'). Quote style must match
// within each string so defaults may contain the other quote (couldn't).
// Dynamic keys (templates/vars) and non-i18n `t()` helpers can false-pos/neg.
const T_CALL_RE = /\bt\(\s*(['"])([^'"]+)\1(?:\s*,\s*(['"])((?:(?!\3).)*)\3)?/g;
const I18N_KEY_RE = /i18nKey\s*=\s*['"]([^'"]+)['"]/g;

/** Keys referenced only via dynamic t(`prefix_${x}`) patterns; static scan cannot detect them. */
export const ORPHAN_KEY_ALLOWLIST = new Set([
  // 'action_create',
  // 'action_delete',
]);

const bold = (s) => `\x1B[1m${s}\x1B[0m`;
const dim = (s) => `\x1B[2m${s}\x1B[0m`;
const red = (s) => `\x1B[31m${s}\x1B[0m`;
const yellow = (s) => `\x1B[33m${s}\x1B[0m`;
const green = (s) => `\x1B[32m${s}\x1B[0m`;

const errors = [];
const warnings = [];

function loadLocale(filename) {
  const filePath = join(localesDir, filename);
  try {
    const raw = readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err instanceof SyntaxError) {
      errors.push(`Invalid JSON in ${relative(repoRoot, filePath)}: ${err.message}`);
      return null;
    }
    errors.push(`Unable to read ${relative(repoRoot, filePath)}: ${err.message}`);
    return null;
  }
}

function checkGeneratedResourcesDrift() {
  const before = existsSync(generatedResourcesPath)
    ? readFileSync(generatedResourcesPath, 'utf8')
    : null;

  // When resources.generated.ts is absent, running the generator creates it as a side-effect,
  // then we still report drift (exit 1). Intentional: the file should exist in the committed tree;
  // CI fails either way. A subsequent local run passes once the file matches.
  const result = spawnSync(process.execPath, [generateScriptPath], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    errors.push(`Failed to run generate-i18n-resources.mjs${detail ? `: ${detail}` : ''}`);
    return;
  }

  const after = readFileSync(generatedResourcesPath, 'utf8');
  if (before !== after) {
    if (before !== null) {
      writeFileSync(generatedResourcesPath, before, 'utf8');
    }
    errors.push(
      `${relative(repoRoot, generatedResourcesPath)} is out of date. Run \`pnpm generate:i18n\` and commit the updated file.`,
    );
  }
}

export function extractInterpolationTokens(value) {
  const tokens = new Set();
  if (typeof value !== 'string') {
    return tokens;
  }
  for (const match of value.matchAll(INTERPOLATION_TOKEN_RE)) {
    tokens.add(match[1]);
  }
  return tokens;
}

export function compareInterpolationTokens(
  enValue,
  localeValue,
  locale,
  key,
  targetErrors = errors,
) {
  const enTokens = extractInterpolationTokens(enValue);
  const localeTokens = extractInterpolationTokens(localeValue);

  for (const token of enTokens) {
    if (!localeTokens.has(token)) {
      targetErrors.push(
        `Interpolation mismatch for "${key}" in ${locale}.json: en uses {{${token}}} but translation is missing it`,
      );
    }
  }

  for (const token of localeTokens) {
    if (!enTokens.has(token)) {
      targetErrors.push(
        `Interpolation mismatch for "${key}" in ${locale}.json: translation uses {{${token}}} but en.json does not`,
      );
    }
  }
}

function shouldScanSourceFile(filePath) {
  const rel = relative(uiSrcDir, filePath);
  if (rel.startsWith('i18n/locales/')) {
    return false;
  }
  if (/\.(test|stories)\.[jt]sx?$/.test(rel)) {
    return false;
  }
  return /\.(ts|tsx)$/.test(rel);
}

function walkSourceFiles(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      walkSourceFiles(fullPath, files);
      continue;
    }
    if (shouldScanSourceFile(fullPath)) {
      files.push(fullPath);
    }
  }
  return files;
}

export function collectUsedKeys(sourceRoot = uiSrcDir) {
  const usedKeys = new Map();
  const keysWithoutDefault = new Set();

  for (const filePath of walkSourceFiles(sourceRoot)) {
    const content = readFileSync(filePath, 'utf8');
    const relPath = relative(repoRoot, filePath);

    for (const match of content.matchAll(T_CALL_RE)) {
      const key = match[2];
      const hasDefault = match[4] !== undefined;
      if (!usedKeys.has(key)) {
        usedKeys.set(key, []);
      }
      usedKeys.get(key).push(relPath);
      if (!hasDefault) {
        keysWithoutDefault.add(key);
      }
    }

    for (const match of content.matchAll(I18N_KEY_RE)) {
      const key = match[1];
      if (!usedKeys.has(key)) {
        usedKeys.set(key, []);
      }
      usedKeys.get(key).push(relPath);
      keysWithoutDefault.add(key);
    }
  }

  return { usedKeys, keysWithoutDefault };
}

/**
 * Core en.json ↔ locale parity rules (exported for unit tests).
 *
 * @param {{
 *   en: Record<string, string>,
 *   translationLocales: string[],
 *   localeBundles: Record<string, Record<string, string> | null>,
 *   usedKeys: Map<string, string[]>,
 *   keysWithoutDefault: Set<string>,
 * }} input
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function runTranslationParityChecks({
  en,
  translationLocales,
  localeBundles,
  usedKeys,
  keysWithoutDefault,
}) {
  const parityErrors = [];
  const parityWarnings = [];
  const enKeys = Object.keys(en);
  const englishPluralFamilies = buildEnglishPluralFamilies(en);

  for (const [key, locations] of usedKeys) {
    if (!isKeyPresentInEnglish(en, key, englishPluralFamilies)) {
      const locList = [...new Set(locations)].join(', ');
      if (keysWithoutDefault.has(key)) {
        parityErrors.push(`Key "${key}" used in source but missing from en.json (${locList})`);
      } else {
        parityWarnings.push(
          `Key "${key}" used with an English defaultValue but missing from en.json (${locList}). Add it in platform-localization (react.* in sources/common/en.json).`,
        );
      }
    }
  }

  for (const key of enKeys) {
    if (usedKeys.has(key) || ORPHAN_KEY_ALLOWLIST.has(key)) {
      continue;
    }
    const plural = parseCldrPluralKey(key);
    if (
      plural &&
      englishPluralFamilies.has(plural.base) &&
      (usedKeys.has(plural.base) || ORPHAN_KEY_ALLOWLIST.has(plural.base))
    ) {
      continue;
    }
    parityWarnings.push(
      `Orphan key "${key}" in en.json is not referenced by t() or i18nKey in UI source`,
    );
  }

  for (const locale of translationLocales) {
    const bundle = localeBundles[locale];
    if (!bundle) {
      continue;
    }

    const localeKeys = new Set(Object.keys(bundle));

    for (const key of enKeys) {
      if (!localeKeys.has(key)) {
        const plural = parseCldrPluralKey(key);
        if (plural && englishPluralFamilies.has(plural.base)) {
          const categories = pluralCategoriesForLocale(locale);
          if (
            categories &&
            !categories.includes(plural.suffix) &&
            localeKeys.has(`${plural.base}_other`)
          ) {
            continue;
          }
        }
        parityWarnings.push(
          `Key "${key}" exists in en.json but is missing from ${locale}.json (upstream Crowdin sync will resolve)`,
        );
      } else {
        compareInterpolationTokens(en[key], bundle[key], locale, key, parityErrors);
      }
    }

    for (const key of localeKeys) {
      if (Object.hasOwn(en, key)) {
        continue;
      }
      const plural = parseCldrPluralKey(key);
      if (plural && englishPluralFamilies.has(plural.base)) {
        const reference = englishPluralReferenceValue(en, plural.base);
        if (reference !== undefined) {
          compareInterpolationTokens(reference, bundle[key], locale, key, parityErrors);
        }
        continue;
      }
      parityErrors.push(`Extra key "${key}" in ${locale}.json is not present in en.json`);
    }
  }

  return { errors: parityErrors, warnings: parityWarnings };
}

const isMain =
  process.argv[1] &&
  canonicalPath(fileURLToPath(import.meta.url)) === canonicalPath(resolve(process.argv[1]));

if (isMain) {
  console.log(`\n${bold('Checking i18n parity...')}\n`);

  checkGeneratedResourcesDrift();

  const translationLocales = discoverTranslationLocales();

  const en = loadLocale('en.json');
  const localeBundles = Object.fromEntries(
    translationLocales.map((locale) => [locale, loadLocale(`${locale}.json`)]),
  );

  if (en) {
    const { usedKeys, keysWithoutDefault } = collectUsedKeys();
    const parity = runTranslationParityChecks({
      en,
      translationLocales,
      localeBundles,
      usedKeys,
      keysWithoutDefault,
    });
    errors.push(...parity.errors);
    warnings.push(...parity.warnings);
  }

  checkLocalesAreRegistered();

  reportAndExit();
}

/**
 * A synced bundle is dead weight until resources.generated.ts includes it,
 * since supportedLngs (and browser-language detection) derives from that map.
 */
function checkLocalesAreRegistered() {
  const translationLocales = discoverTranslationLocales();
  if (!existsSync(generatedResourcesPath)) {
    errors.push(
      `${relative(repoRoot, generatedResourcesPath)} is missing. Run \`pnpm generate:i18n\`.`,
    );
    return;
  }

  const generated = readFileSync(generatedResourcesPath, 'utf8');

  for (const locale of translationLocales) {
    // Match the import path rather than a specific key quoting style so Prettier
    // stripping unnecessary quotes (en vs "en") does not false-fail registration.
    if (!generated.includes(`./locales/${locale}.json`)) {
      errors.push(
        `Locale "${locale}.json" is not registered in resources.generated.ts — run \`pnpm generate:i18n\` so browser-language detection can select it`,
      );
    }
  }
}

function reportAndExit() {
  if (warnings.length > 0) {
    console.log(yellow(`Warnings (${warnings.length}):`));
    for (const warning of warnings) {
      console.log(yellow(`  ⚠ ${warning}`));
    }
    console.log(
      dim(
        '\n  Note: Translation locale files (other than en.json) are owned by platform-localization and synced via Crowdin → distribute-react.yml (PRs authored by platform-localization-pr-bot[bot]). Missing translation keys are expected until upstream sync lands.\n',
      ),
    );
    if (warnings.some((w) => w.startsWith('Orphan key'))) {
      console.log(
        dim(
          '\n  Note: Orphan-key warnings use a static scan of t("...") and i18nKey="..." literals. Dynamic keys (e.g. t(`action_${type}`)) are not detected — add them to ORPHAN_KEY_ALLOWLIST in scripts/check-i18n-parity.mjs if intentional.\n',
        ),
      );
    }
  }

  if (errors.length > 0) {
    console.log(red(`\nErrors (${errors.length}):`));
    for (const error of errors) {
      console.log(red(`  ✗ ${error}`));
    }
    console.log(red('\ni18n parity check failed.\n'));
    process.exit(1);
  }

  if (warnings.length > 0) {
    console.log(yellow('i18n parity check passed with warnings.\n'));
  } else {
    console.log(green('i18n parity check passed.\n'));
  }

  process.exit(0);
}
