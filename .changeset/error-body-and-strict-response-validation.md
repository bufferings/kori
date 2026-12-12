---
'@korix/kori': minor
---

Add `createKori({ errorBody })` to shape every built-in error response, and make response validation failures answer 500 by default.

- **Breaking default change:** when a response does not match its declared response schema (a body that fails the schema, or a status code with no matching entry and no `default` entry) and no `onResponseValidationFailure` handler returns a response, Kori now discards the handler's response, including every header it set, logs the failure at error level (method, path template, status, reason), and answers `500` with `ctx.res.internalError({ message: 'Response validation failed' })`. This applies in every environment. Set `createKori({ responseValidation: 'log' })` to restore the previous behavior (send the original response unchanged), now logged at warn level. Route and instance `onResponseValidationFailure` handlers keep their precedence in both modes.
- **Breaking default change:** requests that match no route now get a JSON `404` (`{ error: { type: 'NOT_FOUND', message: 'Not Found' } }`) instead of plain text. A custom `onRouteNotFound` still replaces it.
- New `errorBody: (info) => body` option. `info` holds `status`, `type`, `message`, and every extra field passed to the helper (such as `code` or `details`). It is used by the `ctx.res` error helpers, the default request validation failure responses (400/415), the 500 for unhandled errors, the default 404 for unmatched routes, and the response validation 500, in child instances too. If the formatter throws, returns `undefined`, or returns a Promise, the default body is sent and the problem is logged at error level. Without `errorBody`, bodies keep the `{ error: { type, message, ...extra } }` shape.
- New exported types: `KoriErrorBodyFormatter`, `KoriErrorBodyInfo`, `KoriErrorType`, and `KoriResponseValidationMode`.
