import { cloneExecutionContext } from '../execution-context.js';
import type { StepExecution } from '../execution.types.js';
import type { Clock } from '../../clock.js';

export interface StepExecutionProps {
  readonly id: string;
  readonly executionId: string;
  readonly stepId: string;
  readonly stepName: string;
  readonly retryCount: number;
  readonly input: Record<string, unknown>;
}

export class StepExecutionEntity {
  readonly id: string;
  readonly executionId: string;
  readonly stepId: string;
  readonly stepName: string;
  private _retryCount: number;

  private _status: StepExecution['status'] = 'PENDING';
  private _input: Record<string, unknown>;
  private _output?: Record<string, unknown>;
  private _error?: string;
  private _startedAt?: Date;
  private _completedAt?: Date;

  constructor(
    props: StepExecutionProps,
    private readonly clock: Clock,
  ) {
    this.id = props.id;
    this.executionId = props.executionId;
    this.stepId = props.stepId;
    this.stepName = props.stepName;
    this._retryCount = props.retryCount;
    this._input = cloneExecutionContext(props.input);
  }

  get retryCount(): number {
    return this._retryCount;
  }

  get status(): StepExecution['status'] {
    return this._status;
  }

  get input(): Record<string, unknown> {
    return cloneExecutionContext(this._input);
  }

  get output(): Record<string, unknown> | undefined {
    return this._output ? cloneExecutionContext(this._output) : undefined;
  }

  get error(): string | undefined {
    return this._error;
  }

  get startedAt(): Date | undefined {
    return this._startedAt ? new Date(this._startedAt) : undefined;
  }

  get completedAt(): Date | undefined {
    return this._completedAt ? new Date(this._completedAt) : undefined;
  }

  start(): void {
    if (this._status !== 'PENDING') {
      throw new Error('Only pending steps can be started');
    }

    this._status = 'RUNNING';
    this._startedAt = this.clock.now();
  }

  recordRetry(retryCount: number, error: string): void {
    if (this._status !== 'RUNNING') {
      throw new Error('Only running steps can record retries');
    }

    if (!Number.isInteger(retryCount) || retryCount !== this._retryCount + 1) {
      throw new Error('Retry count must increment sequentially');
    }

    this._retryCount = retryCount;
    this._error = error;
  }

  complete(output: Record<string, unknown>): void {
    if (this._status !== 'RUNNING') {
      throw new Error('Only running steps can be completed');
    }

    this._status = 'COMPLETED';
    this._output = cloneExecutionContext(output);
    this._completedAt = this.clock.now();
  }

  fail(error: string): void {
    if (this._status !== 'RUNNING') {
      throw new Error('Only running steps can be failed');
    }

    this._status = 'FAILED';
    this._error = error;
    this._completedAt = this.clock.now();
  }

  cancel(): void {
    if (this._status !== 'PENDING' && this._status !== 'RUNNING') {
      throw new Error('Only pending or running steps can be cancelled');
    }

    this._status = 'CANCELLED';
    this._completedAt = this.clock.now();
  }

  toSnapshot(): StepExecution {
    const base = {
      id: this.id,
      executionId: this.executionId,
      stepId: this.stepId,
      stepName: this.stepName,
      retryCount: this.retryCount,
      input: this.input,
    };

    switch (this._status) {
      case 'PENDING':
        return {
          ...base,
          status: 'PENDING',
        };

      case 'RUNNING':
        return {
          ...base,
          status: 'RUNNING',
          startedAt: this.startedAt,
          ...(this._error !== undefined ? { error: this._error } : {}),
        };

      case 'COMPLETED':
        return {
          ...base,
          status: 'COMPLETED',
          output: this.output!,
          startedAt: this.startedAt,
          completedAt: this.completedAt,
        };

      case 'FAILED':
        return {
          ...base,
          status: 'FAILED',
          error: this._error!,
          startedAt: this.startedAt,
          completedAt: this.completedAt,
        };

      case 'CANCELLED':
        return {
          ...base,
          status: 'CANCELLED',
          startedAt: this.startedAt,
          completedAt: this.completedAt!,
        };
    }
  }
}
