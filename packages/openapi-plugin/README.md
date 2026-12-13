# @korix/openapi-plugin

Serves an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) document built from every route of a Kori app.
Schema conversion is pluggable: pass a `converter`, or use `@korix/std-schema-openapi-plugin` for Standard JSON Schema
(Zod 4, ArkType, ...).

```typescript
import { createKori } from '@korix/kori';
import { openApi } from '@korix/openapi-plugin';

const app = createKori({ validator }).applyPlugin(openApi({ info: { title: 'My API', version: '1.0.0' }, converter }));

app.get('/users/:id', {
  meta: { openapi: { summary: 'Get a user', tags: ['users'], operationId: 'getUser' } },
  requestSchema: { params: UserParams },
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) => ctx.res.reply(200, user),
});
```

- `GET /openapi.json` (option `path`) answers the document. It is built at the first request and cached.
- Per route: path params (`/:id` -> `/{id}`), query params, a JSON request body (the schema's input form), and the
  responses of the route's `responseSchema` and its steps' `withResponses` (the output form; description = reason phrase).
  A 204, or a schema that accepts only `undefined`, has no content. A route with no declared status documents
  `default: Undocumented`.
- `meta.openapi`: `summary`, `description`, `tags`, `operationId`, `deprecated`, `security` are copied onto the operation.
- `$defs` (e.g. Zod `.meta({ id })`) become `components.schemas`; a different schema under a taken name gets `Name_2`.
- `components` (e.g. `securitySchemes`) is merged into the document as given. `exclude(route)` leaves routes out.
- A schema the converter cannot convert is documented as `{}`, with one warning per route.

## License

MIT
