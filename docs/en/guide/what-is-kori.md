# What is Kori?

Kori (氷, "ice" in Japanese) is a thin handler framework for TypeScript, built on
Web standards: a request comes in as a `Request`, your handler returns a
`Response`, and the app is served by anything that can call
`fetch(request)`.

Kori has few features of its own. The default setup adds two things that most
APIs need: request and response validation with a
[Standard Schema](https://standardschema.dev/) library (Zod, Valibot, ArkType,
...) and an OpenAPI document built from the same schemas. Most web frameworks
offer these too, so they are not what sets Kori apart; they are simply where a
Kori app starts.

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const app = createKori({ validator: stdSchemaValidator() });

app.post('/users', {
  requestSchema: { body: z.object({ name: z.string().min(1) }) },
  responseSchema: { '201': z.object({ id: z.string(), name: z.string() }) },
  handler: (ctx) => {
    const { name } = ctx.req.validatedBody();
    return ctx.res.reply(201, { id: 'u1', name });
  },
});
```

## Design choices

**Typed context grows only from returned values.** A step adds to the request
context by returning `ctx.withReq({ ... })`, and the routes registered after it
see that addition in their types. There is no `next()` middleware and nothing
is added to the context by mutation. This is the main design goal of Kori: the
type of `ctx` in a handler is computed from the steps that really run before it.

```ts
import { createKori } from '@korix/kori';

const app = createKori();

const authed = app.onRequest((ctx) => {
  // demo only: verify a real token or session here
  const user = ctx.req.header('x-user');
  if (!user) {
    return ctx.res.unauthorized();
  }
  return ctx.withReq({ user });
});

authed.get('/me', (ctx) => ctx.res.json({ user: ctx.req.user }));
app.get('/health', (ctx) => ctx.res.text('ok'));
```

`ctx.req.user` is a `string` in `/me`. In `/health` it does not exist, because
`/health` is registered on `app`, which does not run that step.

**Every method returns a new value.** `app.onRequest(...)` does not change
`app`; it returns a new value with one more step. A route runs exactly the chain
of the value it was registered on, in the order the steps were written. See
[Values and Steps](./values-and-steps).

**Simple means few concepts, not fewer conveniences.** An app is built from
values, steps, routes and plugins. Response helpers, typed path parameters,
typed responses and start-time checks are there; another way to do the same
thing usually is not.

## A small core

`@korix/kori` uses only Web standard APIs and has no Node.js-specific code.
Everything that depends on a runtime or that not every app needs is a separate
package:

| Package                            | What it does                                           |
| ---------------------------------- | ------------------------------------------------------ |
| `@korix/kori`                      | The core: values, steps, routes, plugins               |
| `@korix/std-schema-adapter`        | Runs Standard Schema schemas for validation            |
| `@korix/std-schema-openapi-plugin` | OpenAPI document from Standard JSON Schema             |
| `@korix/openapi-plugin`            | OpenAPI document with a converter of your choice       |
| `@korix/openapi-swagger-ui-plugin` | Swagger UI for the OpenAPI document                    |
| `@korix/nodejs-server`             | Serves the app on Node.js; request-scoped logging      |
| `@korix/logger`                    | Structured logger (levels, JSON or pretty output)      |
| `@korix/cors`                      | CORS                                                   |
| `@korix/eslint-plugin`             | Lint rule that reports a dropped value (ESLint/Oxlint) |

The core routes requests with [Hono](https://hono.dev/)'s router.

## Runtimes

`await app.ready()` gives a `fetch(request)` function. On Node.js,
`@korix/nodejs-server` serves it with graceful shutdown. Bun, Deno and
Cloudflare Workers take that `fetch` function directly. See
[Runtimes](./runtimes).

## An aim: easy to work with, for people and AI

Kori aims to be easy for people and for AI coding tools to read and change: one
way to do each thing, types that follow the code that runs, and mistakes
reported early (at compile time, or by `ready()` with the file and line). This
is an aim of the design, not a measured result.
