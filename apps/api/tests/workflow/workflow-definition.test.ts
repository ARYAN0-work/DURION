import { describe, expect, it } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

describe('WorkflowDefinition', () => {
  const createStep = (retry?: unknown) => ({
    id: 'step-1',
    name: 'Test step',
    execute: async (context: Record<string, unknown>) => context,
    ...(retry !== undefined ? { retry } : {}),
  });

  const createWorkflow = (step: ReturnType<typeof createStep>) =>
    new WorkflowDefinition('workflow-1', 'Test workflow', [step as WorkflowStep]);

  it('rejects an invalid workflow during construction', () => {
    expect(() => new WorkflowDefinition('', 'User Registration', [])).toThrow();
  });

  it('accepts a valid retry policy', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: 3,
      initialDelayMs: 1000,
      maxDelayMs: 10000,
    }))).not.toThrow();
  });

  it('accepts a step without a retry policy', () => {
    expect(() => createWorkflow(createStep())).not.toThrow();
  });

  it('accepts zero retries', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: 0,
      initialDelayMs: 0,
      maxDelayMs: 0,
    }))).not.toThrow();
  });

  it('rejects negative maxRetries', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: -1,
      initialDelayMs: 1000,
      maxDelayMs: 10000,
    }))).toThrow();
  });

  it('rejects fractional maxRetries', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: 1.5,
      initialDelayMs: 1000,
      maxDelayMs: 10000,
    }))).toThrow();
  });

  it('rejects negative delay values', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: 3,
      initialDelayMs: -1,
      maxDelayMs: 10000,
    }))).toThrow();

    expect(() => createWorkflow(createStep({
      maxRetries: 3,
      initialDelayMs: 1000,
      maxDelayMs: -1,
    }))).toThrow();
  });

  it('rejects maxDelayMs smaller than initialDelayMs', () => {
    expect(() => createWorkflow(createStep({
      maxRetries: 3,
      initialDelayMs: 5000,
      maxDelayMs: 1000,
    }))).toThrow();
  });
});
