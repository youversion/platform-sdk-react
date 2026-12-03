import { posix } from 'node:path';
import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

/** Check the destination, not the spelling: ../hooks can be inside the same package. */
export const noRelativeReverseImportsRule = defineRule({
  meta: {
    type: 'problem',
    messages: { reverseImport: '{{from}} must run without {{to}}.' },
  },
  create(context) {
    const filename = context.filename.replaceAll('\\', '/');
    const packageDir = filename.match(/^.*\/packages\/(?:core|hooks)(?=\/src\/)/u)?.[0];
    if (!packageDir) return {};
    const packages = posix.dirname(packageDir);
    const from = posix.basename(packageDir);
    function check(source: ESTree.Expression | null) {
      if (!source) return;
      let specifier = source.type === 'Literal' ? source.value : undefined;
      if (source.type === 'TemplateLiteral') {
        const prefix = source.quasis[0]?.value.cooked;
        // An interpolation can complete a segment, so only check whole directories.
        specifier = source.expressions.length
          ? prefix?.slice(0, prefix.lastIndexOf('/') + 1)
          : prefix;
      }
      if (typeof specifier !== 'string' || !specifier.startsWith('.')) return;
      const target = posix.resolve(posix.dirname(filename), specifier);
      const [to] = posix.relative(packages, target).split('/');
      if (to === 'ui' || (to === 'hooks' && from === 'core')) {
        context.report({ node: source, messageId: 'reverseImport', data: { from, to } });
      }
    }
    return {
      ImportDeclaration(node) {
        if (node.importKind !== 'type') check(node.source);
      },
      ImportExpression(node) {
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind !== 'type') check(node.source);
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== 'type') check(node.source);
      },
    };
  },
});
