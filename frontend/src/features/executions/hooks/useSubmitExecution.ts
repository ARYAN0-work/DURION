import { useMutation } from '@tanstack/react-query';
import type { ApiError } from '../../../services/api/errors';
import { submitExecution } from '../services/executionsApi';
import type {
  SubmitExecutionRequest,
  SubmitExecutionResponse,
} from '../types/execution.types';

export function useSubmitExecution() {
  return useMutation<SubmitExecutionResponse, ApiError, SubmitExecutionRequest>({
    mutationFn: (payload) => submitExecution(payload),
    retry: false,
  });
}
