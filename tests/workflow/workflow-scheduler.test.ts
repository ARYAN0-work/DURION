import { describe, expect, it } from 'vitest';

import { WorkflowScheduler } from '../../src/application/services/workflow-scheduler.js';
import type { WorkflowStep } from '../../src/domain/workflow/workflow.types.js';

type Context = Record<string, unknown>;

const createStep = (
  id: string,
  dependsOn?: readonly string[],
): WorkflowStep<Context> => ({
  id,
  name: `Step ${id}`,
  dependsOn,
  execute: async (context) => context,
});

describe('WorkflowScheduler', () => {
  const scheduler = new WorkflowScheduler();

  it('should return the first step for a legacy sequential workflow', () => {
    const steps = [
      createStep('A'),
      createStep('B'),
      createStep('C'),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(),
    );

    expect(ready.map((step) => step.id)).toEqual(['A']);
  });

  it('should preserve sequential execution for legacy workflows', () => {
    const steps = [
      createStep('A'),
      createStep('B'),
      createStep('C'),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(['A']),
    );

    expect(ready.map((step) => step.id)).toEqual(['B']);
  });

  it('should return independent root steps', () => {
    const steps = [
      createStep('A', []),
      createStep('B', []),
      createStep('C', ['A', 'B']),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(),
    );

    expect(ready.map((step) => step.id)).toEqual(['A', 'B']);
  });

  it('should wait until all dependencies are completed', () => {
    const steps = [
      createStep('A', []),
      createStep('B', []),
      createStep('C', ['A', 'B']),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(['A']),
    );

    expect(ready.map((step) => step.id)).toEqual(['B']);
  });

  it('should schedule a dependent step after all dependencies complete', () => {
    const steps = [
      createStep('A', []),
      createStep('B', []),
      createStep('C', ['A', 'B']),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(['A', 'B']),
    );

    expect(ready.map((step) => step.id)).toEqual(['C']);
  });

  it('should not schedule completed steps again', () => {
    const steps = [
      createStep('A', []),
      createStep('B', ['A']),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(['A', 'B']),
    );

    expect(ready).toEqual([]);
  });

  it('should not schedule currently running steps again', () => {
    const steps = [
      createStep('A', []),
      createStep('B', []),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(),
      new Set(['A']),
    );

    expect(ready.map((step) => step.id)).toEqual(['B']);
  });

  it('should preserve workflow definition order', () => {
    const steps = [
      createStep('C', []),
      createStep('A', []),
      createStep('B', []),
    ];

    const ready = scheduler.getReadySteps(
      steps,
      new Set(),
    );

    expect(ready.map((step) => step.id)).toEqual([
      'C',
      'A',
      'B',
    ]);
  });
});
