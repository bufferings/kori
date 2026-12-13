import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vitest';

const fixtures = fileURLToPath(new URL('fixtures/', import.meta.url));

type OxlintJson = { diagnostics: { code: string; message: string; labels: { span: { line: number } }[] }[] };

// Runs the built plugin (dist/index.js) as an oxlint JS plugin; `pnpm test` builds it first.
test('oxlint reports the discarded values in the fixture', () => {
  let out: string;
  try {
    out = execFileSync('oxlint', ['-c', 'oxlint.json', '--format', 'json', 'app.js'], {
      cwd: fixtures,
      encoding: 'utf8',
    });
  } catch (e) {
    out = (e as { stdout: string }).stdout;
  }
  const { diagnostics } = JSON.parse(out) as OxlintJson;
  expect(diagnostics.map((d) => [d.code, d.labels[0]?.span.line])).toEqual([
    ['korix(no-discarded-value)', 4],
    ['korix(no-discarded-value)', 5],
  ]);
  expect(diagnostics[0]?.message).toContain('The value returned by onRequest() is discarded');
}, 60_000);
