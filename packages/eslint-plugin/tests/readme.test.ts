import { readFileSync } from 'node:fs';

import { Linter } from 'eslint';
import { expect, test } from 'vitest';

import plugin from '../src/index.js';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const blocks = [...readme.matchAll(/```(javascript|json)\n([\s\S]*?)```/g)].map((m) => m[2] ?? '');

const lint = (code: string, config: Linter.Config = plugin.configs.recommended) =>
  new Linter().verify(code, [config]).map((m) => [m.ruleId, m.line]);

test('the README examples report what they say', () => {
  const [bad = '', good = ''] = blocks;
  expect(lint(bad)).toEqual([
    ['@korix/no-discarded-value', 2],
    ['@korix/no-discarded-value', 6],
  ]);
  expect(lint(good)).toEqual([]);
});

test('the README options example is a valid rule config', () => {
  expect(blocks[2]).toBe(`'@korix/no-discarded-value': ['error', { methods: ['onRequest', 'prefix'] }]\n`);
  const config: Linter.Config = {
    plugins: { '@korix': plugin },
    rules: { '@korix/no-discarded-value': ['error', { methods: ['onRequest', 'prefix'] }] },
  };
  expect(lint('app.prefix("/a"); app.onError(f);', config)).toEqual([['@korix/no-discarded-value', 1]]);
});

test('the README configs match the plugin', () => {
  expect(blocks[3]).toContain('korix.configs.recommended');
  expect(blocks[4]).toContain(`rules: { '@korix/no-discarded-value': 'error' }`);
  expect(plugin.configs.recommended.rules).toEqual({ '@korix/no-discarded-value': 'error' });
  const oxlint = JSON.parse(blocks[5] ?? '') as { jsPlugins: string[]; rules: Record<string, string> };
  expect(oxlint).toEqual({ jsPlugins: ['@korix/eslint-plugin'], rules: { 'korix/no-discarded-value': 'error' } });
  expect(plugin.meta.name).toBe('korix');
});
