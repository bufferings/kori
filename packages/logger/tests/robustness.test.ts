import { runInNewContext } from 'node:vm';

import { describe, expect, test } from 'vitest';

import {
  createLogger,
  jsonReporter,
  type LogEntry,
  type LogLevel,
  prettyReporter,
  serializeError,
  toSink,
} from '../src/index.js';

const capture = (options: Parameters<typeof createLogger>[0] = {}) => {
  const entries: LogEntry[] = [];
  const log = createLogger({ ...options, reporter: (e) => entries.push(e) })();
  return { entries, log };
};

describe('error serialization', () => {
  test('Errors below the top level are serialized (arrays, nested objects, inside cause)', () => {
    const { entries, log } = capture();
    log.info('x', { errs: [new Error('a')], wrap: { e: new Error('b') } });
    expect(entries[0]?.errs).toEqual([expect.objectContaining({ name: 'Error', message: 'a' })]);
    expect(entries[0]?.wrap).toEqual({ e: expect.objectContaining({ message: 'b' }) });

    const out = serializeError(new Error('c', { cause: { inner: new Error('i') } }));
    expect(out).toMatchObject({ message: 'c', cause: { inner: { name: 'Error', message: 'i' } } });

    const lines: string[] = [];
    createLogger({ reporter: jsonReporter({ write: (l) => lines.push(l) }) })().info('j', {
      deep: [{ e: new Error('d') }],
    });
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ deep: [{ e: { name: 'Error', message: 'd' } }] });
  });

  test('AggregateError errors are included', () => {
    const out = serializeError(new AggregateError([new Error('x'), 'y'], 'agg'));
    expect(out).toMatchObject({
      name: 'AggregateError',
      message: 'agg',
      errors: [{ name: 'Error', message: 'x' }, 'y'],
    });
  });

  test('cycles in nested data and between errors still end in [Circular]', () => {
    const a: Record<string, unknown> = { e: new Error('n') };
    a.self = a;
    const lines: string[] = [];
    createLogger({ reporter: jsonReporter({ write: (l) => lines.push(l) }) })().info('c', { a, big: 10n });
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      a: { e: { message: 'n' }, self: '[Circular]' },
      big: '10',
    });
    const e1 = new Error('e1');
    const e2 = new Error('e2', { cause: e1 });
    e1.cause = e2;
    expect(serializeError(e1)).toMatchObject({ message: 'e1', cause: { message: 'e2', cause: '[Circular]' } });
  });

  test('cross-realm errors are recognised', () => {
    const err: unknown = runInNewContext('new TypeError("realm")');
    expect(err instanceof Error).toBe(false);
    const lines: string[] = [];
    createLogger({ reporter: jsonReporter({ write: (l) => lines.push(l) }) })().info('x', { err, list: [err] });
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      err: { name: 'TypeError', message: 'realm', stack: expect.any(String) },
      list: [{ message: 'realm' }],
    });
  });

  test('a throwing getter on an Error drops only that property', () => {
    const err = Object.assign(new Error('ge'), { code: 'E1' });
    Object.defineProperty(err, 'boom', {
      enumerable: true,
      get() {
        throw new Error('getter');
      },
    });
    const out = serializeError(err) as Record<string, unknown>;
    expect(out).toMatchObject({ name: 'Error', message: 'ge', code: 'E1', stack: expect.any(String) });
    expect('boom' in out).toBe(false);
  });
});

describe('createLogger() robustness', () => {
  test('an unknown level throws a clear error', () => {
    for (const level of ['silent', 'INFO', 'trace', 'toString']) {
      expect(() => createLogger({ level: level as LogLevel })).toThrow(`Unknown log level: ${level}`);
    }
  });

  test('a throwing lazy-data function or getter never makes the log call throw', () => {
    const { entries, log } = capture();
    expect(() =>
      log.info('lazy', () => {
        throw new Error('lazy failed');
      }),
    ).not.toThrow();
    const data = {
      get bad(): unknown {
        throw new Error('getter failed');
      },
    };
    expect(() => log.warn('getter', data)).not.toThrow();
    expect(() => log.warn('nested', { n: data })).not.toThrow();
    expect(entries.map(({ time: _, ...rest }) => rest)).toEqual([
      { level: 'info', msg: 'lazy', logError: 'lazy failed' },
      { level: 'warn', msg: 'getter', logError: 'getter failed' },
      { level: 'warn', msg: 'nested', logError: 'getter failed' },
    ]);
  });
});

describe('toSink() robustness', () => {
  test('a missing level defaults to info and an unknown level prints without a broken color code', () => {
    const lines: string[] = [];
    expect(() => toSink(prettyReporter({ write: (l) => lines.push(l) }))({ msg: 'x' })).not.toThrow();
    toSink(prettyReporter({ write: (l) => lines.push(l), colors: true }))({ level: 'trace', msg: 'y' });
    expect(lines[0]).toMatch(/ INFO x$/);
    expect(lines[1]).not.toContain('undefined');
    expect(lines[1]).toMatch(/TRACE.* y$/);
  });
});
