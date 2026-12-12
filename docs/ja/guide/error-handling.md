# エラーハンドリング

Koriは、組み込まれたエラーレスポンスと柔軟なエラー回復パターンによる包括的なエラーハンドリングを提供します。

## 組み込まれたエラーレスポンス

Koriには、適切なHTTPステータスコードを設定してJSONボディを返すすぐに使えるエラーレスポンスメソッドが含まれています：

```typescript
app.get('/users/:id', async (ctx) => {
  const id = ctx.req.param('id');

  const user = await getUser(Number(id));

  if (!user) {
    return ctx.res.notFound({
      message: `User with ID ${id} not found`,
      code: 'USER_NOT_FOUND',
    });
  }

  return ctx.res.json({ user });
});
```

### 利用可能なエラーメソッド

```typescript
// 400 Bad Request
ctx.res.badRequest();

// 401 Unauthorized
ctx.res.unauthorized();

// 403 Forbidden
ctx.res.forbidden();

// 404 Not Found
ctx.res.notFound();

// 405 Method Not Allowed
ctx.res.methodNotAllowed();

// 415 Unsupported Media Type
ctx.res.unsupportedMediaType();

// 408 Request Timeout
ctx.res.timeout();

// 500 Internal Server Error
ctx.res.internalError();
```

### エラーレスポンス形式

すべてのエラーレスポンスは一貫した構造でJSON形式を返します。

#### デフォルトレスポンス

カスタムオプションなしでは、各メソッドは標準メッセージを返します：

```typescript
// デフォルト使用
ctx.res.notFound();
```

```json
{
  "error": {
    "type": "NOT_FOUND",
    "message": "Not Found"
  }
}
```

#### カスタムレスポンス

エラーレスポンスに追加フィールドを含めることができます：

```typescript
// カスタム使用
ctx.res.notFound({
  message: 'User with ID 123 not found',
  code: 'USER_NOT_FOUND',
  details: { userId: 123, searchedAt: new Date().toISOString() },
});
```

```json
{
  "error": {
    "type": "NOT_FOUND",
    "message": "User with ID 123 not found",
    "code": "USER_NOT_FOUND",
    "details": {
      "userId": 123,
      "searchedAt": "2024-01-15T10:30:00.000Z"
    }
  }
}
```

### 組み込みエラーレスポンスが使われる場面

自分で呼ぶヘルパー以外にも、Koriは次の場合に同じ種類のエラーレスポンスで応答します。

| 場面                                                                           | ステータス | 作られ方                                                           |
| ------------------------------------------------------------------------------ | ---------- | ------------------------------------------------------------------ |
| リクエストバリデーションの失敗                                                 | 400        | `ctx.res.badRequest({ message: 'Request validation failed' })`     |
| リクエストのコンテンツタイプがない、またはリクエストスキーマで宣言されていない | 415        | `ctx.res.unsupportedMediaType()`                                   |
| ハンドラーやフックが例外を投げ、レスポンスを返す`onError`フックがない          | 500        | `ctx.res.internalError()`                                          |
| どのルートにもマッチしない                                                     | 404        | `ctx.res.notFound()`                                               |
| レスポンスがレスポンススキーマに一致しない                                     | 500        | `ctx.res.internalError({ message: 'Response validation failed' })` |

マッチしないルートには`{ "error": { "type": "NOT_FOUND", "message": "Not Found" } }`のようなJSONの404を返します。自分で応答したい場合は`createKori()`に`onRouteNotFound`を渡してください。既定の動作を完全に置き換えます。レスポンスバリデーションの500がいつ送られるかは[レスポンスバリデーション](./response-validation.md#エラーハンドリング)を参照してください。

## 独自のエラー形式

APIに独自のエラーボディの形がある場合は、アプリ作成時に`errorBody`を一度だけ設定します。上の表のすべての組み込みエラーレスポンスが、子インスタンスも含めてそれを使います。

```typescript
import { createKori } from '@korix/kori';

const app = createKori({
  errorBody: ({ type, message, code }) => ({
    error: { code: code ?? type, message },
  }),
});

app.get('/todos/:id', (ctx) =>
  // { "error": { "code": "TODO_NOT_FOUND", "message": "Todo 1 not found" } }
  ctx.res.notFound({ code: 'TODO_NOT_FOUND', message: 'Todo 1 not found' }),
);

// マッチしないルート:
// { "error": { "code": "NOT_FOUND", "message": "Not Found" } }
```

フォーマッターは`KoriErrorBodyInfo`オブジェクトを受け取ります。

- `status`: レスポンスのHTTPステータスコード
- `type`: `NOT_FOUND`、`BAD_REQUEST`、`UNAUTHORIZED`、`INTERNAL_SERVER_ERROR`などのエラータイプ（`KoriErrorType`）
- `message`: ヘルパーに渡したメッセージ、またはタイプごとの既定メッセージ
- ヘルパーに渡したその他のフィールド（`code`や`details`など）

戻り値がJSONボディとして送られます。ステータスコードとヘッダーは変わりません。型`KoriErrorBodyFormatter`、`KoriErrorBodyInfo`、`KoriErrorType`は`@korix/kori`からエクスポートされています。

フォーマッターは同期的で、失敗しないものにしてください。例外を投げた場合、`undefined`を返した場合、Promiseを返した場合、Koriはその問題をerrorレベルでログに出し、代わりに既定のボディ`{ error: { type, message, ...extra } }`を送ります。リクエストには必ず応答します。

レスポンスバリデーションとOpenAPIドキュメントが実際の送信内容と一致するよう、同じ形をレスポンススキーマにも宣言してください。

## グローバルエラーハンドリング

`onError`フックでアプリケーション全体のエラーハンドリングを設定：

```typescript
const app = createKori().onError((ctx, error) => {
  // エラーをログ
  ctx.log().error('Request failed', {
    error: error.message,
    stack: error.stack,
    url: ctx.req.url().pathname,
  });

  // 適切なレスポンスを返却
  return ctx.res.internalError({ message: 'Internal Server Error' });
});
```

レスポンスを返す`onError`フックがない場合、Koriはエラーをログに出し、`ctx.res.internalError()`で`500`を返します。`errorBody`を設定していれば、その形になります。
