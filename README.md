# Kori

A thin handler framework for TypeScript, built on Web standards (`Request`, `Response`, `fetch`). Request and response
validation with [Standard Schema](https://standardschema.dev/) libraries and an OpenAPI document from the same schemas
are the default setup.

The design goal: typed context grows only from returned values. A step adds to the request context by returning
`ctx.withReq(...)`; there is no `next()` middleware, and every method returns a new value, so a route runs exactly the
chain it was registered on.

📖 [Documentation](https://bufferings.github.io/kori)

## Hello, Kori

```bash
npm install @korix/kori @korix/std-schema-adapter @korix/nodejs-server zod
```

```ts
import { createKori, withResponses } from '@korix/kori';
import { serve } from '@korix/nodejs-server';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const ErrorBody = z.object({ error: z.string() });

const requireUser = withResponses(
  (ctx) => {
    // demo only: verify a real token or session here
    const user = ctx.req.header('x-user');
    if (!user) {
      return ctx.res.reply(401, { error: 'Sign in first' });
    }
    return ctx.withReq({ user });
  },
  { '401': ErrorBody },
);

const app = createKori({ validator: stdSchemaValidator() });
const authed = app.onRequest(requireUser);

authed.post('/greetings', {
  requestSchema: { body: z.object({ name: z.string().min(1) }) },
  responseSchema: { '201': z.object({ message: z.string(), from: z.string() }) },
  handler: (ctx) => ctx.res.reply(201, { message: `Hello, ${ctx.req.validatedBody().name}!`, from: ctx.req.user }),
});

app.get('/health', (ctx) => ctx.res.text('ok'));

await serve(app, { port: 3000 });
```

```bash
$ curl -X POST localhost:3000/greetings -H 'x-user: mitz' \
    -H 'content-type: application/json' -d '{"name":"Kori"}'
{"message":"Hello, Kori!","from":"mitz"}

$ curl -X POST localhost:3000/greetings -H 'content-type: application/json' -d '{"name":"Kori"}'
{"error":"Sign in first"}
```

`ctx.req.user` and `ctx.req.validatedBody()` are typed from the step and the schema. `/health` is registered on `app`,
which does not run the step, so it has no `ctx.req.user`. The step declares its 401 with `withResponses`, so every
route that runs it has that status typed, checked and listed in the OpenAPI document.

On Bun, Deno or Cloudflare Workers, pass `(await app.ready()).fetch` to the runtime instead of using `serve`.

## OpenAPI

```bash
npm install @korix/std-schema-openapi-plugin @korix/openapi-swagger-ui-plugin
```

```ts
import { createKori } from '@korix/kori';
import { swaggerUi } from '@korix/openapi-swagger-ui-plugin';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';

const app = createKori({ validator: stdSchemaValidator() });
app.applyPlugin(stdSchemaOpenApi({ info: { title: 'My API', version: '1.0.0' } }));
app.applyPlugin(swaggerUi());
```

`/openapi.json` serves the document built from every route's schemas, and `/docs` serves Swagger UI.

![Swagger UI](readme-img/swagger-ui.png)

## Packages

| Package                                                                    | What it does                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------ |
| [`@korix/kori`](./packages/kori)                                           | The core: values, steps, routes, plugins               |
| [`@korix/std-schema-adapter`](./packages/std-schema-adapter)               | Runs Standard Schema schemas (Zod, Valibot, ArkType)   |
| [`@korix/std-schema-openapi-plugin`](./packages/std-schema-openapi-plugin) | OpenAPI document from Standard JSON Schema             |
| [`@korix/openapi-plugin`](./packages/openapi-plugin)                       | OpenAPI document with a converter of your choice       |
| [`@korix/openapi-swagger-ui-plugin`](./packages/openapi-swagger-ui-plugin) | Swagger UI                                             |
| [`@korix/nodejs-server`](./packages/nodejs-server)                         | Node.js server with graceful shutdown; request logging |
| [`@korix/logger`](./packages/logger)                                       | Structured logger                                      |
| [`@korix/cors`](./packages/cors)                                           | CORS                                                   |
| [`@korix/eslint-plugin`](./packages/eslint-plugin)                         | Lint rule for dropped values (ESLint and Oxlint)       |

Examples: [`packages/example`](./packages/example).

## License

MIT
