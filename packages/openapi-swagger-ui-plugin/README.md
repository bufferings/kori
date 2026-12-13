# @korix/openapi-swagger-ui-plugin

Serves [Swagger UI](https://swagger.io/tools/swagger-ui/) for the OpenAPI document of a Kori app. The Swagger UI files
are bundled in the package (from `swagger-ui-dist`) and served by the plugin; no CDN is used.

<!-- docs-check prelude
import { type KoriValidator } from '@korix/kori';
declare const validator: KoriValidator;
-->

```typescript
import { createKori } from '@korix/kori';
import { swaggerUi } from '@korix/openapi-swagger-ui-plugin';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';

const app = createKori({ validator })
  .applyPlugin(stdSchemaOpenApi({ info: { title: 'My API', version: '1.0.0' } }))
  .applyPlugin(swaggerUi({ title: 'My API' }));
```

- Options: `path` (default `/docs`), `openApiPath` (default `/openapi.json`, where `openApi()` serves the document),
  `title` (default `API Docs`, HTML-escaped).
- `GET path` answers the HTML page (`cache-control: no-cache, no-store, must-revalidate`). It loads
  `path/swagger-ui.css`, `path/swagger-ui-bundle.js` and `path/swagger-ui-standalone-preset.js`, served with
  `cache-control: public, max-age=31536000, immutable` and an `ETag` of their content hash (`If-None-Match` -> 304);
  the page links them with `?v=<hash>`, so a new swagger-ui-dist version gets new URLs.
- Both paths are relative to where the plugin is applied: `app.prefix('/api').applyPlugin(swaggerUi())` serves
  `/api/docs` and points it at `/api/openapi.json`. HEAD works on every route (as for any GET route).
- Its routes set `meta: { openapi: false }`, so `openApi()` leaves them out of the document.

## Assets

`src/assets/*.ts` are generated from `swagger-ui-dist` by `scripts/build-assets.js` (run as `prebuild`); do not edit
them. A test checks that they match the installed `swagger-ui-dist`. They are not counted by `ks check-size`
(`exclude` in `size-limits.json`).

## Tests

A test that renders the page in headless Chromium runs only with `KORI_BROWSER_TEST=1` (it needs `playwright` and its
Chromium, which this repository does not install).

## License

MIT
