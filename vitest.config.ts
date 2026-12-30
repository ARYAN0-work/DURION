import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests share a single PostgreSQL database and Redis instance.
    fileParallelism: false,
    exclude: ['frontend/**', 'node_modules/**', 'dist/**'],
  },
});
