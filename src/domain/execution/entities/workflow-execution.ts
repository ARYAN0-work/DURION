import { cloneExecutionContext } from '../execution-context.js';
import type { WorkflowStatus } from '../../workflow/workflow.types.js';
import type { Clock } from '../../clock.js';
import type {
  WorkflowExecution as WorkflowExecutionSnapshot,
} from '../execution.types.js';
export interface WorkflowExecutionProps {
  readonly id: string;
  readonly workflowId: string;
  readonly status: WorkflowStatus;
  readonly currentStep: number;
  readonly context: Record<string, unknown>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export class WorkflowExecution {
  readonly id: string;
  readonly workflowId: string;

  private _status: WorkflowStatus;
  private _currentStep: number;
  private _context: Record<string, unknown>;

  readonly createdAt: Date;
  private _updatedAt: Date;

  toSnapshot(): WorkflowExecutionSnapshot {
  return {
    id: this.id,
    workflowId: this.workflowId,
    status: this._status,
    currentStep: this._currentStep,
    context: this.context,
    createdAt: this.createdAt,
    updatedAt: this._updatedAt,
  };
}

  constructor(
    props: WorkflowExecutionProps,
    private readonly clock: Clock,
  ) {
    this.id = props.id;
    this.workflowId = props.workflowId;

    this._status = props.status;
    this._currentStep = props.currentStep;
    this._context = cloneExecutionContext(props.context);

    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  get status(): WorkflowStatus {
    return this._status;
  }

  get currentStep(): number {
    return this._currentStep;
  }

  get context(): Record<string, unknown> {
    return cloneExecutionContext(this._context);
  }

  get updatedAt(): Date {
    return this._updatedAt;
  }

  start(): void {
    if (this._status !== 'PENDING') {
      throw new Error(
        `Cannot start execution with status ${this._status}`,
      );
    }

    this._status = 'RUNNING';
    this.touch();
  }

  complete(): void {
    if (this._status !== 'RUNNING') {
      throw new Error(
        `Cannot complete execution with status ${this._status}`,
      );
    }

    this._status = 'COMPLETED';
    this.touch();
  }

  fail(): void {
    if (this._status !== 'RUNNING') {
      throw new Error(
        `Cannot fail execution with status ${this._status}`,
      );
    }

    this._status = 'FAILED';
    this.touch();
  }

  cancel(): void {
  if (this._status !== 'PENDING' && this._status !== 'RUNNING') {
    throw new Error(
      `Cannot cancel execution with status ${this._status}`,
    );
  }

  this._status = 'CANCELLED';
  this.touch();
 }

  advanceStep(
    nextStep: number,
    updatedContext: Record<string, unknown>,
  ): void {
    if (this._status !== 'RUNNING') {
      throw new Error(
        'Cannot advance a workflow that is not running',
      );
    }

    if (nextStep !== this._currentStep + 1) {
      throw new Error('Invalid workflow checkpoint');
    }

    this._currentStep = nextStep;
    this._context = cloneExecutionContext(updatedContext);

    this.touch();
  }

  private touch(): void {
    this._updatedAt = this.clock.now();
  }
}
