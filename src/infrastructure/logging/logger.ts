import pino, { type Logger } from 'pino';

export interface LogMethod {
  (msg: string): void;
  (obj: Record<string, unknown>, msg?: string): void;
}

export interface AppLogger {
  debug: LogMethod;
  info: LogMethod;
  warn: LogMethod;
  error: LogMethod;
}

export interface CreateLoggerOptions {
  readonly level?: string;
  readonly enabled?: boolean;
  readonly name?: string;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  return pino({
    name: options.name ?? 'durion',
    level: options.level ?? process.env.LOG_LEVEL ?? 'info',
    enabled: options.enabled ?? true,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie'],
      censor: '[REDACTED]',
    },
  });
}
