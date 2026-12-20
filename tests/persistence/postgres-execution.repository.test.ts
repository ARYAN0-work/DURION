import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pool } from '../../src/infrastructure/persistence/database.js';
import { PostgresExecutionRepository } from '../../src/infrastructure/persistence/postgres-execution.repository.js';

import type {
  WorkflowExecution,
  StepExecution,
} from '../../src/domain/execution/execution.types.js';

describe('PostgresExecutionRepository', () => {
  const repository = new PostgresExecutionRepository(pool);

  const executionId = randomUUID();
  const stepId = randomUUID();

  const execution: WorkflowExecution = {
    id: executionId,
    workflowId: 'test-workflow',
    status: 'RUNNING',
    currentStep: 0,
    context: { userId: 101 },
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const step: StepExecution = {
    id: stepId,
    executionId,
    stepId: 'step-1',
    stepName: 'Create User',
    status: 'PENDING',
    input: { userId: 101 },
    retryCount: 0,
  };

  beforeAll(async () => {
    await repository.createExecution(execution);
    await repository.createStepExecution(step);
  });

  afterAll(async () => {
    await pool.query(
      'DELETE FROM workflow_executions WHERE id = $1',
      [executionId]
    );

    await pool.end();
  });

  it('creates and retrieves a workflow execution', async () => {
    const result = await repository.findExecutionById(executionId);

    expect(result).not.toBeNull();
    expect(result?.workflowId).toBe('test-workflow');
    expect(result?.context).toEqual({ userId: 101 });
  });

  it('creates and retrieves step execution history', async () => {
    const steps = await repository.findStepExecutions(executionId);

    expect(steps).toHaveLength(1);
    expect(steps[0].stepId).toBe('step-1');
    expect(steps[0].status).toBe('PENDING');
  });

  it('marks a step as running', async () => {
    await repository.markStepRunning(
      executionId,
      'step-1',
      { userId: 101 }
    );

    const steps = await repository.findStepExecutions(executionId);

    expect(steps[0].status).toBe('RUNNING');
    expect(steps[0].input).toEqual({ userId: 101 });
  });

  it('completes a step and updates the checkpoint', async () => {
    const completedStep: StepExecution = {
      ...step,
      status: 'COMPLETED',
      input: { userId: 101 },
      output: { userId: 101, created: true },
    };

    await repository.completeStep(
      completedStep,
      1,
      { userId: 101, created: true }
    );

    const savedExecution =
      await repository.findExecutionById(executionId);

    const savedSteps =
      await repository.findStepExecutions(executionId);

    expect(savedExecution?.currentStep).toBe(1);

    expect(savedExecution?.context).toEqual({
      userId: 101,
      created: true,
    });

    expect(savedSteps[0].status).toBe('COMPLETED');
  });

  it('rolls back step completion when checkpoint update fails', async () => {
  // Put the step back into RUNNING state.
  await repository.markStepRunning(
    executionId,
    'step-1',
    { userId: 101 }
  );

  const completedStep: StepExecution = {
    ...step,
    status: 'COMPLETED',
    input: { userId: 101 },
    output: { userId: 101, created: true },
  };

  // Negative currentStep violates our database CHECK constraint.
  await expect(
    repository.completeStep(
      completedStep,
      -1,
      { corrupted: true }
    )
  ).rejects.toThrow();

  const savedExecution =
    await repository.findExecutionById(executionId);

  const savedSteps =
    await repository.findStepExecutions(executionId);

  // The first UPDATE must also have been rolled back.
  expect(savedSteps[0].status).toBe('RUNNING');

  // The workflow checkpoint must remain unchanged.
  expect(savedExecution?.currentStep).toBe(1);

  expect(savedExecution?.context).toEqual({
    userId: 101,
    created: true,
  });
});
});