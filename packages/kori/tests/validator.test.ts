import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  createKori,
  defineKoriPlugin,
  KoriError,
  type KoriValidator,
  KoriValidationError,
  type StandardSchema,
  withResponses,
} from '../src/index.js';

import { memoryLogger, post, quiet, req, testValidator } from './test-utils.js';

/** A schema core must never run itself: its '~standard'.validate throws. */
const opaque = (name: string): StandardSchema<unknown, { name: string }> => ({
  '~standard': {
    version: 1,
    vendor: name,
    validate: () => {
      throw new Error(`core called ${name}['~standard'] itself`);
    },
  },
});

/** Records every call; accepts anything, answers `{ seen: value }`. Rejects values with `bad: true`. */
function spyValidator() {
  const calls: { vendor: string; value: unknown }[] = [];
  const validator: KoriValidator = {
    validate: (schema, value) => {
      calls.push({ vendor: schema['~standard'].vendor, value });
      if ((value as { bad?: unknown } | undefined)?.bad) {
        return Promise.resolve({ ok: false, issues: [{ message: 'bad is set', path: ['bad'] }] });
      }
      return Promise.resolve({ ok: true, value: { seen: value } });
    },
  };
  return { calls, validator };
}

describe('validator option', () => {
  test('params, query and body go through options.validator, and its value is what validated* returns', async () => {
    const { calls, validator } = spyValidator();
    const app = createKori({ logger: quiet(), validator });
    app.post('/x/:id', {
      requestSchema: { params: opaque('p'), query: opaque('q'), body: opaque('b') },
      handler: (ctx) =>
        ctx.res.json({
          params: ctx.req.validatedParams(),
          query: ctx.req.validatedQuery(),
          body: ctx.req.validatedBody(),
        }),
    });
    const { fetch } = await app.ready();
    const r = await fetch(post('/x/7?a=1&b=2&b=3', '{"n":1}'));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      params: { seen: { id: '7' } },
      query: { seen: { a: '1', b: ['2', '3'] } },
      body: { seen: { n: 1 } },
    });
    expect(calls.map((c) => c.vendor)).toEqual(['p', 'q', 'b']);
  });

  test('a response body goes through options.validator', async () => {
    const { calls, validator } = spyValidator();
    const app = createKori({ logger: quiet(), validator });
    app.get('/r', { responseSchema: { '200': opaque('res') }, handler: (ctx) => ctx.res.json({ a: 1 }) });
    const { fetch } = await app.ready();
    const r = await fetch(req('/r'));
    expect(calls).toEqual([{ vendor: 'res', value: { a: 1 } }]);
    expect(await r.json()).toEqual({ seen: { a: 1 } }); // strict sends the validator's output
  });

  test('request failures are KoriValidationError (400) carrying the validator issues, paths included', async () => {
    const { validator } = spyValidator();
    const seen: KoriValidationError[] = [];
    const app = createKori({ logger: quiet(), validator });
    app.post('/b', { requestSchema: { body: opaque('b') }, handler: (ctx) => ctx.res.empty() });
    const { fetch } = await app.ready();
    const r = await fetch(post('/b', '{"bad":true}'));
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({
      error: 'Invalid body',
      in: 'body',
      issues: [{ message: 'bad is set', path: ['bad'] }],
    });

    const app2 = createKori({
      logger: quiet(),
      validator,
      errors: {
        400: (e) => {
          seen.push(e);
          return new Response('custom', { status: 400 });
        },
      },
    });
    app2.get('/q', { requestSchema: { query: opaque('q') }, handler: (ctx) => ctx.res.empty() });
    const r2 = await (await app2.ready()).fetch(req('/q?bad=1'));
    expect(await r2.text()).toBe('custom');
    expect(seen[0]).toBeInstanceOf(KoriValidationError);
    expect(seen[0]?.in).toBe('query');
    expect(seen[0]?.issues).toEqual([{ message: 'bad is set', path: ['bad'] }]);
  });
});

