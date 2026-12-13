# @korix/std-schema-adapter

Runs [Standard Schema](https://standardschema.dev/) schemas (Zod, Valibot, ArkType, ...) for Kori's request and
response validation.

Kori core only types `requestSchema` and `responseSchema`; running them is the job of a validator passed to
`createKori`. An app with schemas and no validator fails at `ready()`.

```typescript
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const app = createKori({ validator: stdSchemaValidator() });

app.post('/users', {
  requestSchema: { body: z.object({ name: z.string().min(1) }) },
  responseSchema: { '201': z.object({ id: z.string(), name: z.string() }) },
  handler: (ctx) => ctx.res.reply(201, { id: 'u1', name: ctx.req.validatedBody().name }),
});
```

A failed request validation answers 400 `{ error, in, issues }`, each issue `{ message, path? }` (path segments as plain
keys, e.g. `['items', 0, 'id']`).

## License

MIT
