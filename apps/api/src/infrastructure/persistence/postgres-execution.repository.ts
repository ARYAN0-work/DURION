import type { Pool, PoolClient } from 'pg';
import { ExecutionOwnershipError } from '../../domain/execution/errors/execution-ownership-error.js';
import { ExecutionCancellationRequestedError } from '../../domain/execution/errors/execution-cancellation-requested-error.js';

import type {
  WorkflowExecution,
  StepExecution,
} from '../../domain/execution/execution.types.js';

import type {
  ExecutionOwnership,
} from '../../domain/execution/execution-ownership.js';

import type {
  ExecutionRepository,
  ClaimedExecution,
  ExecutionRecoveryCursor,
  CancellationRequestResult,
} from '../../application/ports/execution.repository.js';

export class PostgresExecutionRepository
  implements ExecutionRepository {

  constructor(private readonly pool: Pool) {}
  private async lockExecutionWithOwnership(
    client: PoolClient,
    executionId: string,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const result = await client.query(
      `SELECT status, worker_id, fencing_token::text AS fencing_token
       FROM workflow_executions
       WHERE id = $1
       FOR UPDATE`,
      [executionId]
    );

    if (result.rowCount !== 1) {
      throw new Error(`Execution ${executionId} not found`);
    }

    const execution = result.rows[0];

    if (execution.status !== 'RUNNING') {
      throw new Error(`Execution ${executionId} is not RUNNING`);
    }

    if (
      execution.worker_id !== ownership.workerId ||
      execution.fencing_token !== ownership.fencingToken
    ) {
      throw new ExecutionOwnershipError();
    }
  }


  async claimPendingExecution(
    executionId: string,
    workerId: string
  ): Promise<ClaimedExecution | null> {
    if (!workerId.trim()) {
      throw new Error('Worker ID cannot be empty');
    }

    const result = await this.pool.query(
      `
        UPDATE workflow_executions
        SET status = 'RUNNING',
            worker_id = $2,
            fencing_token = fencing_token + 1,
            updated_at = NOW()
        WHERE id = $1
          AND status = 'PENDING'
        RETURNING *, fencing_token::text AS fencing_token
      `,
      [executionId, workerId]
    );

    if (result.rowCount !== 1) {
      return null;
    }

    const row = result.rows[0];

    return {
      execution: {
        id: row.id,
        workflowId: row.workflow_id,
        status: row.status,
        currentStep: row.current_step,
        context: row.context,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      ownership: {
        workerId: row.worker_id,
        fencingToken: row.fencing_token,
      },
    };
  }

  async reclaimExecution(
    executionId: string,
    workerId: string
  ): Promise<ClaimedExecution | null> {
    if (!workerId.trim()) {
      throw new Error('Worker ID cannot be empty');
    }

    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const executionResult = await client.query(
        `SELECT status
         FROM workflow_executions
         WHERE id = $1
         FOR UPDATE`,
        [executionId]
      );

      if (
        executionResult.rowCount !== 1 ||
        executionResult.rows[0].status !== 'RUNNING'
      ) {
        await client.query('ROLLBACK');
        return null;
      }

      const result = await client.query(
        `UPDATE workflow_executions
         SET worker_id = $2,
             fencing_token = fencing_token + 1,
             updated_at = NOW()
         WHERE id = $1
           AND status = 'RUNNING'
         RETURNING *, fencing_token::text AS fencing_token`,
        [executionId, workerId]
      );

      if (result.rowCount !== 1) {
        await client.query('ROLLBACK');
        return null;
      }

      const row = result.rows[0];

      const claimed: ClaimedExecution = {
        execution: {
          id: row.id,
          workflowId: row.workflow_id,
          status: row.status,
          currentStep: row.current_step,
          context: row.context,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
        ownership: {
          workerId: row.worker_id,
          fencingToken: row.fencing_token,
        },
      };

      await client.query('COMMIT');

      return claimed;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async claimExecution(
    executionId: string,
    workerId: string
  ): Promise<ExecutionOwnership | null> {
    if (!workerId.trim()) {
      throw new Error('Worker ID cannot be empty');
    }

    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const executionResult = await client.query(
        `SELECT status
         FROM workflow_executions
         WHERE id = $1
         FOR UPDATE`,
        [executionId]
      );

      if (
        executionResult.rowCount !== 1 ||
        executionResult.rows[0].status !== 'RUNNING'
      ) {
        await client.query('ROLLBACK');
        return null;
      }

      const result = await client.query(
        `UPDATE workflow_executions
         SET worker_id = $2,
             fencing_token = fencing_token + 1,
             updated_at = NOW()
         WHERE id = $1
         RETURNING worker_id, fencing_token::text AS fencing_token`,
        [executionId, workerId]
      );

      const ownership: ExecutionOwnership = {
        workerId: result.rows[0].worker_id,
        fencingToken: result.rows[0].fencing_token,
      };

      await client.query('COMMIT');

      return ownership;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createExecution(
    execution: WorkflowExecution
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO workflow_executions
       (id, workflow_id, status, current_step, context,
        created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        execution.id,
        execution.workflowId,
        execution.status,
        execution.currentStep,
        JSON.stringify(execution.context),
        execution.createdAt,
        execution.updatedAt,
      ]
    );
  }

  async findExecutionById(
    id: string
  ): Promise<WorkflowExecution | null> {
    const result = await this.pool.query(
      `SELECT * FROM workflow_executions WHERE id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];

    return {
      id: row.id,
      workflowId: row.workflow_id,
      status: row.status,
      currentStep: row.current_step,
      context: row.context,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async findPendingExecutions(
    limit: number
  ): Promise<WorkflowExecution[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error('Execution query limit must be a positive integer');
    }

    const result = await this.pool.query(
      `
        SELECT *
        FROM workflow_executions
        WHERE status = 'PENDING'
        ORDER BY created_at ASC, id ASC
        LIMIT $1
      `,
      [limit]
    );

    return result.rows.map((row) => ({
      id: row.id,
      workflowId: row.workflow_id,
      status: row.status,
      currentStep: row.current_step,
      context: row.context,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async findRunningExecutions(
    limit: number,
    cursor?: ExecutionRecoveryCursor
  ): Promise<WorkflowExecution[]> {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error('Execution query limit must be a positive integer');
    }

    if (
      cursor &&
      (
        !(cursor.createdAt instanceof Date) ||
        !Number.isFinite(cursor.createdAt.getTime()) ||
        !cursor.id.trim()
      )
    ) {
      throw new Error('Execution recovery cursor is invalid');
    }

    const result = await this.pool.query(
      `
        SELECT *
        FROM workflow_executions
        WHERE status = 'RUNNING'
          AND (
            $2::timestamptz IS NULL
            OR (created_at, id) > ($2::timestamptz, $3::uuid)
          )
        ORDER BY created_at ASC, id ASC
        LIMIT $1
      `,
      [limit, cursor?.createdAt ?? null, cursor?.id ?? null]
    );

    return result.rows.map((row) => ({
      id: row.id,
      workflowId: row.workflow_id,
      status: row.status,
      currentStep: row.current_step,
      context: row.context,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async createStepExecution(
    step: StepExecution,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        step.executionId,
        ownership
      );

      const output =
        step.status === 'COMPLETED' ? step.output : null;

      const error =
        step.status === 'FAILED' ? step.error : null;

      const startedAt =
        step.status !== 'PENDING' ? step.startedAt ?? null : null;

      const completedAt =
        step.status === 'COMPLETED' || step.status === 'FAILED'
          ? step.completedAt ?? null
          : null;

      await client.query(
        `INSERT INTO step_executions
         (id, execution_id, step_id, step_name, status,
          input, output, error, retry_count,
          started_at, completed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          step.id,
          step.executionId,
          step.stepId,
          step.stepName,
          step.status,
          step.input ? JSON.stringify(step.input) : null,
          output ? JSON.stringify(output) : null,
          error,
          step.retryCount,
          startedAt,
          completedAt,
        ]
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async markStepRunning(
    executionId: string,
    stepId: string,
    input: Record<string, unknown>,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        executionId,
        ownership
      );

      const stepResult = await client.query(
        `UPDATE step_executions
         SET status = 'RUNNING',
             input = $3,
             started_at = NOW()
         WHERE execution_id = $1
           AND step_id = $2
           AND status = 'PENDING'`,
        [executionId, stepId, JSON.stringify(input)]
      );

      if (stepResult.rowCount !== 1) {
        throw new Error(
          `Step ${stepId} not found or cannot transition to RUNNING`
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async completeStep(
    step: Extract<StepExecution, { status: 'COMPLETED' }>,
    nextStep: number,
    updatedContext: Record<string, unknown>,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        step.executionId,
        ownership
      );

      const stepResult = await client.query(
        `UPDATE step_executions
         SET status = 'COMPLETED',
             output = $3,
             completed_at = NOW(),
             error = NULL
         WHERE execution_id = $1
           AND step_id = $2
           AND status = 'RUNNING'`,
        [
          step.executionId,
          step.stepId,
          JSON.stringify(step.output ?? {}),
        ]
      );

      if (stepResult.rowCount !== 1) {
        throw new Error(
          `Step ${step.stepId} not found or cannot transition to COMPLETED`
        );
      }

      const checkpointResult = await client.query(
        `UPDATE workflow_executions
         SET current_step = $2,
             context = $3,
             updated_at = NOW()
         WHERE id = $1
           AND status = 'RUNNING'`,
        [
          step.executionId,
          nextStep,
          JSON.stringify(updatedContext),
        ]
      );

      if (checkpointResult.rowCount !== 1) {
        throw new Error(
          `Execution ${step.executionId} cannot update its checkpoint`
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordStepRetry(
    executionId: string,
    stepId: string,
    error: string,
    ownership: ExecutionOwnership
  ): Promise<number> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        executionId,
        ownership
      );

      const stepResult = await client.query(
        `UPDATE step_executions
         SET retry_count = retry_count + 1,
             error = $3
         WHERE execution_id = $1
           AND step_id = $2
           AND status = 'RUNNING'
         RETURNING retry_count`,
        [executionId, stepId, error]
      );

      if (stepResult.rowCount !== 1) {
        throw new Error(
          `Step ${stepId} not found or cannot record retry`
        );
      }

      const retryCount = Number(stepResult.rows[0].retry_count);

      await client.query('COMMIT');

      return retryCount;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recoverRunningStep(
    executionId: string,
    stepId: string,
    ownership: ExecutionOwnership
  ): Promise<number> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        executionId,
        ownership
      );

      const stepResult = await client.query(
        `UPDATE step_executions
         SET retry_count = retry_count + 1,
             error = $3,
             started_at = NOW()
         WHERE execution_id = $1
           AND step_id = $2
           AND status = 'RUNNING'
         RETURNING retry_count`,
        [
          executionId,
          stepId,
          'Step interrupted by worker failure; recovered by a new worker',
        ]
      );

      if (stepResult.rowCount !== 1) {
        throw new Error(
          `Step ${stepId} not found or cannot be recovered`
        );
      }

      const retryCount = Number(stepResult.rows[0].retry_count);

      await client.query('COMMIT');

      return retryCount;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async failStep(
    executionId: string,
    stepId: string,
    error: string,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      await this.lockExecutionWithOwnership(
        client,
        executionId,
        ownership
      );

      const stepResult = await client.query(
        `UPDATE step_executions
         SET status = 'FAILED',
             error = $3,
             completed_at = NOW()
         WHERE execution_id = $1
           AND step_id = $2
           AND status = 'RUNNING'`,
        [executionId, stepId, error]
      );

      if (stepResult.rowCount !== 1) {
        throw new Error(
          `Step ${stepId} not found or cannot transition to FAILED`
        );
      }

      // Cancel every remaining active step after workflow failure.
      await client.query(
        `UPDATE step_executions
         SET status = 'CANCELLED',
             completed_at = NOW()
         WHERE execution_id = $1
           AND status IN ('PENDING', 'RUNNING')`,
        [executionId]
      );

      const failureResult = await client.query(
        `UPDATE workflow_executions
         SET status = 'FAILED',
             updated_at = NOW()
         WHERE id = $1
           AND status = 'RUNNING'`,
        [executionId]
      );

      if (failureResult.rowCount !== 1) {
        throw new Error(
          `Execution ${executionId} cannot transition to FAILED`
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async findCancellationRequestedExecutions(
    executionIds: string[],
  ): Promise<string[]> {
    if (executionIds.length === 0) {
      return [];
    }

    const result = await this.pool.query(
      `
        SELECT id
        FROM workflow_executions
        WHERE id = ANY($1::uuid[])
          AND status = 'RUNNING'
          AND cancellation_requested_at IS NOT NULL
      `,
      [executionIds],
    );

    return result.rows.map((row) => row.id);
  }

  async requestCancellation(
    executionId: string
  ): Promise<CancellationRequestResult> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const result = await client.query(
        `SELECT status, cancellation_requested_at
         FROM workflow_executions
         WHERE id = $1
         FOR UPDATE`,
        [executionId]
      );

      if (result.rowCount !== 1) {
        await client.query('COMMIT');
        return 'NOT_FOUND';
      }

      const execution = result.rows[0];

      if (execution.status === 'CANCELLED') {
        await client.query('COMMIT');
        return 'ALREADY_CANCELLED';
      }

      if (execution.status !== 'PENDING' && execution.status !== 'RUNNING') {
        await client.query('COMMIT');
        return 'NOT_CANCELLABLE';
      }

      if (execution.cancellation_requested_at !== null) {
        await client.query('COMMIT');
        return 'ALREADY_REQUESTED';
      }

      if (execution.status === 'PENDING') {
        await client.query(
          `UPDATE step_executions
           SET status = 'CANCELLED',
               completed_at = NOW()
           WHERE execution_id = $1
             AND status IN ('PENDING', 'RUNNING')`,
          [executionId]
        );

        await client.query(
          `UPDATE workflow_executions
           SET status = 'CANCELLED',
               cancellation_requested_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [executionId]
        );
      } else {
        await client.query(
          `UPDATE workflow_executions
           SET cancellation_requested_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [executionId]
        );
      }

      await client.query('COMMIT');
      return 'REQUESTED';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async finalizeCancellation(
    executionId: string,
    ownership: ExecutionOwnership
  ): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Lock and validate the current worker's fencing token.
      await this.lockExecutionWithOwnership(client, executionId, ownership);

      const result = await client.query(
        `SELECT cancellation_requested_at
         FROM workflow_executions
         WHERE id = $1`,
        [executionId]
      );

      if (result.rows[0].cancellation_requested_at === null) {
        throw new Error(
          `Execution ${executionId} has no cancellation request`
        );
      }

      await client.query(
        `UPDATE step_executions
         SET status = 'CANCELLED',
             completed_at = NOW()
         WHERE execution_id = $1
           AND status IN ('PENDING', 'RUNNING')`,
        [executionId]
      );

      await client.query(
        `UPDATE workflow_executions
         SET status = 'CANCELLED',
             updated_at = NOW()
         WHERE id = $1`,
        [executionId]
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async cancelExecution(executionId: string): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Lock the workflow row before checking its lifecycle state.
      const executionResult = await client.query(
        `SELECT status
         FROM workflow_executions
         WHERE id = $1
         FOR UPDATE`,
        [executionId]
      );

      if (executionResult.rowCount !== 1) {
        throw new Error(`Execution ${executionId} not found`);
      }

      const status = executionResult.rows[0].status;

      if (status !== 'PENDING' && status !== 'RUNNING') {
        throw new Error(
          `Cannot cancel execution with status ${status}`
        );
      }

      // Cancel every active step belonging to this execution.
      await client.query(
        `UPDATE step_executions
         SET status = 'CANCELLED',
             completed_at = NOW()
         WHERE execution_id = $1
           AND status IN ('PENDING', 'RUNNING')`,
        [executionId]
      );

      // Cancel the workflow itself.
      await client.query(
        `UPDATE workflow_executions
         SET status = 'CANCELLED',
             updated_at = NOW()
         WHERE id = $1`,
        [executionId]
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async findStepExecutions(
    executionId: string
  ): Promise<StepExecution[]> {
    const result = await this.pool.query(
      `SELECT * FROM step_executions
       WHERE execution_id = $1
       ORDER BY started_at ASC NULLS FIRST, id ASC`,
      [executionId]
    );

    return result.rows.map((row) => ({
      id: row.id,
      executionId: row.execution_id,
      stepId: row.step_id,
      stepName: row.step_name,
      status: row.status,
      input: row.input ?? undefined,
      output: row.output ?? undefined,
      error: row.error ?? undefined,
      retryCount: row.retry_count,
      startedAt: row.started_at ?? undefined,
      completedAt: row.completed_at ?? undefined,
    }));
  }

  async completeExecution(executionId: string, ownership: ExecutionOwnership): Promise<void> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Serialize completion and validate the current worker's fencing token.
      await this.lockExecutionWithOwnership(
        client,
        executionId,
        ownership
      );

      // Cancellation and completion serialize on the workflow row.
      const cancellationResult = await client.query(
        `SELECT cancellation_requested_at
         FROM workflow_executions
         WHERE id = $1`,
        [executionId]
      );

      if (cancellationResult.rows[0].cancellation_requested_at !== null) {
        throw new ExecutionCancellationRequestedError(executionId);
      }

      // Check unfinished steps after acquiring the workflow lock.
      const unfinishedStepsResult = await client.query(
        `SELECT EXISTS (
           SELECT 1
           FROM step_executions
           WHERE execution_id = $1
             AND status IN ('PENDING', 'RUNNING')
         ) AS has_unfinished_steps`,
        [executionId]
      );

      if (unfinishedStepsResult.rows[0].has_unfinished_steps) {
        throw new Error(
          `Cannot complete execution ${executionId}: unfinished steps remain`
        );
      }

      await client.query(
        `UPDATE workflow_executions
         SET status = 'COMPLETED',
             updated_at = NOW()
         WHERE id = $1`,
        [executionId]
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

}