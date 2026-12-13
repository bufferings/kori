# Response Validation

Response validation ensures your API returns data that matches your defined schemas. This provides type safety for API consumers and helps catch bugs early in development. Using Standard Schema, Kori supports multiple validation libraries including Zod, Valibot, and ArkType.

This guide uses Zod for examples, but the same patterns work with any Standard Schema compliant library.

## Supported Libraries

| Library                        | Version |
| ------------------------------ | ------- |
| [Zod](https://zod.dev)         | 4.0+    |
| [Valibot](https://valibot.dev) | 1.0+    |
| [ArkType](https://arktype.io)  | 2.0+    |

See [Standard Schema](https://standardschema.dev/) for the full list of compliant libraries.

## Setup

Install the Standard Schema integration packages:

```bash
npm install @korix/std-schema-adapter @standard-schema/spec zod
```

Set up your Kori application with response validation:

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

## Basic Example

Define response schemas for different status codes:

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
      // This 404 response will be validated against ErrorSchema
      return ctx.res.notFound({ message: 'User not found' });
    }

    // This 200 response will be validated against UserSchema
    return ctx.res.status(200).json({
      id: userId,
      name: 'John Doe',
      age: 30,
      createdAt: new Date().toISOString(),
    });
  },
});
```

> Note: Response validation only checks your data at runtime. TypeScript won't catch mismatches between `ctx.res.json()` and your schema—those are detected after your handler completes.

When validation succeeds for a JSON body, Kori sends the validated output, not the object your handler passed to `ctx.res.json()`. Fields that the schema strips (for example, keys not declared in a Zod `z.object`) are not sent, and schema transforms apply to the response.

## Response Schema Patterns

### Status Code Matching

Response schemas support multiple status code patterns:

```typescript
app.post('/users', {
  responseSchema: stdResponseSchema({
    // Exact status codes
    '201': UserSchema,
    '400': ErrorSchema,
    '409': ErrorSchema,

    // Wildcard patterns (matches any status code starting with 5)
    '5XX': ErrorSchema,

    // Default fallback for unspecified status codes
    default: ErrorSchema,
  }),
  handler: (ctx) => {
    // Handler logic
  },
});
```

### Content Type Support

Define different schemas for different content types:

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
    // Handler logic
  },
});
```

### Responses Without a Body

Declare a response that has no body (such as `204 No Content`) with an empty `content` mapping. An empty response then passes validation, and a response with a body fails it:

```typescript
app.delete('/users/:id', {
  responseSchema: stdResponseSchema({
    '204': { description: 'User deleted', content: {} },
    '404': ErrorSchema,
  }),
  handler: (ctx) => {
    // Delete logic
    return ctx.res.status(204).empty();
  },
});
```

## Error Handling

A response that does not match its declared schema is a bug in the handler. By default, Kori does not send it.

### Default Behavior

When response validation fails and no failure handler (see below) returns a response, Kori, in every environment:

- logs the failure at error level, with the method, the path template, the status code, and the reason
- discards the handler's response, including every header it set (cookies, `cache-control`, `location`, custom headers)
- answers `500` with `ctx.res.internalError({ message: 'Response validation failed' })`:

```json
{
  "error": {
    "type": "INTERNAL_SERVER_ERROR",
    "message": "Response validation failed"
  }
}
```

The body follows your [`errorBody`](./error-handling.md#your-own-error-format) formatter if you set one. The 500 itself is not validated against the response schema, and `onError` hooks do not run for it.

A response fails validation when its body does not match the schema for its status code, and also when its status code is not declared at all (no exact code, no `4XX`-style range, and no `default` entry). Declare every status a route can return, including error statuses such as `404` or `409`, or add a `default` entry.

### Log Mode

To send the handler's original response unchanged when validation fails, set `responseValidation: 'log'`. Kori then logs the failure at warn level and sends the response as the handler built it:

```typescript
const app = createKori({
  ...enableStdResponseValidation(),
  responseValidation: 'log', // default: 'strict'
});
```

In log mode the client receives a response that breaks your contract, including fields the schema would have stripped. Use it only while you migrate an existing API.

### Custom Error Handlers

You can provide custom response validation error handlers:

#### Route-Level Error Handler

```typescript
app.get('/users/:id', {
  responseSchema: stdResponseSchema({
    '200': UserSchema,
  }),
  onResponseValidationFailure: (ctx, error) => {
    // Log the validation error with more context
    ctx.log().error('Response validation failed', {
      path: ctx.req.url().pathname,
      status: ctx.res.getStatus(),
      error,
    });

    // Optionally return a different response
    return ctx.res.internalError({
      message: 'Invalid response format',
    });
  },
  handler: (ctx) => {
    // Handler logic
  },
});
```

#### Instance-Level Error Handler

```typescript
const app = createKori({
  ...enableStdResponseValidation(),
  onResponseValidationFailure: (ctx, error) => {
    // Global response validation error handling
    ctx.log().error('Response validation failed globally', { error });

    // Return nothing to fall through to the default behavior (500, or the original response in log mode)
  },
});
```

### Handler Priority

Response validation error handlers follow the same priority as request validation:

1. Route-level handler (if provided)
2. Instance-level handler (if provided)
3. Default behavior (`500` by default; the original response with `responseValidation: 'log'`)

Each handler can choose to handle the error or pass it to the next handler by not returning a response. A route-level handler that returns nothing therefore falls through to the instance-level handler, not straight to the default. A handler that returns a response wins in both modes. This allows specific handlers to only deal with certain error types.

## Stream Response Handling

Response validation automatically skips validation for streaming responses, as they cannot be validated before being sent to the client.

```typescript
app.get('/download', {
  responseSchema: stdResponseSchema({
    '200': z.string(), // This won't be validated for streams
  }),
  handler: (ctx) => {
    // Streaming responses are not validated
    return ctx.res.stream(someReadableStream);
  },
});
```
