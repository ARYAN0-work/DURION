import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import * as executionsApi from '../features/executions/services/executionsApi';
import { createQueryClient } from './providers/QueryProvider';
import { routes } from './router';

function renderRoute(initialEntry: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('Application routing and dashboard navigation', () => {
  it('renders dashboard on / and navigates to execution details via lookup form', async () => {
    const user = userEvent.setup();
    const executionId = '77777777-7777-4777-8777-777777777777';

    vi.spyOn(executionsApi, 'getExecutionById').mockResolvedValue({
      executionId,
      workflowId: 'example-workflow',
      status: 'COMPLETED',
      currentStep: 1,
      context: { ok: true },
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:02.000Z',
    });

    renderRoute('/');

    expect(
      screen.getByRole('heading', { name: 'DURION Execution Console' }),
    ).toBeInTheDocument();

    const lookupInput = screen.getByLabelText(/Execution ID/i);

    await user.type(lookupInput, 'not-a-uuid');
    await user.click(
      screen.getByRole('button', { name: /Inspect Execution/i }),
    );
    expect(
      screen.getByText(/Execution IDs in DURION are UUIDs/i),
    ).toBeInTheDocument();

    await user.clear(lookupInput);
    await user.type(lookupInput, executionId);
    await user.click(
      screen.getByRole('button', { name: /Inspect Execution/i }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Execution Details' }),
      ).toBeInTheDocument();
    });

    expect(screen.getByText('example-workflow')).toBeInTheDocument();
  });

  it('navigates to Submit Execution page at /executions/new', async () => {
    renderRoute('/executions/new');

    expect(
      screen.getByRole('heading', { name: 'Submit Workflow Execution' }),
    ).toBeInTheDocument();
  });

  it('renders not-found page for unknown routes', () => {
    renderRoute('/non-existent-route');

    expect(
      screen.getByRole('heading', { name: 'Page Not Found' }),
    ).toBeInTheDocument();
  });
});
