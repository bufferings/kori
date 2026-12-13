import { createKori, type Logger, type StandardSchema } from '@korix/kori';
import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { stdSchemaValidator } from '../src/index.js';

const quiet = (): Logger => {
  const l: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => l };
  return l;
};
const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

type Lib = {
  params: StandardSchema<unknown, { id: number }>;
  query: StandardSchema<unknown, { tag?: string | undefined }>;
  body: StandardSchema<unknown, { name: string; age: number }>;
  created: StandardSchema<unknown, { id: number; name: string }>;
};
const libs: [string, Lib][] = [
  [
    'zod',
    {
      params: z.object({ id: z.coerce.number().int() }),
      query: z.object({ tag: z.string().optional() }),
      body: z.object({ name: z.string().min(1), age: z.number().int() }),
      created: z.object({ id: z.number(), name: z.string() }),
    },
  ],
  [
    'valibot',
    {
      params: v.object({ id: v.pipe(v.string(), v.transform(Number), v.integer()) }),
      query: v.object({ tag: v.optional(v.string()) }),
      body: v.object({ name: v.pipe(v.string(), v.minLength(1)), age: v.pipe(v.number(), v.integer()) }),
      created: v.object({ id: v.number(), name: v.string() }),
    },
  ],
];

describe.each(libs)('%s through createKori({ validator: stdSchemaValidator() })', (_, s) => {
  const build = (responseValidation?: 'strict' | 'log' | 'off', lines: unknown[] = []) => {
    const log: Logger = { ...quiet(), error: (msg, data) => void lines.push({ msg, data }) };
    log.child = () => log;
    const app = createKori({ validator: stdSchemaValidator(), logger: () => log, responseValidation });
    app.post('/groups/:id/users', {
      requestSchema: { params: s.params, query: s.query, body: s.body },
      responseSchema: { '201': s.created },
      handler: (ctx) => {
        const { id } = ctx.req.validatedParams();
        const { name, age } = ctx.req.validatedBody();
        const tag = ctx.req.validatedQuery().tag ?? '';
        return age === 99
          ? ctx.res.json({ id: 'not a number', name }, 201)
          : ctx.res.reply(201, { id: id * 10, name: name + tag });
      },
    });
    return app;
  };

  test('valid params, query and body round-trip to a 201 with the typed outputs', async () => {
    const { fetch } = await build().ready();
    const r = await fetch(post('/groups/4/users?tag=!', { name: 'ann', age: 30 }));
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: 40, name: 'ann!' });
  });

  test('an invalid body is 400 with issues and their paths', async () => {
    const { fetch } = await build().ready();
    const r = await fetch(post('/groups/4/users', { name: 'ann', age: 1.5 }));
    expect(r.status).toBe(400);
    const body = (await r.json()) as { error: string; in: string; issues: { message: string; path?: unknown[] }[] };
    expect(body).toMatchObject({ error: 'Invalid body', in: 'body' });
    expect(body.issues.map((i) => i.path)).toEqual([['age']]);
  });

  test('invalid params are 400 in params', async () => {
    const { fetch } = await build().ready();
    const r = await fetch(post('/groups/x/users', { name: 'ann', age: 1 }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ in: 'params', issues: [{ path: ['id'] }] });
  });

  test("a response that fails its schema: 500 in 'strict', logged and sent unchanged in 'log'", async () => {
    expect((await (await build().ready()).fetch(post('/groups/1/users', { name: 'a', age: 99 }))).status).toBe(500);
    const lines: { msg: string; data: { route: string; status: number; issues: { path?: unknown[] }[] } }[] = [];
    const { fetch } = await build('log', lines).ready();
    const r = await fetch(post('/groups/1/users', { name: 'a', age: 99 }));
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: 'not a number', name: 'a' });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.data).toMatchObject({ route: 'POST /groups/:id/users', status: 201 });
    expect(lines[0]?.data.issues[0]?.path).toEqual(['id']);
  });
});
