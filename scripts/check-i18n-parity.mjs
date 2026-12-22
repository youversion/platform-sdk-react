#!/usr/bin/env node
/**
 * i18n parity checker for @youversion/platform-react-ui locale bundles.
 *
 * Hard-fail (exit 1): invalid JSON, t()/i18nKey references missing from en.json
 * (unless every reference to that key ships an inline English default), any plural-family
 * reference with neither `count` nor an inline English default, extra translation locale keys
 * not in en.json, interpolation token mismatches, stale resources.generated.ts
 * (run pnpm generate:i18n).
 *
 * i18next v4 CLDR plural keys: when en.json defines both `${base}_one` and `${base}_other`,
 * `${base}` is an English plural family. Translation locales may include other CLDR plural
 * suffixes (`_zero`, `_two`, `_few`, `_many`) for that base without counting as extra keys;
 * interpolation is checked against en’s `_other` or `_one` form. i18next only resolves `${base}`
 * to a plural form when it receives `count`, so every reference to `${base}` is checked on its
 * own: one counted call does not excuse a bare call elsewhere. `${base}_one` / `${base}_other`
 * are not orphans once at least one reference to `${base}` passes `count`.
 *
 * References come from the TypeScript AST, so only statically visible keys and options count:
 * `count` hidden behind a variable or spread (`t('base', options)`) reads as missing.
 *
 * Warn-only (exit 0): en.json keys missing from translation locales (upstream Crowdin sync),
 * orphan en.json keys unused in UI source (static scan misses dynamic t() patterns;
 * add intentional dynamic keys to ORPHAN_KEY_ALLOWLIST), references that ship an
 * English default ahead of a platform-localization sync or without a required `count`.
 */
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// TypeScript 7 (the native compiler) no longer exports ts.createSourceFile; its parser is only
// reachable through these entry points. They are marked unstable, but the version is pinned.
import {
  isAsExpression,
  isCallExpression,
  isIdentifier,
  isComputedPropertyName,
  isJsxAttribute,
  isFalseLiteral,
  isNumericLiteral,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningLikeElement,
  isNullLiteral,
  isJsxSelfClosingElement,
  isJsxText,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTemplateExpression,
  isTrueLiteral,
  isTypeAssertion,
  isVoidExpression,
} from 'typescript/unstable/ast/is';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { API } from 'typescript/unstable/sync';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const localesDir = resolve(repoRoot, 'packages/ui/src/i18n/locales');
const uiSrcDir = resolve(repoRoot, 'packages/ui/src');
const generatedResourcesPath = resolve(repoRoot, 'packages/ui/src/i18n/resources.generated.ts');
const generateScriptPath = resolve(repoRoot, 'packages/ui/scripts/generate-i18n-resources.mjs');

/** i18next v4 CLDR plural categories (key suffix after underscore). */
const I18NEXT_CLDR_PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const CLDR_PLURAL_KEY_RE = new RegExp(`^(.+)_(${I18NEXT_CLDR_PLURAL_SUFFIXES.join('|')})$`);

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

/** @typedef {import('typescript/unstable/ast').Node} Node */
/** @typedef {import('typescript/unstable/ast').SourceFile} SourceFile */
/** @typedef {{ key: string, hasCount: boolean, hasDefault: boolean }} KeyReference */

/**
 * Strips TS/paren wrappers so property names and string keys are read from the inner expression.
 *
 * @param {Node | undefined} node
 * @returns {Node | undefined}
 */
function unwrapExpression(node) {
  let current = node;
  while (current !== undefined) {
    if (isParenthesizedExpression(current)) {
      current = current.expression;
    } else if (
      isAsExpression(current) ||
      isSatisfiesExpression(current) ||
      isTypeAssertion(current)
    ) {
      current = current.expression;
    } else if (isNonNullExpression(current)) {
      current = current.expression;
    } else {
      break;
    }
  }
  return current;
}

/**
 * @param {Node | undefined} node
 * @returns {boolean}
 */
function isExplicitUndefinedExpression(node) {
  const unwrapped = unwrapExpression(node);
  if (unwrapped === undefined) {
    return false;
  }
  if (isVoidExpression(unwrapped)) {
    return true;
  }
  return isIdentifier(unwrapped) && unwrapped.text === 'undefined';
}

/**
 * @param {Node | undefined} node
 * @returns {string | null}
 */
