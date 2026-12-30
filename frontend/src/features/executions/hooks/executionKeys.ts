export const executionKeys = {
  all: ['executions'] as const,
  detail: (executionId: string) =>
    [...executionKeys.all, 'detail', executionId] as const,
};
