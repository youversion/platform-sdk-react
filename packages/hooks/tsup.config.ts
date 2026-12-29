import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { defineConfig } from 'tsup';

const useClientDirective = "'use client';\n";

const packageVersion = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
).version as string;

/**
 * Stamp the `X-YVP-Sdk` version header depending on how the bundle is built.
 *
 * Published builds report the real version (`ReactSDK=3.6.0`); dev, source, and
 * test builds report a `-dev` suffix (`ReactSDK=3.6.0-dev`) so platform
 * telemetry can separate internal YouVersion traffic from published partner
 * traffic. See `src/version.ts`.
 *
 * The package's `prepublishOnly` script sets `YVP_PUBLISH_BUILD=true` so every
 * `npm publish` produces a stamped build; any other build stays `-dev`.
 */
const isPublishBuild = process.env.YVP_PUBLISH_BUILD === 'true';

export default defineConfig({
  entry: ['src/index.ts', 'src/test-utils.tsx'],
  format: ['cjs', 'esm'],
  // Both published entries must share the provider contexts in either module format.
  splitting: true,
  dts: false,
  external: ['jsdom'],
  env: {
    YVP_PUBLISH_BUILD: isPublishBuild ? 'true' : '',
  },
  define: {
    __SDK_PACKAGE_VERSION__: JSON.stringify(packageVersion),
  },
  // Rollup strips module-level directives, including on entries. Restore the
  // lazy auth ESM boundary after that pass; leave other outputs untouched.
  plugins: [
    {
      name: 'restore-auth-use-client-directive',
      buildEnd({ writtenFiles }) {
        if (this.format !== 'esm') return;

        const authChunk = writtenFiles.find(({ name }) => {
          const fileName = basename(name);
          return fileName.startsWith('YouVersionAuthProvider-') && fileName.endsWith('.js');
        });
        if (!authChunk) throw new Error('YouVersionAuthProvider ESM chunk was not emitted');

        const source = readFileSync(authChunk.name, 'utf8');
        if (!source.startsWith(useClientDirective)) {
          writeFileSync(authChunk.name, useClientDirective + source);
        }
      },
    },
  ],
  // Whitespace only. minifySyntax/minifyIdentifiers and `treeshake: true`
  // fold away `isPublishBuild = true|false` and trip the publish stamp guard.
  esbuildOptions(options) {
    options.minifyWhitespace = true;
    options.minifySyntax = false;
    options.minifyIdentifiers = false;
  },
});
