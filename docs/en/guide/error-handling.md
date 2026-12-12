# Error Handling

Kori provides comprehensive error handling with built-in error responses and flexible error recovery patterns.

## Built-in Error Responses

Kori includes ready-to-use error response methods that set the appropriate HTTP status code and return a JSON body:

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

### Available Error Methods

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

### Error Response Format

All error responses return JSON format with a consistent structure.

#### Default Responses

Without custom options, each method returns a standard message:

```typescript
// Default usage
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

#### Custom Responses

You can include additional fields in the error response:

```typescript
// Custom usage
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

### Where Built-in Error Responses Come From

Besides the helpers you call yourself, Kori answers with the same kind of error response in these cases:

| Case                                                               | Status | Built like                                                         |
| ------------------------------------------------------------------ | ------ | ------------------------------------------------------------------ |
| Request validation failed                                          | 400    | `ctx.res.badRequest({ message: 'Request validation failed' })`     |
| Request content type missing or not declared in the request schema | 415    | `ctx.res.unsupportedMediaType()`                                   |
| A handler or hook threw and no `onError` hook returned a response  | 500    | `ctx.res.internalError()`                                          |
| No route matches the request                                       | 404    | `ctx.res.notFound()`                                               |
| The response does not match its response schema                    | 500    | `ctx.res.internalError({ message: 'Response validation failed' })` |

Unmatched routes return a JSON 404 such as `{ "error": { "type": "NOT_FOUND", "message": "Not Found" } }`. Pass `onRouteNotFound` to `createKori()` to answer them yourself; it replaces the default completely. See [Response Validation](./response-validation.md#error-handling) for when the response validation 500 is sent.

## Your Own Error Format

If your API has its own error body shape, set `errorBody` once when you create the app. Every built-in error response listed above then uses it, in child instances too:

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

// Unmatched route:
// { "error": { "code": "NOT_FOUND", "message": "Not Found" } }
```

The formatter receives a `KoriErrorBodyInfo` object:

- `status`: the HTTP status code of the response
- `type`: the error type, such as `NOT_FOUND`, `BAD_REQUEST`, `UNAUTHORIZED`, or `INTERNAL_SERVER_ERROR` (`KoriErrorType`)
- `message`: the message passed to the helper, or the default message for the type
- every other field passed to the helper, such as `code` or `details`

Its return value is sent as the JSON body. The status code and the headers do not change. The types `KoriErrorBodyFormatter`, `KoriErrorBodyInfo`, and `KoriErrorType` are exported from `@korix/kori`.

The formatter must be synchronous and must not fail. If it throws, returns `undefined`, or returns a Promise, Kori logs the problem at error level and sends the default body `{ error: { type, message, ...extra } }` instead, so the request is still answered.

Declare the same shape in your response schemas, so that response validation and the OpenAPI document agree with what the API sends.

## Global Error Handling

Set up application-wide error handling with the `onError` hook:

```typescript
const app = createKori().onError((ctx, error) => {
  // Log the error
  ctx.log().error('Request failed', {
    error: error.message,
    stack: error.stack,
    url: ctx.req.url().pathname,
  });

  // Return appropriate response
  return ctx.res.internalError({ message: 'Internal Server Error' });
});
```

If no `onError` hook returns a response, Kori logs the error and answers `500` with `ctx.res.internalError()`, shaped by `errorBody` when you set one.
