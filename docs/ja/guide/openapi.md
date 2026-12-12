# OpenAPI統合

スキーマからインタラクティブなAPIドキュメントを自動生成します。Koriの拡張可能なOpenAPIシステムは、ドキュメントをバリデーションスキーマと完璧に同期させます。Standard JSON Schemaを使用することで、KoriはZod、Valibot、ArkTypeなど複数のスキーマライブラリをサポートします。

このガイドではZodを例として使用しますが、Standard JSON Schemaに準拠する他のライブラリでも同様のパターンが使えます。

## 生成されるOpenAPI

- OpenAPIバージョン: 3.1.0
- JSON Schemaバージョン: draft-2020-12

## 対応ライブラリ

| ライブラリ                     | バージョン | 備考                                   |
| ------------------------------ | ---------- | -------------------------------------- |
| [Zod](https://zod.dev)         | 4.2+       |                                        |
| [ArkType](https://arktype.io)  | 2.1.28+    |                                        |
| [Valibot](https://valibot.dev) | 1.2+       | `@valibot/to-json-schema` v1.5+ が必要 |

対応ライブラリの完全なリストは[Standard JSON Schema](https://standardschema.dev/json-schema#what-schema-libraries-support-this-spec)を参照してください。

> 注：OpenAPI生成は基本的なバリデーションよりも高いライブラリバージョンを必要とします。これは、後のリリースで安定化されたStandard JSON Schemaエクスポート機能に依存しているためです。

## セットアップ

OpenAPI統合プラグインをインストール：

```bash
npm install @korix/std-schema-openapi-plugin @korix/openapi-swagger-ui-plugin
```

Koriアプリケーションに2つのプラグインを追加：

```typescript
import { createKori } from '@korix/kori';
import { swaggerUiPlugin } from '@korix/openapi-swagger-ui-plugin';
import {
  stdRequestSchema,
  stdResponseSchema,
  enableStdRequestValidation,
} from '@korix/std-schema-adapter';
import {
  stdSchemaOpenApiPlugin,
  openApiMeta,
} from '@korix/std-schema-openapi-plugin';

const app = createKori({
  ...enableStdRequestValidation(),
})
  // スキーマからOpenAPI仕様を生成
  .applyPlugin(
    stdSchemaOpenApiPlugin({
      info: {
        title: 'My API',
        version: '1.0.0',
        description: 'Koriで構築された美しいAPI',
      },
    }),
  )
  // インタラクティブなドキュメントUIを提供
  .applyPlugin(
    swaggerUiPlugin({
      path: '/docs',
      title: 'My API Documentation',
    }),
  );
```

サーバーを起動して`http://localhost:3000/docs`にアクセスしてインタラクティブなドキュメントを確認してください！

## 基本例

バリデーションスキーマが自動的にドキュメントになります：

```typescript
import { z } from 'zod';

// OpenAPIメタデータを含むスキーマを定義
const UserSchema = z.object({
  name: z.string().min(1).meta({
    description: 'ユーザーフルネーム',
    example: 'John Doe',
  }),
  age: z.number().int().min(0).meta({
    description: 'ユーザー年齢',
    example: 30,
  }),
});

const UserResponseSchema = z.object({
  user: UserSchema,
  message: z.string(),
});

// ルートに追加
app.post('/users', {
  pluginMeta: openApiMeta({
    summary: 'ユーザー作成',
    description: '新しいユーザーアカウントを作成',
    tags: ['Users'],
  }),
  requestSchema: stdRequestSchema({
    body: UserSchema,
  }),
  responseSchema: stdResponseSchema({
    '201': UserResponseSchema,
  }),
  handler: (ctx) => {
    const user = ctx.req.validatedBody();
    return ctx.res.status(201).json({
      user,
      message: 'ユーザーが正常に作成されました！',
    });
  },
});
```

## スキーマドキュメント

### リクエストパラメータ

すべてのタイプのリクエストパラメータをドキュメント化：

```typescript
app.get('/products/:id', {
  pluginMeta: openApiMeta({
    summary: 'IDで商品を取得',
    description: '詳細な商品情報を取得',
    tags: ['Products'],
  }),
  requestSchema: stdRequestSchema({
    params: z.object({
      id: z.string().regex(/^\d+$/).transform(Number).meta({
        description: '商品ID',
        example: '123',
      }),
    }),
    queries: z.object({
      include: z
        .array(z.string())
        .optional()
        .meta({
          description: 'レスポンスに含めるフィールド',
          example: ['reviews', 'images'],
        }),
      sort: z.enum(['name', 'price', 'created']).default('name').meta({
        description: 'ソート順',
        example: 'price',
      }),
    }),
    headers: z.object({
      'x-api-version': z.enum(['1.0', '2.0']).optional().meta({
        description: '使用するAPIバージョン',
        example: '2.0',
      }),
    }),
  }),
  responseSchema: stdResponseSchema({
    '200': z.object({
      id: z.number(),
      name: z.string(),
      price: z.number(),
    }),
  }),
  handler: (ctx) => {
    const { id } = ctx.req.validatedParams();
    const queries = ctx.req.validatedQueries();
    const headers = ctx.req.validatedHeaders();

    // ロジックをここに...
  },
});
```

### レスポンスドキュメント

さまざまなレスポンスシナリオをドキュメント化：

```typescript
import { stdResponseSchema } from '@korix/std-schema-adapter';

const ProductSchema = z.object({
  id: z.number(),
  name: z.string(),
  price: z.number(),
  category: z.enum(['electronics', 'books', 'clothing']),
});

const ErrorSchema = z.object({
  error: z.object({
    type: z.string(),
    message: z.string(),
  }),
});

app.get('/products/:id', {
  pluginMeta: openApiMeta({
    summary: 'IDで商品を取得',
    tags: ['Products'],
  }),
  requestSchema: stdRequestSchema({
    params: z.object({
      id: z.string().regex(/^\d+$/).transform(Number),
    }),
  }),
  responseSchema: stdResponseSchema({
    '200': ProductSchema,
    '404': ErrorSchema,
    '500': ErrorSchema,
  }),
  handler: (ctx) => {
    const { id } = ctx.req.validatedParams();

    if (id === 999) {
      return ctx.res.status(404).json({
        error: 'Not Found',
        message: 'Product not found',
      });
    }

    return ctx.res.json({
      id,
      name: 'Sample Product',
      price: 99.99,
      category: 'electronics',
    });
  },
});
```

### スキーマの変換方法

- **リクエストはスキーマが受け付ける形、レスポンスはスキーマが出力する形で記述されます。** `.default()`を付けたフィールドは、リクエストボディでは省略可能、レスポンスでは常に存在するものとして記述されます。`.transform()`を含むリクエストスキーマは、クライアントが送る型（例えば数値に変換する文字列のクエリ）で記述されます。
- **名前付きスキーマはコンポーネントになります。** idを持つスキーマ（例えばZodの`.meta({ id: 'User' })`）は`components.schemas`に置かれ、`$ref`で参照されます。1つの名前付きスキーマでリクエスト側とレスポンス側の形が異なる場合、後から登録された方に`UserInput`のような接尾辞が付きます。

## 完全な統合例

バリデーションとドキュメントが連携する包括的な例：

```typescript
const ProductCreateSchema = z.object({
  name: z.string().min(1).max(100).meta({
    description: '商品名',
    example: 'ワイヤレスヘッドフォン',
  }),
  price: z.number().positive().meta({
    description: '米ドルでの商品価格',
    example: 99.99,
  }),
  category: z.enum(['electronics', 'books', 'clothing']).meta({
    description: '商品カテゴリ',
    example: 'electronics',
  }),
  tags: z
    .array(z.string())
    .optional()
    .meta({
      description: '商品タグ',
      example: ['wireless', 'audio', 'bluetooth'],
    }),
});

app.post('/products', {
  pluginMeta: openApiMeta({
    summary: '商品作成',
    description: 'バリデーション付きで新しい商品を作成',
    tags: ['Products'],
    operationId: 'createProduct',
  }),
  requestSchema: stdRequestSchema({
    body: ProductCreateSchema,
    headers: z.object({
      'x-client-id': z.string().min(1).meta({
        description: 'クライアント識別子',
        example: 'mobile-app-v1.2',
      }),
    }),
  }),
  responseSchema: stdResponseSchema({
    '201': z.object({
      id: z.number(),
      name: z.string(),
      price: z.number(),
      category: z.string(),
      createdAt: z.string(),
    }),
    '400': z.object({
      error: z.string(),
      details: z.array(z.string()),
    }),
  }),
  handler: (ctx) => {
    const product = ctx.req.validatedBody();
    const headers = ctx.req.validatedHeaders();

    const newProduct = {
      id: Math.floor(Math.random() * 10000),
      ...product,
      createdAt: new Date().toISOString(),
    };

    return ctx.res.status(201).json(newProduct);
  },
});
```

## プラグイン設定

### Standard Schema OpenAPIプラグイン

Standard Schema OpenAPIプラグインは、Standard JSON Schema仕様を使用してスキーマをJSON Schema形式に変換します。これにより、Zod、Valibot、ArkTypeなど複数のスキーマライブラリをサポートできます。生成されるOpenAPIドキュメントは、選択したスキーマライブラリのJSON Schema機能に依存します。

OpenAPI仕様を設定：

```typescript
stdSchemaOpenApiPlugin({
  info: {
    title: 'My API',
    version: '1.0.0',
    description: 'APIドキュメント',
  },
  servers: [
    { url: 'https://api.example.com', description: 'プロダクション' },
    { url: 'http://localhost:3000', description: '開発' },
  ],
  // JSON仕様のデフォルトエンドポイント
  documentPath: '/openapi.json',
});
```

### セキュリティ

セキュリティスキームと、全オペレーションに適用する要件を宣言できます。ルートごとに `openApiMeta({ security })` で上書きでき、`[]` にすると認証不要として記述されます。

```typescript
stdSchemaOpenApiPlugin({
  info: { title: 'My API', version: '1.0.0' },
  securitySchemes: {
    bearerAuth: { type: 'http', scheme: 'bearer' },
  },
  security: [{ bearerAuth: [] }],
});

app.get('/health', {
  pluginMeta: openApiMeta({ security: [] }),
  handler: (ctx) => ctx.res.json({ ok: true }),
});
```

これは API の記述だけです。認証情報の検証は引き続きハンドラーやフックで行います。

`description` を指定しないレスポンスには、ステータスコードの標準の説明（例: 409 なら `Conflict`）、`4XX` のような範囲指定なら範囲名が入ります。

### Swagger UIプラグイン

ドキュメントインターフェースを設定：

```typescript
swaggerUiPlugin({
  // UIエンドポイントパス
  path: '/docs',
  // ページタイトル
  title: 'APIドキュメント',
});
```

## バリデーションとの統合

OpenAPIドキュメントは既存のバリデーションとシームレスに連携：

- ランタイムバリデーションがリクエストがドキュメントと一致することを保証
- アプリケーション全体での型安全性
- スキーマが変更されると自動的にドキュメントが更新
- スキーマ定義は常にバリデーションルールと同期

同じスキーマがバリデーションとドキュメントの両方を提供するため、ドキュメントの漂流は不可能です。

## ドキュメント専用モード

ランタイムバリデーションなしでOpenAPIドキュメントを生成できます。これは、APIドキュメントが必要だが、バリデーションを異なって処理したい場合に有用です：

```typescript
import { createKori } from '@korix/kori';
import { swaggerUiPlugin } from '@korix/openapi-swagger-ui-plugin';
import { stdRequestSchema, stdResponseSchema } from '@korix/std-schema-adapter';
import {
  stdSchemaOpenApiPlugin,
  openApiMeta,
} from '@korix/std-schema-openapi-plugin';
import { z } from 'zod';

// requestValidatorまたはresponseValidatorなし
const app = createKori()
  .applyPlugin(
    stdSchemaOpenApiPlugin({
      info: {
        title: 'My API',
        version: '1.0.0',
        description: 'ドキュメント専用のAPI',
      },
    }),
  )
  .applyPlugin(
    swaggerUiPlugin({
      path: '/docs',
    }),
  );

// スキーマはドキュメントのみに使用され、バリデーションには使用されない
app.post('/users', {
  pluginMeta: openApiMeta({
    summary: 'ユーザー作成',
    tags: ['Users'],
  }),
  requestSchema: stdRequestSchema({
    body: z.object({
      name: z.string().meta({ description: 'ユーザー名' }),
      email: z.string().email().meta({ description: 'ユーザーメール' }),
    }),
  }),
  responseSchema: stdResponseSchema({
    '201': z.object({
      id: z.number(),
      name: z.string(),
      email: z.string(),
    }),
  }),
  handler: async (ctx) => {
    // 自動バリデーションなしでリクエストを処理
    const body = await ctx.req.bodyJson(); // unknownを返し、バリデーションされない

    // ここにカスタムバリデーションロジック

    return ctx.res.status(201).json({
      id: 123,
      name: 'John',
      email: 'john@example.com',
    });
  },
});
```

このモードでは：

- `ctx.req.validatedBody()`は利用できない
- 生データには`ctx.req.bodyJson()`、`ctx.req.params()`などを使用
- 必要に応じて独自のバリデーションロジックを実装
- OpenAPIドキュメントはまだスキーマから生成される
- インタラクティブなドキュメントは`/docs`で利用可能
