export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type Fields = Record<string, unknown>;

/** One log line: `time` (epoch ms), `level`, `msg`, then the merged fields. */
export type LogEntry = { time: number; level: LogLevel; msg: string; [field: string]: unknown };
