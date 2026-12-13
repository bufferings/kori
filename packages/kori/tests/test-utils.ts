import { type KoriValidator, type Logger } from '../src/index.js';

/** A logger that records every line instead of printing it. */
export function memoryLogger(): { lines: { level: string; msg: string; data?: object }[]; factory: () => Logger } {
  const lines: { level: string; msg: string; data?: object }[] = [];
  const logger: Logger = {
    debug: (msg, data) => void lines.push({ level: 'debug', msg, ...(data && { data }) }),
    info: (msg, data) => void lines.push({ level: 'info', msg, ...(data && { data }) }),
    warn: (msg, data) => void lines.push({ level: 'warn', msg, ...(data && { data }) }),
    error: (msg, data) => void lines.push({ level: 'error', msg, ...(data && { data }) }),
    child: () => logger,
  };
  return { lines, factory: () => logger };
}

export const quiet = (): (() => Logger) => memoryLogger().factory;

export const req = (path: string, init?: RequestInit): Request => new Request(`http://localhost${path}`, init);

export const post = (path: string, body: string): Request =>
  req(path, { method: 'POST', body, headers: { 'content-type': 'application/json' } });

/** A minimal validator for core tests (the real one is @korix/std-schema-adapter, which depends on this package). */
export const testValidator: KoriValidator = {
  async validate(schema, value) {
    const r = await schema['~standard'].validate(value);
    return r.issues ? { ok: false, issues: r.issues } : { ok: true, value: r.value };
  },
};
