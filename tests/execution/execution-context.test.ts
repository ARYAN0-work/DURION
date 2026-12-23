import { describe, expect, it } from 'vitest';

import { cloneExecutionContext } from '../../src/domain/execution/execution-context.js';

describe('cloneExecutionContext', () => {
  it('should reject non-object root contexts', () => {
    expect(() =>
      cloneExecutionContext([] as never),
    ).toThrow(/plain object/);

    expect(() =>
      cloneExecutionContext('hello' as never),
    ).toThrow(/plain object/);

    expect(() =>
      cloneExecutionContext(42 as never),
    ).toThrow(/plain object/);

    expect(() =>
      cloneExecutionContext(null as never),
    ).toThrow(/plain object/);
  });

  it('should clone valid nested JSON-compatible data', () => {
    const context = {
      user: {
        name: 'Aryan',
        active: true,
      },
      scores: [10, 20, 30],
      metadata: null,
    };

    const cloned = cloneExecutionContext(context);

    expect(cloned).toEqual(context);
    expect(cloned).not.toBe(context);
    expect(cloned.user).not.toBe(context.user);
    expect(cloned.scores).not.toBe(context.scores);
  });

  it('should reject undefined values', () => {
    expect(() =>
      cloneExecutionContext({ value: undefined }),
    ).toThrow(/unsupported type/);
  });

  it('should reject bigint values', () => {
    expect(() =>
      cloneExecutionContext({ value: BigInt(10) }),
    ).toThrow(/unsupported type/);
  });

  it('should reject non-finite numbers', () => {
    expect(() =>
      cloneExecutionContext({ value: NaN }),
    ).toThrow(/finite/);

    expect(() =>
      cloneExecutionContext({ value: Infinity }),
    ).toThrow(/finite/);
  });

  it('should reject Date instances', () => {
    expect(() =>
      cloneExecutionContext({ value: new Date() }),
    ).toThrow(/plain object/);
  });

  it('should reject Map and Set instances', () => {
    expect(() =>
      cloneExecutionContext({ value: new Map() }),
    ).toThrow(/plain object/);

    expect(() =>
      cloneExecutionContext({ value: new Set() }),
    ).toThrow(/plain object/);
  });

  it('should reject functions and symbols', () => {
    expect(() =>
      cloneExecutionContext({ value: () => 'hello' }),
    ).toThrow(/unsupported type/);

    expect(() =>
      cloneExecutionContext({ value: Symbol('test') }),
    ).toThrow(/unsupported type/);
  });

  it('should reject circular references', () => {
    const context: Record<string, unknown> = {};
    context.self = context;

    expect(() =>
      cloneExecutionContext(context),
    ).toThrow(/circular reference/);
  });

  it('should reject sparse arrays', () => {
    const sparse = new Array(3);

    expect(() =>
      cloneExecutionContext({ values: sparse }),
    ).toThrow(/sparse/);
  });

  it('should allow repeated references that are not circular', () => {
    const shared = { value: 42 };

    const cloned = cloneExecutionContext({
      first: shared,
      second: shared,
    });

    expect(cloned.first).toEqual({ value: 42 });
    expect(cloned.second).toEqual({ value: 42 });
  });
});
