# レスポンスバリデーション

レスポンスバリデーションは、APIが定義されたスキーマに一致するデータを返すことを保証します。これにより、API利用者への型安全性を提供し、開発の早期段階でバグを発見できます。Standard Schemaを使用することで、KoriはZod、Valibot、ArkTypeなど複数のバリデーションライブラリをサポートします。

このガイドではZodを例として使用しますが、Standard Schemaに準拠する他のライブラリでも同様のパターンが使えます。

## 対応ライブラリ

| ライブラリ                     | バージョン |
| ------------------------------ | ---------- |
| [Zod](https://zod.dev)         | 4.0+       |
| [Valibot](https://valibot.dev) | 1.0+       |
| [ArkType](https://arktype.io)  | 2.0+       |

対応ライブラリの完全なリストは[Standard Schema](https://standardschema.dev/)を参照してください。

## セットアップ

Standard Schema統合パッケージをインストール：

```bash
npm install @korix/std-schema-adapter @standard-schema/spec zod
```

レスポンスバリデーション付きのKoriアプリケーションをセットアップ：

```typescript
import { createKori } from '@korix/kori';
import {
  stdResponseSchema,
  enableStdResponseValidation,
} from '@korix/std-schema-adapter';
import { z } from 'zod';

const app = createKori({
  ...enableStdResponseValidation(),
});
```

## 基本例

異なるステータスコードに対するレスポンススキーマを定義：

```typescript
const UserSchema = z.object({
  id: z.number(),
  name: z.string(),
  age: z.number().int().min(0),
  createdAt: z.string(),
});

const ErrorSchema = z.object({
  error: z.object({
    type: z.string(),
    message: z.string(),
  }),
});

app.get('/users/:id', {
  responseSchema: stdResponseSchema({
    '200': UserSchema,
    '404': ErrorSchema,
    '500': ErrorSchema,
  }),
  handler: (ctx) => {
    const id = ctx.req.param('id');
    const userId = Number(id);

    if (userId === 999) {
      // この404レスポンスはErrorSchemaに対してバリデーションされる
      return ctx.res.notFound({ message: 'User not found' });
    }

    // この200レスポンスはUserSchemaに対してバリデーションされる
    return ctx.res.status(200).json({
      id: userId,
      name: 'John Doe',
      age: 30,
      createdAt: new Date().toISOString(),
    });
  },
});
```

> 注意：レスポンスバリデーションは、ランタイムでデータのみをチェックします。`ctx.res.json()`とスキーマの不一致はTypeScriptでは検出されません。これらはハンドラー完了後に検出されます。

JSONボディのバリデーションが成功すると、Koriはハンドラーが`ctx.res.json()`に渡したオブジェクトではなく、バリデーション後の出力を送信します。スキーマが取り除くフィールド（例えばZodの`z.object`で宣言していないキー）は送信されず、スキーマの変換（transform）もレスポンスに適用されます。

## レスポンススキーマパターン

### ステータスコードマッチング

レスポンススキーマは複数のステータスコードパターンをサポートします：

```typescript
app.post('/users', {
  responseSchema: stdResponseSchema({
    // 正確なステータスコード
    '201': UserSchema,
    '400': ErrorSchema,
    '409': ErrorSchema,

    // ワイルドカードパターン（5で始まるステータスコードにマッチ）
    '5XX': ErrorSchema,

    // 指定されていないステータスコードのデフォルトフォールバック
    default: ErrorSchema,
  }),
  handler: (ctx) => {
    // ハンドラーロジック
  },
});
```

### コンテンツタイプサポート

異なるコンテンツタイプに対して異なるスキーマを定義：

```typescript
const HtmlErrorSchema = z.string();
const JsonErrorSchema = z.object({
  error: z.string(),
  details: z.array(z.string()).optional(),
});

app.get('/data', {
  responseSchema: stdResponseSchema({
    '200': UserSchema,
    '400': {
      content: {
        'application/json': JsonErrorSchema,
        'text/html': HtmlErrorSchema,
      },
    },
  }),
  handler: (ctx) => {
    // ハンドラーロジック
  },
});
```

### ボディのないレスポンス

ボディのないレスポンス（`204 No Content`など）は、空の`content`マッピングで宣言します。空のレスポンスはバリデーションを通過し、ボディのあるレスポンスは失敗します：

```typescript
app.delete('/users/:id', {
  responseSchema: stdResponseSchema({
    '204': { description: 'User deleted', content: {} },
    '404': ErrorSchema,
  }),
  handler: (ctx) => {
    // 削除処理
    return ctx.res.status(204).empty();
  },
});
```

## エラーハンドリング

宣言したスキーマに一致しないレスポンスは、ハンドラーのバグです。既定では、Koriはそのレスポンスを送りません。

### デフォルト動作

レスポンスバリデーションが失敗し、レスポンスを返す失敗ハンドラー（後述）がない場合、Koriはどの環境でも次のように動作します。

- メソッド、パステンプレート、ステータスコード、失敗理由を含めて、errorレベルでログに出す
- ハンドラーのレスポンスを、設定されたすべてのヘッダー（Cookie、`cache-control`、`location`、独自ヘッダー）ごと破棄する
- `ctx.res.internalError({ message: 'Response validation failed' })`で`500`を返す

```json
{
  "error": {
    "type": "INTERNAL_SERVER_ERROR",
    "message": "Response validation failed"
  }
}
```

[`errorBody`](./error-handling.md#独自のエラー形式)フォーマッターを設定していれば、ボディはその形になります。この500自体はレスポンススキーマで検証されず、`onError`フックも実行されません。

ボディがステータスコードに対応するスキーマに一致しない場合だけでなく、ステータスコードがまったく宣言されていない場合（完全一致のコードも、`4XX`のような範囲も、`default`エントリもない場合）もバリデーション失敗になります。`404`や`409`などのエラーステータスを含め、ルートが返しうるすべてのステータスを宣言するか、`default`エントリを追加してください。

### ログモード

バリデーションが失敗してもハンドラーの元のレスポンスをそのまま送りたい場合は、`responseValidation: 'log'`を設定します。Koriは失敗をwarnレベルでログに出し、ハンドラーが作ったレスポンスをそのまま送ります。

```typescript
const app = createKori({
  ...enableStdResponseValidation(),
  responseValidation: 'log', // 既定値: 'strict'
});
```

ログモードでは、スキーマが取り除くはずだったフィールドも含め、契約に反するレスポンスがクライアントに届きます。既存のAPIを移行する間だけ使ってください。

### カスタムエラーハンドラー

カスタムレスポンスバリデーションエラーハンドラーを提供できます：

#### ルートレベルエラーハンドラー

```typescript
app.get('/users/:id', {
  responseSchema: stdResponseSchema({
    '200': UserSchema,
  }),
  onResponseValidationFailure: (ctx, error) => {
    // より多くのコンテキストでバリデーションエラーをログ
    ctx.log().error('Response validation failed', {
      path: ctx.req.url().pathname,
      status: ctx.res.getStatus(),
      error,
    });

    // 任意で異なるレスポンスを返却
    return ctx.res.internalError({
      message: 'Invalid response format',
    });
  },
  handler: (ctx) => {
    // ハンドラーロジック
  },
});
```

#### インスタンスレベルエラーハンドラー

```typescript
const app = createKori({
  ...enableStdResponseValidation(),
  onResponseValidationFailure: (ctx, error) => {
    // グローバルレスポンスバリデーションエラーハンドリング
    ctx.log().error('Response validation failed globally', { error });

    // 何も返さなければ既定の動作（500、ログモードでは元のレスポンス）に進む
  },
});
```

### ハンドラーの優先順位

レスポンスバリデーションエラーハンドラーは、リクエストバリデーションと同じ優先順位に従います：

1. ルートレベルハンドラー（提供されている場合）
2. インスタンスレベルハンドラー（提供されている場合）
3. デフォルト動作（既定では`500`、`responseValidation: 'log'`では元のレスポンス）

各ハンドラーは、レスポンスを返さずに次のハンドラーに渡すことでエラーを処理するか渡すかを選択できます。そのため、何も返さないルートレベルハンドラーの後は、デフォルト動作ではなくインスタンスレベルハンドラーに進みます。レスポンスを返すハンドラーは、どちらのモードでも優先されます。これにより、特定のハンドラーが特定のエラータイプのみを処理することが可能になります。

## ストリームレスポンスの処理

レスポンスバリデーションは、クライアントに送信される前にバリデーションできないため、ストリーミングレスポンスのバリデーションを自動的にスキップします。

```typescript
app.get('/download', {
  responseSchema: stdResponseSchema({
    '200': z.string(), // これはストリームに対してバリデーションされない
  }),
  handler: (ctx) => {
    // ストリーミングレスポンスはバリデーションされない
    return ctx.res.stream(someReadableStream);
  },
});
```
