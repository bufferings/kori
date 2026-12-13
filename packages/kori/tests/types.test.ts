// Compile-time checks. Each `@ts-expect-error` line must fail to type-check (`pnpm typecheck` fails if it does not).
// The functions are never called: only their types matter.
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { type Ctx, createKori, defineKoriPlugin, type KoriValidator } from '../src/index.js';

type User = { id: string };
declare const flag: boolean;

function stepReturns() {
  const app = createKori();
  // right: withReq or a Response on every path
  app.onRequest((ctx) => (flag ? ctx.withReq({ a: 1 }) : ctx.res.unauthorized()));
  // right: nothing on every path
  app.onRequest(() => {});
  // @ts-expect-error withReq on one path and nothing on another
  app.onRequest((ctx) => (flag ? ctx.withReq({ a: 1 }) : undefined));
  // @ts-expect-error a step returning any is refused
  app.onRequest((ctx) => JSON.parse(ctx.req.path()));
  // @ts-expect-error onStart: withEnv on one path and nothing on another
  app.onStart((ctx) => (flag ? ctx.withEnv({ db: 1 }) : undefined));
}

function requirements() {
  const app = createKori();
  const requireAdmin = (ctx: Ctx<object, { user: User }>) =>
    ctx.req.user.id === 'a' ? undefined : ctx.res.forbidden();
  const authed = app.onRequest((ctx) => ctx.withReq({ user: { id: 'u' } }));
  authed.onRequest(requireAdmin); // right: runs after the step that adds user
  // @ts-expect-error requireAdmin needs req.user, which the root chain lacks
  app.onRequest(requireAdmin);
  // @ts-expect-error a handler reads a key no step added
  app.get('/x', (ctx) => ctx.res.json(ctx.req.user));
  const needsUser = defineKoriPlugin('p').needs<{ req: { user: User } }>();
  authed.applyPlugin(needsUser); // right
  // @ts-expect-error the plugin needs req.user, which the root chain lacks
  app.applyPlugin(needsUser);
}

function keys() {
  const app = createKori();
  // @ts-expect-error withReq may not shadow a built-in ctx.req member
  app.onRequest((ctx) => ctx.withReq({ raw: 1 }));
  // @ts-expect-error validated* names are reserved too
  app.onRequest((ctx) => ctx.withReq({ validatedBody: 1 }));
  const withA = app.onRequest((ctx) => ctx.withReq({ a: 1 }));
  // @ts-expect-error a key already provided in this chain
  withA.onRequest((ctx) => ctx.withReq({ a: 2 }));
  const withDb = app.onStart((ctx) => ctx.withEnv({ db: 1 }));
  // @ts-expect-error an env key already provided in this chain
  withDb.onStart((ctx) => ctx.withEnv({ db: 2 }));
}

function routes() {
  const app = createKori().prefix('/org/:org');
  app.get('/users/:id', (ctx) => ctx.res.text(ctx.req.param('org') + ctx.req.param('id')));
  // @ts-expect-error a param name not in the path
  app.get('/users/:id', (ctx) => ctx.res.text(ctx.req.param('idd')));
  app.get('/o/:a/:b?', (ctx) => {
    const b: string | undefined = ctx.req.param('b');
    // @ts-expect-error an optional param may be undefined
    const strict: string = ctx.req.param('b');
    return ctx.res.json({ b, strict });
  });
  app.post('/v', {
    requestSchema: { body: z.object({ n: z.number() }) },
    responseSchema: { '200': z.object({ n: z.number() }) },
    handler: (ctx) => {
      const n: number = ctx.req.validatedBody().n;
      // @ts-expect-error a status the responseSchema does not declare
      ctx.res.reply(404, { n });
      // @ts-expect-error a body that does not match the status's schema
      ctx.res.reply(200, { n: 'x' });
      // @ts-expect-error no query schema, so no validatedQuery
      ctx.req.validatedQuery();
      return ctx.res.reply(200, { n });
    },
  });
}

function options(validator: KoriValidator) {
  createKori({ validator, responseValidation: 'log' });
  // @ts-expect-error responseValidation is 'strict' | 'log' | 'off'
  createKori({ responseValidation: 'warn' });
  // @ts-expect-error a validator answers a Promise of { ok, value } or { ok: false, issues }
  createKori({ validator: { validate: (_s: unknown, value: unknown) => Promise.resolve({ value }) } });
}

describe('type checks', () => {
  test('are compiled by pnpm typecheck', () => {
    expect([stepReturns, requirements, keys, routes, options].every((f) => typeof f === 'function')).toBe(true);
  });
});
