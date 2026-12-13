# HTTP

This page covers what happens around a request rather than inside a route:
request wrappers, CORS, and a start-time check that every route is protected.

## Request wrappers {#request-wrappers}

`createKori({ wrapRequest })` takes a function that wraps every request: it gets
the `Request` and `run`, calls `run()` (once) for Kori's answer, and returns a
`Response`. It can also answer without calling `run()`. A wrapper sees every
request, including the ones no route matches, but it cannot change `ctx` or its
types; use steps for that.

```ts
import { createKori, type WrapRequest } from '@korix/kori';

const timing: WrapRequest = async (request, run) => {
  const started = performance.now();
  const response = await run();
  const copy = new Response(response.body, response);
  copy.headers.set(
    'server-timing',
    `total;dur=${(performance.now() - started).toFixed(1)}`,
  );
  return copy;
};

const app = createKori({ wrapRequest: timing });
```

To use several wrappers, pass an array. They run outer first: `[a, b]` means `a`
wraps `b`, which wraps the request.

```ts
import { cors } from '@korix/cors';
import { createKori, type WrapRequest } from '@korix/kori';
import { alsLogging } from '@korix/nodejs-server';

declare const timing: WrapRequest;

const logging = alsLogging();

const app = createKori({
  logger: logging.options.logger,
  wrapRequest: [
    cors({ origin: ['https://app.example.com'] }),
    logging.options.wrapRequest,
    timing,
  ],
});
```

Here `cors` answers preflight requests before the others run, and adds its
headers to whatever the inner wrappers return.

## CORS

`@korix/cors` is a request wrapper:

```bash
npm install @korix/cors
```

```ts
import { cors } from '@korix/cors';
import { createKori } from '@korix/kori';

const app = createKori({
  wrapRequest: cors({
    origin: ['https://app.example.com'],
    credentials: true,
    maxAge: 600,
  }),
});

app.get('/me', (ctx) => ctx.res.json({ id: 1 }));
```

- A preflight (`OPTIONS` with `Origin` and `Access-Control-Request-Method`) is
  answered `204` by the wrapper; no route runs.
- Other responses for an allowed origin get `Access-Control-Allow-Origin` (and
  the other CORS headers you configured), including Kori's own 404 and 500
  answers. `Vary: Origin` is added when the answer depends on the origin.
- `origin` is `'*'` (the default), one origin, a list, or a function
  `(origin) => boolean`. `credentials: true` needs an explicit `origin`.

See the package
[README](https://github.com/bufferings/kori/tree/main/packages/cors) for every
option.

## requireOneOf: deny by default {#require-one-of}

A guard such as `requireUser` protects only the routes registered after it. A
route registered on the wrong value is easy to miss in review.
`requireOneOf(steps, { public })` is an `onStart` that makes `ready()` fail
when a route runs none of the given steps and is not listed as public:

```ts
import { createKori, type Ctx, requireOneOf } from '@korix/kori';

function requireUser(ctx: Ctx<object, object>) {
  // demo only: verify a real token or session here
  if (!ctx.req.header('authorization')) {
    return ctx.res.unauthorized();
  }
}

const app = createKori().onStart(
  requireOneOf([requireUser], { public: ['GET /health', 'POST /login'] }),
);

app.get('/health', (ctx) => ctx.res.text('ok'));
app.post('/login', (ctx) => ctx.res.text('ok'));
app.get('/admin/stats', (ctx) => ctx.res.text('oops: no guard'));

app.onRequest(requireUser).get('/me', (ctx) => ctx.res.text('ok'));
```

```text
KoriError: Kori: requireOneOf(requireUser) failed:
  - GET /admin/stats (index.ts:15:5) runs none of them and is not public
```

- `steps` are the same function values you pass to `onRequest` (a
  `withResponses` copy of one counts as the function itself).
- Each `public` entry is `'METHOD /path'`, with the full path as registered. An
  entry that matches no route fails too, so the list does not go stale.
- It checks every route of the app, not only the routes below it. Like any
  `onStart`, it must be on a value that some route uses. Put it on the root
  value (the one `createKori()` returns): every route uses that.
- With `createKori({ unattached: 'warn' })`, a `requireOneOf` on a value that no
  route uses is only a warning in the log: the check never runs, and unguarded
  routes are served. With the default (`'error'`), `ready()` fails instead.
- Routes added by plugins are checked too. With the OpenAPI and Swagger UI
  plugins, list their routes in `public`: the document, the Swagger UI page and
  each of its asset files (see
  [OpenAPI](./openapi#with-require-one-of)). `ready()`'s error names every
  route that is missing.