function readStaticString(node) {
  const unwrapped = unwrapExpression(node);
  if (
    unwrapped !== undefined &&
    (isStringLiteral(unwrapped) || isNoSubstitutionTemplateLiteral(unwrapped))
  ) {
    return unwrapped.text;
  }
  return null;
}

/**
 * @param {import('typescript/unstable/ast').PropertyName} name
 * @returns {string | null}
 */
function readPropertyName(name) {
  if (isIdentifier(name) || isStringLiteral(name)) {
    return name.text;
  }
  if (isComputedPropertyName(name)) {
    return readStaticString(name.expression);
  }
  return null;
}

/**
 * i18next only pluralizes when `count` is numeric; string/boolean/null/undefined literals do not count.
 *
 * @param {Node | undefined} node
 * @returns {boolean}
 */
function staticCountIsValid(node) {
  const unwrapped = unwrapExpression(node);
  if (unwrapped === undefined) {
    return false;
  }
  if (isExplicitUndefinedExpression(unwrapped)) {
    return false;
  }
  if (
    isNullLiteral(unwrapped) ||
    isTrueLiteral(unwrapped) ||
    isFalseLiteral(unwrapped) ||
    isTemplateExpression(unwrapped) ||
    readStaticString(unwrapped) !== null
  ) {
    return false;
  }
  return true;
}

/**
 * @param {Node | undefined} node
 * @returns {boolean}
 */
function staticDefaultIsValid(node) {
  const unwrapped = unwrapExpression(node);
  if (unwrapped === undefined) {
    return false;
  }
  if (isExplicitUndefinedExpression(unwrapped)) {
    return false;
  }
  const staticText = readStaticString(unwrapped);
  if (staticText !== null) {
    return staticText.length > 0;
  }
  if (
    isNullLiteral(unwrapped) ||
    isFalseLiteral(unwrapped) ||
    isTrueLiteral(unwrapped) ||
    isNumericLiteral(unwrapped)
  ) {
    return false;
  }
  return true;
}

/**
 * @param {Node | undefined} node
 * @param {string} name
 * @param {(initializer: Node) => boolean} validator
 * @returns {boolean | null} null when the property is absent
 */
function objectLiteralProperty(node, name, validator) {
  const unwrapped = unwrapExpression(node);
  if (unwrapped === undefined || !isObjectLiteralExpression(unwrapped)) {
    return null;
  }
  /** @type {boolean | null} */
  let resolved = null;
  for (const property of unwrapped.properties) {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) {
      continue;
    }
    if (readPropertyName(property.name) !== name) {
      continue;
    }
    if (isShorthandPropertyAssignment(property)) {
      resolved = true;
    } else {
      resolved = validator(property.initializer);
    }
  }
  return resolved;
}

/**
 * When `values` is an object literal with its own `count`, react-i18next uses it instead of the
 * `count` prop (spread after the `count` prop in combined t options).
 *
 * @param {Node | undefined} valuesNode
 * @returns {boolean | null} resolved `hasCount`, or null when `values` does not define `count`
 */
function valuesCountOverride(valuesNode) {
  return objectLiteralProperty(valuesNode, 'count', staticCountIsValid);
}

/**
 * @param {Node | undefined} node
 * @param {string} name
 * @returns {boolean} whether `node` is an object literal with its own `name` property
 */
function hasProperty(node, name) {
  if (name === 'count') {
    return objectLiteralProperty(node, name, staticCountIsValid) === true;
  }
  if (name === 'defaultValue') {
    return objectLiteralProperty(node, name, staticDefaultIsValid) === true;
  }
  return (
    objectLiteralProperty(node, name, (initializer) => {
      return !isExplicitUndefinedExpression(initializer);
    }) === true
  );
}

/**
 * @param {Node | undefined} node
 * @returns {boolean}
 */
function jsxChildExpressionProvidesDefault(node) {
  return staticDefaultIsValid(node);
}

/**
 * react-i18next Trans: `values.count` > defined `count` prop > child `{{ count }}`.
 * An omitted `count` prop and `count={undefined}` do not supply count (i18next overwrites with undefined).
 *
 * @param {Map<string, Node | undefined>} attributes
 * @param {boolean | null} childValuesCount
 * @returns {boolean}
 */
