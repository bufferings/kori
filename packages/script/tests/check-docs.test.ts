import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { checkDocFiles, compareLocales, extractBlocks, toUnits } from '../src/command/check-docs/index.js';

const md = (...lines: string[]) => lines.join('\n');

describe('extractBlocks', () => {
  test('finds ts and typescript blocks with their Markdown line, title and no-check mark', () => {
    const blocks = extractBlocks(
      md(
        '# Title', //  1
        '```ts', //    2
        'const a = 1;', // 3
        '```', //      4
        '```bash', //  5
        'echo hi', //  6
        '```', //      7
        '```typescript [app.ts]', // 8
        'export const b = 2;', // 9
        '```', //      10
        '```ts no-check', // 11
        'partial(', // 12
        '```', //      13
      ),
    );
    expect(blocks.map((b) => [b.line, b.code, b.file, b.noCheck])).toEqual([
      [3, 'const a = 1;', undefined, false],
      [9, 'export const b = 2;', 'app.ts', false],
      [12, 'partial(', undefined, true],
    ]);
  });

  test('a block prelude applies to the next block only; a page prelude to every later block', () => {
    const blocks = extractBlocks(
      md(
        '<!-- docs-check page-prelude', // 1
        'declare const page: number;', // 2
        '-->', // 3
        '<!-- docs-check prelude', // 4
        'declare const own: number;', // 5
        '-->', // 6
        '', // 7
        '```ts', // 8
        'own + page;', // 9
        '```', // 10
        '<!-- docs-check prelude', // 11
        'declare const lost: number;', // 12
        '-->', // 13
        'Some text in between.', // 14
        '```ts', // 15
        'page;', // 16
        '```', // 17
      ),
    );
    expect(blocks.map((b) => b.preludes)).toEqual([
      [
        { code: 'declare const page: number;', line: 2 },
        { code: 'declare const own: number;', line: 5 },
      ],
      [{ code: 'declare const page: number;', line: 2 }],
    ]);
  });

  test('a fence inside a longer fence is content', () => {
    const blocks = extractBlocks(md('````md', '```ts', 'x', '```', '````', '```ts', 'y', '```'));
    expect(blocks.map((b) => b.code)).toEqual(['y']);
  });

  test('a fence indented 4+ spaces in a nested list is found and dedented', () => {
    const blocks = extractBlocks(md('- a', '  - b', '', '    ```ts', '    const a = 1;', '      a;', '    ```'));
    expect(blocks.map((b) => [b.line, b.code])).toEqual([[5, 'const a = 1;\n  a;']]);
  });
});

describe('toUnits', () => {
  test('named blocks share a group until a name repeats; unnamed blocks stand alone', () => {
    const blocks = extractBlocks(
      md('```ts [a.ts]', '1', '```', '```ts [b.ts]', '2', '```', '```ts', '3', '```', '```ts [a.ts]', '4', '```'),
    );
    expect(toUnits(blocks).map((u) => u.name)).toEqual(['group-0/a.ts', 'group-0/b.ts', 'block-3.ts', 'group-1/a.ts']);
  });
});

describe('checkDocFiles', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'check-docs-'));
    mkdirSync(join(dir, 'docs'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('reports a type error at its Markdown line, and resolves imports between named blocks', () => {
    const file = join(dir, 'docs', 'page.md');
    writeFileSync(
      file,
      md(
        '```ts [app.ts]', // 1
        'export const n: number = 1;', // 2
        '```', // 3
        '```ts [use.ts]', // 4
        "import { n } from './app.js';", // 5
        'const s: string = n;', // 6
        '```', // 7
        '<!-- docs-check prelude', // 8
        'declare const hidden: string;', // 9
        '-->', // 10
        '```ts', // 11
        'const ok: string = hidden;', // 12
        '```', // 13
      ),
    );
    // virtual files, never written: placed in this package so that @types/node resolves
    const problems = checkDocFiles([file], dir, join(import.meta.dirname, '.docs-check'));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ file: join('docs', 'page.md'), line: 6, column: 7 });
    expect(problems[0]?.message).toContain("Type 'number' is not assignable to type 'string'");
  }, 60_000); // builds a TypeScript program over the workspace packages: slow on cold CI runners
});

describe('compareLocales', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'check-docs-'));
    mkdirSync(join(dir, 'docs', 'en'), { recursive: true });
    mkdirSync(join(dir, 'docs', 'ja'), { recursive: true });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('prose may differ; code blocks and docs-check comments must match; pages must exist in both', () => {
    const code = ['<!-- docs-check prelude', 'declare const x: number;', '-->', '```ts', 'x;', '```'];
    writeFileSync(join(dir, 'docs', 'en', 'a.md'), md('# A', ...code));
    writeFileSync(join(dir, 'docs', 'ja', 'a.md'), md('# A, translated', '', ...code));
    writeFileSync(join(dir, 'docs', 'en', 'b.md'), md('```ts', 'const a = 1;', '```'));
    writeFileSync(join(dir, 'docs', 'ja', 'b.md'), md('```ts', 'const a = 2;', '```'));
    writeFileSync(join(dir, 'docs', 'en', 'c.md'), md('# C'));
    expect(compareLocales(dir)).toEqual([
      { file: join('docs', 'ja', 'b.md'), line: 1, column: 1, message: 'code block 1 differs from docs/en/b.md:1' },
      { file: join('docs', 'ja', 'c.md'), line: 1, column: 1, message: 'page is missing in this locale' },
    ]);
  });
});
