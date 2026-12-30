import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../../app/providers/QueryProvider';
import { ApiError } from '../../../services/api/errors';
import * as executionsApi from '../services/executionsApi';
import type { ExecutionDetails } from '../types/execution.types';
import { EXECUTION_POLL_INTERVAL_MS, useExecution } from './useExecution';
import { useSubmitExecution } from './useSubmitExecution';

function createWrapper() {
  const queryClient = createQueryClient();

  return {
    queryClient,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  };
}

describe('Execution TanStack Query hooks', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not issue a query when executionId is blank', () => {
    const getSpy = vi.spyOn(executionsApi, 'getExecutionById');
    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useExecution('   '), { wrapper });

    expect(result.current.fetchStatus).toBe('idle');
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('does not retry 404 client errors', async () => {
    const executionId = '11111111-1111-4111-8111-111111111111';
    const getSpy = vi
      .spyOn(executionsApi, 'getExecutionById')
      .mockRejectedValue(
        new ApiError({
          status: 404,
          code: 'EXECUTION_NOT_FOUND',
          kind: 'not_found',
          message: `Execution not found: ${executionId}`,
        }),
      );

    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useExecution(executionId), { wrapper });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(result.current.error?.code).toBe('EXECUTION_NOT_FOUND');
  });

  it('polls active executions and stops polling once a terminal status is reached', async () => {
    vi.useFakeTimers();

    const executionId = '22222222-2222-4222-8222-222222222222';
    const baseRecord: Omit<ExecutionDetails, 'status' | 'currentStep'> = {
      executionId,
      workflowId: 'example-workflow',
      context: { message: 'Hello DURION' },
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    };

    const getSpy = vi
      .spyOn(executionsApi, 'getExecutionById')
      .mockResolvedValueOnce({
        ...baseRecord,
        status: 'PENDING',
        currentStep: 0,
      })
      .mockResolvedValueOnce({
        ...baseRecord,
        status: 'RUNNING',
        currentStep: 1,
      })
      .mockResolvedValueOnce({
        ...baseRecord,
        status: 'COMPLETED',
        currentStep: 1,
        context: { message: 'Hello DURION', processed: true },
      });

    const { wrapper } = createWrapper();

    const { result } = renderHook(() => useExecution(executionId), { wrapper });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(result.current.data?.status).toBe('PENDING');
    expect(getSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXECUTION_POLL_INTERVAL_MS);
    });
    expect(result.current.data?.status).toBe('RUNNING');
    expect(getSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXECUTION_POLL_INTERVAL_MS);
    });
    expect(result.current.data?.status).toBe('COMPLETED');
    expect(getSpy).toHaveBeenCalledTimes(3);

    // Advance well past several poll intervals to confirm polling stopped.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXECUTION_POLL_INTERVAL_MS * 4);
    });
    expect(getSpy).toHaveBeenCalledTimes(3);
  });

  it('submits execution without retrying failures', async () => {
    const submitSpy = vi
      .spyOn(executionsApi, 'submitExecution')
      .mockRejectedValue(
        new ApiError({
          status: 500,
          code: 'INTERNAL_SERVER_ERROR',
          kind: 'server',
          message: 'Internal server error',
        }),
      );

    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useSubmitExecution(), { wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          workflowId: 'example-workflow',
          context: {},
        }),
      ).rejects.toThrow('Internal server error');
    });

    expect(submitSpy).toHaveBeenCalledTimes(1);
  });
});
