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

  const ownershipCache = new Map<string, Awaited<ReturnType<typeof repository.claimExecution>>>();

  async function claimOwnership(id: string) {
    if (ownershipCache.has(id)) {
      return ownershipCache.get(id)!;
    }

    const ownership = await repository.claimExecution(id, 'test-worker');

    if (!ownership) {
      throw new Error(`Could not claim test execution: ${id}`);
    }

    ownershipCache.set(id, ownership);
    return ownership;
  }

  let fixtureOwnership: Awaited<ReturnType<typeof claimOwnership>>;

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
    fixtureOwnership = await claimOwnership(executionId);
    ownershipCache.set(executionId, fixtureOwnership);
    await repository.createStepExecution(step, fixtureOwnership);
  });

  afterAll(async () => {
    await pool.query(
      'DELETE FROM workflow_executions WHERE id = $1',
      [executionId]
    );

    await pool.end();
  });

  it('atomically claims a pending execution and returns its ownership', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'atomic-pending-claim',
      status: 'PENDING',
      currentStep: 3,
      context: { userId: 101 },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const claim = await repository.claimPendingExecution(id, 'worker-1');

      expect(claim).not.toBeNull();
      expect(claim?.execution).toMatchObject({
        id,
        workflowId: 'atomic-pending-claim',
        status: 'RUNNING',
        currentStep: 3,
        context: { userId: 101 },
      });

      expect(claim?.ownership).toEqual({
        workerId: 'worker-1',
        fencingToken: '1',
      });

      const result = await pool.query(
        `SELECT status, worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [id]
      );

      expect(result.rows[0]).toEqual({
        status: 'RUNNING',
        worker_id: 'worker-1',
        fencing_token: '1',
      });
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('allows only one worker to claim a pending execution concurrently', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'concurrent-pending-claim',
      status: 'PENDING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const claims = await Promise.all([
        repository.claimPendingExecution(id, 'worker-1'),
        repository.claimPendingExecution(id, 'worker-2'),
      ]);

      const successfulClaims = claims.filter((claim) => claim !== null);

      expect(successfulClaims).toHaveLength(1);

      const claim = successfulClaims[0]!;

      expect(claim.ownership.fencingToken).toBe('1');

      const result = await pool.query(
        `SELECT status, worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [id]
      );

      expect(result.rows[0]).toEqual({
        status: 'RUNNING',
        worker_id: claim.ownership.workerId,
        fencing_token: '1',
      });
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('returns null when a pending execution is missing or no longer pending', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'already-running-claim',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await expect(
        repository.claimPendingExecution(randomUUID(), 'worker-1')
      ).resolves.toBeNull();

      await expect(
        repository.claimPendingExecution(id, 'worker-1')
      ).resolves.toBeNull();
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('rejects an empty worker ID when claiming a pending execution', async () => {
    await expect(
      repository.claimPendingExecution(randomUUID(), '  ')
    ).rejects.toThrow('Worker ID cannot be empty');
  });

  describe('reclaimExecution', () => {
    it('reclaims a RUNNING execution and returns updated ownership', async () => {
      const id = randomUUID();

      await repository.createExecution({
        id,
        workflowId: 'reclaim-running',
        status: 'RUNNING',
        currentStep: 2,
        context: { userId: 101 },
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      try {
        const previous = await repository.claimExecution(id, 'old-worker');
        const reclaimed = await repository.reclaimExecution(id, 'new-worker');

        expect(previous?.fencingToken).toBe('1');

        expect(reclaimed).not.toBeNull();
        expect(reclaimed?.execution).toMatchObject({
          id,
          workflowId: 'reclaim-running',
          status: 'RUNNING',
          currentStep: 2,
          context: { userId: 101 },
        });

        expect(reclaimed?.ownership).toEqual({
          workerId: 'new-worker',
          fencingToken: '2',
        });

        const result = await pool.query(
          `SELECT worker_id, fencing_token::text AS fencing_token
           FROM workflow_executions
           WHERE id = $1`,
          [id]
        );

        expect(result.rows[0]).toEqual({
          worker_id: 'new-worker',
          fencing_token: '2',
        });
      } finally {
        await pool.query(
          'DELETE FROM workflow_executions WHERE id = $1',
          [id]
        );
      }
    });

    it('returns null for missing executions', async () => {
      await expect(
        repository.reclaimExecution(randomUUID(), 'recovery-worker')
      ).resolves.toBeNull();
    });

    it('returns null for executions that are not RUNNING', async () => {
      const statuses = [
        'PENDING',
        'COMPLETED',
        'FAILED',
        'CANCELLED',
      ] as const;

      const ids = statuses.map(() => randomUUID());

      try {
        for (let index = 0; index < statuses.length; index++) {
          await repository.createExecution({
            id: ids[index],
            workflowId: `reclaim-${statuses[index].toLowerCase()}`,
            status: statuses[index],
            currentStep: 0,
            context: {},
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }

        for (const id of ids) {
          await expect(
            repository.reclaimExecution(id, 'recovery-worker')
          ).resolves.toBeNull();
        }
      } finally {
        for (const id of ids) {
          await pool.query(
            'DELETE FROM workflow_executions WHERE id = $1',
            [id]
          );
        }
      }
    });

    it('rejects an empty worker ID', async () => {
      await expect(
        repository.reclaimExecution(randomUUID(), '  ')
      ).rejects.toThrow('Worker ID cannot be empty');
    });

    it('serializes concurrent recovery transfers with distinct fencing tokens', async () => {
      const id = randomUUID();

      await repository.createExecution({
        id,
        workflowId: 'concurrent-recovery',
        status: 'RUNNING',
        currentStep: 0,
        context: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      try {
        const claims = await Promise.all([
          repository.reclaimExecution(id, 'recovery-worker-1'),
          repository.reclaimExecution(id, 'recovery-worker-2'),
        ]);

        expect(claims).not.toContain(null);

        const tokens = claims
          .map((claim) => claim!.ownership.fencingToken)
          .sort();

        expect(tokens).toEqual(['1', '2']);

        const latestClaim = claims.find(
          (claim) => claim?.ownership.fencingToken === '2'
        );

        const result = await pool.query(
          `SELECT worker_id, fencing_token::text AS fencing_token
           FROM workflow_executions
           WHERE id = $1`,
          [id]
        );

        expect(result.rows[0]).toEqual({
          worker_id: latestClaim!.ownership.workerId,
          fencing_token: '2',
        });
      } finally {
        await pool.query(
          'DELETE FROM workflow_executions WHERE id = $1',
          [id]
        );
      }
    });

    it('rejects writes using the previous ownership after recovery', async () => {
      const id = randomUUID();

      await repository.createExecution({
        id,
        workflowId: 'stale-recovery-owner',
        status: 'RUNNING',
        currentStep: 0,
        context: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const stepId = randomUUID();

      try {
        const oldOwnership = await repository.claimExecution(
          id,
          'old-worker'
        );

        expect(oldOwnership).not.toBeNull();

        const step: StepExecution = {
          id: stepId,
          executionId: id,
          stepId: 'stale-step',
          stepName: 'Stale Owner Test',
          status: 'PENDING',
          input: {},
          retryCount: 0,
        };

        await repository.createStepExecution(step, oldOwnership!);

        const reclaimed = await repository.reclaimExecution(
          id,
          'recovery-worker'
        );

        expect(reclaimed?.ownership.fencingToken).toBe('2');

        await expect(
          repository.markStepRunning(
            id,
            'stale-step',
            {},
            oldOwnership!
          )
        ).rejects.toThrow();
      } finally {
        await pool.query(
          'DELETE FROM workflow_executions WHERE id = $1',
          [id]
        );
      }
    });
  });

  it('increments fencing tokens across sequential ownership claims', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'sequential-ownership-claims',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const first = await repository.claimExecution(id, 'worker-1');
      const second = await repository.claimExecution(id, 'worker-2');

      expect(first).toEqual({
        workerId: 'worker-1',
        fencingToken: '1',
      });

      expect(second).toEqual({
        workerId: 'worker-2',
        fencingToken: '2',
      });

      const result = await pool.query(
        `SELECT worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [id]
      );

      expect(result.rows[0]).toEqual({
        worker_id: 'worker-2',
        fencing_token: '2',
      });
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('serializes concurrent ownership claims with distinct fencing tokens', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'concurrent-ownership-claims',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const claims = await Promise.all([
        repository.claimExecution(id, 'worker-1'),
        repository.claimExecution(id, 'worker-2'),
      ]);

      expect(claims).not.toContain(null);

      const tokens = claims
        .map((claim) => claim!.fencingToken)
        .sort();

      expect(tokens).toEqual(['1', '2']);

      const latestClaim = claims.find(
        (claim) => claim?.fencingToken === '2'
      );

      const result = await pool.query(
        `SELECT worker_id, fencing_token::text AS fencing_token
         FROM workflow_executions
         WHERE id = $1`,
        [id]
      );

      expect(result.rows[0]).toEqual({
        worker_id: latestClaim!.workerId,
        fencing_token: '2',
      });
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('rejects ownership claims for missing and cancelled executions', async () => {
    const missingId = randomUUID();
    const cancelledId = randomUUID();

    await repository.createExecution({
      id: cancelledId,
      workflowId: 'cancelled-ownership-claim',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await repository.cancelExecution(cancelledId);

      await expect(
        repository.claimExecution(missingId, 'worker-1')
      ).resolves.toBeNull();

      await expect(
        repository.claimExecution(cancelledId, 'worker-1')
      ).resolves.toBeNull();
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [cancelledId]
      );
    }
  });

  it('discovers pending executions in oldest-first order and respects the limit', async () => {
    const now = Date.now();

    const executions: WorkflowExecution[] = [
      {
        id: randomUUID(),
        workflowId: 'pending-discovery-oldest',
        status: 'PENDING',
        currentStep: 0,
        context: { order: 1 },
        createdAt: new Date(now - 3000),
        updatedAt: new Date(now - 3000),
      },
      {
        id: randomUUID(),
        workflowId: 'pending-discovery-middle',
        status: 'PENDING',
        currentStep: 0,
        context: { order: 2 },
        createdAt: new Date(now - 2000),
        updatedAt: new Date(now - 2000),
      },
      {
        id: randomUUID(),
        workflowId: 'pending-discovery-newest',
        status: 'PENDING',
        currentStep: 0,
        context: { order: 3 },
        createdAt: new Date(now - 1000),
        updatedAt: new Date(now - 1000),
      },
      {
        id: randomUUID(),
        workflowId: 'pending-discovery-running',
        status: 'RUNNING',
        currentStep: 0,
        context: {},
        createdAt: new Date(now - 4000),
        updatedAt: new Date(now - 4000),
      },
    ];

    const ids = executions.map((execution) => execution.id);

    try {
      for (const execution of executions) {
        await repository.createExecution(execution);
      }

      const discovered = await repository.findPendingExecutions(2);

      expect(discovered).toHaveLength(2);
      expect(discovered.map((execution) => execution.id)).toEqual([
        executions[0].id,
        executions[1].id,
      ]);

      expect(discovered.every((execution) => execution.status === 'PENDING')).toBe(true);

      const databaseState = await pool.query(
        `SELECT id, status, worker_id, fencing_token
         FROM workflow_executions
         WHERE id = ANY($1::uuid[])`,
        [ids]
      );

      for (const row of databaseState.rows) {
        const original = executions.find((execution) => execution.id === row.id);
        expect(row.status).toBe(original?.status);
        expect(row.worker_id).toBeNull();
        expect(Number(row.fencing_token)).toBe(0);
      }
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = ANY($1::uuid[])',
        [ids]
      );
    }
  });

  it('returns an empty array when no pending executions exist', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'completed-discovery-test',
      status: 'COMPLETED',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await expect(repository.findPendingExecutions(10)).resolves.toEqual([]);
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('rejects invalid pending execution query limits', async () => {
    const invalidLimits = [0, -1, 1.5, NaN, Infinity, -Infinity];

    for (const limit of invalidLimits) {
      await expect(repository.findPendingExecutions(limit))
        .rejects.toThrow('Execution query limit must be a positive integer');
    }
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

  it('rejects step creation after workflow cancellation', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'step-after-cancellation',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const ownership = await claimOwnership(id);

    try {
      await repository.cancelExecution(id);

      await expect(
        repository.createStepExecution({
          id: randomUUID(),
          executionId: id,
          stepId: 'late-step',
          stepName: 'Late Step',
          status: 'PENDING',
          input: {},
          retryCount: 0,
        }, ownership)
      ).rejects.toThrow('is not RUNNING');

      expect(
        await repository.findStepExecutions(id)
      ).toHaveLength(0);
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('serializes concurrent step creation and workflow cancellation', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'step-creation-cancellation-race',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const ownership = await claimOwnership(id);

    try {
      const results = await Promise.allSettled([
        repository.createStepExecution({
          id: randomUUID(),
          executionId: id,
          stepId: 'race-step',
          stepName: 'Race Step',
          status: 'PENDING',
          input: {},
          retryCount: 0,
        }, ownership),
        repository.cancelExecution(id),
      ]);

      expect(results[1].status).toBe('fulfilled');

      const execution = await repository.findExecutionById(id);
      const steps = await repository.findStepExecutions(id);

      expect(execution?.status).toBe('CANCELLED');

      if (results[0].status === 'fulfilled') {
        expect(steps).toHaveLength(1);
        expect(steps[0].status).toBe('CANCELLED');
      } else {
        expect(steps).toHaveLength(0);
      }
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('marks a step as running', async () => {
    await repository.markStepRunning(
      executionId,
      'step-1',
      { userId: 101 },
      fixtureOwnership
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
      { userId: 101, created: true },
      fixtureOwnership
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
  // Reset the previously completed fixture step to PENDING.
  await pool.query(
    `UPDATE step_executions
     SET status = 'PENDING',
         output = NULL,
         completed_at = NULL,
         started_at = NULL,
         error = NULL
     WHERE execution_id = $1 AND step_id = $2`,
    [executionId, 'step-1']
  );

  // Put the step back into RUNNING state.
  await repository.markStepRunning(
    executionId,
    'step-1',
    { userId: 101 }
  , fixtureOwnership);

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
      { corrupted: true },
      fixtureOwnership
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

  it('finds only running executions with durable cancellation requests', async () => {
    const requestedId = randomUUID();
    const runningId = randomUUID();
    const pendingId = randomUUID();
    const completedId = randomUUID();

    const ids = [requestedId, runningId, pendingId, completedId];

    try {
      for (const [index, id] of ids.entries()) {
        await repository.createExecution({
          id,
          workflowId: `cancellation-lookup-${index}`,
          status: index === 2 ? 'PENDING' : index === 3 ? 'COMPLETED' : 'RUNNING',
          currentStep: 0,
          context: {},
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      await repository.requestCancellation(requestedId);

      await expect(
        repository.findCancellationRequestedExecutions(ids),
      ).resolves.toEqual([requestedId]);

      await expect(
        repository.findCancellationRequestedExecutions([]),
      ).resolves.toEqual([]);
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = ANY($1::uuid[])',
        [ids],
      );
    }
  });

  it('immediately cancels a pending execution when cancellation is requested', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'request-cancel-pending',
      status: 'PENDING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await expect(repository.requestCancellation(id))
        .resolves.toBe('REQUESTED');

      const result = await pool.query(
        `SELECT status, cancellation_requested_at
         FROM workflow_executions WHERE id = $1`,
        [id]
      );

      expect(result.rows[0].status).toBe('CANCELLED');
      expect(result.rows[0].cancellation_requested_at).not.toBeNull();

      await expect(repository.requestCancellation(id))
        .resolves.toBe('ALREADY_CANCELLED');
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('records cancellation request without immediately cancelling a running execution', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'request-cancel-running',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await expect(repository.requestCancellation(id))
        .resolves.toBe('REQUESTED');

      const result = await pool.query(
        `SELECT status, cancellation_requested_at
         FROM workflow_executions WHERE id = $1`,
        [id]
      );

      expect(result.rows[0].status).toBe('RUNNING');
      expect(result.rows[0].cancellation_requested_at).not.toBeNull();
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('returns ALREADY_REQUESTED for a repeated running cancellation request', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'duplicate-cancellation-request',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await expect(repository.requestCancellation(id))
        .resolves.toBe('REQUESTED');

      await expect(repository.requestCancellation(id))
        .resolves.toBe('ALREADY_REQUESTED');
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('returns ALREADY_CANCELLED for an already cancelled execution', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'already-cancelled-request',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      await repository.cancelExecution(id);

      await expect(repository.requestCancellation(id))
        .resolves.toBe('ALREADY_CANCELLED');
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it.each(['COMPLETED', 'FAILED'] as const)(
    'returns NOT_CANCELLABLE for a %s execution',
    async (status) => {
      const id = randomUUID();

      await repository.createExecution({
        id,
        workflowId: 'terminal-cancellation-request',
        status,
        currentStep: 1,
        context: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      try {
        await expect(repository.requestCancellation(id))
          .resolves.toBe('NOT_CANCELLABLE');

        const execution = await repository.findExecutionById(id);
        expect(execution?.status).toBe(status);
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
      }
    }
  );

  it('returns NOT_FOUND for a missing execution', async () => {
    await expect(repository.requestCancellation(randomUUID()))
      .resolves.toBe('NOT_FOUND');
  });

  it('serializes concurrent cancellation requests for a running execution', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'concurrent-cancellation-requests',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const results = await Promise.all([
        repository.requestCancellation(id),
        repository.requestCancellation(id),
      ]);

      expect(results.sort()).toEqual([
        'ALREADY_REQUESTED',
        'REQUESTED',
      ]);

      const result = await pool.query(
        `SELECT status, cancellation_requested_at
         FROM workflow_executions WHERE id = $1`,
        [id]
      );

      expect(result.rows[0].status).toBe('RUNNING');
      expect(result.rows[0].cancellation_requested_at).not.toBeNull();
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('cancels a running workflow and only its active steps', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'cancellation-test',
      status: 'RUNNING',
      currentStep: 1,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'pending-step',
      stepName: 'Pending Step',
      status: 'PENDING',
      input: {},
      retryCount: 0,
    }, await claimOwnership(id));

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'running-step',
      stepName: 'Running Step',
      status: 'RUNNING',
      input: {},
      retryCount: 0,
      startedAt: new Date(),
    }, await claimOwnership(id));

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'completed-step',
      stepName: 'Completed Step',
      status: 'COMPLETED',
      input: {},
      output: { success: true },
      retryCount: 0,
      startedAt: new Date(),
      completedAt: new Date(),
    }, await claimOwnership(id));

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'failed-step',
      stepName: 'Failed Step',
      status: 'FAILED',
      input: {},
      error: 'Expected test failure',
      retryCount: 0,
      startedAt: new Date(),
      completedAt: new Date(),
    }, await claimOwnership(id));

    try {
      await repository.cancelExecution(id);

      const savedExecution = await repository.findExecutionById(id);
      const steps = await repository.findStepExecutions(id);

      expect(savedExecution?.status).toBe('CANCELLED');

      expect(
        steps.find((step) => step.stepId === 'pending-step')?.status
      ).toBe('CANCELLED');

      expect(
        steps.find((step) => step.stepId === 'running-step')?.status
      ).toBe('CANCELLED');

      expect(
        steps.find((step) => step.stepId === 'completed-step')?.status
      ).toBe('COMPLETED');

      expect(
        steps.find((step) => step.stepId === 'failed-step')?.status
      ).toBe('FAILED');
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('cancels a pending workflow', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'pending-cancellation-test',
      status: 'PENDING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    try {
      await repository.cancelExecution(id);

      const savedExecution = await repository.findExecutionById(id);

      expect(savedExecution?.status).toBe('CANCELLED');
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('rejects cancellation of a completed workflow', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'terminal-cancellation-test',
      status: 'COMPLETED',
      currentStep: 1,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    try {
      await expect(
        repository.cancelExecution(id)
      ).rejects.toThrow('Cannot cancel execution with status COMPLETED');

      const savedExecution = await repository.findExecutionById(id);

      expect(savedExecution?.status).toBe('COMPLETED');
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('cancels remaining active steps when a workflow fails', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'failure-cancels-remaining-steps',
      status: 'RUNNING',
      currentStep: 1,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const steps: StepExecution[] = [
      {
        id: randomUUID(),
        executionId: id,
        stepId: 'completed-step',
        stepName: 'Completed Step',
        status: 'COMPLETED',
        input: {},
        output: { success: true },
        retryCount: 0,
      },
      {
        id: randomUUID(),
        executionId: id,
        stepId: 'failed-step',
        stepName: 'Failed Step',
        status: 'RUNNING',
        input: {},
        retryCount: 0,
        startedAt: new Date(),
      },
      {
        id: randomUUID(),
        executionId: id,
        stepId: 'pending-step',
        stepName: 'Pending Step',
        status: 'PENDING',
        input: {},
        retryCount: 0,
      },
    ];

    try {
      for (const step of steps) {
        await repository.createStepExecution(step, await claimOwnership(step.executionId));
      }

      await repository.failStep(id, 'failed-step', 'Expected failure', await claimOwnership(id));

      const savedExecution = await repository.findExecutionById(id);
      const savedSteps = await repository.findStepExecutions(id);

      expect(savedExecution?.status).toBe('FAILED');

      expect(
        savedSteps.find((step) => step.stepId === 'completed-step')?.status
      ).toBe('COMPLETED');

      expect(
        savedSteps.find((step) => step.stepId === 'failed-step')?.status
      ).toBe('FAILED');

      expect(
        savedSteps.find((step) => step.stepId === 'pending-step')?.status
      ).toBe('CANCELLED');
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('serializes concurrent failure and cancellation', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'failure-cancellation-race',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'race-step',
      stepName: 'Race Step',
      status: 'RUNNING',
      input: {},
      retryCount: 0,
      startedAt: new Date(),
    }, await claimOwnership(id));

    try {
      const results = await Promise.allSettled([
        repository.failStep(id, 'race-step', 'Expected failure', await claimOwnership(id)),
        repository.cancelExecution(id),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1);

      expect(
        results.filter((result) => result.status === 'rejected')
      ).toHaveLength(1);

      const savedExecution = await repository.findExecutionById(id);
      const savedSteps = await repository.findStepExecutions(id);

      expect(['FAILED', 'CANCELLED']).toContain(savedExecution?.status);
      expect(savedSteps[0].status).toBe(savedExecution?.status);
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });


  it('serializes concurrent step completion and cancellation', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'completion-cancellation-race',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'race-step',
      stepName: 'Race Step',
      status: 'RUNNING',
      input: {},
      retryCount: 0,
      startedAt: new Date(),
    }, await claimOwnership(id));

    const completedStep: StepExecution = {
      id: randomUUID(),
      executionId: id,
      stepId: 'race-step',
      stepName: 'Race Step',
      status: 'COMPLETED',
      input: {},
      output: { success: true },
      retryCount: 0,
    };

    try {
      const results = await Promise.allSettled([
        repository.completeStep(completedStep, 1, { success: true }, await claimOwnership(completedStep.executionId)),
        repository.cancelExecution(id),
      ]);

      const completionSucceeded = results[0].status === 'fulfilled';
      const cancellationSucceeded = results[1].status === 'fulfilled';

      expect(cancellationSucceeded).toBe(true);

      const savedExecution = await repository.findExecutionById(id);
      const savedSteps = await repository.findStepExecutions(id);

      expect(savedExecution?.status).toBe('CANCELLED');

      if (completionSucceeded) {
        expect(savedSteps[0].status).toBe('COMPLETED');
        expect(savedExecution?.currentStep).toBe(1);
        expect(savedExecution?.context).toEqual({ success: true });
      } else {
        expect(savedSteps[0].status).toBe('CANCELLED');
        expect(savedExecution?.currentStep).toBe(0);
        expect(savedExecution?.context).toEqual({});
      }
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });



  it('rejects workflow completion while steps are unfinished', async () => {
    for (const status of ['PENDING', 'RUNNING'] as const) {
      const id = randomUUID();

      await repository.createExecution({
        id,
        workflowId: `unfinished-step-${status.toLowerCase()}`,
        status: 'RUNNING',
        currentStep: 0,
        context: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      try {
        await repository.createStepExecution({
          id: randomUUID(),
          executionId: id,
          stepId: 'unfinished-step',
          stepName: 'Unfinished Step',
          status,
          input: {},
          retryCount: 0,
          ...(status === 'RUNNING' ? { startedAt: new Date() } : {}),
        }, await claimOwnership(id));

        await expect(
          repository.completeExecution(id, await claimOwnership(id))
        ).rejects.toThrow('unfinished steps');

        const savedExecution = await repository.findExecutionById(id);
        expect(savedExecution?.status).toBe('RUNNING');
      } finally {
        await pool.query(
          'DELETE FROM workflow_executions WHERE id = $1',
          [id]
        );
      }
    }
  });

  it('serializes concurrent step creation and workflow completion', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'step-creation-completion-race',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const results = await Promise.allSettled([
        repository.createStepExecution({
          id: randomUUID(),
          executionId: id,
          stepId: 'race-step',
          stepName: 'Race Step',
          status: 'PENDING',
          input: {},
          retryCount: 0,
        }, await claimOwnership(id)),
        repository.completeExecution(id, await claimOwnership(id)),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1);

      const savedExecution = await repository.findExecutionById(id);
      const savedSteps = await repository.findStepExecutions(id);

      if (results[0].status === 'fulfilled') {
        // Step creation won: completion must reject unfinished work.
        expect(results[1].status).toBe('rejected');
        expect(savedExecution?.status).toBe('RUNNING');
        expect(savedSteps).toHaveLength(1);
        expect(savedSteps[0].status).toBe('PENDING');
      } else {
        // Completion won: step creation must reject the terminal workflow.
        expect(results[1].status).toBe('fulfilled');
        expect(savedExecution?.status).toBe('COMPLETED');
        expect(savedSteps).toHaveLength(0);
      }
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('completes a workflow when all steps are terminal', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'workflow-terminal-steps',
      status: 'RUNNING',
      currentStep: 3,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    try {
      const terminalSteps: StepExecution[] = [
        {
          id: randomUUID(),
          executionId: id,
          stepId: 'completed-step',
          stepName: 'Completed Step',
          status: 'COMPLETED',
          input: {},
          output: { success: true },
          retryCount: 0,
        },
        {
          id: randomUUID(),
          executionId: id,
          stepId: 'failed-step',
          stepName: 'Failed Step',
          status: 'FAILED',
          input: {},
          error: 'Expected test failure',
          retryCount: 0,
        },
        {
          id: randomUUID(),
          executionId: id,
          stepId: 'cancelled-step',
          stepName: 'Cancelled Step',
          status: 'CANCELLED',
          input: {},
          retryCount: 0,
          completedAt: new Date(),
        },
      ];

      for (const step of terminalSteps) {
        await repository.createStepExecution(step, await claimOwnership(step.executionId));
      }

      await expect(repository.completeExecution(id, await claimOwnership(id))).resolves.toBeUndefined();

      const savedExecution = await repository.findExecutionById(id);
      expect(savedExecution?.status).toBe('COMPLETED');

      const savedSteps = await repository.findStepExecutions(id);
      expect(savedSteps).toHaveLength(3);
      expect(savedSteps.every(
        (step) => ['COMPLETED', 'FAILED', 'CANCELLED'].includes(step.status)
      )).toBe(true);
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('serializes concurrent workflow completion and cancellation', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'workflow-completion-cancellation-race',
      status: 'RUNNING',
      currentStep: 1,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    try {
      const results = await Promise.allSettled([
        repository.completeExecution(id, await claimOwnership(id)),
        repository.cancelExecution(id),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1);

      expect(
        results.filter((result) => result.status === 'rejected')
      ).toHaveLength(1);

      const savedExecution = await repository.findExecutionById(id);
      const completionSucceeded = results[0].status === 'fulfilled';

      expect(savedExecution?.status).toBe(
        completionSucceeded ? 'COMPLETED' : 'CANCELLED',
      );
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('serializes concurrent step startup and workflow cancellation', async () => {
    const id = randomUUID();

    const fixture: WorkflowExecution = {
      id,
      workflowId: 'step-start-cancellation-race',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await repository.createExecution(fixture);

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'race-step',
      stepName: 'Race Step',
      status: 'PENDING',
      input: {},
      retryCount: 0,
    }, await claimOwnership(id));

    try {
      const results = await Promise.allSettled([
        repository.markStepRunning(id, 'race-step', { started: true }, await claimOwnership(id)),
        repository.cancelExecution(id),
      ]);

      expect(results[1].status).toBe('fulfilled');

      const savedExecution = await repository.findExecutionById(id);
      const savedSteps = await repository.findStepExecutions(id);
      const savedStep = savedSteps[0];

      expect(savedExecution?.status).toBe('CANCELLED');
      expect(savedStep.status).toBe('CANCELLED');

      if (savedStep.status !== 'CANCELLED') {
        throw new Error('Expected the step to be cancelled');
      }

      if (results[0].status === 'fulfilled') {
        expect(savedStep.input).toEqual({ started: true });
        expect(savedStep.startedAt).toBeInstanceOf(Date);
      } else {
        expect(savedStep.input).toEqual({});
        expect(savedStep.startedAt).toBeUndefined();
      }
    } finally {
      await pool.query(
        'DELETE FROM workflow_executions WHERE id = $1',
        [id]
      );
    }
  });

  it('increments and persists the retry count for a running step', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'record-step-retry',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'retry-step',
      stepName: 'Retry Step',
      status: 'RUNNING',
      input: {},
      retryCount: 0,
      startedAt: new Date(),
    }, await claimOwnership(id));

    try {
      expect(await repository.recordStepRetry(id, 'retry-step', 'First failure', await claimOwnership(id))).toBe(1);
      expect(await repository.recordStepRetry(id, 'retry-step', 'Second failure', await claimOwnership(id))).toBe(2);

      const saved = (await repository.findStepExecutions(id))[0];
      expect(saved.retryCount).toBe(2);
      expect(saved.status).toBe('RUNNING');
      if (saved.status === 'RUNNING') {
        expect(saved.error).toBe('Second failure');
      }
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('rejects retry recording for a non-running step', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'record-retry-pending',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'pending-step',
      stepName: 'Pending Step',
      status: 'PENDING',
      input: {},
      retryCount: 0,
    }, await claimOwnership(id));

    try {
      await expect(repository.recordStepRetry(id, 'pending-step', 'Failure', await claimOwnership(id))).rejects.toThrow();
      const saved = (await repository.findStepExecutions(id))[0];
      expect(saved.retryCount).toBe(0);
      expect(saved.status).toBe('PENDING');
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });

  it('rejects retry recording after workflow cancellation', async () => {
    const id = randomUUID();

    await repository.createExecution({
      id,
      workflowId: 'record-retry-cancelled',
      status: 'RUNNING',
      currentStep: 0,
      context: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await repository.createStepExecution({
      id: randomUUID(),
      executionId: id,
      stepId: 'retry-step',
      stepName: 'Retry Step',
      status: 'RUNNING',
      input: {},
      retryCount: 0,
      startedAt: new Date(),
    }, await claimOwnership(id));

    try {
      await repository.cancelExecution(id);
      await expect(repository.recordStepRetry(id, 'retry-step', 'Failure', await claimOwnership(id))).rejects.toThrow();

      const saved = (await repository.findStepExecutions(id))[0];
      expect(saved.status).toBe('CANCELLED');
      expect(saved.retryCount).toBe(0);
    } finally {
      await pool.query('DELETE FROM workflow_executions WHERE id = $1', [id]);
    }
  });


  describe('recoverRunningStep', () => {
    async function createRunningStep(
      workflowId: string,
      stepStatus: 'RUNNING' | 'PENDING' | 'COMPLETED' = 'RUNNING',
    ) {
      const id = randomUUID();
      const stepDatabaseId = randomUUID();
      const input = { userId: 42, operation: 'create-user' };

      await repository.createExecution({
        id,
        workflowId,
        status: 'RUNNING',
        currentStep: 0,
        context: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const ownership = await claimOwnership(id);

      const common = {
        id: stepDatabaseId,
        executionId: id,
        stepId: 'recovery-step',
        stepName: 'Recovery Step',
        input,
        retryCount: 2,
      };

      if (stepStatus === 'COMPLETED') {
        await repository.createStepExecution({
          ...common,
          status: 'COMPLETED',
          output: { success: true },
          startedAt: new Date(),
          completedAt: new Date(),
        }, ownership);
      } else if (stepStatus === 'RUNNING') {
        await repository.createStepExecution({
          ...common,
          status: 'RUNNING',
          startedAt: new Date(),
        }, ownership);
      } else {
        await repository.createStepExecution({
          ...common,
          status: 'PENDING',
        }, ownership);
      }

      return { id, stepDatabaseId, input, ownership };
    }

    it('recovers a RUNNING step and increments its retry count', async () => {
      const fixture = await createRunningStep('recover-running-step');

      try {
        const retryCount = await repository.recoverRunningStep(
          fixture.id,
          'recovery-step',
          fixture.ownership,
        );

        expect(retryCount).toBe(3);

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.status).toBe('RUNNING');
        expect(saved.retryCount).toBe(3);

        if (saved.status === 'RUNNING') {
          expect(saved.error).toContain('interrupted by worker failure');
        }
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });

    it('preserves the original step ID and input during recovery', async () => {
      const fixture = await createRunningStep('recover-preserves-step');

      try {
        await repository.recoverRunningStep(
          fixture.id,
          'recovery-step',
          fixture.ownership,
        );

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.id).toBe(fixture.stepDatabaseId);
        expect(saved.input).toEqual(fixture.input);
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });

    it('rejects recovery of a PENDING step without modifying it', async () => {
      const fixture = await createRunningStep(
        'recover-pending-step',
        'PENDING',
      );

      try {
        await expect(
          repository.recoverRunningStep(
            fixture.id,
            'recovery-step',
            fixture.ownership,
          ),
        ).rejects.toThrow();

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.status).toBe('PENDING');
        expect(saved.retryCount).toBe(2);
        expect(saved.input).toEqual(fixture.input);
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });

    it('rejects recovery of a COMPLETED step without modifying it', async () => {
      const fixture = await createRunningStep(
        'recover-completed-step',
        'COMPLETED',
      );

      try {
        await expect(
          repository.recoverRunningStep(
            fixture.id,
            'recovery-step',
            fixture.ownership,
          ),
        ).rejects.toThrow();

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.status).toBe('COMPLETED');
        expect(saved.retryCount).toBe(2);
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });

    it('rejects recovery using stale ownership', async () => {
      const fixture = await createRunningStep('recover-stale-owner');

      try {
        const reclaimed = await repository.reclaimExecution(
          fixture.id,
          'replacement-worker',
        );

        expect(reclaimed).not.toBeNull();

        await expect(
          repository.recoverRunningStep(
            fixture.id,
            'recovery-step',
            fixture.ownership,
          ),
        ).rejects.toThrow();

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.status).toBe('RUNNING');
        expect(saved.retryCount).toBe(2);
        expect(reclaimed?.ownership.fencingToken).toBe('2');
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });

    it('rejects recovery after workflow cancellation', async () => {
      const fixture = await createRunningStep('recover-cancelled-workflow');

      try {
        await repository.cancelExecution(fixture.id);

        await expect(
          repository.recoverRunningStep(
            fixture.id,
            'recovery-step',
            fixture.ownership,
          ),
        ).rejects.toThrow();

        const saved = (await repository.findStepExecutions(fixture.id))[0];

        expect(saved.status).toBe('CANCELLED');
        expect(saved.retryCount).toBe(2);
      } finally {
        await pool.query('DELETE FROM workflow_executions WHERE id = $1', [fixture.id]);
      }
    });
  });


});
