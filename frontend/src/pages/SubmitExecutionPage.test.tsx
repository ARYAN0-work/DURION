import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../app/providers/QueryProvider';
import * as executionsApi from '../features/executions/services/executionsApi';
import { ApiError } from '../services/api/errors';
import { SubmitExecutionPage } from './SubmitExecutionPage';

function renderSubmitPage() {
  const queryClient = createQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/executions/new']}>
        <SubmitExecutionPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SubmitExecutionPage', () => {
  it('validates workflowId and JSON context client-side before calling the API', async () => {
    const user = userEvent.setup();
    const submitSpy = vi.spyOn(executionsApi, 'submitExecution');

    renderSubmitPage();

    const workflowInput = screen.getByLabelText(/Workflow ID/i);
    const contextInput = screen.getByLabelText(/Initial Context/i);

    await user.clear(workflowInput);
    await user.clear(contextInput);
    fireEvent.change(contextInput, {
      target: { value: '["not-an-object"]' },
    });

    await user.click(screen.getByRole('button', { name: /Submit Execution/i }));

    expect(screen.getByText('Workflow ID is required.')).toBeInTheDocument();
    expect(
      screen.getByText(/Execution context must be a JSON object/i),
    ).toBeInTheDocument();
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it('shows loading state and displays 202 PENDING acknowledgement with link to details', async () => {
    const user = userEvent.setup();
    const executionId = '33333333-3333-4333-8333-333333333333';

    let resolveSubmit!: (value: { executionId: string; status: 'PENDING' }) => void;
    const submitPromise = new Promise<{
      executionId: string;
      status: 'PENDING';
    }>((resolve) => {
      resolveSubmit = resolve;
    });

    const submitSpy = vi
      .spyOn(executionsApi, 'submitExecution')
      .mockReturnValue(submitPromise);

    renderSubmitPage();

    await user.click(screen.getByRole('button', { name: /Submit Execution/i }));

    expect(
      screen.getByRole('button', { name: /Submitting/i }),
    ).toBeDisabled();

    resolveSubmit({ executionId, status: 'PENDING' });

    await waitFor(() => {
      expect(screen.getByText('Execution Accepted')).toBeInTheDocument();
    });

    expect(submitSpy).toHaveBeenCalledWith({
      workflowId: 'example-workflow',
      context: { message: 'Hello DURION' },
    });
    expect(screen.getByText(executionId)).toBeInTheDocument();
    expect(screen.getAllByText('PENDING')).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: /View Execution/i }),
    ).toHaveAttribute('href', `/executions/${executionId}`);
  });

  it('displays backend error responses clearly', async () => {
    const user = userEvent.setup();

    vi.spyOn(executionsApi, 'submitExecution').mockRejectedValue(
      new ApiError({
        status: 404,
        code: 'WORKFLOW_NOT_FOUND',
        kind: 'not_found',
        message: 'Workflow not found: missing-workflow',
      }),
    );

    renderSubmitPage();

    const workflowInput = screen.getByLabelText(/Workflow ID/i);
    await user.clear(workflowInput);
    await user.type(workflowInput, 'missing-workflow');

    await user.click(screen.getByRole('button', { name: /Submit Execution/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Execution submission failed'),
      ).toBeInTheDocument();
    });

    expect(screen.getByText('WORKFLOW_NOT_FOUND')).toBeInTheDocument();
    expect(
      screen.getByText('Workflow not found: missing-workflow'),
    ).toBeInTheDocument();
  });
});
