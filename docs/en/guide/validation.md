# Validation

Kori core types request and response schemas; a **validator** runs them. With
`@korix/std-schema-adapter`, any [Standard Schema](https://standardschema.dev/)
library works: Zod, Valibot, ArkType and others.

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';

const app = createKori({ validator: stdSchemaValidator() });
```

An app with a schema and no validator fails at `ready()`:

```text
KoriError: Kori: POST /users needs createKori({ validator: stdSchemaValidator() })
```

## Request schemas

A route definition takes `requestSchema` with `params`, `query` and `body`.
They are validated after the route's steps and before its handler, and the
handler reads the results, typed as each schema's output:

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const app = createKori({ validator: stdSchemaValidator() });

app.post('/projects/:id/tasks', {
  requestSchema: {
    params: z.object({ id: z.coerce.number().int() }),
    query: z.object({ notify: z.enum(['yes', 'no']).default('no') }),
    body: z.object({
      title: z.string().min(1),
      tags: z.array(z.string()).default([]),
    }),
  },
  handler: (ctx) => {
    const { id } = ctx.req.validatedParams(); // number
    const { notify } = ctx.req.validatedQuery(); // 'yes' | 'no'
    const { title, tags } = ctx.req.validatedBody(); // string, string[]
    return ctx.res.json({ projectId: id, title, tags, notify }, 201);
  },
});
```

- **params** gets the path parameters as strings.
- **query** gets an object of the query string: a key given once is a
  `string`, a key given several times a `string[]`.
- **body** gets the parsed JSON body. The request needs a JSON content type
  (`application/json` or any `+json` type), or it is answered
  `415 {"error":"Unsupported Media Type"}`. A body that is not valid JSON is a
  validation error.

`validatedBody()` and friends exist only on routes that declare that schema;
calling one elsewhere does not compile.

### When validation fails

A failed request validation answers 400 before the handler runs, with the part
that failed (`body`, `query` or `params`) and the validator's issues:

```json
{
  "error": "Invalid body",
  "in": "body",
  "issues": [
    {
      "message": "Too small: expected string to have >=1 characters",
      "path": ["title"]
    }
  ]
}
```

For malformed JSON the issue is `{ "message": "Body is not valid JSON" }`. To
change this body, use the `errors[400]` option or an `onError` (see
[Errors](./errors)).

### The raw body after validation

The body is read once. `ctx.req.bodyJson()`, `ctx.req.bodyText()` and body
validation share that read, and after it `ctx.req.raw()` returns a new
`Request` rebuilt from the same bytes, so it can still be read (for example to
check a webhook signature over the exact bytes):

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

declare function verifySignature(
  body: string,
  signature: string | undefined,
): boolean;

const app = createKori({ validator: stdSchemaValidator() });

app.post('/webhook', {
  requestSchema: { body: z.object({ event: z.string() }) },
  handler: async (ctx) => {
    const bytes = await ctx.req.raw().text();
    if (!verifySignature(bytes, ctx.req.header('x-signature'))) {
      return ctx.res.unauthorized();
    }
    return ctx.res.json({ received: ctx.req.validatedBody().event });
  },
});
```

## Response schemas

`responseSchema` maps a status to the schema of its body. It types
`ctx.res.reply(status, body)`: only a declared status, with a body of that
status's schema input, compiles.

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const User = z.object({ id: z.string(), name: z.string() });
const ErrorBody = z.object({ error: z.string() });

const users = new Map([['u1', { id: 'u1', name: 'Mitz' }]]);

const app = createKori({ validator: stdSchemaValidator() });

app.get('/users/:id', {
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) => {
    const user = users.get(ctx.req.param('id'));
    if (!user) {
      return ctx.res.reply(404, { error: 'User not found' });
    }
    return ctx.res.reply(200, user);
  },
});
```

At runtime, the response is checked too. The `responseValidation` option of
`createKori` sets how:

| Mode                 | Status not declared / body does not match                | Body sent                     |
| -------------------- | -------------------------------------------------------- | ----------------------------- |
| `'strict'` (default) | logged at error level, then answered as an error (below) | the schema's output           |
| `'log'`              | logged at error level; the response is sent as is        | the handler's body, unchanged |
| `'off'`              | not checked (schemas only type `reply`)                  | the handler's body, unchanged |

In `'strict'`, a mismatch is always logged at error level first (with the
route's method and path, the status and the issues). It is then thrown as a
`KoriError`: an `onError` in scope may answer it, otherwise `errors[500]` or the
default 500 does. So a catch-all `onError` can change the response, but it
cannot hide the failure from the log.

In `'strict'`, the body sent is the schema's output, so keys the schema does
not know are not sent (with Zod's default `z.object`, which strips them). This
keeps internal fields from leaking by mistake.

A body is checked when the response is JSON; a response with no body is checked
as `undefined`, except for 204, 205, 304 and HEAD. A thrown `HttpError` is
never checked (see [Errors](./errors)).

### Which responses are checked

- A route **with** `responseSchema`: every response from its handler and its
  steps must have a declared status. Statuses declared by its steps with
  `withResponses` count as declared (see [Errors](./errors#declared-statuses)).
- A route **without** `responseSchema`: only bodies of statuses its steps
  declare are checked; other statuses pass.
- Responses from `onError`, `onResponse`, `notFound` and the `errors` option are
  not checked.
