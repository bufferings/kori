import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { type Ctx, createKori, defineKoriPlugin, HttpError, KoriError, withResponses } from '../src/index.js';

import { memoryLogger, post, quiet, req, testValidator } from './test-utils.js';

type User = { id: string };

describe('steps', () => {
  test('withReq adds typed request context; a Response rejects; nothing passes', async () => {
    const order: string[] = [];
    const app = createKori({ validator: testValidator, logger: quiet() });
    const authed = app
      .onRequest(() => {
        order.push('log');
      })
      .onRequest((ctx) => {
        const token = ctx.req.header('authorization');
        if (!token) {
          return ctx.res.unauthorized();
        }
        return ctx.withReq({ user: { id: token } satisfies User });
      });
    authed.get('/me', (ctx) => ctx.res.json({ id: ctx.req.user.id }));
    app.get('/public', (ctx) => ctx.res.text('public'));
    const server = await app.ready();
    expect((await server.fetch(req('/me'))).status).toBe(401);
    expect(await (await server.fetch(req('/me', { headers: { authorization: 'u1' } }))).json()).toEqual({ id: 'u1' });
    expect(await (await server.fetch(req('/public'))).text()).toBe('public');
    expect(order).toEqual(['log', 'log']);
  });

  test('a step typed for less fits a chain with more', async () => {
    const requireAdmin = (ctx: Ctx<object, { user: User }>) =>
      ctx.req.user.id === 'admin' ? undefined : ctx.res.forbidden();
    const app = createKori({ validator: testValidator, logger: quiet() });
    const admin = app
      .onRequest((ctx) => ctx.withReq({ user: { id: ctx.req.query('u') ?? '' } }))
      .prefix('/admin')
      .onRequest(requireAdmin);
    admin.get('/x', (ctx) => ctx.res.text(`hi ${ctx.req.user.id}`));
    const server = await app.ready();
    expect((await server.fetch(req('/admin/x?u=bob'))).status).toBe(403);
    expect(await (await server.fetch(req('/admin/x?u=admin'))).text()).toBe('hi admin');
  });

  test('a withReq key that shadows a built-in fails at runtime too', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    // @ts-expect-error also a compile error; checked here at runtime
    const bad = app.onRequest((ctx) => ctx.withReq({ raw: 1 }));
    bad.get('/x', (ctx) => ctx.res.text('x'));
    const server = await app.ready();
    expect((await server.fetch(req('/x'))).status).toBe(500);
  });

  test('values are immutable: a route runs only its own chain', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    const a = app.onRequest((ctx) => ctx.withReq({ tag: 'a' }));
    const b = app.onRequest((ctx) => ctx.withReq({ tag: 'b' }));
    a.get('/a', (ctx) => ctx.res.text(ctx.req.tag));
    b.get('/b', (ctx) => ctx.res.text(ctx.req.tag));
    const server = await app.ready();
    expect(await (await server.fetch(req('/a'))).text()).toBe('a');
    expect(await (await server.fetch(req('/b'))).text()).toBe('b');
  });
});

