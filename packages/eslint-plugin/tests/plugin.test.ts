import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

// There is no `development` condition pointing at src: src imports `./no-discarded-value.js`, which exists only in dist.
// Both need the built dist; `pnpm test` builds it first.
test('the package resolves to dist under the development condition, in Node and in Vitest', async () => {
  const out = execFileSync(
    process.execPath,
    [
      '--conditions=development',
      '--input-type=module',
      '-e',
      `console.log(import.meta.resolve('@korix/eslint-plugin'))`,
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' },
  );
  expect(out.trim()).toMatch(/\/dist\/index\.js$/);
  const name = '@korix/eslint-plugin';
  const mod = (await import(name)) as { default: typeof plugin };
  expect(mod.default.meta.name).toBe('korix');
  expect(mod.default.rules['no-discarded-value']).not.toBe(noDiscardedValue);
});
