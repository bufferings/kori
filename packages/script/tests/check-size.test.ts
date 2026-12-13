import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { checkSizeReport, countCodeLines, findNodeImports, type SizeLimits } from '../src/command/check-size/index.js';

describe('countCodeLines', () => {
  test('skips blank lines and comments', () => {
    const text = ['// a', '', '/**', ' * doc', ' */', 'const a = 1; // tail', '  /* x */  ', 'export { a };'].join(
      '\n',
    );
    expect(countCodeLines(text)).toBe(2);
  });

  test('counts every line of a multi-line template', () => {
    const text = ['const t = `line1', 'line2 ${1 +', '  2} // not a comment', 'end`;'].join('\n');
    expect(countCodeLines(text)).toBe(4);
  });

  test('does not treat comment markers inside strings and regexes as comments', () => {
    const text = ["const url = 'http://x';", 'const re = /\\/\\*/;', "const s = '/* no */';"].join('\n');
    expect(countCodeLines(text)).toBe(3);
  });

  test('treats `/` after a keyword used as a name as division', () => {
    const text = ['const a = obj.type / 2 + `x`;', 'let z = `', '/* inside */', '`;', '// c'].join('\n');
    expect(countCodeLines(text)).toBe(4);
    expect(countCodeLines(['const b = s.string / 2; /* `', 'comment', '*/'].join('\n'))).toBe(1);
  });

  test('treats `/` after return as a regex', () => {
    expect(countCodeLines(['function f() {', '  return /`/.test(x);', '}', '// c'].join('\n'))).toBe(3);
  });
});

describe('findNodeImports', () => {
  test('finds static, dynamic, require, re-export and type imports', () => {
    const text = [
      "import { readFile } from 'node:fs/promises';",
      "export { join } from 'node:path';",
      "const m = await import('node:os');",
      "const c = require('node:crypto');",
      "type B = import('node:buffer').Buffer;",
      "import fs = require('node:fs');",
      "import { EventEmitter } from 'events';",
      "import { readFile } from 'fs/promises';",
      "import { z } from 'zod';",
      "import { x } from './node:not-really';",
      "const s = 'node:fs';",
    ].join('\n');
    expect(findNodeImports(text).map((n) => n.specifier)).toEqual([
      'node:fs/promises',
      'node:path',
      'node:os',
      'node:crypto',
      'node:buffer',
      'node:fs',
      'events',
      'fs/promises',
    ]);
  });
});

describe('checkSizeReport', () => {
  let dir: string;
  const write = (path: string, content: string): void => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const lines = (n: number): string => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const limits = (enforce: boolean): SizeLimits => ({
    enforce,
    core: { package: 'core', max: 1000 },
    total: { packages: ['core', 'extra'], max: 1500 },
    noNodeImports: ['core'],
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'size-'));
    write('packages/core/src/index.ts', lines(1000));
    write('packages/core/src/index.test.ts', lines(50));
    write('packages/extra/src/index.ts', lines(400));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('passes at the cap and leaves tests out', () => {
    const report = checkSizeReport(dir, limits(true));
    expect(report.core.lines).toBe(1000);
    expect(report.total.lines).toBe(1400);
    expect(report.ok).toBe(true);
  });

  test('fails one line over the core cap when enforced', () => {
    write('packages/core/src/more.ts', lines(1));
    const report = checkSizeReport(dir, limits(true));
    expect(report.core.over).toBe(true);
    expect(report.ok).toBe(false);
  });

  test('reports but passes over the cap when not enforced', () => {
    write('packages/core/src/more.ts', lines(1));
    const report = checkSizeReport(dir, limits(false));
    expect(report.core.over).toBe(true);
    expect(report.ok).toBe(true);
  });

  test('fails over the total cap when enforced', () => {
    write('packages/extra/src/more.ts', lines(101));
    expect(checkSizeReport(dir, limits(true)).ok).toBe(false);
  });

  test('fails on a node: import in core even when caps are not enforced', () => {
    write('packages/core/src/server.ts', "import { createServer } from 'node:http';\n");
    const report = checkSizeReport(dir, limits(false));
    expect(report.nodeImports).toEqual([{ file: 'packages/core/src/server.ts', line: 1, specifier: 'node:http' }]);
    expect(report.ok).toBe(false);
  });

  test('leaves out the files and directories listed in exclude', () => {
    write('packages/extra/src/generated/data.ts', lines(200));
    write('packages/extra/src/generated-not/data.ts', lines(3));
    write('packages/extra/src/one.ts', lines(5));
    const report = checkSizeReport(dir, { ...limits(true), exclude: ['extra/src/generated', 'extra/src/one.ts'] });
    expect(report.total.packages[1]).toEqual({ package: 'extra', files: 2, lines: 403 });
    expect(report.ok).toBe(true);
  });

  test('allows node: imports outside the listed packages', () => {
    write('packages/extra/src/server.ts', "import { createServer } from 'node:http';\n");
    expect(checkSizeReport(dir, limits(true)).ok).toBe(true);
  });
  test('refuses an exclude entry under the core package', () => {
    expect(() => checkSizeReport(dir, { ...limits(true), exclude: ['core/src/gen'] })).toThrow(/may not name the core/);
    expect(() => checkSizeReport(dir, { ...limits(true), exclude: ['core'] })).toThrow(/may not name the core/);
  });
});
