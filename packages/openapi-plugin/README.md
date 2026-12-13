# @korix/openapi-plugin

Serves an [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) document built from every route of a Kori app.
Schema conversion is pluggable: pass a `converter`, or use `@korix/std-schema-openapi-plugin` for Standard JSON Schema
(Zod 4, ArkType, ...).

<!-- docs-check prelude
import { type KoriValidator, type StandardSchema } from '@korix/kori';
import { type SchemaConverter } from '@korix/openapi-plugin';
declare const validator: KoriValidator;
declare const converter: SchemaConverter;
declare const UserParams: StandardSchema<{ id: string }>;
declare const User: StandardSchema<{ id: string; name: string }>;
declare const ErrorBody: StandardSchema<{ error: string }>;
declare const user: { id: string; name: string };
-->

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
- Per route (an `app.options` route becomes an `options` operation; HEAD is not listed): path params (`/:id` ->
  `/{id}`), query params, a JSON request body (the schema's input form; always `required`, since Kori answers a
  request without a JSON body with 415 or 400, even when the schema accepts `undefined`), and the responses of the route's `responseSchema` and its steps'
  `withResponses` (the output form; description = reason phrase). A 204, or a schema that accepts only `undefined`,
  has no content. A route with no declared status documents `default: Undocumented`. A response key that is not a
  status (`100`-`599`), a range (`2XX`) or `default` is skipped, with one warning per route.
- `meta.openapi`: `summary`, `description`, `tags`, `operationId`, `deprecated`, `security` are copied onto the operation.
- `$defs` (e.g. Zod `.meta({ id })`) become `components.schemas`; a different schema under a taken name (also one of
  `options.components.schemas`) gets `Name_2`. Names are sanitized to `[a-zA-Z0-9._-]` (others become `_`). A schema
  referring to its own root (`$ref: "#"`, e.g. a recursive Zod schema without an id) becomes a component named after
  the route and its part, such as `GET_users_id_response_200`.
- `components` (e.g. `securitySchemes`) is merged into the document as given. `exclude(route)` leaves routes out; the routes
  of every `openApi()` plugin are always left out.
- `meta: { openapi: false }` on a route leaves it out too. This is the generic mark for routes that are not part of the
  API, such as a docs UI (`@korix/openapi-swagger-ui-plugin` sets it on its routes).
- A schema the converter cannot convert is documented as `{}`, with one warning per route.

## License

MIT
