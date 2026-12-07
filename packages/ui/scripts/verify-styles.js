import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditCustomProperties, auditShadowPropertyDefaults } from './custom-property-contract.js';
import {
  FONT_LAYER_ORDER,
  GOOGLE_FONTS_IMPORT,
  GOOGLE_FONTS_STYLESHEET,
  PUBLIC_FONT_LAYER_ORDER,
} from './font-resource-contract.js';
import { stripLayerBlocks } from './strip-layer-blocks.js';

const uiRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(uiRoot, 'dist');
const errors = [];
const packageJson = JSON.parse(readFileSync(resolve(uiRoot, 'package.json'), 'utf8'));
const publicCssExport = packageJson.exports?.['./styles.css'];
const forbiddenRuntimeImport = /@import\b/i;
const webkitAppearanceReset = /-webkit-appearance\s*:\s*revert-layer\b/;
const publicStylesPrefix = `${PUBLIC_FONT_LAYER_ORDER}\n${GOOGLE_FONTS_IMPORT}`;

const runtimeFontsSource = readFileSync(resolve(uiRoot, 'src/lib/yv-fonts.tsx'), 'utf8');
if (!runtimeFontsSource.includes(`'${GOOGLE_FONTS_STYLESHEET}'`)) {
  errors.push('yv-fonts.tsx Google Fonts URL has drifted from the public stylesheet contract');
}

for (const sourceFile of ['src/styles/global.css', 'src/styles/chrome.css']) {
  const sourceCss = readFileSync(resolve(uiRoot, sourceFile), 'utf8');
  if (!sourceCss.includes(FONT_LAYER_ORDER)) {
    errors.push(`${sourceFile} layer order has drifted from the public stylesheet contract`);
  }
}

// Tailwind --watch (and a concurrent build) can rewrite dist CSS after
// build:css already ran preserve-host-revert-layer. Re-apply before gating.
const scriptsDir = dirname(fileURLToPath(import.meta.url));
spawnSync(process.execPath, [resolve(scriptsDir, 'preserve-host-revert-layer.js')], {
  stdio: 'inherit',
});
spawnSync(process.execPath, [resolve(scriptsDir, 'write-public-styles.js')], {
  stdio: 'inherit',
});

const chromeCssPath = resolve(dist, 'chrome.css');
const chromeCss = existsSync(chromeCssPath) ? readFileSync(chromeCssPath, 'utf-8') : '';
if (!chromeCss.trim()) {
  errors.push('dist/chrome.css is missing or empty — did build:css run?');
} else {
  if (forbiddenRuntimeImport.test(chromeCss)) {
    errors.push('dist/chrome.css contains an @import instead of a document resource');
  }
  const unlayeredChrome = stripLayerBlocks(chromeCss);
  if (!unlayeredChrome.includes('revert-layer')) {
    errors.push(
      'dist/chrome.css missing unlayered A2 revert-layer rule (Provider-only host isolation)',
    );
  }
  if (!webkitAppearanceReset.test(unlayeredChrome)) {
    errors.push('dist/chrome.css missing -webkit-appearance:revert-layer on the unlayered A2 rule');
  }
}

const cssPath = resolve(dist, 'tailwind.css');
const css = existsSync(cssPath) ? readFileSync(cssPath, 'utf-8') : '';
if (!css.trim()) {
  errors.push('dist/tailwind.css is missing or empty — did build:css run?');
} else {
  if (forbiddenRuntimeImport.test(css)) {
    errors.push(
      'dist/tailwind.css contains an @import that would be passed to CSSStyleSheet.replaceSync()',
    );
  }
  const unlayered = stripLayerBlocks(css);
  if (!unlayered.includes('revert-layer')) {
    errors.push(
      'dist/tailwind.css missing unlayered A2 revert-layer rule (must not live inside @layer)',
    );
  }
  if (!webkitAppearanceReset.test(unlayered)) {
    errors.push(
      'dist/tailwind.css missing -webkit-appearance:revert-layer on the unlayered A2 rule',
    );
  }

  if (/--color-chart-[1-5]\s*:/.test(css)) {
    errors.push('dist/tailwind.css contains unexpected chart color mappings (see YPE-6217)');
  }
  if (/--color-sidebar(?:-[\w-]+)?\s*:/.test(css)) {
    errors.push('dist/tailwind.css contains unexpected sidebar color mappings (see YPE-6217)');
  }
  if (css.includes('.yv-v-selected')) {
    errors.push('dist/tailwind.css contains reader-only verse selection styles');
  }

  const { unexplainedReferences } = auditCustomProperties(css);
  if (unexplainedReferences.length > 0) {
    errors.push(
      `dist/tailwind.css contains unexplained custom-property references: ${unexplainedReferences.join(', ')}. Add a local declaration or document an exact reviewed runtime exception in packages/ui/scripts/custom-property-contract.js`,
    );
  }

  const { missingShadowDefaults } = auditShadowPropertyDefaults(css);
  if (missingShadowDefaults.length > 0) {
    errors.push(
      `dist/tailwind.css is missing shadow-local Tailwind property defaults: ${missingShadowDefaults.join(', ')}`,
    );
  }
}

