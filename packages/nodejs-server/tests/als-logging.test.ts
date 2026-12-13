import { createKori } from '@korix/kori';
import { describe, expect, test, vi } from 'vitest';

import { alsLogging } from '../src/index.js';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('alsLogging()', () => {
  test('currentLog() carries the request fields; concurrent requests do not mix', async () => {
    const lines: Record<string, unknown>[] = [];
    const logging = alsLogging({ sink: (l) => lines.push(l) });
    const { currentLog, annotate } = logging;
    // a "service" that knows nothing of ctx
    const service = async (step: string, delay: number) => {
      await tick(delay);
      currentLog().info(step, { step });
    };
    const app = createKori({ ...logging.options });
    app.get('/u/:id', async (ctx) => {
      const id = ctx.req.param('id');
      annotate({ userId: id });
      await service('a', id === '1' ? 30 : 5);
      await service('b', id === '1' ? 5 : 30);
      ctx.log().info('handler');
      return ctx.res.text(id);
    });
    const server = await app.ready();
    const r = (id: string, trace?: string) =>
      server.fetch(new Request(`http://x/u/${id}`, trace ? { headers: { 'x-trace-id': trace } } : {}));
    await Promise.all([r('1', 't-1'), r('2', 't-2'), r('3')]);
    const mine = (userId: string) => lines.filter((l) => l.userId === userId);
    for (const [id, trace] of [
      ['1', 't-1'],
      ['2', 't-2'],
    ] as const) {
      expect(mine(id).map((l) => l.msg)).toEqual(expect.arrayContaining(['a', 'b', 'handler']));
      expect(mine(id).every((l) => l.traceId === trace)).toBe(true);
    }
    const third = mine('3');
    expect(third.length).toBeGreaterThanOrEqual(3);
    expect(third[0]?.traceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(third.map((l) => l.traceId)).size).toBe(1);
    // every line with a userId has the trace of that user's request
    expect(lines.filter((l) => l.userId !== undefined).length).toBe(mine('1').length + mine('2').length + third.length);
    await server.close();
  });

  test('outside a request: no request fields, annotate() is a no-op; child() adds fields', () => {
    const lines: Record<string, unknown>[] = [];
    const { currentLog, annotate } = alsLogging({ sink: (l) => lines.push(l) });
    annotate({ userId: 'x' });
    currentLog().child({ mod: 'db' }).warn('w', { n: 1 });
    expect(lines).toEqual([{ level: 'warn', msg: 'w', mod: 'db', n: 1 }]);
  });

  test('default sink writes one JSON line to stdout', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      alsLogging().currentLog().error('e');
      expect(write.mock.calls).toEqual([[`${JSON.stringify({ level: 'error', msg: 'e' })}\n`]]);
    } finally {
      write.mockRestore();
    }
  });
});

describe('alsLogging() composes with other wrappers', () => {
  test('options.wrapRequest as the inner wrapper of an array: the request context reaches the handler', async () => {
    const lines: Record<string, unknown>[] = [];
    const logging = alsLogging({ sink: (l) => lines.push(l) });
    const { currentLog, annotate } = logging;
    const order: string[] = [];
    const outer = async (_r: Request, run: () => Promise<Response>): Promise<Response> => {
      order.push('outer');
      return run();
    };
    const app = createKori({ ...logging.options, wrapRequest: [outer, logging.options.wrapRequest] });
    const server = await app
      .get('/', async (ctx) => {
        annotate({ userId: 'u1' });
        await tick(1);
        currentLog().info('in handler');
        return ctx.res.text('ok');
      })
      .ready();
    const res = await server.fetch(new Request('http://x/', { headers: { 'x-trace-id': 't-in' } }));
    expect(await res.text()).toBe('ok');
    expect(order).toEqual(['outer']);
    const line = lines.find((l) => l.msg === 'in handler');
    expect(line).toMatchObject({ traceId: 't-in', userId: 'u1' });
    await server.close();
  });
});