function resolveTransHasCount(attributes, childValuesCount) {
  const valuesCount = valuesCountOverride(attributes.get('values'));
  if (valuesCount !== null) {
    return valuesCount;
  }
  const countExpression = attributes.get('count');
  if (countExpression !== undefined && !isExplicitUndefinedExpression(countExpression)) {
    return staticCountIsValid(countExpression);
  }
  if (childValuesCount !== null) {
    return childValuesCount;
  }
  return false;
}

/**
 * react-i18next Trans: nonempty `defaults`, then `tOptions.defaultValue`, then child content.
 *
 * @param {Map<string, Node | undefined>} attributes
 * @param {boolean} hasChildDefault
 * @returns {boolean}
 */
function resolveTransHasDefault(attributes, hasChildDefault) {
  const defaultsExpression = attributes.get('defaults');
  if (defaultsExpression !== undefined && staticDefaultIsValid(defaultsExpression)) {
    return true;
  }
  const tOptionsDefault = objectLiteralProperty(
    attributes.get('tOptions'),
    'defaultValue',
    staticDefaultIsValid,
  );
  if (tOptionsDefault === true) {
    return true;
  }
  return hasChildDefault;
}

/**
 * Reads t('key'), t('key', options) and t('key', 'English default', options), including i18n.t().
 *
 * @param {Node} node
 * @returns {KeyReference | null}
 */
function readTCall(node) {
  if (!isCallExpression(node)) {
    return null;
  }
  const callee = isPropertyAccessExpression(node.expression)
    ? node.expression.name
    : node.expression;
  const [key, second, third] = node.arguments;
  const keyText = readStaticString(key);
  if (!isIdentifier(callee) || callee.text !== 't' || keyText === null) {
    return null;
  }
  const secondDefaultText = readStaticString(second);
  const secondIsDefault = secondDefaultText !== null && secondDefaultText.length > 0;
  const options = secondDefaultText !== null ? third : second;
  return {
    key: keyText,
    hasCount: hasProperty(options, 'count'),
    hasDefault: secondIsDefault || hasProperty(options, 'defaultValue'),
  };
}

/**
 * @param {import('typescript/unstable/ast').JsxOpeningLikeElement} node
 * @returns {{ key: string, attributes: Map<string, Node | undefined> } | null}
 */
function readTransOpeningAttributes(node) {
  if (!isJsxOpeningLikeElement(node)) {
    return null;
  }
  /** @type {Map<string, Node | undefined>} */
  const attributes = new Map();
  for (const attribute of node.attributes.properties) {
    if (isJsxAttribute(attribute) && isIdentifier(attribute.name)) {
      const { initializer } = attribute;
      attributes.set(
        attribute.name.text,
        initializer && isJsxExpression(initializer) ? initializer.expression : initializer,
      );
    }
  }
  const keyText = readStaticString(attributes.get('i18nKey'));
  if (keyText === null) {
    return null;
  }
  return { key: keyText, attributes };
}

/**
 * @param {import('typescript/unstable/ast').JsxChild[]} children
 * @returns {{ childValuesCount: boolean | null, hasChildDefault: boolean }}
 */
function readTransJsxChildren(children) {
  /** @type {boolean | null} */
  let childValuesCount = null;
  let hasChildDefault = false;

  for (const child of children) {
    if (isJsxText(child)) {
      if (child.text.trim().length > 0) {
        hasChildDefault = true;
      }
      continue;
    }
    if (isJsxExpression(child)) {
      const unwrapped = unwrapExpression(child.expression);
      if (unwrapped === undefined) {
        continue;
      }
      if (isJsxElement(unwrapped) || isJsxFragment(unwrapped)) {
        const nested = readTransJsxChildren(unwrapped.children);
        if (nested.childValuesCount !== null) {
          childValuesCount = nested.childValuesCount;
        }
        if (nested.hasChildDefault) {
          hasChildDefault = true;
        }
        continue;
      }
      const valuesCount = valuesCountOverride(unwrapped);
      if (valuesCount !== null) {
        childValuesCount = valuesCount;
        continue;
      }
      if (jsxChildExpressionProvidesDefault(unwrapped)) {
        hasChildDefault = true;
      }
      continue;
    }
    if (isJsxFragment(child)) {
      const nested = readTransJsxChildren(child.children);
      if (nested.childValuesCount !== null) {
        childValuesCount = nested.childValuesCount;
      }
      if (nested.hasChildDefault) {
        hasChildDefault = true;
      }
      continue;
    }
    if (isJsxElement(child)) {
      const nested = readTransJsxChildren(child.children);
      if (nested.childValuesCount !== null) {
        childValuesCount = nested.childValuesCount;
      }
      if (nested.hasChildDefault) {
        hasChildDefault = true;
      }
      continue;
    }
    if (isJsxSelfClosingElement(child)) {
      hasChildDefault = true;
    }
  }

  return { childValuesCount, hasChildDefault };
}

