#!/usr/bin/env node
// In-process fetch benchmark: current checkout vs a baseline checkout, interleaved in one job.
//
//   node bench/run.mjs --baseline <dir> [--current <dir>] [--rounds 5] [--requests 100000] [--warmup 20000]
//
// Each round runs every scenario once per side in a fresh process, alternating which side goes first.
// The score is the median requests/second per side; the ratio is current / baseline.
// Exit 1 when any ratio is below FAIL_RATIO; warn below WARN_RATIO.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FAIL_RATIO = 0.8;
const WARN_RATIO = 0.9;
const SCENARIOS = ['get', 'post', 'get60'];
const here = dirname(fileURLToPath(import.meta.url));

function makeRequest(scenario, i) {
  switch (scenario) {
    case 'get':
      return new Request('http://localhost/hello');
    case 'post':
      return new Request('http://localhost/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'kori', age: 3 }),
      });
    case 'get60':
      return new Request(`http://localhost/r${i % 60}/x${i}`);
    default:
      throw new Error(`unknown scenario ${scenario}`);
  }
}

const expectedStatus = { get: 200, post: 201, get60: 200 };

async function worker(appsModule, root, scenario, warmup, requests) {
  const { createApps } = await import(pathToFileURL(appsModule).href);
  const apps = await createApps(root);
  const fetchFn = apps[scenario];
  const first = await fetchFn(makeRequest(scenario, 0));
  if (first.status !== expectedStatus[scenario]) {
    throw new Error(`${scenario}: expected ${expectedStatus[scenario]}, got ${first.status}: ${await first.text()}`);
  }
  for (let i = 0; i < warmup; i++) {
    await (await fetchFn(makeRequest(scenario, i))).arrayBuffer();
  }
  // Build every request before the timer so the timed loop measures the framework only.
  const prepared = Array.from({ length: requests }, (_, i) => makeRequest(scenario, i));
  const start = process.hrtime.bigint();
  for (let i = 0; i < requests; i++) {
    await (await fetchFn(prepared[i])).arrayBuffer();
  }
  const seconds = Number(process.hrtime.bigint() - start) / 1e9;
  process.stdout.write(JSON.stringify({ rps: requests / seconds }));
}

function parseArgs(argv) {
  const args = { current: resolve(here, '..'), rounds: 5, requests: 100_000, warmup: 20_000 };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    args[key] = ['rounds', 'requests', 'warmup'].includes(key) ? Number(argv[i + 1]) : resolve(argv[i + 1]);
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

function main(args) {
  const sides = {
    baseline: { module: join(here, 'apps-baseline.mjs'), root: args.baseline },
    current: { module: join(here, 'apps.mjs'), root: args.current },
  };
  const results = Object.fromEntries(SCENARIOS.map((s) => [s, { baseline: [], current: [] }]));
  for (let round = 0; round < args.rounds; round++) {
    const order = round % 2 === 0 ? ['baseline', 'current'] : ['current', 'baseline'];
    for (const scenario of SCENARIOS) {
      for (const side of order) {
        const { module, root } = sides[side];
        const out = spawnSync(
          process.execPath,
          [
            fileURLToPath(import.meta.url),
            'worker',
            module,
            root,
            scenario,
            String(args.warmup),
            String(args.requests),
          ],
          { encoding: 'utf8' },
        );
        if (out.status !== 0) {
          throw new Error(`${side} ${scenario} failed:\n${out.stderr}`);
        }
        const { rps } = JSON.parse(out.stdout);
        results[scenario][side].push(rps);
        console.log(`round ${round + 1} ${scenario.padEnd(5)} ${side.padEnd(8)} ${Math.round(rps)} req/s`);
      }
    }
  }

  const rows = SCENARIOS.map((scenario) => {
    const baseline = median(results[scenario].baseline);
    const current = median(results[scenario].current);
    const ratio = current / baseline;
    const status = ratio < FAIL_RATIO ? 'FAIL' : ratio < WARN_RATIO ? 'warn' : 'ok';
    return { scenario, baseline, current, ratio, status };
  });
  const table = [
    '| scenario | baseline req/s | current req/s | ratio | status |',
    '|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.scenario} | ${Math.round(r.baseline)} | ${Math.round(r.current)} | ${r.ratio.toFixed(2)}× | ${r.status} |`,
    ),
  ].join('\n');
  console.log(`\nMedian of ${args.rounds} rounds (fail < ${FAIL_RATIO}×, warn < ${WARN_RATIO}×)\n${table}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Bench vs baseline\n\n${table}\n`);
  }
  if (rows.some((r) => r.status === 'FAIL')) {
    process.exitCode = 1;
  }
}

if (process.argv[2] === 'worker') {
  const [, , , module, root, scenario, warmup, requests] = process.argv;
  await worker(module, root, scenario, Number(warmup), Number(requests));
} else {
  main(parseArgs(process.argv.slice(2)));
}
