# Values and Steps

A Kori app is built from **values**. `createKori()` returns the root value.
Calling a step method on a value (`onStart`, `onRequest`, `onResponse`,
`onError`) or `prefix` returns a **new** value with one more link in its chain;
the value it was called on is not changed. A route runs exactly the chain of the
value it was registered on, in the order the steps were written, and the type of
its `ctx` is computed from that same chain.

```ts
import { createKori } from '@korix/kori';

const app = createKori();
const timed = app.onRequest((ctx) => ctx.withReq({ startedAt: Date.now() }));

timed.get('/slow', (ctx) => ctx.res.json({ startedAt: ctx.req.startedAt }));
app.get('/fast', (ctx) => ctx.res.text('no step here'));
```

`/slow` runs the step; `/fast` does not, and `ctx.req.startedAt` does not exist
there. There is no global middleware list to keep in mind: what a route runs is
what its value says.

## The steps

| Method           | Runs                                         | May return                                        |
| ---------------- | -------------------------------------------- | ------------------------------------------------- |
| `onStart(fn)`    | once, at `ready()`                           | `ctx.withEnv({...})` or nothing                   |
| `onRequest(fn)`  | per request, before the handler              | `ctx.withReq({...})`, a `Response`, or nothing    |
| `onResponse(fn)` | per request, on the response of what follows | a `Response` (to replace it) or nothing           |
| `onError(fn)`    | when what follows throws                     | a `Response` (to answer), or nothing (pass it on) |
| `prefix(path)`   | -                                            | (not a step) prefixes the routes of the new value |

Each of them returns a new value, so keep it: assign it, or chain the next call
on it.

## onStart and ctx.withEnv

`onStart` runs once when the app starts, before the first request. It can add
to the app's `env` by returning `ctx.withEnv({...})`, and register cleanup with
`ctx.defer(fn)`, which runs on `close()` (last registered first).

```ts
import { createKori } from '@korix/kori';

type Db = { query(sql: string): Promise<unknown[]>; end(): Promise<void> };
declare function connect(url: string): Promise<Db>;

const app = createKori().onStart(async (ctx) => {
  const db = await connect('postgres://localhost/app');
  ctx.defer(() => db.end());
  return ctx.withEnv({ db });
});

app.get('/users', async (ctx) =>
  ctx.res.json(await ctx.env.db.query('select * from users')),
);
```

Env added by an `onStart` is visible to the steps written after it. An
`onStart` whose value no route uses is an unattached step, like any other (see
[below](#not-kept)): `ready()` fails, or, with
`unattached: 'warn'`, the step is skipped.

## onRequest and ctx.withReq

`onRequest` runs before the handler. It can do one of three things:

- return `ctx.withReq({...})` to add to `ctx.req` for everything after it,
- return a `Response` to answer at once (the later steps and the handler do not
  run),
- return nothing, for a side effect only.

```ts
import { createKori } from '@korix/kori';

const app = createKori();

const authed = app.onRequest((ctx) => {
  // demo only: verify a real token or session here
  const token = ctx.req.header('authorization');
  if (!token) {
    return ctx.res.unauthorized();
  }
  return ctx.withReq({ user: { id: token.replace('Bearer ', '') } });
});

authed.get('/me', (ctx) => ctx.res.json(ctx.req.user));
```

A step must return `ctx.withReq(...)` or a `Response` on every path, or nothing
on every path. A step that adds a key on one path and returns nothing on another
does not compile, so a key in `ctx.req` is always there when its type says so.
`withReq` may not add a key the chain already has, nor one of the built-in
members of `ctx.req` (`param`, `header`, `validatedBody`, ...).

### A step written on its own

A step defined apart from a chain types its context with `Ctx<Env, Req>`. It
fits any chain that has at least that much:

```ts
import { createKori, type Ctx } from '@korix/kori';

type User = { id: string; role: 'admin' | 'member' };

function requireAdmin(ctx: Ctx<object, { user: User }>) {
  if (ctx.req.user.role !== 'admin') {
    return ctx.res.forbidden();
  }
}

const app = createKori();
const authed = app.onRequest((ctx) =>
  ctx.withReq({ user: { id: 'u1', role: 'member' } satisfies User }),
);

authed
  .prefix('/admin')
  .onRequest(requireAdmin)
  .get('/stats', (ctx) => ctx.res.json({ by: ctx.req.user.id }));
```

`app.onRequest(requireAdmin)` would not compile: `app` has no `user`.

## onResponse and onError

`onResponse` and `onError` apply to what is written **after** them: the steps
after them and the handler. Written at the top of a chain, they cover every
route below it.

```ts
import { createKori } from '@korix/kori';

const app = createKori()
  .onResponse((ctx, response) =>
    ctx.res.withHeaders(response, { 'x-powered-by': 'kori' }),
  )
  .onError((ctx, error) => {
    ctx.log().error('request failed', { error: String(error) });
    return ctx.res.json({ error: 'Something went wrong' }, 500);
  });

app.get('/boom', () => {
  throw new Error('boom');
});
```

`GET /boom` answers 500 `{"error":"Something went wrong"}` with the
`x-powered-by` header: the `onError` answers, and the `onResponse` written
before it sees that answer. With several of them, the innermost (the one
written last) runs first. An `onError` that returns nothing passes the error to
the next one out, and finally to the default answer (see [Errors](./errors)).

## ctx.defer

`ctx.defer(fn)` in a step or handler runs `fn` after the response is final,
also after a rejection or an error. Deferred functions run last registered
first, and receive the response that was sent.

```ts
import { createKori } from '@korix/kori';

const app = createKori().onRequest((ctx) => {
  const started = Date.now();
  ctx.defer((response) => {
    ctx
      .log()
      .info('done', { status: response.status, ms: Date.now() - started });
  });
});

app.get('/', (ctx) => ctx.res.text('ok'));
```

`close()` on the started app waits for in-flight requests and their deferred
functions before it runs the `onStart` cleanups.

## When a returned value is not kept {#not-kept}

Because each method returns a new value, a value that is not kept does nothing.

```ts no-check
const app = createKori();
app.onRequest(requireUser); // the returned value is dropped
app.get('/me', (ctx) => ctx.res.json(ctx.req.user));
```

Kori catches this in two places:

- **Types.** `/me` is registered on `app`, which has no `user`, so
  `ctx.req.user` does not compile.
- **`ready()`.** A step that no route uses makes `ready()` fail and names it:

  ```text
  KoriError: Kori: attached to no route (the value it returned was never used to register a route):
    - onRequest(requireUser) at index.ts:2:5
  ```

  `createKori({ unattached: 'warn' })` logs this as a warning instead.

The optional [`@korix/eslint-plugin`](https://github.com/bufferings/kori/tree/main/packages/eslint-plugin)
reports it while you edit. Its `no-discarded-value` rule flags a call to
`onStart`, `onRequest`, `onResponse`, `onError` or `prefix` whose result is
dropped:

```js
// eslint.config.js
import korix from '@korix/eslint-plugin';

export default [korix.configs.recommended];
```

## ready()

`app.ready()` seals the whole app (no more steps or routes), checks it (unused
steps, routes that need a validator, `onStart` checks such as
[`requireOneOf`](./http#require-one-of)), runs the `onStart` steps, and resolves
to the started app: `{ fetch, close, routes }`. It can be called on any value of
the app, and calling it again returns the same promise. `serve()` from
`@korix/nodejs-server` calls it for you.
