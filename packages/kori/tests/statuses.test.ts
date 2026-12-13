// PR 4: statuses declared by withResponses steps are enforced like the route's responseSchema, and ctx.can.fail.
// Amendment 1: the status check only on routes with their own responseSchema; bodies of declared statuses everywhere.
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createKori, defineKoriPlugin, HttpError, KoriError, type KoriCan, withResponses } from '../src/index.js';

import { memoryLogger, quiet, req, testValidator } from './test-utils.js';

const ErrorBody = z.object({ error: z.string() });
type Mode = 'strict' | 'log' | 'off';
const app = (mode: Mode = 'strict', logger = quiet()) =>
  createKori({ logger, validator: testValidator, responseValidation: mode });
const errorsOf = (lines: { level: string; msg: string; data?: object }[]) => lines.filter((l) => l.level === 'error');
/** Status and body text of one GET. */
async function get(a: ReturnType<typeof app>, path: string, init?: RequestInit) {
  const r = await (await a.ready()).fetch(req(path, init));
  return [r.status, await r.text()] as const;
}
/** A guard declaring 401: no `x-user` header: 401 with `body`. */
const guard = (body: unknown = { error: 'no user' }) =>
  withResponses(
    (ctx) => (ctx.req.header('x-user') ? ctx.withReq({ user: ctx.req.header('x-user') }) : ctx.res.json(body, 401)),
    { '401': ErrorBody },
  );
const user = { headers: { 'x-user': 'u1' } };

describe('declared statuses: route and steps', () => {
  test("a handler may answer a status declared only by a step (requireUser's 401)", async () => {
    const a = app();
    a.onRequest(guard()).get('/me', {
      responseSchema: { '200': z.object({ id: z.string() }) },
      handler: (ctx) =>
        ctx.req.user === 'nobody' ? ctx.res.reply(401, { error: 'x' }) : ctx.res.reply(200, { id: 'u' }),
    });
    expect(await get(a, '/me', { headers: { 'x-user': 'nobody' } })).toEqual([401, '{"error":"x"}']);
    expect(await get(a, '/me', user)).toEqual([200, '{"id":"u"}']);
  });

  test('a handler body for a step-declared status is checked against the step schema', async () => {
    const a = app();
    a.onRequest(guard()).get('/x', (ctx) => ctx.res.json({ error: 1 }, 401));
    expect((await get(a, '/x', user))[0]).toBe(500);
  });

  test('a route with its own responseSchema: an undeclared status is an error, a step status is allowed', async () => {
    const a = app();
    a.onRequest(guard()).get('/x', {
      responseSchema: { '200': z.string() },
      handler: (ctx) => ctx.res.json({ ok: true }, 202),
    });
    expect((await get(a, '/x', user))[0]).toBe(500);
    expect(await get(a, '/x')).toEqual([401, '{"error":"no user"}']);
  });

  test('withResponses returns a new step: the function it wraps, used unwrapped, declares nothing', async () => {
    const reject = (ctx: { res: { json(b: unknown, s: number): Response } }) => ctx.res.json({ wrong: 1 }, 401);
    const declared = withResponses(reject, { '401': ErrorBody });
    expect(declared).not.toBe(reject);
    expect(declared.name).toBe('reject');
    const a = app();
    a.onRequest(declared).get('/wrapped', (ctx) => ctx.res.json('ok'));
    a.onRequest(reject).get('/plain', (ctx) => ctx.res.json('ok'));
    expect((await get(a, '/wrapped'))[0]).toBe(500);
    expect(await get(a, '/plain')).toEqual([401, '{"wrong":1}']);
    const { routes } = await a.ready();
    expect(routes().map((r) => [r.path, r.steps, Object.keys(r.stepResponses)])).toEqual([
      ['/wrapped', ['onRequest(reject)'], ['401']],
      ['/plain', ['onRequest(reject)'], []],
    ]);
  });

  test('a route with no declared statuses at all checks nothing (steps and handler)', async () => {
    const a = app();
    a.onRequest((ctx) => (ctx.req.header('x-reject') ? ctx.res.json({ any: 1 }, 418) : undefined)).get('/x', (ctx) =>
      ctx.res.json({ any: 2 }, 299),
    );
    expect(await get(a, '/x', { headers: { 'x-reject': '1' } })).toEqual([418, '{"any":1}']);
    expect(await get(a, '/x')).toEqual([299, '{"any":2}']);
  });

  test('on a clash the route wins over a step, and a later step over an earlier one', async () => {
    const first = withResponses(() => undefined, { '409': z.object({ a: z.string() }) });
    const second = withResponses(() => undefined, { '409': z.object({ b: z.string() }) });
    const a = app();
    const chain = a.onRequest(first).onRequest(second);
    chain.get('/steps', (ctx) => ctx.res.json({ b: 'x' }, 409));
    chain.get('/steps-old', (ctx) => ctx.res.json({ a: 'x' }, 409));
    chain.get('/route', {
      responseSchema: { '409': z.object({ c: z.string() }) },
      handler: (c) => c.res.json({ c: 'x' }, 409),
    });
    chain.get('/route-old', {
      responseSchema: { '409': z.object({ c: z.string() }) },
      handler: (c) => c.res.json({ b: 'x' }, 409),
    });
    expect((await get(a, '/steps'))[0]).toBe(409);
    expect((await get(a, '/steps-old'))[0]).toBe(500);
    expect((await get(a, '/route'))[0]).toBe(409);
    expect((await get(a, '/route-old'))[0]).toBe(500);
  });

  test("a plugin's withResponses step declares its statuses on the routes after applyPlugin", async () => {
    const auth = defineKoriPlugin('auth').onRequest(guard());
    const a = app();
    a.applyPlugin(auth).get('/x', {
      responseSchema: { '200': z.string() },
      handler: (ctx) => ctx.res.reply(200, 'ok'),
    });
    expect(await get(a, '/x')).toEqual([401, '{"error":"no user"}']);
    expect(await get(a, '/x', user)).toEqual([200, '"ok"']);
  });
});

