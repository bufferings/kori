import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { findBarrelViolations } from '../src/command/check-barrel-internal/index.js';

const TSCONFIG = JSON.stringify({
  compilerOptions: { target: 'ESNext', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true },
  include: ['src/**/*'],
});

describe('findBarrelViolations', () => {
  let dir: string;
  const write = (path: string, content: string): void => {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const run = (): ReturnType<typeof findBarrelViolations> =>
    findBarrelViolations(join(dir, 'src'), join(dir, 'tsconfig.json'));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'barrel-'));
    write('tsconfig.json', TSCONFIG);
    write(
      'src/foo/foo.ts',
      [
        'export const publicFn = (): number => 1;',
        '/** @internal */',
        'export const internalFn = (): number => 2;',
        '/** @packageInternal */',
        'export const packageFn = (): number => 3;',
      ].join('\n'),
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('allows public symbols everywhere and packageInternal in folder barrels', () => {
    write('src/foo/index.ts', "export { publicFn, packageFn } from './foo.js';");
    write('src/index.ts', "export { publicFn } from './foo/index.js';");
    expect(run()).toEqual([]);
  });

  test('reports @internal exported from a folder barrel', () => {
    write('src/foo/index.ts', "export { internalFn } from './foo.js';");
    write('src/index.ts', 'export {};');
    expect(run()).toEqual([
      expect.objectContaining({ name: 'internalFn', visibility: 'internal', barrel: 'folder-level' }),
    ]);
  });

  test('reports @packageInternal exported from the root barrel', () => {
    write('src/foo/index.ts', "export { packageFn } from './foo.js';");
    write('src/index.ts', "export { packageFn } from './foo/index.js';");
    expect(run()).toEqual([
      expect.objectContaining({ name: 'packageFn', visibility: 'packageInternal', barrel: 'root' }),
    ]);
  });

  test('reports internal symbols reached through export *', () => {
    write('src/foo/index.ts', "export { publicFn, packageFn } from './foo.js';");
    write('src/index.ts', "export * from './foo/index.js';");
    expect(run()).toEqual([
      expect.objectContaining({ name: 'packageFn', visibility: 'packageInternal', barrel: 'root' }),
    ]);
  });

  test('reports re-exports from an _internal folder in the root barrel', () => {
    write('src/_internal/x.ts', 'export const x = 1;');
    write('src/index.ts', "export { x } from './_internal/x.js';");
    expect(run()).toEqual([expect.objectContaining({ name: './_internal/x.js', visibility: '_internal folder' })]);
  });

  test('does not treat folders that merely contain "_internal" as internal', () => {
    write('src/not_internal/x.ts', 'export const x = 1;');
    write('src/index.ts', "export { x } from './not_internal/x.js';");
    expect(run()).toEqual([]);
  });

  test('fails on an invalid tsconfig instead of passing silently', () => {
    write('tsconfig.json', JSON.stringify({ extends: './missing-base.json', include: ['src/**/*'] }));
    write('src/index.ts', 'export {};');
    expect(() => run()).toThrow(/missing-base\.json/);
  });
});
