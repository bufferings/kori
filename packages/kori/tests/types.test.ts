// Compile-time checks. Each `@ts-expect-error` line must fail to type-check (`pnpm typecheck` fails if it does not).
// The functions are never called: only their types matter, so most values are dropped on purpose.
/* oxlint-disable korix/no-discarded-value */
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  type AddEnv,
  type AddReq,
  type Ctx,
  createKori,
  type Declares,
  defineKoriPlugin,
  type ErrorCtx,
  type KoriCan,
  type KoriValidator,
  type ResponseCtx,
  type StartCtx,
  withResponses,
} from '../src/index.js';

import { type Over } from '../src/types.js';

type User = { id: string };
type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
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

const ErrorBody = z.object({ error: z.string() });
const requireUser = withResponses(
  (ctx: Ctx<object, object>) =>
    ctx.req.header('x-user') ? ctx.withReq({ user: { id: 'u' } }) : ctx.res.unauthorized(),
  { '401': ErrorBody },
);
const assertUnique = (can: KoriCan<409>, taken: boolean) => (taken ? can.fail(409, { anything: 'goes' }) : undefined);

function statuses() {
  const app = createKori();
  const authed = app.onRequest(requireUser);
  authed.post('/p', {
    responseSchema: { '201': z.object({ id: z.string() }), '409': ErrorBody },
    handler: (ctx) => {
      assertUnique(ctx.can, true); // right: the route declares 409
      ctx.can.fail(401, { error: 'x' }); // right: 401 is declared by requireUser
      // @ts-expect-error fail: no body, but the status's schema needs one
      ctx.can.fail(409);
      // @ts-expect-error reply: no body, but the status's schema needs one
      ctx.res.reply(201);
      // @ts-expect-error fail: a status neither the route nor its steps declare
      ctx.can.fail(418);
      // @ts-expect-error fail: a body that does not match the status's schema
      ctx.can.fail(409, { error: 1 });
      ctx.res.reply(401, { error: ctx.req.user.id }); // right: reply takes the step's status
      // @ts-expect-error reply: a body that does not match the step's schema
      ctx.res.reply(401, { message: 'x' });
      return ctx.res.reply(201, { id: 'p' });
    },
  });
  authed.get('/plain', (ctx) => {
    ctx.can.fail(401, { error: 'x' }); // right: a plain handler sees the steps' statuses
    // @ts-expect-error KoriCan<409> from a route that declares no 409
    assertUnique(ctx.can, true);
    return ctx.res.reply(401, { error: 'x' });
  });
  authed.onRequest(withResponses(() => undefined, { '409': ErrorBody })).get('/via-step', (ctx) => {
    assertUnique(ctx.can, true); // right: 409 is declared by a step
    return ctx.res.empty();
  });
  // the body may be left out only when the status's schema accepts undefined
  app.get('/optional', {
    responseSchema: { '204': z.undefined(), '404': ErrorBody.optional() },
    handler: (ctx) => (flag ? ctx.can.fail(404) : ctx.res.reply(204)),
  });
  // a helper typed by status only takes any body, or none
  const anyBody = (can: KoriCan<409>) => (flag ? can.fail(409) : can.fail(409, 1));
  void anyBody;
  // a helper typed with schemas takes a can whose schema for that status is the same (more statuses are fine)
  const typed = (can: KoriCan<409, { '409': typeof ErrorBody }>) => can.fail(409, { error: 'dup' });
  app.get('/typed', { responseSchema: { '401': ErrorBody, '409': ErrorBody }, handler: (ctx) => typed(ctx.can) });
  // @ts-expect-error a can whose 409 has another schema
  app.get('/typed2', { responseSchema: { '409': z.object({ other: z.number() }) }, handler: (ctx) => typed(ctx.can) });
  app.get('/none', (ctx) => {
    // @ts-expect-error fail: no declared statuses at all, so no status is accepted
    ctx.can.fail(401);
    // @ts-expect-error reply: no declared statuses at all
    return ctx.res.reply(200, {});
  });
  const needsBoth = (can: KoriCan<401 | 409>) => can.fail(401);
  // @ts-expect-error KoriCan<401 | 409> from a route that declares only 401
  authed.get('/subset', (ctx) => needsBoth(ctx.can));
}

