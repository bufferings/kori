import { createKori } from '@korix/kori';
import { alsLogging } from '@korix/nodejs-server';
import { describe, expect, test, vi } from 'vitest';

import { createLogger, type LogEntry, prettyReporter, toSink } from '../src/index.js';

describe('createKori({ logger: createLogger() })', () => {
  test('ctx.log() lines go through the level filter, bindings and reporter', async () => {
    const entries: LogEntry[] = [];
    const app = createKori({
      logger: createLogger({ level: 'info', bindings: { service: 'api' }, reporter: (e) => entries.push(e) }),
    });
    app.get('/hello', (ctx) => {
      ctx.log().debug('hidden');
      ctx.log().child({ step: 'h' }).info('handled', { user: 'u1' });
      return ctx.res.text('ok');
    });
    const server = await app.ready();
    const res = await server.fetch(new Request('http://x/hello'));
    expect(await res.text()).toBe('ok');
    const handled = entries.filter((e) => e.msg === 'handled');
    expect(handled).toEqual([
      expect.objectContaining({ level: 'info', service: 'api', step: 'h', user: 'u1', time: expect.any(Number) }),
    ]);
    expect(entries.some((e) => e.msg === 'hidden')).toBe(false);
    await server.close();
  });

  test('an Error passed to ctx.log() is serialized; core error lines keep their fields', async () => {
    const entries: LogEntry[] = [];
    const app = createKori({ logger: createLogger({ reporter: (e) => entries.push(e) }) });
    app.get('/caught', (ctx) => {
      ctx.log().warn('retrying', { err: new Error('kaboom', { cause: new Error('root cause') }) });
      return ctx.res.text('ok');
    });
    app.get('/boom', () => {
      throw new Error('unhandled boom');
    });
    const server = await app.ready();
    await server.fetch(new Request('http://x/caught'));
    expect((await server.fetch(new Request('http://x/boom'))).status).toBe(500);
    const caught = entries.find((e) => e.msg === 'retrying');
    expect(caught?.err).toMatchObject({ name: 'Error', message: 'kaboom', cause: { message: 'root cause' } });
    const unhandled = entries.find((e) => e.level === 'error');
    expect(unhandled).toMatchObject({ error: expect.stringContaining('unhandled boom'), time: expect.any(Number) });
    await server.close();
  });
});

describe('toSink(reporter) with nodejs-server alsLogging({ sink })', () => {
  test('request lines become entries with time, request fields and serialized errors', async () => {
    const entries: LogEntry[] = [];
    const logging = alsLogging({ sink: toSink((e) => entries.push(e)) });
    const app = createKori({ ...logging.options });
    app.get('/u/:id', (ctx) => {
      logging.annotate({ userId: ctx.req.param('id') });
      logging.currentLog().warn('lookup failed', { err: new TypeError('nope') });
      return ctx.res.text('ok');
    });
    const server = await app.ready();
    await server.fetch(new Request('http://x/u/7', { headers: { 'x-trace-id': 't-7' } }));
    const line = entries.find((e) => e.msg === 'lookup failed');
    expect(line).toMatchObject({
      level: 'warn',
      traceId: 't-7',
      userId: '7',
      err: { name: 'TypeError', message: 'nope' },
    });
    expect(Object.keys(line ?? {}).slice(0, 3)).toEqual(['time', 'level', 'msg']);
    expect(typeof line?.time).toBe('number');
    await server.close();
  });

  test('keeps a numeric time; works with prettyReporter', () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 2, 3, 4, 5, 6) });
    try {
      const lines: string[] = [];
      const sink = toSink(prettyReporter({ write: (l) => lines.push(l) }));
      sink({ level: 'info', msg: 'a', k: 'v' });
      sink({ level: 'error', msg: 'b', time: new Date(2026, 0, 2, 23, 59, 59, 999).getTime() });
      expect(lines).toEqual(['03:04:05.006 INFO a k=v', '23:59:59.999 ERROR b']);
      const { currentLog } = alsLogging({ sink });
      currentLog().child({ mod: 'db' }).debug('c');
      expect(lines[2]).toBe('03:04:05.006 DEBUG c mod=db');
    } finally {
      vi.useRealTimers();
    }
  });
});
