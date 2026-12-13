import { type Reporter, jsonReporter } from './reporters.js';
import { serializeError } from './serialize-error.js';
import { type Fields, type LogEntry, type LogLevel } from './types.js';

/** Fields for one line, or a function returning them that runs only if the line passes the level filter. */
export type LogData = Fields | (() => Fields);

/** A Kori `Logger` whose log methods also take lazy data. */
export type StructuredLogger = Record<LogLevel, (msg: string, data?: LogData) => void> & {
  /** A logger that adds `fields` to every line. */
  child(fields: Fields): StructuredLogger;
};

export type LoggerOptions = {
  /** Lines below this level are dropped before any work. Default: `'info'`. */
  level?: LogLevel;
  /** Receives each entry. Default: `jsonReporter()`. */
  reporter?: Reporter;
  /** Fields added to every line. */
  bindings?: Fields;
  /** Applied to every Error field value and to the `error` field. Default: `serializeError`. */
  errorSerializer?: (error: unknown) => unknown;
};

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const noop = () => undefined;

function toEntry(time: number, level: LogLevel, msg: string, fields: Fields, ser: (e: unknown) => unknown): LogEntry {
  const rest: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key !== 'time' && key !== 'level' && key !== 'msg') {
      rest[key] = value instanceof Error || key === 'error' ? ser(value) : value;
    }
  }
  return { time, level, msg, ...rest };
}

/**
 * A structured logger factory for `createKori({ logger })`. Fields merge as bindings, factory fields, child fields,
 * then data (later wins); `time`, `level` and `msg` cannot be overwritten.
 */
export function createLogger(options: LoggerOptions = {}): (fields?: Fields) => StructuredLogger {
  const { level = 'info', reporter = jsonReporter(), bindings = {}, errorSerializer = serializeError } = options;
  const make = (fields: Fields): StructuredLogger => {
    const emit = (lv: LogLevel) =>
      RANK[lv] < RANK[level]
        ? noop
        : (msg: string, data?: LogData) => {
            const extra = typeof data === 'function' ? data() : data;
            reporter(toEntry(Date.now(), lv, msg, { ...fields, ...extra }, errorSerializer));
          };
    return {
      debug: emit('debug'),
      info: emit('info'),
      warn: emit('warn'),
      error: emit('error'),
      child: (more) => make({ ...fields, ...more }),
    };
  };
  return (fields = {}) => make({ ...bindings, ...fields });
}

/**
 * Turns a reporter into a sink for line-based loggers such as nodejs-server's `alsLogging({ sink })`. The line holds
 * `level` and `msg`; `time` is added if missing and Error fields are serialized as in `createLogger`.
 */
export function toSink(reporter: Reporter): (line: Fields) => void {
  return ({ time, level, msg, ...fields }) =>
    reporter(
      toEntry(typeof time === 'number' ? time : Date.now(), level as LogLevel, String(msg), fields, serializeError),
    );
}
