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
  ctx.log().debug('lookup', { id: ctx.req.param('id') });
  return ctx.res.json({ id: ctx.req.param('id') });
});
```

Through `ctx.log()` you get Kori's `Logger`, so data is a plain object. A logger you hold directly also takes lazy
data: a function that runs only if the line passes the level filter.

```typescript
import { createLogger } from '@korix/logger';

const log = createLogger({ level: 'info' })();
const loadStats = () => ({ hits: 1, misses: 0 });
log.debug('cache', () => ({ stats: loadStats() })); // not called: debug is below info
log.child({ job: 'sync' }).info('done', { count: 3 });
```

Each line is `{ time, level, msg, ...fields }`. Fields merge bindings, factory fields, `child()` fields, then the call's
data (later wins); `time`, `level` and `msg` cannot be overwritten. Error values at any depth, and anything under the
`error` key, go through `serializeError` (`{ name, message, stack, cause, errors, ...props }`) or your
`errorSerializer`. `createLogger` throws on an unknown `level`. A log call never throws because of its data: if lazy
data or a getter throws, the line is logged with `logError` set to the error message in place of its fields.

Reporters: `jsonReporter({ write? })` (default; one JSON line, safe with cycles and BigInt), `prettyReporter({ write?,
colors? })` (`HH:MM:SS.mmm LEVEL msg key=value ...`) and `silentReporter()`.

With `@korix/nodejs-server`, `toSink(reporter)` turns a reporter into an `alsLogging({ sink })` sink. `toSink` does
not filter by level: every line reaches the reporter, and a line without a `level` is logged as `info`.

```typescript
import { createKori } from '@korix/kori';
import { jsonReporter, toSink } from '@korix/logger';
import { alsLogging } from '@korix/nodejs-server';

const logging = alsLogging({ sink: toSink(jsonReporter()) });
const app = createKori({ ...logging.options });
```

## License

MIT