const readerCssPath = resolve(dist, 'bible-reader.css');
const readerCss = existsSync(readerCssPath) ? readFileSync(readerCssPath, 'utf-8') : '';
if (!readerCss.trim()) {
  errors.push('dist/bible-reader.css is missing or empty — did build:css run?');
} else {
  if (forbiddenRuntimeImport.test(readerCss)) {
    errors.push(
      'dist/bible-reader.css contains an @import that would be passed to CSSStyleSheet.replaceSync()',
    );
  }
  const verseSelectionRule = readerCss.match(/\[data-yv-sdk\] \.yv-v-selected\{([^}]*)\}/)?.[1];
  const requiredDeclarations = [
    'text-decoration-line:underline',
    'text-decoration-thickness:2px',
    'text-underline-offset:2px',
    'text-decoration-color:var(--yv-foreground)',
  ];
  if (
    !verseSelectionRule ||
    requiredDeclarations.some((declaration) => !verseSelectionRule.includes(declaration))
  ) {
    errors.push('dist/bible-reader.css missing SDK verse selection styles');
  }
}

if (css.trim() && readerCss.trim()) {
  const { unexplainedReferences } = auditCustomProperties(`${css}\n${readerCss}`);
  if (unexplainedReferences.length > 0) {
    errors.push(
      `compiled component and reader CSS contain unexplained custom-property references: ${unexplainedReferences.join(', ')}. Add a local declaration or document an exact reviewed runtime exception in packages/ui/scripts/custom-property-contract.js`,
    );
  }
}

const publicCssPath = typeof publicCssExport === 'string' ? resolve(uiRoot, publicCssExport) : '';
const publicCss = existsSync(publicCssPath) ? readFileSync(publicCssPath, 'utf-8') : '';
if (!publicCss.trim()) {
  errors.push('the public ./styles.css export is missing or empty — did build:css run?');
} else {
  if (!publicCss.startsWith(publicStylesPrefix)) {
    errors.push(
      'dist/styles.css must declare the public layer order before the Google Fonts import',
    );
  }
  if (!publicCss.includes('scrollbar-hide')) {
    errors.push('dist/styles.css missing full utility sheet');
  }
  if (!publicCss.includes('--yv-reader-font-size')) {
    errors.push('dist/styles.css missing reader typography (manual import contract)');
  }
  const unlayeredPublic = stripLayerBlocks(publicCss);
  if (!unlayeredPublic.includes('revert-layer')) {
    errors.push('dist/styles.css missing unlayered A2 revert-layer rule');
  }
  if (!webkitAppearanceReset.test(unlayeredPublic)) {
    errors.push('dist/styles.css missing -webkit-appearance:revert-layer on the unlayered A2 rule');
  }
}

const jsPath = resolve(dist, 'index.js');
if (!existsSync(jsPath)) {
  errors.push('dist/index.js is missing — did build:js run?');
}

if (existsSync(dist)) {
  const jsFiles = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((f) =>
    /\.(js|cjs)$/.test(f),
  );
  const js = jsFiles.map((f) => readFileSync(join(dist, f), 'utf8')).join('\n');

  if (!/href:\s*"yv-sdk-styles"/.test(js)) {
    errors.push('style href missing from dist — YvStyles component not in bundle');
  }

  if (!/precedence:\s*"yv-sdk"/.test(js)) {
    errors.push('style precedence missing from dist — React 19 integration not in bundle');
  }

  if (!js.includes('@layer yv-sdk-styles')) {
    errors.push('CSS content missing from dist — __YV_STYLES__ was not replaced with real CSS');
  }

  if (!/href:\s*"yv-sdk-components"/.test(js)) {
    errors.push('component style href missing from dist — YvComponentStyles not in bundle');
  }

  if (!js.includes('scrollbar-hide')) {
    errors.push('component CSS missing from dist — __YV_COMPONENT_STYLES__ was not replaced');
  }

  if (!/href:\s*"yv-sdk-bible-reader"/.test(js)) {
    errors.push('reader style href missing from dist — YvReaderStyles not in bundle');
  }

  if (!js.includes('--yv-reader-font-size')) {
    errors.push('reader CSS missing from dist — __YV_READER_STYLES__ was not replaced');
  }

  if (!js.includes('revert-layer')) {
    errors.push('dist/index.js missing A2 revert-layer isolation rule');
  }
  if (!webkitAppearanceReset.test(js)) {
    errors.push('dist/index.js missing -webkit-appearance:revert-layer on the A2 rule');
  }
}

if (errors.length > 0) {
  console.error('❌ Style verification failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}

console.log('✅ Style verification passed');
