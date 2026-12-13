import { type LogEntry, type LogLevel } from './types.js';

/** Receives each log line that passed the level filter. */
export type Reporter = (entry: LogEntry) => void;

type WriteOptions = {
  /** Where each formatted line goes. Default: `console.log`. */
  write?: (line: string) => void;
};

// eslint-disable-next-line no-console -- the default reporters write to stdout
const consoleWrite = (line: string) => console.log(line);

/** JSON.stringify that never throws on cycles (`'[Circular]'`) or BigInt (decimal string). */
function safeStringify(value: unknown): string | undefined {
  const ancestors: unknown[] = [];
  return JSON.stringify(value, function (this: unknown, _key, v: unknown) {
    if (typeof v === 'bigint') {
      return v.toString();
    }
    if (typeof v !== 'object' || v === null) {
      return v;
    }
    while (ancestors.length > 0 && ancestors.at(-1) !== this) {
      ancestors.pop();
    }
    if (ancestors.includes(v)) {
      return '[Circular]';
    }
    ancestors.push(v);
    return v;
  });
}

/** One JSON line per entry. Never throws: cycles become `'[Circular]'`, BigInt a string. */
export function jsonReporter(options: WriteOptions = {}): Reporter {
  const write = options.write ?? consoleWrite;
  return (entry) => {
    let line: string;
    try {
      line = safeStringify(entry) ?? '';
    } catch (e) {
      const { time, level, msg } = entry;
      line = JSON.stringify({ time, level, msg, logError: e instanceof Error ? e.message : String(e) });
    }
    write(line);
  };
}

const COLORS: Record<LogLevel, number> = { debug: 36, info: 32, warn: 33, error: 31 };
const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const clock = (time: number) => {
  const d = new Date(time);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
};
const show = (v: unknown): string => {
  if (typeof v === 'string' && /^[^\s"=]+$/.test(v)) {
    return v;
  }
  if (typeof v === 'bigint') {
    return v.toString();
  }
  try {
    return safeStringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};

/** One human-readable line per entry: `HH:MM:SS.mmm LEVEL msg key=value ...` (local time). Colors are off by default. */
export function prettyReporter(options: WriteOptions & { colors?: boolean } = {}): Reporter {
  const write = options.write ?? consoleWrite;
  return ({ time, level, msg, ...fields }) => {
    const name = String(level ?? 'info').toUpperCase();
    const color = Object.hasOwn(COLORS, level) ? COLORS[level] : 0;
    const parts = [clock(time), options.colors ? `\u001B[${color}m${name}\u001B[0m` : name, msg];
    for (const [key, value] of Object.entries(fields)) {
      parts.push(`${key}=${show(value)}`);
    }
    write(parts.join(' '));
  };
}

/** Drops every entry. */
export function silentReporter(): Reporter {
  return () => undefined;
}