// Amendment 1: a guard must not break the routes below it that document nothing.
describe('routes without their own responseSchema (Amendment 1)', () => {
  const build = (mode: Mode, logger = quiet()) => {
    const a = app(mode, logger);
    const group = a.onRequest(guard());
    group.get('/plain', (ctx) => ctx.res.json({ anything: [1, 2] }));
    group.get('/teapot', (ctx) => ctx.res.json({ tea: true }, 418));
    group.get('/bad-401', (ctx) => ctx.res.json({ error: 1 }, 401));
    group.get('/documented', { responseSchema: { '200': z.string() }, handler: (c) => c.res.json({ no: 1 }, 418) });
    return a;
  };

  test('a guarded route without responseSchema answers its normal 200 (and other statuses) unchecked', async () => {
    const mem = memoryLogger();
    for (const mode of ['strict', 'log'] as const) {
      const a = build(mode, mem.factory);
      expect(await get(a, '/plain', user)).toEqual([200, '{"anything":[1,2]}']);
      expect(await get(a, '/teapot', user)).toEqual([418, '{"tea":true}']);
    }
    expect(errorsOf(mem.lines)).toEqual([]);
  });

  test("the guard's declared 401 is still body-checked there, from the step and from the handler", async () => {
    const a = build('strict');
    expect(await get(a, '/plain')).toEqual([401, '{"error":"no user"}']);
    expect((await get(a, '/bad-401', user))[0]).toBe(500);
    const b = app();
    b.onRequest(guard({ error: 1 })).get('/plain', (ctx) => ctx.res.json({ ok: true }));
    expect((await get(b, '/plain'))[0]).toBe(500);
    expect(await get(b, '/plain', user)).toEqual([200, '{"ok":true}']);
  });

  test('a sibling route with its own responseSchema still rejects an undeclared status', async () => {
    expect((await get(build('strict'), '/documented', user))[0]).toBe(500);
  });

  test('applies through a plugin too: routes after applyPlugin(auth) without responseSchema answer 200', async () => {
    const a = app();
    a.applyPlugin(defineKoriPlugin('auth').onRequest(guard())).get('/x', (ctx) => ctx.res.text('hi'));
    expect(await get(a, '/x', user)).toEqual([200, 'hi']);
    expect(await get(a, '/x')).toEqual([401, '{"error":"no user"}']);
  });
});

