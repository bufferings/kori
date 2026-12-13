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

test('the README plugin example is not reported, and its chained form keeps both routes', () => {
  expect(blocks[2]).toContain("defineKoriPlugin('p').get('/a', handler).get('/b', handler)");
  expect(lint(blocks[2] ?? '')).toEqual([]);
});

test('the README options example is a valid rule config that adds applyPlugin back', () => {
  const methods = ['onStart', 'onRequest', 'onResponse', 'onError', 'prefix', 'applyPlugin'];
  expect(blocks[3]).toBe(
    "'@korix/no-discarded-value': ['error', { methods: ['onStart', 'onRequest', 'onResponse', 'onError', 'prefix', 'applyPlugin'] }]\n",
  );
  const config: Linter.Config = {
    plugins: { '@korix': plugin },
    rules: { '@korix/no-discarded-value': ['error', { methods }] },
  };
  expect(lint('app.applyPlugin(p);\napp.onError(f);', plugin.configs.recommended)).toEqual([
    ['@korix/no-discarded-value', 2],
  ]);
  expect(lint('app.applyPlugin(p);\napp.onError(f);', config)).toEqual([
    ['@korix/no-discarded-value', 1],
    ['@korix/no-discarded-value', 2],
  ]);
});

test('the README configs match the plugin', () => {
  expect(blocks[4]).toContain('korix.configs.recommended');
  expect(blocks[5]).toContain(`rules: { '@korix/no-discarded-value': 'error' }`);
  expect(plugin.configs.recommended.rules).toEqual({ '@korix/no-discarded-value': 'error' });
  const oxlint = JSON.parse(blocks[6] ?? '') as { jsPlugins: string[]; rules: Record<string, string> };
  expect(oxlint).toEqual({ jsPlugins: ['@korix/eslint-plugin'], rules: { 'korix/no-discarded-value': 'error' } });
  expect(plugin.meta.name).toBe('korix');
});