describe('onError and onResponse', () => {
  test('onError handles what is written after it, innermost first', async () => {
    const seen: string[] = [];
    const app = createKori({ validator: testValidator, logger: quiet() })
      .onError((ctx, err) => {
        seen.push('outer');
        return ctx.res.json({ outer: String(err) }, 500);
      })
      .onError((_ctx, err) => {
        seen.push('inner');
        if (err instanceof HttpError) {
          return Response.json({ inner: err.message }, { status: err.status });
        }
      });
    app.get('/http', () => {
      throw new HttpError(409, 'conflict');
    });
    app.get('/plain', () => {
      throw new Error('boom');
    });
    const server = await app.ready();
    const http = await server.fetch(req('/http'));
    expect(http.status).toBe(409);
    expect(await http.json()).toEqual({ inner: 'conflict' });
    const plain = await server.fetch(req('/plain'));
    expect(await plain.json()).toEqual({ outer: 'Error: boom' });
    expect(seen).toEqual(['inner', 'inner', 'outer']);
  });

  test('HttpError without onError becomes its status and details', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.get('/x', () => {
      throw new HttpError(422, 'nope', { field: 'a' });
    });
    const res = await (await app.ready()).fetch(req('/x'));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'nope', field: 'a' });
  });

  test('onResponse sees every response after it, and may replace it', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() }).onResponse((ctx, res) =>
      ctx.res.withHeaders(res, { 'x-seen': String(res.status) }),
    );
    const guarded = app.onRequest((ctx) => ctx.res.unauthorized());
    guarded.get('/g', (ctx) => ctx.res.text('never'));
    app.get('/ok', (ctx) => ctx.res.text('ok'));
    app.get('/err', () => {
      throw new Error('x');
    });
    const server = await app.ready();
    expect((await server.fetch(req('/ok'))).headers.get('x-seen')).toBe('200');
    expect((await server.fetch(req('/g'))).headers.get('x-seen')).toBe('401');
    expect((await server.fetch(req('/err'))).headers.get('x-seen')).toBe('500');
  });

  test('defers run after the response, last registered first, even after an error', async () => {
    const seen: string[] = [];
    const app = createKori({ validator: testValidator, logger: quiet() }).onRequest((ctx) => {
      ctx.defer((res) => void seen.push(`first ${res.status}`));
    });
    app.get('/e', (ctx) => {
      ctx.defer(() => void seen.push('second'));
      throw new Error('x');
    });
    const server = await app.ready();
    await server.fetch(req('/e'));
    await server.close();
    expect(seen).toEqual(['second', 'first 500']);
  });
});

describe('notFound(handler)', () => {
  test('runs through the chain of the value it is registered on', async () => {
    const app = createKori({ validator: testValidator, logger: quiet() }).onResponse((ctx, res) =>
      ctx.res.withHeaders(res, { 'x-app': '1' }),
    );
    app.notFound((ctx) => ctx.res.json({ missing: ctx.req.path() }, 404));
    app.get('/a', (ctx) => ctx.res.text('a'));
    const server = await app.ready();
    const res = await server.fetch(req('/no where'));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-app')).toBe('1');
    expect(await res.json()).toEqual({ missing: '/no where' });
  });

  test('can be registered once per app', () => {
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.notFound((ctx) => ctx.res.notFound());
    expect(() => app.prefix('/x').notFound((ctx) => ctx.res.notFound())).toThrow(KoriError);
  });
});

describe('validation', () => {
  test('params, query and body are validated after the steps, before the handler', async () => {
    const order: string[] = [];
    const app = createKori({ validator: testValidator, logger: quiet() }).onRequest(() => {
      order.push('step');
    });
    app.post('/items/:id', {
      requestSchema: {
        params: z.object({ id: z.coerce.number() }),
        query: z.object({ tag: z.union([z.string(), z.array(z.string())]).optional() }),
        body: z.object({ name: z.string() }),
      },
      handler: (ctx) => {
        order.push('handler');
        return ctx.res.json({ p: ctx.req.validatedParams(), q: ctx.req.validatedQuery(), b: ctx.req.validatedBody() });
      },
    });
    const server = await app.ready();
    const ok = await server.fetch(post('/items/3?tag=a&tag=b', '{"name":"n"}'));
    expect(await ok.json()).toEqual({ p: { id: 3 }, q: { tag: ['a', 'b'] }, b: { name: 'n' } });
    const bad = await server.fetch(post('/items/x', '{"name":"n"}'));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'Invalid params', in: 'params' });
    expect(order).toEqual(['step', 'handler', 'step']);
  });

  test('response validation: undeclared status or wrong body is a 500 in strict, passes when off', async () => {
    const build = (responseValidation: 'strict' | 'off') => {
      const app = createKori({ validator: testValidator, logger: quiet(), responseValidation });
      app.get('/wrong', {
        responseSchema: { '200': z.object({ a: z.number() }) },
        handler: (ctx) => ctx.res.json({ a: 'x' }),
      });
      app.get('/undeclared', {
        responseSchema: { '200': z.object({ a: z.number() }) },
        handler: (ctx) => ctx.res.json({ a: 1 }, 201),
      });
      app.get('/empty', { responseSchema: { '204': z.never() }, handler: (ctx) => ctx.res.empty() });
      return app.ready();
    };
    const strict = await build('strict');
    expect((await strict.fetch(req('/wrong'))).status).toBe(500);
    expect((await strict.fetch(req('/undeclared'))).status).toBe(500);
    expect((await strict.fetch(req('/empty'))).status).toBe(204);
    const off = await build('off');
    expect((await off.fetch(req('/wrong'))).status).toBe(200);
    expect((await off.fetch(req('/undeclared'))).status).toBe(201);
  });
});

