import type { JsonObject } from '../features/executions/types/execution.types';

export type JsonParseResult =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly error: string };

function isPlainJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseExecutionContextJson(raw: string): JsonParseResult {
  if (raw.trim().length === 0) {
    return {
      ok: false,
      error: 'Context JSON cannot be empty. Provide a JSON object such as {}.',
    };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Invalid JSON syntax: ${error.message}`
          : 'Invalid JSON syntax.',
    };
  }

  if (!isPlainJsonObject(parsed)) {
    return {
      ok: false,
      error: 'Execution context must be a JSON object (e.g. { "key": "value" }).',
    };
  }

  return { ok: true, value: parsed };
}

export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function formatTimestamp(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);

  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }

  return dateFormatter.format(date);
}
