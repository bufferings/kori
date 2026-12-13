// A top-level type-only import is erased from the build; inline `type` specifiers would leave `import 'eslint'`,
// and eslint is an optional peer (Oxlint users do not install it).
// oxlint-disable-next-line import/consistent-type-specifier-style
import type { Rule } from 'eslint';

// applyPlugin is left out: a plugin that only registers routes (such as openApi()) is fine to apply as a statement,
// and a dropped plugin that adds steps already fails ready() as unattached. Add it back with the `methods` option.
const DEFAULT_METHODS = ['onStart', 'onRequest', 'onResponse', 'onError', 'prefix'];

// Wrappers that hand on the value unchanged (the TypeScript ones are not in ESTree's types, hence a string set).
const PASS_THROUGH = new Set<string>([
  'AwaitExpression',
  'ChainExpression',
  'TSNonNullExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
]);

/**
 * True when the value of `node` is thrown away: it is the whole expression of an expression statement, possibly behind
 * `await`, `!`, `as`, `satisfies`, a branch of `?:` or the right side of `&&`/`||`/`??`, inside a sequence, or anywhere
 * behind `void`.
 */
function isDiscarded(node: Rule.Node): boolean {
  let current: Rule.Node = node;
  let parent = node.parent;
  while (parent) {
    switch (parent.type) {
      case 'ExpressionStatement':
        return true;
      case 'UnaryExpression':
        return parent.operator === 'void';
      case 'SequenceExpression':
        if (parent.expressions.at(-1) !== current) {
          return true;
        }
        break;
      case 'ConditionalExpression':
        if (parent.test === current) {
          return false;
        }
        break;
      case 'LogicalExpression':
        if (parent.right !== current) {
          return false;
        }
        break;
      default:
        if (!PASS_THROUGH.has(parent.type)) {
          return false;
        }
    }
    current = parent;
    parent = parent.parent;
  }
  return false;
}

/** Reports a dropped return value of a Kori method that returns a new value (steps, prefixes). */
export const noDiscardedValue: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow discarding the value returned by a Kori method that returns a new value',
      url: 'https://github.com/bufferings/kori/tree/main/packages/eslint-plugin#no-discarded-value',
    },
    schema: [
      {
        type: 'object',
        properties: { methods: { type: 'array', items: { type: 'string' }, uniqueItems: true } },
        additionalProperties: false,
      },
    ],
    messages: {
      discarded:
        'The value returned by {{method}}() is discarded: steps and prefixes apply only to routes registered on the ' +
        'returned value. Assign it (const api = app.{{method}}(...)) or chain the routes onto it.',
    },
  },
  create(context) {
    const options = context.options[0] as { methods?: string[] } | undefined;
    const methods = new Set(options?.methods ?? DEFAULT_METHODS);
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== 'MemberExpression' || callee.computed || callee.property.type !== 'Identifier') {
          return;
        }
        const method = callee.property.name;
        if (methods.has(method) && isDiscarded(node)) {
          context.report({ node, messageId: 'discarded', data: { method } });
        }
      },
    };
  },
};
