# バリデーション

Koriのコアは、リクエストとレスポンスのスキーマに型を付けるだけで、スキーマを実行するのは **バリデーター** です。`@korix/std-schema-adapter` を使えば、[Standard Schema](https://standardschema.dev/) 対応のライブラリ（Zod、Valibot、ArkTypeなど）ならどれでも使えます。

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';

const app = createKori({ validator: stdSchemaValidator() });
```

スキーマがあるのにバリデーターがないアプリは、`ready()` で失敗します。

```text
KoriError: Kori: POST /users needs createKori({ validator: stdSchemaValidator() })
```

## リクエストスキーマ

ルート定義の `requestSchema` には `params`、`query`、`body` を書けます。これらはルートのステップがすべて実行されたあと、ハンドラーの前に検証されます。ハンドラーは検証結果を、それぞれのスキーマの出力の型で受け取ります。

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

- **params** には、パスパラメータが文字列で渡されます。
- **query** には、クエリ文字列がオブジェクトとして渡されます。一度だけ指定されたキーは `string`、複数回指定されたキーは `string[]` です。
- **body** には、パースしたJSONボディが渡されます。リクエストのContent-TypeはJSON（`application/json` か `+json` のタイプ）である必要があり、そうでなければ `415 {"error":"Unsupported Media Type"}` を返します。JSONとして正しくないボディはバリデーションエラーになります。

`validatedBody()` などは、そのスキーマを宣言したルートにだけあります。ほかの場所で呼ぶとコンパイルが通りません。

### バリデーションに失敗したとき

リクエストのバリデーションに失敗すると、ハンドラーを実行せずに400を返します。どこで失敗したか（`body`、`query`、`params`）と、バリデーターが報告したissueが入ります。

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

JSONが壊れている場合のissueは `{ "message": "Body is not valid JSON" }` です。このボディを変えるには、`errors[400]` オプションか `onError` を使います（[エラー](./errors) を参照）。

### バリデーション後の生のボディ

ボディの読み込みは一度だけです。`ctx.req.bodyJson()`、`ctx.req.bodyText()`、ボディのバリデーションはその読み込みを共有します。読み込んだあとの `ctx.req.raw()` は、同じバイト列から作り直した新しい `Request` を返すので、もう一度読めます（たとえば、Webhookの署名を元のバイト列のまま検証するとき）。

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

## レスポンススキーマ

`responseSchema` は、ステータスとそのボディのスキーマの対応です。これが `ctx.res.reply(status, body)` の型になり、宣言したステータスと、そのスキーマの入力に合うボディでなければコンパイルが通りません。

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

実行時にもレスポンスをチェックします。やり方は `createKori` の `responseValidation` オプションで決めます。

| モード                   | 宣言にないステータス／ボディが合わないとき        | 送られるボディ             |
| ------------------------ | ------------------------------------------------- | -------------------------- |
| `'strict'`（デフォルト） | errorレベルでログに出し、エラーとして返す（下記） | スキーマの出力             |
| `'log'`                  | errorレベルでログに出し、レスポンスはそのまま送る | ハンドラーのボディそのまま |
| `'off'`                  | チェックしない（スキーマは `reply` の型付けだけ） | ハンドラーのボディそのまま |

`'strict'` では、合わないレスポンスはまず必ずerrorレベルでログに出します（ルートのメソッドとパス、ステータス、issueを含みます）。そのあと `KoriError` として投げられ、スコープ内の `onError` があればそれが返せます。なければ `errors[500]` かデフォルトの500になります。つまり、何でも受ける `onError` はレスポンスを変えられても、失敗をログから隠すことはできません。

`'strict'` では、送られるボディはスキーマの出力なので、スキーマが知らないキーは送られません（Zodのデフォルトの `z.object` は未知のキーを取り除きます）。内部用のフィールドがうっかり外に出るのを防げます。

ボディをチェックするのは、レスポンスがJSONのときです。ボディのないレスポンスは `undefined` としてチェックします。ただし204、205、304とHEADは除きます。投げられた `HttpError` はチェックしません（[エラー](./errors) を参照）。

### どのレスポンスをチェックするか

- `responseSchema` **がある** ルート：ハンドラーとステップからのレスポンスは、すべて宣言済みのステータスでなければなりません。ステップが `withResponses` で宣言したステータスも、宣言済みとして数えます（[エラー](./errors#declared-statuses) を参照）。
- `responseSchema` **がない** ルート：ステップが宣言したステータスのボディだけをチェックし、ほかのステータスはそのまま通します。
- `onError`、`onResponse`、`notFound`、`errors` オプションからのレスポンスはチェックしません。
