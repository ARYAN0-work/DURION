import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { DashboardPage } from '../pages/DashboardPage';
import { ExecutionDetailsPage } from '../pages/ExecutionDetailsPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { SubmitExecutionPage } from '../pages/SubmitExecutionPage';

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <DashboardLayout />,
    children: [
      {
        index: true,
        element: <DashboardPage />,
      },
      {
        path: 'executions/new',
        element: <SubmitExecutionPage />,
      },
      {
        path: 'executions/:executionId',
        element: <ExecutionDetailsPage />,
      },
      {
        path: '*',
        element: <NotFoundPage />,
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
