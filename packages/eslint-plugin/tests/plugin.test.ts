import { readFileSync } from 'node:fs';

import { Linter } from 'eslint';
import { expect, test } from 'vitest';

import plugin from '../src/index.js';

import { noDiscardedValue } from '../src/no-discarded-value.js';

test('the plugin object exposes meta, the rule and a recommended flat config', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  expect(plugin.meta).toEqual({ name: 'korix', version: pkg.version });
  expect(plugin.rules['no-discarded-value']).toBe(noDiscardedValue);
  expect(plugin.configs.recommended.plugins?.['@korix']).toBe(plugin);
});

test('configs.recommended enables @korix/no-discarded-value as an error in ESLint', () => {
  const messages = new Linter().verify('app.onRequest(auth);\nconst api = app.prefix("/api");\n', [
    plugin.configs.recommended,
  ]);
  expect(messages.map((m) => [m.ruleId, m.severity, m.line])).toEqual([['@korix/no-discarded-value', 2, 1]]);
});
