# Routing

## Methods

A value has one method per HTTP method: `get`, `post`, `put`, `patch`,
`delete` and `options`. Each takes a path and either a handler or a route
definition (with schemas, see [Validation](./validation)).

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/items', (ctx) => ctx.res.json([]));
app.post('/items', (ctx) => ctx.res.json({ created: true }, 201));
app.put('/items/:id', (ctx) => ctx.res.empty());
app.patch('/items/:id', (ctx) => ctx.res.empty());
app.delete('/items/:id', (ctx) => ctx.res.empty());
app.options('/items', (ctx) =>
  ctx.res.empty(204, { allow: 'GET, POST, OPTIONS' }),
);
```

A handler returns a `Response`. `ctx.res` builds the usual ones:

| Helper                                                                 | Response                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------- |
| `json(body, status?, headers?)`                                        | JSON (`application/json`), default 200         |
| `text(body, status?, headers?)`                                        | `text/plain; charset=utf-8`, default 200       |
| `empty(status?, headers?)`                                             | no body, default 204                           |
| `redirect(location, status?)`                                          | redirect, default 302                          |
| `withHeaders(response, headers)`                                       | a copy of `response` with headers set          |
| `badRequest`, `unauthorized`, `forbidden`, `notFound`, `internalError` | `{ "error": message }` with that status        |
| `reply(status, body)`                                                  | a status and body declared by `responseSchema` |

Any `Response` works too, for example `new Response(stream)`.

## Path parameters

`:name` is a parameter, `:name?` an optional one, and `:name{regex}` one that
must match a pattern. `ctx.req.param(name)` is typed from the path: a name that
is not in the path does not compile, and an optional parameter is
`string | undefined`.

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/posts/:year/:slug?', (ctx) => {
  const year: string = ctx.req.param('year');
  const slug: string | undefined = ctx.req.param('slug');
  return ctx.res.json({ year, slug });
});

app.get('/files/:name{[a-z]+\\.txt}', (ctx) =>
  ctx.res.text(ctx.req.param('name')),
);
```

Parameter values are decoded strings (`/orgs/a%20b` gives `a b`). To turn them
into numbers or check them, use a `params` schema (see
[Validation](./validation)).

Other parts of the request:

| Member                                | Gives                                              |
| ------------------------------------- | -------------------------------------------------- |
| `ctx.req.params()`                    | all path parameters                                |
| `ctx.req.query(name)`, `queries()`    | a query value; all of them as `string[]` per key   |
| `ctx.req.header(name)`, `headers()`   | a header; all headers                              |
| `ctx.req.bodyJson()`, `bodyText()`    | the body (read once, shared)                       |
| `ctx.req.method()`, `path()`, `url()` | method, decoded path, `URL`                        |
| `ctx.req.pathTemplate()`              | the route's path, such as `/orgs/:org/members/:id` |
| `ctx.req.raw()`                       | the `Request`                                      |

## Prefixes

`prefix(path)` returns a value whose routes start with `path`. Parameters in a
prefix are typed in the routes below it, like their own.

```ts
import { createKori } from '@korix/kori';

const app = createKori();
const org = app.prefix('/orgs/:org');

org.get('/members/:id', (ctx) =>
  ctx.res.json({ org: ctx.req.param('org'), id: ctx.req.param('id') }),
);
```

A prefix is a value like any other: steps added after it apply only to its
routes. See [Values and Steps](./values-and-steps).

## Matching

- When two routes match, the one registered first wins.
- A trailing slash is ignored: `/users/42/` matches `/users/:id`.
- A path with malformed percent-encoding is answered
  `400 {"error":"Malformed percent-encoding in path"}`.

## Not found

A request that no route matches gets `404 {"error":"Not Found"}`. To answer it
yourself, register `notFound(handler)` on a value. The request then runs that
value's chain, so its steps (logging, CORS headers from an `onResponse`, ...)
apply to the 404 too.

```ts
import { createKori } from '@korix/kori';

const app = createKori().onResponse((ctx, response) =>
  ctx.res.withHeaders(response, { 'x-app': 'demo' }),
);

app.notFound((ctx) =>
  ctx.res.json(
    { error: `No route for ${ctx.req.method()} ${ctx.req.path()}` },
    404,
  ),
);
```

`notFound` can be registered once per app. Without it, the `errors[404]`
option of `createKori` can set the 404 body; it runs no chain (see
[Errors](./errors)). A request whose path matches a route but whose method
does not is a 404 as well.

## HEAD and OPTIONS

A `HEAD` request runs the `GET` route for its path and sends the response
without its body. `OPTIONS` is not answered automatically: it runs an
`app.options(path, handler)` route, or gets a 404. For CORS preflights, use
`@korix/cors` (see [HTTP](./http)).
