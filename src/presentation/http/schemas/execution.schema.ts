import { z } from 'zod';
import type { JsonValue } from '../../../domain/execution/execution-context.js';

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().refine(Number.isFinite, 'Number must be finite'),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const submitExecutionBodySchema = z.object({
  workflowId: z
    .string()
    .refine((value) => value.trim().length > 0, 'workflowId cannot be empty'),
  context: z.record(z.string(), jsonValueSchema),
});

export const executionIdParamsSchema = z.object({
  executionId: z.uuid('executionId must be a valid UUID'),
});
