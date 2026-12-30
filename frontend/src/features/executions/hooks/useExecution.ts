import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../../services/api/errors';
import { getExecutionById } from '../services/executionsApi';
import {
  isTerminalExecutionStatus,
  type ExecutionDetails,
} from '../types/execution.types';
import { executionKeys } from './executionKeys';

export const EXECUTION_POLL_INTERVAL_MS = 2_000;

export function useExecution(executionId: string | undefined) {
  const normalizedId = executionId?.trim() ?? '';

  return useQuery<ExecutionDetails, ApiError>({
    queryKey: executionKeys.detail(normalizedId),
    queryFn: ({ signal }) => getExecutionById(normalizedId, undefined, signal),
    enabled: normalizedId.length > 0,
    staleTime: 1_500,
    refetchInterval: (query) => {
      if (
        query.state.error instanceof ApiError &&
        query.state.error.isClientError
      ) {
        return false;
      }

      const status = query.state.data?.status;
      if (!status) {
        return false;
      }

      return isTerminalExecutionStatus(status)
        ? false
        : EXECUTION_POLL_INTERVAL_MS;
    },
  });
}
