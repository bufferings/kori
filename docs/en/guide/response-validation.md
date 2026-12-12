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

Response validation errors are handled differently from request validation errors. By default, validation failures are logged but don't affect the response sent to the client.

### Default Behavior

When response validation fails:

- A warning is logged to the application logs
- The original response is sent to the client unchanged
- No error is thrown to the client

This ensures that response validation issues don't break your API for end users.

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

    // Return nothing to fall through to the default behavior (log, send the original response)
  },
});
```

### Handler Priority

Response validation error handlers follow the same priority as request validation:

1. Route-level handler (if provided)
2. Instance-level handler (if provided)
3. Default behavior (log warning, send original response)

Each handler can choose to handle the error or pass it to the next handler by not returning a response. A route-level handler that returns nothing therefore falls through to the instance-level handler, not straight to the original response. This allows specific handlers to only deal with certain error types.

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
