import { describe, expect, test, vi } from 'vitest';

import { createLogger, type LogEntry, serializeError } from '../src/index.js';

const capture = (options: Parameters<typeof createLogger>[0] = {}) => {
  const entries: LogEntry[] = [];
  const factory = createLogger({ ...options, reporter: (e) => entries.push(e) });
  return { entries, factory };
};

describe('createLogger()', () => {
  test('entry is { time, level, msg, ...fields } with time in epoch ms', () => {
    vi.useFakeTimers({ now: 1_700_000_000_123 });
    try {
      const { entries, factory } = capture();
      factory({ phase: 'app' }).info('hello', { n: 1 });
      expect(entries).toEqual([{ time: 1_700_000_000_123, level: 'info', msg: 'hello', phase: 'app', n: 1 }]);
      expect(Object.keys(entries[0] ?? {})).toEqual(['time', 'level', 'msg', 'phase', 'n']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('default level is info; lines below the level are dropped', () => {
    const def = capture();
    const log = def.factory();
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    expect(def.entries.map((e) => e.level)).toEqual(['info', 'warn', 'error']);

    const warn = capture({ level: 'warn' });
    warn.factory().info('i');
    warn.factory().warn('w');
    expect(warn.entries.map((e) => e.msg)).toEqual(['w']);

    const debug = capture({ level: 'debug' });
    debug.factory().debug('d');
    expect(debug.entries.map((e) => e.level)).toEqual(['debug']);
  });

  test('lazy data runs only when the line passes the level filter', () => {
    const { entries, factory } = capture({ level: 'info' });
    const lazy = vi.fn(() => ({ big: 'x' }));
    factory().debug('skipped', lazy);
    expect(lazy).not.toHaveBeenCalled();
    factory().info('kept', lazy);
    expect(lazy).toHaveBeenCalledTimes(1);
    expect(entries).toEqual([expect.objectContaining({ msg: 'kept', big: 'x' })]);
  });

  test('dropped lines never reach the reporter or the error serializer', () => {
    const reporter = vi.fn();
    const errorSerializer = vi.fn((e: unknown) => e);
    createLogger({ level: 'error', reporter, errorSerializer })().warn('w', { error: new Error('x') });
    expect(reporter).not.toHaveBeenCalled();
    expect(errorSerializer).not.toHaveBeenCalled();
  });

  test('fields merge bindings < factory fields < child fields < data; time/level/msg cannot be overwritten', () => {
    const { entries, factory } = capture({ bindings: { service: 'api', a: 'bind', b: 'bind', c: 'bind', d: 'bind' } });
    const log = factory({ b: 'factory', c: 'factory', d: 'factory' }).child({ c: 'child', d: 'child' }).child({});
    log.warn('m', { d: 'data', time: 0, level: 'debug', msg: 'nope' });
    const [e] = entries;
    expect(e).toMatchObject({
      level: 'warn',
      msg: 'm',
      service: 'api',
      a: 'bind',
      b: 'factory',
      c: 'child',
      d: 'data',
    });
    expect(e?.time).toBeGreaterThan(0);
  });

  test('child() does not change its parent', () => {
    const { entries, factory } = capture();
    const parent = factory({ p: 1 });
    parent.child({ c: 2 }).info('child');
    parent.info('parent');
    expect(entries.map(({ time: _, ...rest }) => rest)).toEqual([
      { level: 'info', msg: 'child', p: 1, c: 2 },
      { level: 'info', msg: 'parent', p: 1 },
    ]);
  });

  test('Error field values and the error key go through errorSerializer', () => {
    const err = new Error('boom');
    const { entries, factory } = capture();
    factory().error('failed', { err, error: 'thrown string', other: { nested: 1 } });
    expect(entries[0]).toMatchObject({ err: serializeError(err), error: 'thrown string', other: { nested: 1 } });
    expect(entries[0]?.err).toMatchObject({ name: 'Error', message: 'boom' });

    const custom = capture({ errorSerializer: (e) => `S(${e instanceof Error ? e.message : String(e)})` });
    custom.factory({ fromFactory: new TypeError('f') }).error('x', { error: 42, plain: 'p' });
    expect(custom.entries[0]).toMatchObject({ fromFactory: 'S(f)', error: 'S(42)', plain: 'p' });
  });

  test('default reporter is jsonReporter on console.log', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      createLogger()({ a: 1 }).info('hi');
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ level: 'info', msg: 'hi', a: 1 });
    } finally {
      log.mockRestore();
    }
  });
});
