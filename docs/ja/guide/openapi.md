# OpenAPI

ルートを検証するスキーマは、そのままルートの説明にもなります。OpenAPIプラグインはアプリのすべてのルートから [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) ドキュメントを作り、Swagger UIプラグインはそれを閲覧するページを配信します。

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

- `GET /openapi.json` でドキュメントを返します。最初のリクエストで作られ、以後はキャッシュされます。
- `GET /docs` で、そのドキュメントのSwagger UIを返します。Swagger UIのファイルはパッケージに同梱されていて、プラグインが配信します。CDNは使いません。

OpenAPIとSwagger UIのプラグインはルートを登録するだけなので、文として適用できます。

## ドキュメントに入るもの

上の `GET /users/:id` について、ドキュメントには次の内容が入ります。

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

- **パラメータ** はパスと、`params`、`query` のスキーマから、**リクエストボディ** は `body` スキーマ（の入力の形）から作られます。
- **レスポンス** はルートの `responseSchema` **と、ステップが `withResponses` で宣言したステータス** から作られます。上の401は、ルートではなく `requireUser` が宣言したものです。一度書いたガードは、それを実行するすべてのルートのドキュメントに載ります。
- idを持つスキーマ（Zodの `.meta({ id })`）は `components.schemas` になり、`$ref` で参照されます。
- ステータスをひとつも宣言していないルートには `default: Undocumented` が付きます。`HEAD` は載りませんが、`app.options` のルートは載ります。

## meta.openapi

ルートの `meta.openapi` はそのオペレーションにコピーされます。使えるのは `summary`、`description`、`tags`、`operationId`、`deprecated`、`security` です。`meta: { openapi: false }` にすると、そのルートはドキュメントから外れます（Swagger UIのルートはこれを使っています）。

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/internal/metrics', {
  meta: { openapi: false },
  handler: (ctx) => ctx.res.text('ok'),
});
```

## オプション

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

`swaggerUi({ path, openApiPath, title })` のデフォルトは、`/docs`、`/openapi.json`、`API Docs` です。どちらのプラグインのパスも、適用した場所からの相対パスです。`app.prefix('/api').applyPlugin(swaggerUi())` は `/api/docs` を配信し、`/api/openapi.json` を読みに行きます。

## requireOneOfと組み合わせる {#with-require-one-of}

[`requireOneOf`](./http#require-one-of) はプラグインのルートもチェックするので、それらを `public` に挙げるまで `ready()` は失敗します。ドキュメント、Swagger UIのページ、そのアセットファイルひとつひとつを挙げます。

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

`path` を変えたときやプレフィックスの下に置いたときは、実際に配信されるパスを挙げます。足りないルートは `ready()` のエラーにすべて出ます。起動できるアプリなら、`(await app.ready()).routes()` で全ルートの一覧が得られます。

## ほかのスキーマライブラリ

`stdSchemaOpenApi` は [Standard JSON Schema](https://standardschema.dev/) でスキーマを変換します。Zod 4とArkTypeはこれに対応しています。変換できないスキーマは `{}` としてドキュメントに載り、ログに警告が出ます。ほかのライブラリには、`@korix/openapi-plugin` の `openApi` に独自のコンバーターを渡して使います。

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
