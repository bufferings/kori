---
'@korix/kori': minor
'@korix/openapi-plugin': patch
---

Response validation now sends the validated output for JSON bodies, and supports responses without a body.

- **Behavior change (`@korix/kori`):** when a JSON response passes validation, the client receives the validator's output instead of the object passed to `ctx.res.json()`. Fields the schema strips (for example, keys not declared in a Zod `z.object`) are no longer sent, and schema transforms now apply to responses.
- `@korix/kori`: a response entry with an empty `content` mapping (for example `'204': { description: 'Deleted', content: {} }`) now accepts an empty response instead of failing with `MISSING_CONTENT_TYPE`.
- `@korix/openapi-plugin`: such an entry is now documented as a response without content, instead of being dropped with a warning.