describe('a Response returned by a step is checked', () => {
  const build = (mode: Mode, logger = quiet()) => {
    const a = app(mode, logger);
    const undeclared = (ctx: { res: { json(b: unknown, s: number): Response } }) => ctx.res.json({ error: 'x' }, 403);
    a.onRequest(guard()).get('/ok', { responseSchema: { '200': z.string() }, handler: (c) => c.res.reply(200, 'y') });
    a.onRequest(guard({ error: 1, extra: true })).get('/bad-body', (c) => c.res.reply(401, { error: '' }));
    a.onRequest(guard())
      .onRequest(undeclared)
      .get('/undeclared', { responseSchema: { '200': z.string() }, handler: (c) => c.res.reply(200, 'y') });
    a.onRequest(guard({ error: 'x', extra: true })).get('/strip', (c) => c.res.reply(401, { error: '' }));
    return a;
  };

  test('strict: a declared status with a valid body is sent (as the schema output)', async () => {
    const a = build('strict');
    expect(await get(a, '/ok')).toEqual([401, '{"error":"no user"}']);
    expect(await get(a, '/strip')).toEqual([401, '{"error":"x"}']);
  });

  test('strict: an undeclared status or a wrong body is an error (500, later steps and the handler do not run)', async () => {
    const a = build('strict');
    expect((await get(a, '/undeclared', user))[0]).toBe(500);
    expect((await get(a, '/bad-body'))[0]).toBe(500);
  });

  test('strict: the error goes to an onError written before the step', async () => {
    const seen: unknown[] = [];
    const a = app();
    a.onError((ctx, e) => (seen.push(e), ctx.res.json({ handled: true }, 502)))
      .onRequest(guard({ wrong: true }))
      .get('/x', (ctx) => ctx.res.reply(401, { error: '' }));
    expect(await get(a, '/x')).toEqual([502, '{"handled":true}']);
    expect(seen[0]).toBeInstanceOf(KoriError);
    expect(String(seen[0])).toContain('GET /x');
  });

  test("'log': a mismatch is logged with route, status and issues; the step's original response is sent", async () => {
    const mem = memoryLogger();
    const a = build('log', mem.factory);
    expect(await get(a, '/undeclared', user)).toEqual([403, '{"error":"x"}']);
    expect(await get(a, '/bad-body')).toEqual([401, '{"error":1,"extra":true}']);
    expect(await get(a, '/strip')).toEqual([401, '{"error":"x","extra":true}']);
    const [undeclared, badBody, ...rest] = errorsOf(mem.lines);
    expect(rest).toEqual([]);
    expect(undeclared?.data).toMatchObject({ route: 'GET /undeclared', status: 403, issues: [{}] });
    expect(badBody?.data).toMatchObject({ route: 'GET /bad-body', status: 401, issues: [{ path: ['error'] }] });
  });

  test("'off': nothing is checked", async () => {
    const a = build('off');
    expect(await get(a, '/undeclared', user)).toEqual([403, '{"error":"x"}']);
    expect(await get(a, '/bad-body')).toEqual([401, '{"error":1,"extra":true}']);
  });
});

