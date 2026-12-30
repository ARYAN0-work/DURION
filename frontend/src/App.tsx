import { useMemo } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryProvider } from './app/providers/QueryProvider';
import { createAppRouter } from './app/router';

export function App() {
  const router = useMemo(() => createAppRouter(), []);

  return (
    <QueryProvider>
      <RouterProvider router={router} />
    </QueryProvider>
  );
}