/**
 * Reads <Trans i18nKey="..."> from a self-closing element or a full JSX element (children included).
 *
 * @param {Node} node
 * @returns {KeyReference | null}
 */
function readI18nKeyReference(node) {
  /** @type {import('typescript/unstable/ast').JsxOpeningLikeElement | undefined} */
  let opening;
  /** @type {import('typescript/unstable/ast').JsxChild[]} */
  let children = [];

  if (isJsxSelfClosingElement(node)) {
    opening = node;
  } else if (isJsxElement(node)) {
    opening = node.openingElement;
    children = node.children;
  } else {
    return null;
  }

  const parsed = readTransOpeningAttributes(opening);
  if (parsed === null) {
    return null;
  }
  const { key, attributes } = parsed;
  const { childValuesCount, hasChildDefault } = readTransJsxChildren(children);

  return {
    key,
    hasCount: resolveTransHasCount(attributes, childValuesCount),
    hasDefault: resolveTransHasDefault(attributes, hasChildDefault),
  };
}

/**
 * Parses in one compiler session, against an in-memory project that resolves no imports or libs.
 *
 * @param {Array<{ file: string, content: string }>} sources
 * @returns {SourceFile[]} one per source, in order
 */
function parseSources(sources) {
  if (sources.length === 0) {
    return [];
  }
  const configPath = '/scan/tsconfig.json';
  const paths = sources.map(({ file }, index) => `/scan/${index}${extname(file)}`);
  /** @type {Record<string, string>} */
  const virtualFiles = {
    [configPath]: JSON.stringify({
      compilerOptions: { jsx: 'preserve', noLib: true, noResolve: true, types: [] },
      files: paths,
    }),
  };
  sources.forEach(({ content }, index) => {
    virtualFiles[paths[index]] = content;
  });

  const api = new API({ cwd: '/scan', fs: createVirtualFileSystem(virtualFiles) });
  try {
    const project = api.updateSnapshot({ openProjects: [configPath] }).getProject(configPath);
    return paths.map((path, index) => {
      const sourceFile = project?.program.getSourceFile(path);
      if (!sourceFile) {
        throw new Error(`TypeScript did not return a syntax tree for ${sources[index].file}`);
      }
      return sourceFile;
    });
  } finally {
    api.close();
  }
}

/**
 * Finds every static t() and i18nKey reference, in source order.
 *
 * @param {Array<{ file: string, content: string }>} sources
 * @returns {Array<KeyReference & { file: string }>}
 */