describe('ctx.can.fail', () => {
  const Conflict = z.object({ error: z.string(), id: z.string() });
  const assertUnique = (can: KoriCan<409>, id: string) => (id === 'taken' ? can.fail(409, { error: 'dup', id }) : id);

  test('in a handler: a JSON response with that status, checked against its schema', async () => {
    const a = app();
    a.post('/p/:id', {
      responseSchema: { '201': z.object({ id: z.string() }), '409': Conflict },
      handler: (ctx) => ctx.res.reply(201, { id: assertUnique(ctx.can, ctx.req.param('id')) }),
    });
    const { fetch } = await a.ready();
    const r = await fetch(req('/p/taken', { method: 'POST' }));
    expect([r.status, r.headers.get('content-type'), await r.json()]).toEqual([
      409,
      'application/json',
      { error: 'dup', id: 'taken' },
    ]);
    expect((await fetch(req('/p/free', { method: 'POST' }))).status).toBe(201);
  });

  test('without a body: an empty response, whose missing body is checked like any response', async () => {
    const a = app();
    a.get('/empty', { responseSchema: { '404': z.undefined() }, handler: (ctx) => ctx.can.fail(404) });
    // @ts-expect-error the schema needs a body; at runtime the missing body fails the check
    a.get('/needs-body', { responseSchema: { '404': ErrorBody }, handler: (ctx) => ctx.can.fail(404) });
    expect(await get(a, '/empty')).toEqual([404, '']);
    expect((await get(a, '/needs-body'))[0]).toBe(500);
  });

  test("a status declared by a step, from the handler; the body is checked against the step's schema", async () => {
    const a = app();
    const g = a.onRequest(guard());
    g.get('/ok', (ctx) => ctx.can.fail(401, { error: 'gone' }));
    g.get('/bad', (ctx) => ctx.can.fail(401, { error: 2 } as never));
    expect(await get(a, '/ok', user)).toEqual([401, '{"error":"gone"}']);
    expect((await get(a, '/bad', user))[0]).toBe(500);
  });

  test('in a step: answers for the step (later steps and the handler do not run); checked as well', async () => {
    const ran: string[] = [];
    const deny = withResponses((ctx) => (ctx.req.header('x-ok') ? undefined : ctx.can.fail(403, { error: 'no' })), {
      '403': ErrorBody,
    });
    const a = app();
    a.onRequest(deny)
      .onRequest(() => void ran.push('later step'))
      .get('/x', {
        responseSchema: { '200': z.string() },
        handler: (ctx) => (ran.push('handler'), ctx.res.reply(200, 'ok')),
      });
    a.onRequest(withResponses((ctx) => ctx.can.fail(403, { error: 1 } as never), { '403': ErrorBody })).get(
      '/bad',
      (c) => c.res.empty(),
    );
    expect(await get(a, '/x')).toEqual([403, '{"error":"no"}']);
    expect(ran).toEqual([]);
    expect(await get(a, '/x', { headers: { 'x-ok': '1' } })).toEqual([200, '"ok"']);
    expect((await get(a, '/bad'))[0]).toBe(500);
  });

  test("an undeclared status (untyped call) is an error in 'strict', logged in 'log', sent in 'off'", async () => {
    const mem = memoryLogger();
    const make = (mode: Mode) => {
      const a = app(mode, mem.factory);
      a.get('/x', {
        responseSchema: { '200': z.string() },
        handler: (ctx) => (ctx.can as unknown as KoriCan<418>).fail(418, { tea: true }),
      });
      return a;
    };
    expect((await get(make('strict'), '/x'))[0]).toBe(500);
    expect(await get(make('log'), '/x')).toEqual([418, '{"tea":true}']);
    expect(errorsOf(mem.lines).at(-1)?.data).toMatchObject({ route: 'GET /x', status: 418 });
    expect(await get(make('off'), '/x')).toEqual([418, '{"tea":true}']);
  });

  test("'log': a fail body that does not match is logged and sent as written", async () => {
    const mem = memoryLogger();
    const a = app('log', mem.factory);
    a.get('/x', {
      responseSchema: { '409': Conflict },
      handler: (ctx) => ctx.can.fail(409, { error: 'dup' } as never),
    });
    expect(await get(a, '/x')).toEqual([409, '{"error":"dup"}']);
    expect(errorsOf(mem.lines)[0]?.data).toMatchObject({ route: 'GET /x', status: 409, issues: [{ path: ['id'] }] });
  });

  test('a strict-mode body is sent as the schema output (stripped)', async () => {
    const a = app();
    a.get('/x', {
      responseSchema: { '409': Conflict },
      handler: (ctx) => ctx.can.fail(409, { error: 'e', id: 'i', x: 1 } as never),
    });
    expect(await get(a, '/x')).toEqual([409, '{"error":"e","id":"i"}']);
  });
});

describe('responses that are not checked', () => {
  test('onError, onResponse, the errors option and notFound answer undeclared statuses unchecked', async () => {
    const a = createKori({
      logger: quiet(),
      validator: testValidator,
      errors: { 500: () => Response.json({ custom: true }, { status: 599 }) },
    });
    const g = a
      .onResponse((ctx, r) => (r.status === 200 ? ctx.res.json({ replaced: true }, 299) : undefined))
      .onError((ctx, e) =>
        e instanceof HttpError && e.status === 418 ? ctx.res.json({ teapot: true }, 418) : undefined,
      )
      .onRequest(guard());
    g.get('/teapot', (): Response => {
      throw new HttpError(418, 'tea');
    });
    g.get('/boom', (): Response => {
      throw new Error('boom');
    });
    g.get('/replaced', { responseSchema: { '200': z.string() }, handler: (ctx) => ctx.res.reply(200, 'ok') });
    g.get('/http', (): Response => {
      throw new HttpError(409, 'conflict'); // the framework's HttpError answer is not checked
    });
    g.notFound((ctx) => ctx.res.json({ nf: true }, 404));
    expect(await get(a, '/teapot', user)).toEqual([418, '{"teapot":true}']);
    expect(await get(a, '/boom', user)).toEqual([599, '{"custom":true}']);
    expect(await get(a, '/replaced', user)).toEqual([299, '{"replaced":true}']);
    expect(await get(a, '/http', user)).toEqual([409, '{"error":"conflict"}']);
    expect(await get(a, '/nope', user)).toEqual([404, '{"nf":true}']);
  });
});
