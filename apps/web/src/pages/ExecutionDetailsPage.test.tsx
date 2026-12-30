import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../app/providers/QueryProvider';
import * as executionsApi from '../features/executions/services/executionsApi';
import { ApiError } from '../services/api/errors';
import { ExecutionDetailsPage } from './ExecutionDetailsPage';

function renderExecutionDetailsPage(executionId: string) {
  const queryClient = createQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/executions/${executionId}`]}>
        <Routes>
          <Route
            path="/executions/:executionId"
            element={<ExecutionDetailsPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ExecutionDetailsPage', () => {
  it('renders a loading skeleton then displays execution details', async () => {
    const executionId = '44444444-4444-4444-8444-444444444444';

    let resolveGet!: (
      value: Awaited<ReturnType<typeof executionsApi.getExecutionById>>,
    ) => void;
    const getPromise = new Promise<
      Awaited<ReturnType<typeof executionsApi.getExecutionById>>
    >((resolve) => {
      resolveGet = resolve;
    });

    vi.spyOn(executionsApi, 'getExecutionById').mockReturnValue(getPromise);

    renderExecutionDetailsPage(executionId);

    expect(screen.getByLabelText('Loading execution details')).toBeInTheDocument();

    resolveGet({
      executionId,
      workflowId: 'example-workflow',
      status: 'COMPLETED',
      currentStep: 1,
      context: { message: 'Hello DURION', processed: true },
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:05.000Z',
    });

    await waitFor(() => {
      expect(screen.getByText('example-workflow')).toBeInTheDocument();
    });

    expect(screen.getAllByText(executionId).length).toBeGreaterThan(0);
    expect(screen.getAllByText('COMPLETED').length).toBeGreaterThan(0);
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText(/Terminal status · polling stopped/i)).toBeInTheDocument();
    expect(screen.getByText(/"processed": true/)).toBeInTheDocument();
  });

  it('renders not-found state when execution does not exist (404)', async () => {
    const executionId = '55555555-5555-4555-8555-555555555555';

    vi.spyOn(executionsApi, 'getExecutionById').mockRejectedValue(
      new ApiError({
        status: 404,
        code: 'EXECUTION_NOT_FOUND',
        kind: 'not_found',
        message: `Execution not found: ${executionId}`,
      }),
    );

    renderExecutionDetailsPage(executionId);

    await waitFor(() => {
      expect(screen.getByText('Execution Not Found')).toBeInTheDocument();
    });

    expect(screen.getByText(executionId)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Back to Dashboard/i }),
    ).toHaveAttribute('href', '/');
  });

  it('renders error alert and supports retry on unexpected failures', async () => {
    const user = userEvent.setup();
    const executionId = '66666666-6666-4666-8666-666666666666';

    const getSpy = vi
      .spyOn(executionsApi, 'getExecutionById')
      .mockRejectedValue(
        new ApiError({
          code: 'NETWORK_ERROR',
          kind: 'network',
          message: 'Unable to reach the DURION API server.',
        }),
      );

    renderExecutionDetailsPage(executionId);

    await waitFor(
      () => {
        expect(
          screen.getByText('Unable to load execution'),
        ).toBeInTheDocument();
      },
      { timeout: 5_000 },
    );

    const callsBeforeRetry = getSpy.mock.calls.length;

    getSpy.mockResolvedValue({
      executionId,
      workflowId: 'example-workflow',
      status: 'PENDING',
      currentStep: 0,
      context: { message: 'Recovered' },
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });

    await user.click(screen.getByRole('button', { name: /Retry request/i }));

    await waitFor(() => {
      expect(screen.getByText('example-workflow')).toBeInTheDocument();
    });

    expect(getSpy.mock.calls.length).toBeGreaterThan(callsBeforeRetry);
    expect(screen.getByText(/Active status · polling every 2s/i)).toBeInTheDocument();
  });
});
