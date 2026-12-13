import { describe, expect, test, vi } from 'vitest';

import { jsonReporter, type LogEntry, prettyReporter, silentReporter } from '../src/index.js';

const at = (h: number, m: number, s: number, ms: number) => new Date(2026, 0, 2, h, m, s, ms).getTime();
const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
  time: at(9, 5, 7, 42),
  level: 'info',
  msg: 'hi',
  ...over,
});

describe('jsonReporter()', () => {
  test('writes one JSON line per entry', () => {
    const lines: string[] = [];
    const r = jsonReporter({ write: (l) => lines.push(l) });
    r(entry({ a: 1 }));
    r(entry({ level: 'error', msg: 'bad' }));
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => !l.includes('\n'))).toBe(true);
    expect(JSON.parse(lines[0] ?? '')).toEqual({ time: at(9, 5, 7, 42), level: 'info', msg: 'hi', a: 1 });
    expect(JSON.parse(lines[1] ?? '')).toMatchObject({ level: 'error', msg: 'bad' });
  });

  test('defaults to console.log', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      jsonReporter()(entry());
      expect(log.mock.calls).toEqual([[JSON.stringify(entry())]]);
    } finally {
      log.mockRestore();
    }
  });

  test('never throws on circular data or BigInt', () => {
    const lines: string[] = [];
    const r = jsonReporter({ write: (l) => lines.push(l) });
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    const shared = { x: 1 };
    expect(() => r(entry({ loop, big: 10n ** 20n, pair: [shared, shared] }))).not.toThrow();
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      loop: { name: 'loop', self: '[Circular]' },
      big: '100000000000000000000',
      pair: [{ x: 1 }, { x: 1 }],
    });
  });

  test('a throwing toJSON still writes a line', () => {
    const lines: string[] = [];
    const bad = {
      toJSON() {
        throw new Error('nope');
      },
    };
    jsonReporter({ write: (l) => lines.push(l) })(entry({ bad }));
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ level: 'info', msg: 'hi', logError: 'nope' });
  });
});

describe('prettyReporter()', () => {
  test('HH:MM:SS.mmm LEVEL msg key=value ..., no colors by default', () => {
    const lines: string[] = [];
    const r = prettyReporter({ write: (l) => lines.push(l) });
    r(entry({ user: 'u1', n: 3, ok: true, obj: { a: 1 }, text: 'two words' }));
    r(entry({ level: 'warn', msg: 'careful' }));
    expect(lines).toEqual([
      '09:05:07.042 INFO hi user=u1 n=3 ok=true obj={"a":1} text="two words"',
      '09:05:07.042 WARN careful',
    ]);
  });

  test('colors: true wraps the level in ANSI codes', () => {
    const lines: string[] = [];
    prettyReporter({ write: (l) => lines.push(l), colors: true })(entry({ level: 'error', msg: 'x' }));
    expect(lines[0]).toBe('09:05:07.042 \u001B[31mERROR\u001B[0m x');
  });

  test('circular and BigInt values do not throw', () => {
    const lines: string[] = [];
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    prettyReporter({ write: (l) => lines.push(l) })(entry({ loop, big: 5n, u: undefined }));
    expect(lines[0]).toBe('09:05:07.042 INFO hi loop={"self":"[Circular]"} big=5 u=undefined');
  });

  test('defaults to console.log', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      prettyReporter()(entry());
      expect(log.mock.calls).toEqual([['09:05:07.042 INFO hi']]);
    } finally {
      log.mockRestore();
    }
  });
});

describe('silentReporter()', () => {
  test('drops every entry', () => {
    const log = vi.spyOn(console, 'log');
    try {
      expect(silentReporter()(entry())).toBeUndefined();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
