# Koriとは？

Kori（氷）は、TypeScriptのための薄いハンドラーフレームワークです。Web標準の上に作られていて、リクエストは `Request` として届き、ハンドラーは `Response` を返します。アプリは `fetch(request)` を呼べる環境ならどこでも動かせます。

Kori自体が持つ機能は多くありません。標準構成では、多くのAPIで必要になる2つを加えます。[Standard Schema](https://standardschema.dev/) 対応のライブラリ（Zod、Valibot、ArkTypeなど）によるリクエストとレスポンスのバリデーションと、同じスキーマから作るOpenAPIドキュメントです。これらは多くのWebフレームワークにもある機能なので、Koriならではの特徴というわけではありません。Koriのアプリはここから始める、という位置づけです。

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

## 設計上の選択

**型付きのコンテキストは、戻り値からだけ育ちます。** ステップは `ctx.withReq({ ... })` を返すことでリクエストコンテキストに値を足し、そのあとに登録したルートの型にそれが現れます。`next()` で進むミドルウェアはなく、コンテキストを書き換えて何かを足すこともありません。これがKoriのいちばんの設計目標です。ハンドラーの `ctx` の型は、その前で実際に動くステップから計算されます。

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

`/me` では `ctx.req.user` は `string` です。`/health` は、そのステップを実行しない `app` に登録しているので、`ctx.req.user` はありません。

**どのメソッドも新しい値を返します。** `app.onRequest(...)` は `app` を変更せず、ステップがひとつ増えた新しい値を返します。ルートは、登録された値のチェーンを、書かれた順にそのまま実行します。詳しくは [値とステップ](./values-and-steps) を参照してください。

**シンプルとは、概念が少ないことです。便利さを削ることではありません。** アプリは値、ステップ、ルート、プラグインで組み立てます。レスポンスのヘルパー、型付きのパスパラメータ、型付きのレスポンス、起動時のチェックはそろっています。そのかわり、同じことをする別のやり方はたいていありません。

## 小さなコア

`@korix/kori` はWeb標準のAPIだけを使い、Node.js固有のコードを含みません。ランタイムに依存するものや、すべてのアプリが必要とはしないものは、別のパッケージにしています。

| パッケージ                         | 役割                                                 |
| ---------------------------------- | ---------------------------------------------------- |
| `@korix/kori`                      | コア：値、ステップ、ルート、プラグイン               |
| `@korix/std-schema-adapter`        | バリデーションでStandard Schemaのスキーマを実行      |
| `@korix/std-schema-openapi-plugin` | Standard JSON SchemaからOpenAPIドキュメントを作る    |
| `@korix/openapi-plugin`            | 任意のコンバーターでOpenAPIドキュメントを作る        |
| `@korix/openapi-swagger-ui-plugin` | OpenAPIドキュメントのSwagger UI                      |
| `@korix/nodejs-server`             | Node.jsでアプリを配信、リクエスト単位のログ          |
| `@korix/logger`                    | 構造化ロガー（ログレベル、JSONまたは読みやすい形式） |
| `@korix/cors`                      | CORS                                                 |
| `@korix/eslint-plugin`             | 捨てられた値を報告するLintルール（ESLint/Oxlint）    |

コアのルーティングには [Hono](https://hono.dev/) のルーターを使っています。

## ランタイム

`await app.ready()` で `fetch(request)` 関数が手に入ります。Node.jsでは `@korix/nodejs-server` がグレースフルシャットダウンつきで配信します。Bun、Deno、Cloudflare Workersには、その `fetch` 関数をそのまま渡します。詳しくは [ランタイム](./runtimes) を参照してください。

## 目指していること：人にもAIにも扱いやすく

Koriは、人にもAIのコーディングツールにも読みやすく、変更しやすいことを目指しています。ひとつのことにはひとつのやり方、実際に動くコードに沿った型、そしてミスを早めに（コンパイル時か、ファイルと行つきで `ready()` が）知らせること。これは設計の目標であって、測定した結果ではありません。
