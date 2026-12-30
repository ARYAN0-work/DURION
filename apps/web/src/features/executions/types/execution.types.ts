export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = Record<string, JsonValue>;

/**
 * Exact workflow execution statuses supported by the DURION backend.
 */
export type WorkflowStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

const TERMINAL_STATUSES: ReadonlySet<WorkflowStatus> = new Set([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);

export function isTerminalExecutionStatus(status: WorkflowStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export interface SubmitExecutionRequest {
  readonly workflowId: string;
  readonly context: JsonObject;
}

export interface SubmitExecutionResponse {
  readonly executionId: string;
  readonly status: 'PENDING';
}

export interface ExecutionDetails {
  readonly executionId: string;
  readonly workflowId: string;
  readonly status: WorkflowStatus;
  readonly currentStep: number;
  readonly context: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type CancellationRequestResult =
  | 'REQUESTED'
  | 'ALREADY_REQUESTED'
  | 'ALREADY_CANCELLED';

export interface RequestCancellationResponse {
  readonly executionId: string;
  readonly result: CancellationRequestResult;
  readonly status?: 'CANCELLED';
  readonly message: string;
}