export function scanKeyReferences(sources) {
  /** @type {Array<KeyReference & { file: string }>} */
  const references = [];
  parseSources(sources).forEach((sourceFile, index) => {
    /** @param {Node} node */
    const visit = (node) => {
      const reference = readTCall(node) ?? readI18nKeyReference(node);
      if (reference) {
        references.push({ file: sources[index].file, ...reference });
      }
      // Always descend: t() calls nest inside arguments, JSX attributes and callbacks.
      // The braces matter, since forEachChild stops when its callback returns a truthy value.
      node.forEachChild((child) => {
        visit(child);
      });
    };
    visit(sourceFile);
  });
  return references;
}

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
  for (const entry of readdirSync(dir).sort()) {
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

/**
 * @typedef {{ file: string, hasDefault: boolean, hasCount: boolean }} UsedKeyReference
 */

/**
 * @param {Map<string, UsedKeyReference[]> | undefined} usedKeyReferences
 * @param {Map<string, string[]> | undefined} usedKeys
 * @param {Set<string> | undefined} keysWithoutDefault
 * @returns {Map<string, UsedKeyReference[]>}
 */
export function resolveUsedKeyReferences(usedKeyReferences, usedKeys, keysWithoutDefault) {
  if (usedKeyReferences) {
    return usedKeyReferences;
  }
  /** @type {Map<string, UsedKeyReference[]>} */
  const map = new Map();
  if (!usedKeys) {
    return map;
  }
  for (const [key, locations] of usedKeys) {
    const withoutDefault = keysWithoutDefault?.has(key) ?? false;
    map.set(
      key,
      locations.map((file) => ({
        file,
        hasDefault: !withoutDefault,
        hasCount: false,
      })),
    );
  }
  return map;
}

export function collectUsedKeys(sourceRoot = uiSrcDir) {
  /** @type {Map<string, UsedKeyReference[]>} */
  const usedKeyReferences = new Map();

  const sources = walkSourceFiles(sourceRoot).map((filePath) => ({
    file: relative(repoRoot, filePath),
    content: readFileSync(filePath, 'utf8'),
  }));
  for (const { key, ...reference } of scanKeyReferences(sources)) {
    const references = usedKeyReferences.get(key) ?? [];
    references.push(reference);
    usedKeyReferences.set(key, references);
  }

  return { usedKeyReferences };
}

/**
 * @param {UsedKeyReference[]} references
 * @returns {string}
 */
function listReferenceFiles(references) {
  return [...new Set(references.map((ref) => ref.file))].join(', ');
}

/**
 * Core en.json ↔ locale parity rules (exported for unit tests).
 *
 * @param {{
 *   en: Record<string, string>,
 *   translationLocales: string[],
 *   localeBundles: Record<string, Record<string, string> | null>,
 *   usedKeyReferences?: Map<string, UsedKeyReference[]>,
 *   usedKeys?: Map<string, string[]>,
 *   keysWithoutDefault?: Set<string>,
 * }} input
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function runTranslationParityChecks({
  en,
  translationLocales,
  localeBundles,
  usedKeyReferences,
  usedKeys,
  keysWithoutDefault,
}) {
  const parityErrors = [];
  const parityWarnings = [];
  const enKeys = Object.keys(en);
  const englishPluralFamilies = buildEnglishPluralFamilies(en);
  const referencesByKey = resolveUsedKeyReferences(usedKeyReferences, usedKeys, keysWithoutDefault);

  for (const [key, references] of referencesByKey) {
    if (Object.hasOwn(en, key)) {
      continue;
    }

    if (englishPluralFamilies.has(key)) {
      const uncounted = references.filter((ref) => !ref.hasCount);
      const bareRefs = uncounted.filter((ref) => !ref.hasDefault);
      const defaultRefs = uncounted.filter((ref) => ref.hasDefault);
      const family = `Key "${key}" is a plural family in en.json (${key}_one/${key}_other)`;
      if (bareRefs.length > 0) {
        parityErrors.push(
          `${family} and requires a \`count\` option (${listReferenceFiles(bareRefs)})`,
        );
      }
      if (defaultRefs.length > 0) {
        parityWarnings.push(
          `${family} but is used with an English default and no \`count\` option (${listReferenceFiles(defaultRefs)}). Pass \`count\` so i18next can select a plural form.`,
        );
      }
      continue;
    }

    const bareRefs = references.filter((ref) => !ref.hasDefault);
    if (bareRefs.length > 0) {
      parityErrors.push(
        `Key "${key}" used in source but missing from en.json (${listReferenceFiles(bareRefs)})`,
      );
    } else {
      parityWarnings.push(
        `Key "${key}" used with an English defaultValue but missing from en.json (${listReferenceFiles(references)}). Add it in platform-localization (react.* in sources/common/en.json).`,
      );
    }
  }

  /**
   * @param {string} base
   * @returns {boolean}
   */
  function pluralBaseHasCountedUse(base) {
    const refs = referencesByKey.get(base);
    if (!refs) {
      return false;
    }
    return refs.some((ref) => ref.hasCount);
  }

  for (const key of enKeys) {
    if (referencesByKey.has(key) || ORPHAN_KEY_ALLOWLIST.has(key)) {
      continue;
    }
    const plural = parseCldrPluralKey(key);
    if (
      plural &&
      englishPluralFamilies.has(plural.base) &&
      (pluralBaseHasCountedUse(plural.base) || ORPHAN_KEY_ALLOWLIST.has(plural.base))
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
    const { usedKeyReferences } = collectUsedKeys();
    const parity = runTranslationParityChecks({
      en,
      translationLocales,
      localeBundles,
      usedKeyReferences,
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