describe('plugins', () => {
  test('a plugin is a detached chain; needs() is checked where it is applied', async () => {
    const audit = defineKoriPlugin('audit')
      .needs<{ req: { user: User } }>()
      .onRequest((ctx) => ctx.withReq({ auditId: `a-${ctx.req.user.id}` }));
    const app = createKori({ validator: testValidator, logger: quiet() }).onRequest((ctx) =>
      ctx.withReq({ user: { id: 'u' } }),
    );
    const withAudit = app.applyPlugin(audit);
    withAudit.get('/x', (ctx) => ctx.res.text(ctx.req.auditId));
    const server = await app.ready();
    expect(await (await server.fetch(req('/x'))).text()).toBe('a-u');
    expect(server.routes()[0]?.steps).toEqual([
      expect.stringMatching(/^onRequest\(<anonymous chain\.test\.ts:\d+:\d+>\)$/),
      expect.stringMatching(/^audit\.onRequest\(<anonymous chain\.test\.ts:\d+:\d+>\)$/),
    ]);
  });

  test('plugin routes are relative to where it is applied; plugin steps are labelled', async () => {
    const health = defineKoriPlugin('health')
      .onStart((ctx) => ctx.withEnv({ started: 'yes' }))
      .get('/health', (ctx) => ctx.res.json({ ok: ctx.env.started }));
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.prefix('/api').applyPlugin(health);
    const server = await app.ready();
    expect(await (await server.fetch(req('/api/health'))).json()).toEqual({ ok: 'yes' });
    expect(server.routes()[0]?.steps[0]).toMatch(/^health\.onStart\(/);
  });

  test("withResponses declares a step's statuses on every route that runs it", async () => {
    const ErrorBody = z.object({ error: z.string() });
    const requireUser = withResponses(
      function requireUser(ctx: Ctx<object, object>) {
        return ctx.withReq({ user: { id: 'u' } });
      },
      { '401': ErrorBody },
    );
    const app = createKori({ validator: testValidator, logger: quiet() });
    app.onRequest(requireUser).get('/me', (ctx) => ctx.res.json(ctx.req.user));
    app.get('/health', (ctx) => ctx.res.text('ok'));
    const routes = (await app.ready()).routes();
    expect(Object.keys(routes[0]?.stepResponses ?? {})).toEqual(['401']);
    expect(routes[0]?.requestHooks).toEqual([requireUser]);
    expect(routes[1]?.stepResponses).toEqual({});
  });
});

describe('logger', () => {
  test('ctx.log() uses the logger factory with method and path', async () => {
    const { lines, factory } = memoryLogger();
    const app = createKori({ validator: testValidator, logger: factory });
    app.get('/l', (ctx) => {
      ctx.log().info('hello', { a: 1 });
      return ctx.res.text('l');
    });
    await (await app.ready()).fetch(req('/l'));
    expect(lines).toContainEqual({ level: 'info', msg: 'hello', data: { a: 1 } });
  });
});
