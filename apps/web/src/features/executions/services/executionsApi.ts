import type { AxiosInstance } from 'axios';

import { apiClient } from '../../../services/api/client';
import type {
  ExecutionDetails,
  RequestCancellationResponse,
  SubmitExecutionRequest,
  SubmitExecutionResponse,
} from '../types/execution.types';

export async function submitExecution(
  payload: SubmitExecutionRequest,
  client: AxiosInstance = apiClient,
): Promise<SubmitExecutionResponse> {
  const response = await client.post<SubmitExecutionResponse>(
    '/executions',
    payload,
  );

  return response.data;
}

export async function getExecutionById(
  executionId: string,
  client: AxiosInstance = apiClient,
  signal?: AbortSignal,
): Promise<ExecutionDetails> {
  const response = await client.get<ExecutionDetails>(
    `/executions/${encodeURIComponent(executionId)}`,
    { signal },
  );

  return response.data;
}

export async function requestExecutionCancellation(
  executionId: string,
  client: AxiosInstance = apiClient,
): Promise<RequestCancellationResponse> {
  const response = await client.post<RequestCancellationResponse>(
    `/executions/${encodeURIComponent(executionId)}/cancel`,
  );

  return response.data;
}
