# OpenAPI

The schemas that validate a route also describe it. The OpenAPI plugin builds an
[OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) document from every route of
the app, and the Swagger UI plugin serves a page to browse it.

```bash
npm install @korix/std-schema-openapi-plugin @korix/openapi-swagger-ui-plugin
```

```ts
import { createKori, withResponses } from '@korix/kori';
import { swaggerUi } from '@korix/openapi-swagger-ui-plugin';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';
import { z } from 'zod';

const ErrorBody = z.object({ error: z.string() }).meta({ id: 'Error' });
const User = z
  .object({ id: z.string(), name: z.string() })
  .meta({ id: 'User' });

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

const app = createKori({ validator: stdSchemaValidator() });
app.applyPlugin(
  stdSchemaOpenApi({ info: { title: 'Users API', version: '1.0.0' } }),
);
app.applyPlugin(swaggerUi({ title: 'Users API' }));

app.onRequest(requireUser).get('/users/:id', {
  meta: {
    openapi: { summary: 'Get a user', tags: ['users'], operationId: 'getUser' },
  },
  requestSchema: { params: z.object({ id: z.string() }) },
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) =>
    ctx.res.reply(200, { id: ctx.req.validatedParams().id, name: 'Mitz' }),
});
```

- `GET /openapi.json` answers the document. It is built at the first request
  and cached.
- `GET /docs` answers Swagger UI for it. The Swagger UI files are bundled in the
  package and served by the plugin; no CDN is used.

The OpenAPI and Swagger UI plugins only register routes, so they can be applied
as statements.

## What goes into the document

For `GET /users/:id` above, the document has:

```json
{
  "/users/{id}": {
    "get": {
      "summary": "Get a user",
      "tags": ["users"],
      "operationId": "getUser",
      "parameters": [
        {
          "name": "id",
          "in": "path",
          "required": true,
          "schema": { "type": "string" }
        }
      ],
      "responses": {
        "200": {
          "description": "OK",
          "content": {
            "application/json": {
              "schema": { "$ref": "#/components/schemas/User" }
            }
          }
        },
        "401": {
          "description": "Unauthorized",
          "content": {
            "application/json": {
              "schema": { "$ref": "#/components/schemas/Error" }
            }
          }
        },
        "404": {
          "description": "Not Found",
          "content": {
            "application/json": {
              "schema": { "$ref": "#/components/schemas/Error" }
            }
          }
        }
      }
    }
  }
}
```

- **Parameters** come from the path and from the `params` and `query` schemas;
  the **request body** from the `body` schema (its input form).
- **Responses** come from the route's `responseSchema` **and from the statuses
  its steps declare** with `withResponses`: the 401 above is declared by
  `requireUser`, not by the route. A guard written once is documented on every
  route that runs it.
- Schemas with an id (Zod's `.meta({ id })`) become `components.schemas` and
  are referenced with `$ref`.
- A route with no declared status gets `default: Undocumented`. `HEAD` is not
  listed; an `app.options` route is.

## meta.openapi

`meta.openapi` on a route is copied onto its operation: `summary`,
`description`, `tags`, `operationId`, `deprecated` and `security`.
`meta: { openapi: false }` leaves a route out of the document (the Swagger UI
routes use it):

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/internal/metrics', {
  meta: { openapi: false },
  handler: (ctx) => ctx.res.text('ok'),
});
```

## Options

```ts
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';

const openApi = stdSchemaOpenApi({
  info: { title: 'Users API', version: '1.0.0' },
  servers: [{ url: 'https://api.example.com' }],
  path: '/openapi.json', // where the document is served
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
  },
  exclude: (route) => route.path.startsWith('/internal'),
});
```

`swaggerUi({ path, openApiPath, title })` defaults to `/docs`,
`/openapi.json` and `API Docs`. Both plugins' paths are relative to where they
are applied: `app.prefix('/api').applyPlugin(swaggerUi())` serves `/api/docs`
for `/api/openapi.json`.

## With requireOneOf {#with-require-one-of}

[`requireOneOf`](./http#require-one-of) checks the plugins' routes too, so
`ready()` fails until they are listed in `public`: the document, the Swagger UI
page and each of its asset files.

```ts
import { createKori, type Ctx, requireOneOf } from '@korix/kori';
import { swaggerUi } from '@korix/openapi-swagger-ui-plugin';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';

function requireUser(ctx: Ctx<object, object>) {
  // demo only: verify a real token or session here
  if (!ctx.req.header('authorization')) {
    return ctx.res.unauthorized();
  }
}

const docsRoutes = [
  'GET /openapi.json',
  'GET /docs',
  'GET /docs/swagger-ui.css',
  'GET /docs/swagger-ui-bundle.js',
  'GET /docs/swagger-ui-standalone-preset.js',
];

const app = createKori().onStart(
  requireOneOf([requireUser], { public: docsRoutes }),
);
app.applyPlugin(
  stdSchemaOpenApi({ info: { title: 'Users API', version: '1.0.0' } }),
);
app.applyPlugin(swaggerUi());

app.onRequest(requireUser).get('/me', (ctx) => ctx.res.text('ok'));
```

With another `path` or a prefix, list the paths as served. `ready()`'s error
names each route that is missing, and `(await app.ready()).routes()` lists every
route of an app that starts.

## Other schema libraries

`stdSchemaOpenApi` converts schemas with
[Standard JSON Schema](https://standardschema.dev/), which Zod 4 and ArkType
provide. A schema it cannot convert is documented as `{}`, with a warning in the
log. For another library, use `openApi` from `@korix/openapi-plugin` with your
own converter:

```ts
import { type StandardSchema } from '@korix/kori';
import { openApi } from '@korix/openapi-plugin';

declare function toJsonSchema(
  schema: StandardSchema,
  io: 'input' | 'output',
): object | undefined;

const plugin = openApi({
  info: { title: 'Users API', version: '1.0.0' },
  converter: {
    // io: 'input' for parameters and request bodies, 'output' for responses
    toJsonSchema: (schema, io) => toJsonSchema(schema, io),
  },
});
```
