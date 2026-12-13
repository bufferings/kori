#!/usr/bin/env node
// Type-check cost: current checkout vs a baseline checkout.
//
//   node bench/types-run.mjs --baseline <dir> [--current <dir>] [--runs 3]
//
// For each fixture (gen60, chain40) and side, writes the fixture into a temp project whose paths point at that
// checkout's packages, runs `tsc --noEmit --extendedDiagnostics` `runs` times and keeps the median check time.
// Fails when the current side has any type error (e.g. TS2589) or gen60 check time is above MAX_RATIO × baseline.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_RATIO = 1.5;
const here = dirname(fileURLToPath(import.meta.url));
const tsc = createRequire(join(here, '..', 'packages', 'kori', 'package.json')).resolve('typescript/bin/tsc');

function parseArgs(argv) {
  const args = { current: resolve(here, '..'), runs: 3 };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    args[key] = key === 'runs' ? Number(argv[i + 1]) : resolve(argv[i + 1]);
  }
  if (!args.baseline) {
    throw new Error('--baseline <dir> is required');
  }
  return args;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function check(root, source, runs) {
  const dir = mkdtempSync(join(tmpdir(), 'kori-types-'));
  try {
    const pkg = (name) => [join(root, 'packages', name, 'dist', 'index.d.ts')];
    const zodDir = dirname(
      createRequire(join(root, 'packages/std-schema-adapter/package.json')).resolve('zod/package.json'),
    );
    writeFileSync(join(dir, 'app.ts'), source);
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: [],
          paths: {
            '@korix/kori': pkg('kori'),
            '@korix/std-schema-adapter': pkg('std-schema-adapter'),
            zod: [zodDir],
          },
        },
        files: ['app.ts'],
      }),
    );
    const times = [];
    let errors = '';
    for (let i = 0; i < runs; i++) {
      const out = spawnSync(process.execPath, [tsc, '-p', dir, '--extendedDiagnostics'], { encoding: 'utf8' });
      const match = /Check time:\s+([\d.]+)s/.exec(out.stdout);
      times.push(match ? Number(match[1]) : Number.NaN);
      if (out.status !== 0) {
        errors = out.stdout
          .split('\n')
          .filter((l) => /error TS\d+/.test(l))
          .join('\n');
      }
    }
    return { check: median(times), errors };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(args) {
  const baseline = await import(pathToFileURL(join(here, 'types-baseline.mjs')).href);
  const current = await import(pathToFileURL(join(here, 'types.mjs')).href);
  const rows = [];
  for (const fixture of ['gen60', 'chain40']) {
    // Alternate which side runs first so neither always gets the warm cache.
    const first = rows.length % 2 === 0 ? 'baseline' : 'current';
    let b;
    let c;
    if (first === 'baseline') {
      b = check(args.baseline, baseline[fixture](), args.runs);
      c = check(args.current, current[fixture](), args.runs);
    } else {
      c = check(args.current, current[fixture](), args.runs);
      b = check(args.baseline, baseline[fixture](), args.runs);
    }
    const ratio = c.check / b.check;
    const failed =
      c.errors !== '' ||
      !Number.isFinite(c.check) ||
      !Number.isFinite(b.check) ||
      (fixture === 'gen60' && !(ratio <= MAX_RATIO));
    rows.push({ fixture, b, c, ratio, status: failed ? 'FAIL' : 'ok' });
    if (b.errors) {
      console.log(`baseline ${fixture} errors (reported only):\n${b.errors}`);
    }
    if (c.errors) {
      console.log(`current ${fixture} errors:\n${c.errors}`);
    }
  }
  const table = [
    '| fixture | baseline check | current check | ratio | current errors | status |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.fixture} | ${r.b.check.toFixed(2)}s | ${r.c.check.toFixed(2)}s | ${r.ratio.toFixed(2)}× | ${r.c.errors ? 'yes' : 'none'} | ${r.status} |`,
    ),
  ].join('\n');
  console.log(`\nMedian of ${args.runs} runs (gen60 fails above ${MAX_RATIO}×; any current error fails)\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Type-check cost vs baseline\n\n${table}\n`);
  }
  if (rows.some((r) => r.status === 'FAIL')) {
    process.exitCode = 1;
  }
}

await main(parseArgs(process.argv.slice(2)));