describe('ready() without a validator', () => {
  const rejects = async (p: Promise<unknown>, route: string) => {
    const e: unknown = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(KoriError);
    expect((e as Error).message).toContain(route);
    expect((e as Error).message).toContain('createKori({ validator: stdSchemaValidator() })');
  };

  test('a route with requestSchema', async () => {
    const app = createKori({ logger: quiet() });
    app.post('/users', { requestSchema: { body: z.object({ a: z.string() }) }, handler: (ctx) => ctx.res.empty() });
    await rejects(app.ready(), 'POST /users');
  });

  test('a route with responseSchema', async () => {
    const app = createKori({ logger: quiet() });
    app.get('/ok', (ctx) => ctx.res.empty());
    app.get('/r', { responseSchema: { '200': z.string() }, handler: (ctx) => ctx.res.json('x') });
    await rejects(app.ready(), 'GET /r');
  });

  test('a withResponses step', async () => {
    const guard = withResponses(() => undefined, { '401': z.object({ error: z.string() }) });
    const app = createKori({ logger: quiet() });
    app.onRequest(guard).get('/guarded', (ctx) => ctx.res.empty());
    await rejects(app.ready(), 'GET /guarded');
  });

  test('a plugin route with a schema, under a prefix', async () => {
    const plugin = defineKoriPlugin('p').get('/x', {
      requestSchema: { query: z.object({ a: z.string() }) },
      handler: (ctx) => ctx.res.empty(),
    });
    const app = createKori({ logger: quiet() });
    app
      .prefix('/v1')
      .applyPlugin(plugin)
      .get('/y', (ctx) => ctx.res.empty());
    await rejects(app.ready(), 'GET /v1/x');
  });

  test("responseValidation 'off' with only response schemas needs none; a requestSchema still does", async () => {
    const guard = withResponses(() => undefined, { '401': z.string() });
    const app = createKori({ logger: quiet(), responseValidation: 'off' });
    app.onRequest(guard).get('/r', { responseSchema: { '200': z.number() }, handler: (ctx) => ctx.res.json('x') });
    const r = await (await app.ready()).fetch(req('/r'));
    expect(await r.json()).toBe('x');

    const app2 = createKori({ logger: quiet(), responseValidation: 'off' });
    app2.get('/q', { requestSchema: { query: z.object({}) }, handler: (ctx) => ctx.res.empty() });
    await rejects(app2.ready(), 'GET /q');
  });

  test('no schema anywhere needs none', async () => {
    const app = createKori({ logger: quiet() });
    app.get('/a', (ctx) => ctx.res.text('a'));
    expect((await (await app.ready()).fetch(req('/a'))).status).toBe(200);
  });

  test('no onStart step runs when it rejects', async () => {
    let started = false;
    const app = createKori({ logger: quiet() }).onStart(() => {
      started = true;
    });
    app.get('/r', { responseSchema: { '200': z.string() }, handler: (ctx) => ctx.res.json('x') });
    await expect(app.ready()).rejects.toThrow(KoriError);
    expect(started).toBe(false);
  });
});

