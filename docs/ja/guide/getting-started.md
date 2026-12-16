# はじめる

このページでは、バリデーションつきのルートをひとつ持つ小さなAPIを作ってNode.jsで動かし、そのあとルートを別ファイルに分けます。

## インストール

KoriにはNode.js 22.12以降が必要です（Bun、Deno、Cloudflare Workersでも動きます。[ランタイム](./runtimes) を参照）。

```bash
npm install @korix/kori @korix/std-schema-adapter @korix/nodejs-server zod
npm install -D typescript tsx
```

KoriはTypeScriptで書かれていて、`strict: true` で使うのがおすすめです。

## 最初のアプリ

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

- `createKori({ validator })` でアプリを作ります。スキーマを実行するのはバリデーターで、`stdSchemaValidator()` はStandard Schema対応のライブラリ（ここではZod）ならどれでも実行できます。
- `app.get(path, handler)` はルートの短い書き方です。ハンドラーは `ctx` を受け取って `Response` を返します。`ctx.res` にはレスポンスを作るヘルパーがあります。
- `app.post(path, { requestSchema, responseSchema, handler })` はスキーマつきの書き方です。`ctx.req.validatedBody()` の型は `CreateUser` から決まり、`ctx.res.reply(201, body)` には `responseSchema` で宣言したステータスとボディしか渡せません。
- `@korix/nodejs-server` の `serve(app, { port })` は、アプリを起動して（`app.ready()` を呼びます）リッスンを始めます。

実行してみましょう。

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

スキーマに合わないボディには、ハンドラーが動く前に400を返します。

```bash
$ curl -X POST localhost:3000/users \
    -H 'content-type: application/json' -d '{"name":"","age":"x"}'
{"error":"Invalid body","in":"body","issues":[{"message":"Too small: expected string to have >=1 characters","path":["name"]},{"message":"Invalid input: expected number, received string","path":["age"]}]}
```

Content-TypeがJSONでないリクエストには `415 {"error":"Unsupported Media Type"}` を返します。Content-TypeがJSONでもJSONとして壊れているボディは `400 Invalid body`（issueは「Body is not valid JSON」）になります。詳しくは [バリデーション](./validation) を参照してください。

## ルートをファイルに分ける

アプリが大きくなってきたら、ルートをモジュールに分けます。おすすめの形は、ルートを値に登録する関数をモジュールからエクスポートし、その引数の型を、ルートを付ける値の `typeof` にすることです。こうすると、ルートからはその値のコンテキストがそのまま見えます。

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

`users.ts` の中では `ctx.req.requestId` に型が付き、`ctx.req.param('id')` もパスを知っています。`userRoutes` に `api` ではなく `app` を渡すと、`app` は `requestId` を足すステップを実行しないので、コンパイルが通りません。

値は `app.ts` に置き、`main.ts` で組み合わせているので、互いにインポートし合うモジュールはありません。

## 短い書き方

ルートが少ないうちは、インラインの書き方で十分です。型もすべて付きます。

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

ルートのメソッドは呼ばれた値そのものを返すので、ルートはチェーンでつなげられます。

## 次のステップ

- [値とステップ](./values-and-steps)：値、ステップ、型付きコンテキストの関係
- [ルーティング](./routing)、[バリデーション](./validation)、[エラー](./errors)
- [OpenAPI](./openapi)：同じスキーマからドキュメントとSwagger UIを作る
