import { AsyncLocalStorage } from 'node:async_hooks';

import { type Logger, type LoggerFactory, type WrapRequest } from '@korix/kori';

type Fields = Record<string, unknown>;

export type AlsLoggingOptions = {
  /** Receives each log line. Default: one JSON line per log on stdout. */
  sink?: (line: Fields) => void;
};

/**
 * Request-scoped logging over AsyncLocalStorage. Spread `options` into createKori; `currentLog()` then carries the
 * current request's fields (traceId from `x-trace-id` or a random UUID, plus annotate()d fields) anywhere below it.
 */
export function alsLogging(opts: AlsLoggingOptions = {}): {
  options: { logger: LoggerFactory; wrapRequest: WrapRequest };
  currentLog(): Logger;
  annotate(fields: Fields): void;
} {
  const sink = opts.sink ?? ((line: Fields) => void process.stdout.write(`${JSON.stringify(line)}\n`));
  const als = new AsyncLocalStorage<Fields>();
  const make = (fields: Fields): Logger => {
    const emit = (level: string) => (msg: string, data?: Fields) =>
      sink({ level, msg, ...als.getStore(), ...fields, ...data });
    return {
      debug: emit('debug'),
      info: emit('info'),
      warn: emit('warn'),
      error: emit('error'),
      child: (more) => make({ ...fields, ...more }),
    };
  };
  return {
    options: {
      logger: make,
      wrapRequest: (request, run) =>
        als.run({ traceId: request.headers.get('x-trace-id') ?? crypto.randomUUID() }, run),
    },
    currentLog: () => make({}),
    /** Adds fields to every later line of the current request (e.g. userId after auth). No-op outside a request. */
    annotate: (fields) => void Object.assign(als.getStore() ?? {}, fields),
  };
}
