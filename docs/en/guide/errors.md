# Errors

## Default answers

Without any error handling of your own, Kori answers:

| What happened                          | Status | Body                                                         |
| -------------------------------------- | ------ | ------------------------------------------------------------ |
| `throw new HttpError(status, message)` | status | `{ "error": message, ...details }`                           |
| request validation failed              | 400    | `{ "error": "Invalid body", "in": "body", "issues": [...] }` |
| no route matched                       | 404    | `{ "error": "Not Found" }`                                   |
| any other error                        | 500    | `{ "error": "Internal Server Error" }` (the error is logged) |

The message of an unexpected error is never sent to the client; it goes to the
log.

## HttpError

Throw an `HttpError` anywhere in a request (a step, a handler, a function they
call) to answer with its status. The optional third argument adds fields to the
body.

```ts
import { createKori, HttpError } from '@korix/kori';

const app = createKori();

app.post('/users/:id/follow', (ctx) => {
  if (ctx.req.param('id') === 'me') {
    throw new HttpError(409, 'Cannot follow yourself', { id: 'me' });
  }
  return ctx.res.empty();
});
```

```text
409 {"error":"Cannot follow yourself","id":"me"}
```

## onError

`onError(fn)` handles errors thrown by what is written **after** it in the
chain: the steps after it and the handler. Return a `Response` to answer, or
nothing to pass the error to the next `onError` out (the one written before),
and finally to the default answer. Each `onError` covers only the routes of the
value it returns, like any step.

```ts
import { createKori, HttpError } from '@korix/kori';

class NotFoundError extends Error {}

const app = createKori().onError((ctx, error) => {
  if (error instanceof NotFoundError) {
    return ctx.res.notFound(error.message);
  }
  // anything else: not handled here
});

app.get('/books/:id', (ctx) => {
  if (ctx.req.param('id') !== '1') {
    throw new NotFoundError(`No book ${ctx.req.param('id')}`);
  }
  return ctx.res.json({ id: '1', title: 'Kori' });
});

app.get('/teapot', () => {
  throw new HttpError(418, "I'm a teapot");
});
```

`GET /books/2` answers `404 {"error":"No book 2"}`. `GET /teapot` is not handled
by the `onError`, so it gets the default `418 {"error":"I'm a teapot"}`.

## The errors option

To change the bodies Kori itself makes, set `errors` in `createKori`. Each
function gets the request and returns the `Response`:

- `400(error, request)`: request validation failed, or the path has malformed
  percent-encoding. `error` is a `KoriValidationError` with `message`, `in` and
  `issues`.
- `404(request)`: no route matched and no value registered `notFound(handler)`.
- `500(error, request)`: an error no `onError` answered and that is not an
  `HttpError`. The error is logged before this is called.

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';

const app = createKori({
  validator: stdSchemaValidator(),
  errors: {
    400: (error) =>
      Response.json(
        { code: 'INVALID_REQUEST', where: error.in, details: error.issues },
        { status: 400 },
      ),
    404: (request) =>
      Response.json(
        { code: 'NOT_FOUND', path: new URL(request.url).pathname },
        { status: 404 },
      ),
    500: () => Response.json({ code: 'INTERNAL' }, { status: 500 }),
  },
});
```

These run only when no `onError` answered first. If one of them throws, the
default 500 is sent and the failure is logged.

## Declared statuses {#declared-statuses}

A step that rejects requests usually answers with its own status, such as 401.
Wrap it with `withResponses(step, responses)` to declare those statuses. Every
route that runs the step then:

- has them typed in `ctx.res.reply` and `ctx.can.fail`,
- has their bodies checked like its own `responseSchema`,
- lists them in its OpenAPI document (see [OpenAPI](./openapi)).

`ctx.can.fail(status, body)` ends the request with a declared status. It
throws, so it also works deep in a helper function that cannot return a
`Response`. A helper typed `KoriCan<404>` accepts the `ctx.can` of any route
that declares 404.

```ts
import { createKori, type KoriCan, withResponses } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const ErrorBody = z.object({ error: z.string() });
const User = z.object({ id: z.string(), name: z.string() });

const users = new Map([['u1', { id: 'u1', name: 'Mitz' }]]);

const requireUser = withResponses(
  (ctx) => {
    // demo only: verify a real token or session here
    const userId = ctx.req.header('x-user-id');
    if (!userId) {
      return ctx.res.reply(401, { error: 'Sign in first' });
    }
    return ctx.withReq({ userId });
  },
  { '401': ErrorBody },
);

function findUser(can: KoriCan<404>, id: string) {
  const user = users.get(id);
  if (!user) {
    can.fail(404, { error: 'No such user' });
  }
  return user;
}

const app = createKori({ validator: stdSchemaValidator() });
const authed = app.onRequest(requireUser);

authed.get('/users/:id', {
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) => ctx.res.reply(200, findUser(ctx.can, ctx.req.param('id'))),
});
```

```text
GET /users/u1                     -> 401 {"error":"Sign in first"}
GET /users/u1  (x-user-id: u1)    -> 200 {"id":"u1","name":"Mitz"}
GET /users/u2  (x-user-id: u1)    -> 404 {"error":"No such user"}
```

The route declares 200 and 404; the step adds 401, so `ctx.res.reply(401, ...)`
compiles in the step and in every route after it. A status declared by neither
does not compile in `ctx.res.reply` or `ctx.can.fail`. Bodies are checked at
runtime against the declared schemas, whichever way the response was made.

`withResponses` returns a new function with the same name; the function it
wraps stays as it was and declares nothing.
