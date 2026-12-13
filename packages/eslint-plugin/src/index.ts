// A top-level type-only import is erased from the build; inline `type` specifiers would leave `import 'eslint'`,
// and eslint is an optional peer (Oxlint users do not install it).
// oxlint-disable-next-line import/consistent-type-specifier-style
import type { ESLint, Linter, Rule } from 'eslint';

import { noDiscardedValue } from './no-discarded-value.js';
import { PLUGIN_VERSION } from './version.js';

type KorixPlugin = ESLint.Plugin & {
  meta: { name: string; version: string };
  rules: { 'no-discarded-value': Rule.RuleModule };
  configs: { recommended: Linter.Config };
};

const plugin: KorixPlugin = {
  meta: { name: 'korix', version: PLUGIN_VERSION },
  rules: { 'no-discarded-value': noDiscardedValue },
  configs: { recommended: {} },
};

plugin.configs.recommended = {
  name: '@korix/recommended',
  plugins: { '@korix': plugin },
  rules: { '@korix/no-discarded-value': 'error' },
};

export default plugin;
