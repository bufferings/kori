# @korix/std-schema-openapi-plugin

`@korix/openapi-plugin` with a converter for [Standard JSON Schema](https://standardschema.dev/): Zod 4, ArkType and
any other library whose schemas provide `~standard.jsonSchema`.

```typescript
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { stdSchemaOpenApi } from '@korix/std-schema-openapi-plugin';

const app = createKori({ validator: stdSchemaValidator() }).applyPlugin(
  stdSchemaOpenApi({ info: { title: 'My API', version: '1.0.0' } }),
);
```

`stdSchemaConverter()` calls `schema['~standard'].jsonSchema[io]({ target: 'draft-2020-12' })`. A schema without
Standard JSON Schema support (e.g. Valibot without a JSON Schema wrapper), or one whose conversion throws, is
documented as `{}` with a warning.

## License

MIT