describe("responseValidation: 'log'", () => {
  const build = (mode: 'strict' | 'log') => {
    const mem = memoryLogger();
    const app = createKori({ logger: mem.factory, validator: testValidator, responseValidation: mode });
    const schema = z.object({ a: z.number() });
    app.get('/undeclared', { responseSchema: { '200': schema }, handler: (ctx) => ctx.res.json({ a: 1 }, 418) });
    app.get('/wrong', {
      responseSchema: { '200': schema },
      handler: (ctx) => ctx.res.json({ a: 'x', extra: true }, 200, { 'x-h': '1' }),
    });
    app.get('/missing', { responseSchema: { '200': schema }, handler: (ctx) => ctx.res.empty(200) });
    app.get('/valid', { responseSchema: { '200': schema }, handler: (ctx) => ctx.res.json({ a: 1, extra: true }) });
    return { app, lines: mem.lines };
  };
  const errorsOf = (lines: { level: string; msg: string; data?: object }[]) => lines.filter((l) => l.level === 'error');

  test('an undeclared status is logged with route, status and issues; the response is sent unchanged', async () => {
    const { app, lines } = build('log');
    const r = await (await app.ready()).fetch(req('/undeclared'));
    expect(r.status).toBe(418);
    expect(await r.json()).toEqual({ a: 1 });
    const [line, ...rest] = errorsOf(lines);
    expect(rest).toEqual([]);
    expect(line?.msg).toContain('GET /undeclared');
    expect(line?.data).toMatchObject({ route: 'GET /undeclared', status: 418 });
    expect(line?.data).toMatchObject({ issues: [{ message: expect.stringContaining('418') }] });
  });

  test('a body that fails is logged with the validator issues; the original body and headers are sent', async () => {
    const { app, lines } = build('log');
    const r = await (await app.ready()).fetch(req('/wrong'));
    expect(r.status).toBe(200);
    expect(r.headers.get('x-h')).toBe('1');
    expect(await r.text()).toBe('{"a":"x","extra":true}');
    const [line] = errorsOf(lines);
    expect(line?.data).toMatchObject({ route: 'GET /wrong', status: 200 });
    expect(line?.data).toMatchObject({ issues: [{ path: ['a'] }] });
  });

  test('a missing body is logged; the empty response is sent', async () => {
    const { app, lines } = build('log');
    const r = await (await app.ready()).fetch(req('/missing'));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('');
    expect(errorsOf(lines)[0]?.data).toMatchObject({ route: 'GET /missing', status: 200 });
  });

  test('a valid body is sent as the handler wrote it (no stripping) and nothing is logged', async () => {
    const { app, lines } = build('log');
    const r = await (await app.ready()).fetch(req('/valid'));
    expect(await r.json()).toEqual({ a: 1, extra: true });
    expect(errorsOf(lines)).toEqual([]);
  });

  test('a response validator that throws is logged in log mode and the original response is sent', async () => {
    const mem = memoryLogger();
    const throwing: KoriValidator = {
      validate: (schema, value) =>
        value === 'request' ? testValidator.validate(schema, value) : Promise.reject(new Error('validator broke')),
    };
    const make = (mode: 'strict' | 'log') =>
      createKori({ logger: mem.factory, validator: throwing, responseValidation: mode }).get('/t', {
        responseSchema: { '200': z.object({ a: z.number() }) },
        handler: (ctx) => ctx.res.json({ a: 1 }),
      });
    const logged = await (await make('log').ready()).fetch(req('/t'));
    expect([logged.status, await logged.text()]).toEqual([200, '{"a":1}']);
    expect(errorsOf(mem.lines)[0]).toMatchObject({ data: { route: 'GET /t', status: 200 } });
    expect((await (await make('strict').ready()).fetch(req('/t'))).status).toBe(500);
  });

  test("'strict' (the default) still answers 500 for each mismatch and strips a valid body", async () => {
    const { app } = build('strict');
    const { fetch } = await app.ready();
    for (const path of ['/undeclared', '/wrong', '/missing']) {
      expect((await fetch(req(path))).status).toBe(500);
    }
    expect(await (await fetch(req('/valid'))).json()).toEqual({ a: 1 });
  });

  test("'strict': a mismatch is logged even when an onError or errors[500] answers it", async () => {
    const make = (onError: boolean) => {
      const mem = memoryLogger();
      const errors = { 500: () => new Response('custom', { status: 500 }) };
      const base = createKori({ logger: mem.factory, validator: testValidator, ...(!onError && { errors }) });
      const app = onError ? base.onError((ctx) => ctx.res.json({ caught: true }, 418)) : base;
      app.get('/x', {
        responseSchema: { '200': z.object({ a: z.string() }) },
        handler: (ctx) => ctx.res.json({ a: 1 }),
      });
      return { app, lines: mem.lines };
    };
    for (const [onError, status, body] of [
      [true, 418, '{"caught":true}'],
      [false, 500, 'custom'],
    ] as const) {
      const { app, lines } = make(onError);
      const r = await (await app.ready()).fetch(req('/x'));
      expect([r.status, await r.text()]).toEqual([status, body]);
      const line = errorsOf(lines).find((l) => l.msg.includes('fails its responseSchema'));
      expect(line?.msg).toContain('GET /x');
      expect(line?.data).toMatchObject({ route: 'GET /x', status: 200, issues: [{ path: ['a'] }] });
    }
  });
});
