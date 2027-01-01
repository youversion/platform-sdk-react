import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

const packageVersion = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
).version as string;

/**
 * Stamp the `X-YVP-Sdk` version header depending on how the bundle is built.
 *
 * Published builds report the real version (`ReactSDK=2.2.0`); dev, source, and
 * test builds report a `-dev` suffix (`ReactSDK=2.2.0-dev`) so platform
 * telemetry can separate internal YouVersion traffic from published partner
 * traffic. See `src/version.ts`.
 *
 * The root `release` script builds with `YVP_PUBLISH_BUILD=true`; any other build
 * stays `-dev`. `prepublishOnly` only verifies the stamp, so publishing a `-dev`
 * build aborts.
 */
const isPublishBuild = process.env.YVP_PUBLISH_BUILD === 'true';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/browser.ts',
    'src/server.ts',
    'src/client.ts',
    'src/bible.ts',
    'src/bible-chapter.ts',
    'src/bible-reads.ts',
    'src/bible-versions.ts',
    'src/bible-passage.ts',
    'src/bible-display-resources.ts',
    'src/bible-passage-display.ts',
    'src/languages.ts',
    'src/languages-language.ts',
    'src/languages-list.ts',
    'src/search.ts',
    'src/search-queries.ts',
    'src/search-verses.ts',
    'src/search-images.ts',
    'src/search-topics.ts',
    'src/search-unified.ts',
    'src/search-videos.ts',
    'src/highlights.ts',
    'src/notes.ts',
    'src/images.ts',
    'src/videos.ts',
    'src/audio-bibles.ts',
    'src/organizations.ts',
    'src/data-exchange.ts',
    'src/Users.ts',
    'src/YouVersionPlatformConfiguration.ts',
  ],
  format: ['cjs', 'esm'],
  dts: false, // TypeScript 7 has no compiler API; tsc emits .d.ts (see ADR 0005)
  // Named entries keep unused clients off the ApiClient and Provider graphs.
  // Top-level `z.object()` calls are side effects; one barrel file keeps them
  // all. Do not add public subpath exports for these files.
  splitting: true,
  // Keep Node-only peer out of published bundles; loaded at runtime on server.
  external: ['jsdom'],
  env: {
    YVP_PUBLISH_BUILD: isPublishBuild ? 'true' : '',
  },
  define: {
    __SDK_PACKAGE_VERSION__: JSON.stringify(packageVersion),
  },
  // Whitespace only. minifySyntax/minifyIdentifiers and `treeshake: true`
  // fold away `isPublishBuild = true|false` and trip the publish stamp guard.
  esbuildOptions(options) {
    options.minifyWhitespace = true;
    options.minifySyntax = false;
    options.minifyIdentifiers = false;
  },
});
