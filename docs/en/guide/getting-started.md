# Getting Started

This page builds a small API with one validated route, runs it on Node.js, and
then splits the routes into their own files.

## Install

Kori needs Node.js 22.12 or later (or Bun, Deno or Cloudflare Workers; see
[Runtimes](./runtimes)).

```bash
npm install @korix/kori @korix/std-schema-adapter @korix/nodejs-server zod
npm install -D typescript tsx
```

Kori is written in TypeScript and works best with `strict: true`.

## A first app

::: code-group

```ts [src/index.ts]
import { createKori } from '@korix/kori';
import { serve } from '@korix/nodejs-server';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const app = createKori({ validator: stdSchemaValidator() });

app.get('/hello', (ctx) => ctx.res.json({ message: 'Hello, Kori!' }));

const CreateUser = z.object({
  name: z.string().min(1),
  age: z.number().int().min(0),
});
const User = z.object({ id: z.string(), name: z.string(), age: z.number() });

app.post('/users', {
  requestSchema: { body: CreateUser },
  responseSchema: { '201': User },
  handler: (ctx) => {
    const { name, age } = ctx.req.validatedBody();
    return ctx.res.reply(201, { id: crypto.randomUUID(), name, age });
  },
});

await serve(app, { port: 3000 });
```

:::

- `createKori({ validator })` creates the app. The validator runs the schemas;
  `stdSchemaValidator()` runs any Standard Schema library (Zod here).
- `app.get(path, handler)` is the short form of a route. A handler takes `ctx`
  and returns a `Response`; `ctx.res` has helpers to build one.
- `app.post(path, { requestSchema, responseSchema, handler })` is the form with
  schemas. `ctx.req.validatedBody()` is typed from `CreateUser`, and
  `ctx.res.reply(201, body)` only accepts a status and body that
  `responseSchema` declares.
- `serve(app, { port })` from `@korix/nodejs-server` starts the app (it calls
  `app.ready()`) and listens.

Run it:

```bash
npx tsx src/index.ts
```

```bash
$ curl localhost:3000/hello
{"message":"Hello, Kori!"}

$ curl -X POST localhost:3000/users \
    -H 'content-type: application/json' -d '{"name":"Mitz","age":45}'
{"id":"bb1e197d-86d8-4785-9315-becfd5bc1ec7","name":"Mitz","age":45}
```

A body that does not match the schema is answered with 400 before the handler
runs:

```bash
$ curl -X POST localhost:3000/users \
    -H 'content-type: application/json' -d '{"name":"","age":"x"}'
{"error":"Invalid body","in":"body","issues":[{"message":"Too small: expected string to have >=1 characters","path":["name"]},{"message":"Invalid input: expected number, received string","path":["age"]}]}
```

A request whose content type is not JSON gets
`415 {"error":"Unsupported Media Type"}`. Malformed JSON sent with a JSON
content type is a `400 Invalid body` (the issue is "Body is not valid JSON").
See [Validation](./validation) for the details.

## Splitting routes into files

When an app grows, put its routes in modules. The recommended form: a module
exports a function that registers routes on a value, and types its parameter
with `typeof` of the value it is attached to. The routes then see exactly the
context of that value.

::: code-group

```ts [app.ts]
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';

export const app = createKori({ validator: stdSchemaValidator() });

// Every route under /api gets a request id.
export const api = app
  .prefix('/api')
  .onRequest((ctx) => ctx.withReq({ requestId: crypto.randomUUID() }));
```

```ts [users.ts]
import { z } from 'zod';

import { type api } from './app.js';

const User = z.object({ id: z.string(), name: z.string() });

export function userRoutes(r: typeof api) {
  r.get('/users/:id', {
    responseSchema: { '200': User },
    handler: (ctx) => {
      ctx.log().info('get user', { requestId: ctx.req.requestId });
      return ctx.res.reply(200, { id: ctx.req.param('id'), name: 'Mitz' });
    },
  });
}
```

```ts [main.ts]
import { serve } from '@korix/nodejs-server';

import { api, app } from './app.js';
import { userRoutes } from './users.js';

userRoutes(api);

await serve(app, { port: 3000 });
```

:::

In `users.ts`, `ctx.req.requestId` is typed and `ctx.req.param('id')` knows the
path. If `userRoutes` were called with `app` instead of `api`, the call would
not compile, because `app` does not run the step that adds `requestId`.

`app.ts` holds the values and `main.ts` wires them up, so no module imports a
module that imports it back.

## Short forms

For a few routes, the inline forms are enough and stay fully typed:

```ts
import { createKori } from '@korix/kori';

const app = createKori();

// A route on the app value.
app.get('/', (ctx) => ctx.res.text('Hello'));

// A step and its routes in one chain.
app
  .onRequest((ctx) => ctx.withReq({ startedAt: Date.now() }))
  .get('/time', (ctx) => ctx.res.json({ startedAt: ctx.req.startedAt }))
  .get('/ping', (ctx) => ctx.res.text('pong'));
```

Route methods return the value they were called on, so routes can be chained.

## Next steps

- [Values and Steps](./values-and-steps): how values, steps and typed context
  fit together
- [Routing](./routing), [Validation](./validation), [Errors](./errors)
- [OpenAPI](./openapi): a document and Swagger UI from the same schemas
