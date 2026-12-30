/**
 * JSON-compatible values supported by workflow execution contexts.
 *
 * Contexts are persisted through PostgreSQL JSONB, so values must
 * survive JSON serialization without losing information.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * Checks whether a value can safely be represented as JSON.
 *
 * Rejects:
 * - undefined, bigint, symbol and function values
 * - NaN and Infinity
 * - Date, Map, Set and other non-plain objects
 * - circular references
 * - sparse arrays
 */
function validateJsonValue(
  value: unknown,
  path: string,
  ancestors: WeakSet<object>,
): asserts value is JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Invalid JSON value at ${path}: number must be finite`);
    }

    return;
  }

  if (typeof value !== 'object') {
    throw new TypeError(`Invalid JSON value at ${path}: unsupported type`);
  }

  if (ancestors.has(value)) {
    throw new TypeError(`Invalid JSON value at ${path}: circular reference`);
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      const keys = Reflect.ownKeys(value);

      if (
        keys.length !== value.length + 1 ||
        keys.some((key) => typeof key === 'symbol')
      ) {
        throw new TypeError(`Invalid JSON value at ${path}: sparse or extended array`);
      }

      for (let index = 0; index < value.length; index++) {
        const key = String(index);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);

        if (!descriptor) {
          throw new TypeError(`Invalid JSON value at ${path}[${index}]: sparse array`);
        }

        if (!descriptor.enumerable || !('value' in descriptor)) {
          throw new TypeError(`Invalid JSON value at ${path}[${index}]: expected a data property`);
        }

        validateJsonValue(
          descriptor.value,
          `${path}[${index}]`,
          ancestors,
        );
      }

      return;
    }

    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`Invalid JSON value at ${path}: expected a plain object`);
    }

    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'symbol') {
        throw new TypeError(`Invalid JSON value at ${path}: symbol keys are not supported`);
      }

      const descriptor = Object.getOwnPropertyDescriptor(value, key);

      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`Invalid JSON value at ${path}.${key}: expected a data property`);
      }

      validateJsonValue(
        descriptor.value,
        `${path}.${key}`,
        ancestors,
      );
    }
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Validates and creates an independent copy of workflow execution data.
 *
 * Workflow contexts must contain JSON-compatible values because they
 * are persisted through PostgreSQL JSONB.
 */
export function cloneExecutionContext<
  TContext extends Record<string, unknown>
>(context: TContext): TContext {
  if (
    context === null ||
    typeof context !== 'object' ||
    Array.isArray(context)
  ) {
    throw new TypeError(
      'Invalid JSON value at context: expected a plain object',
    );
  }

  const prototype = Object.getPrototypeOf(context);

  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(
      'Invalid JSON value at context: expected a plain object',
    );
  }

  validateJsonValue(context, 'context', new WeakSet());

  return structuredClone(context);
}
