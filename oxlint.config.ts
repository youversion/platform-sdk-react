import { defineConfig } from 'oxlint';
import type { OxlintConfig } from 'oxlint';

const antiSlopRules = {
  'anti-slop/no-chained-type-assertions': 'error',
  'anti-slop/no-conditional-empty-object-spread': 'error',
  'anti-slop/no-known-value-widening': 'error',
  'anti-slop/no-module-mocking': 'error',
  'anti-slop/no-object-parameters': 'error',
  'anti-slop/no-reflect-apply': 'error',
  'anti-slop/no-reflect-get': 'error',
  'anti-slop/no-runtime-typeof': ['error', { allowInTypeGuards: true }],
  'anti-slop/no-shape-in-symbol-names': 'error',
  'anti-slop/no-unknown-parameters': 'error',
  'anti-slop/no-unknown-returns': 'error',
  'anti-slop/no-unknown-type-aliases': 'error',
  'anti-slop/no-unsafe-dictionary-type': 'error',
  'anti-slop/no-widen-then-assert': 'error',
  'anti-slop/require-safety-comment-for-type-assertion': 'error',
} satisfies OxlintConfig['rules'];

export default defineConfig({
  options: {
    typeAware: true,
  },
  ignorePatterns: [
    '.agent/**',
    '.agents/**',
    '.claude/**',
    '.codex/**',
    '.continue/**',
    '.cursor/**',
    '.gemini/**',
    '.omc/**',
    '.opencode/**',
    '.pi/**',
    '.roo/**',
    '.superset/**',
    '.windsurf/**',
    '**/scripts/**',
    'tools/oxlint/anti-slop/**',
    '**/*.config.js',
    '**/*.config.cjs',
    '**/*.config.mjs',
    '**/*.config.ts',
    '**/.storybook/**',
    '**/build-*.js',
    '**/dist/**',
    '**/storybook-static/**',
    '**/next-env.d.ts',
  ],
  jsPlugins: [
    { name: 'anti-slop', specifier: './tools/oxlint/anti-slop/index.ts' },
    { name: 'i18next', specifier: 'eslint-plugin-i18next' },
    { name: 'outtrue', specifier: 'outtrue' },
  ],
  categories: {
    correctness: 'error',
  },
  rules: {
    ...antiSlopRules,
    'typescript/no-explicit-any': 'off',
    'typescript/restrict-template-expressions': ['error', { allowNumber: true }],
    'typescript/prefer-nullish-coalescing': 'off',
    'typescript/consistent-type-imports': [
      'error',
      { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
    ],
    'typescript/explicit-module-boundary-types': 'error',
    'typescript/no-floating-promises': 'error',
    'typescript/no-misused-promises': 'error',
    'typescript/await-thenable': 'error',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
  },
  overrides: [
    {
      files: ['packages/*/src/**'],
      rules: {
        'anti-slop/no-relative-reverse-imports': 'error',
        'typescript/no-explicit-any': 'error',
        'typescript/no-require-imports': 'error',
      },
    },
    {
      files: ['packages/core/src/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^(react|react-dom|@youversion/platform-react-(hooks|ui))(/|$)',
                allowTypeImports: true,
                message: 'Core must run without React, hooks, or UI.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['packages/hooks/src/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: '^@youversion/platform-react-ui(/|$)',
                allowTypeImports: true,
                message: 'Hooks must run without UI.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['examples/**'],
      rules: {
        'typescript/explicit-module-boundary-types': 'off',
      },
    },
    {
      // Since zod 4.6, these return mapped types that drop field doc comments
      // from published .d.ts files. Core builds object schemas with `object`.
      files: ['packages/core/src/**/*.ts'],
      excludeFiles: ['packages/core/src/schemas/object.ts', '**/__tests__/**', '**/*.test.ts'],
      rules: {
        'no-restricted-properties': [
          'error',
          ...['object', 'strictObject', 'looseObject', 'extend', 'safeExtend'].map((property) => ({
            object: 'z',
            property,
            message:
              'Use `object` from `./schemas/object` so field doc comments survive in published types. To extend a schema, share a field object and spread it.',
          })),
        ],
      },
    },
    {
      files: ['packages/ui/src/**/*.tsx', 'examples/vite-react/src/**/*.tsx'],
      rules: {
        'outtrue/aria-label-needs-role': 'error',
        'outtrue/dialog-needs-name': 'error',
        'outtrue/icon-button-label': 'error',
        'outtrue/image-needs-name': 'error',
        'outtrue/label-in-name': 'error',
        'outtrue/logical-properties': 'error',
        'outtrue/no-hidden-focusable': 'error',
        'outtrue/no-hidden-live-region': 'error',
        'outtrue/no-squashed-icons': 'error',
        'outtrue/no-transition-all': 'error',
        'outtrue/reduced-motion-scroll': 'error',
        'outtrue/reveal-on-focus': 'error',
        'outtrue/stable-live-region': 'error',
        'outtrue/visible-focus': 'error',
      },
    },
    {
      files: ['packages/ui/src/components/**/*.tsx'],
      excludeFiles: ['**/*.test.tsx', '**/*.stories.tsx'],
      rules: {
        'i18next/no-literal-string': [
          'error',
          {
            framework: 'react',
            mode: 'jsx-only',
            'jsx-attributes': {
              include: ['aria-label', 'title', 'placeholder', 'alt'],
            },
          },
        ],
      },
    },
  ],
});
