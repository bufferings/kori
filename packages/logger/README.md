# @korix/logger

A structured logger for Kori: a level filter, JSON or pretty lines, error serialization and lazy fields. Kori core
only defines the `Logger` interface and a plain console logger; pass `createLogger()` to `createKori` for more.

```typescript
import { createKori } from '@korix/kori';
import { createLogger, prettyReporter } from '@korix/logger';

const app = createKori({
  logger: createLogger({ level: 'debug', bindings: { service: 'api' }, reporter: prettyReporter() }),
});

app.get('/users/:id', (ctx) => {
  ctx.log().debug('lookup', () => ({ id: ctx.req.param('id') })); // runs only when debug is enabled
  return ctx.res.json({ id: ctx.req.param('id') });
});
```

Each line is `{ time, level, msg, ...fields }`. Fields merge bindings, factory fields, `child()` fields, then the call's
data (later wins); `time`, `level` and `msg` cannot be overwritten. Error values, and anything under the `error` key, go
through `serializeError` (`{ name, message, stack, cause, ...props }`) or your `errorSerializer`.

Reporters: `jsonReporter({ write? })` (default; one JSON line, safe with cycles and BigInt), `prettyReporter({ write?,
colors? })` (`HH:MM:SS.mmm LEVEL msg key=value ...`) and `silentReporter()`.

With `@korix/nodejs-server`, `toSink(reporter)` turns a reporter into an `alsLogging({ sink })` sink:

```typescript
import { jsonReporter, toSink } from '@korix/logger';
import { alsLogging } from '@korix/nodejs-server';

const logging = alsLogging({ sink: toSink(jsonReporter()) });
const app = createKori({ ...logging.options });
```

## License

MIT