function stepStatuses() {
  const app = createKori();
  // a step's ctx.can: its own statuses (unannotated ctx inside withResponses) ...
  const deny = withResponses((ctx) => (ctx.req.header('x') ? undefined : ctx.can.fail(403, { error: 'no' })), {
    '403': ErrorBody,
  });
  // @ts-expect-error ... and no others
  withResponses((ctx) => ctx.can.fail(401), { '403': ErrorBody });
  // inline: the statuses of the steps above it, plus its own
  app.onRequest(requireUser).onRequest(
    withResponses(
      (ctx) => {
        const id: string = ctx.req.user.id;
        return id ? ctx.can.fail(401, { error: id }) : ctx.can.fail(403, { error: 'no' });
      },
      { '403': ErrorBody },
    ),
  );
  // a plain step sees the statuses above it
  app.onRequest(deny).onRequest((ctx) => ctx.can.fail(403, { error: 'x' }));
  // @ts-expect-error a plain step before any withResponses step has none
  app.onRequest((ctx) => ctx.can.fail(403)).onRequest(deny);
  // precedence: the route's schema wins over the step's on a clash, a later step's over an earlier one's
  const other = withResponses(() => undefined, { '401': z.object({ reason: z.number() }) });
  app
    .onRequest(requireUser)
    .onRequest(other)
    .get('/later-step', (ctx) => {
      // @ts-expect-error the earlier step's 401 body no longer fits
      ctx.res.reply(401, { error: 'x' });
      return ctx.res.reply(401, { reason: 1 });
    });
  app.onRequest(requireUser).get('/route-wins', {
    responseSchema: { '401': z.object({ code: z.number() }) },
    handler: (ctx) => {
      // @ts-expect-error the step's 401 body no longer fits
      ctx.can.fail(401, { error: 'x' });
      return ctx.can.fail(401, { code: 1 });
    },
  });
  // plugins carry their steps' statuses to the routes after applyPlugin
  const auth = defineKoriPlugin('auth').onRequest(requireUser);
  app.applyPlugin(auth).get('/plugin', (ctx) => ctx.res.reply(401, { error: 'x' }));
  // @ts-expect-error a plugin without withResponses steps declares nothing
  app.applyPlugin(defineKoriPlugin('p')).get('/plugin2', (ctx) => ctx.res.reply(401, { error: 'x' }));
  // redeclaring a status replaces it in one flat map (no nested Omit<> & ...), so long chains stay shallow
  type A = { '401': typeof ErrorBody; '403': typeof ErrorBody };
  type B = { '401': z.ZodNumber };
  const flat: Equal<Over<Over<A, B>, B>, { '401': z.ZodNumber; '403': typeof ErrorBody }> = true;
  void flat;
  // a step annotated with fewer statuses still fits a chain that declares more
  const log = (ctx: Ctx<object, object>) => void ctx.req.path();
  app.onRequest(requireUser).onRequest(log);
}

// Steps written apart from the chain, annotated with the exported ctx and return types (these types also name them in
// emitted declarations).
function standaloneSteps() {
  const ErrorBody = z.object({ error: z.string() });
  const connect = (ctx: StartCtx<object>): AddEnv<{ db: string }> => ctx.withEnv({ db: 'main' });
  const addUser = (ctx: Ctx<{ db: string }, object>): AddReq<{ user: User }> =>
    ctx.withReq({ user: { id: ctx.env.db } });
  const guard: ((ctx: Ctx<object, { user: User }>) => Response | undefined) & Declares<{ '401': typeof ErrorBody }> =
    withResponses((ctx: Ctx<object, { user: User }>) => (ctx.req.user.id ? undefined : ctx.res.unauthorized()), {
      '401': ErrorBody,
    });
  const tag = (ctx: ResponseCtx<{ db: string }, { user: User }>, response: Response) =>
    ctx.res.withHeaders(response, { 'x-user': ctx.req.user.id });
  const report = (ctx: ErrorCtx<{ db: string }, { user: User }>, error: unknown) => {
    ctx.log().error('failed', { user: ctx.req.user.id, error: String(error) });
  };
  const app = createKori().onStart(connect).onRequest(addUser).onResponse(tag).onError(report).onRequest(guard);
  app.get('/me', (ctx) => ctx.res.reply(401, { error: ctx.env.db + ctx.req.user.id }));
  // @ts-expect-error a step annotated for a db env does not fit a chain without one
  createKori().onRequest(addUser);
}

describe('type checks', () => {
  test('are compiled by pnpm typecheck', () => {
    expect(
      [stepReturns, requirements, keys, routes, options, statuses, stepStatuses, standaloneSteps].every(
        (f) => typeof f === 'function',
      ),
    ).toBe(true);
  });
});
