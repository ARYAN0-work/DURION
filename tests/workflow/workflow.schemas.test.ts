import { describe, expect, it } from 'vitest';

import { workflowDefinitionSchema } from '../../src/domain/workflow/workflow.schemas.js';

describe('workflowDefinitionSchema', () => {
  const validWorkflow = {
    id: 'user-registration',
    name: 'User Registration',
    steps: [
      {
        id: 'create-user',
        name: 'Create User',
        execute: async (context: Record<string, unknown>) => context,
      },
      {
        id: 'send-email',
        name: 'Send Email',
        execute: async (context: Record<string, unknown>) => context,
      },
    ],
  };

  it('should accept a valid workflow definition', () => {
    const result = workflowDefinitionSchema.safeParse(validWorkflow);

    expect(result.success).toBe(true);
  });

  it('should reject an empty workflow ID', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      id: '   ',
    });

    expect(result.success).toBe(false);
  });

  it('should reject an empty workflow name', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      name: '',
    });

    expect(result.success).toBe(false);
  });

  it('should reject an empty step ID', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        {
          ...validWorkflow.steps[0],
          id: '',
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject an empty step name', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        {
          ...validWorkflow.steps[0],
          name: ' ',
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject a non-function execute property', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        {
          id: 'create-user',
          name: 'Create User',
          execute: 'not-a-function',
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject duplicate step IDs', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        validWorkflow.steps[0],
        {
          ...validWorkflow.steps[1],
          id: 'create-user',
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject missing required properties', () => {
    const result = workflowDefinitionSchema.safeParse({
      id: 'user-registration',
      steps: [],
    });

    expect(result.success).toBe(false);
  });

  it('should reject a workflow with no steps', () => {
  const result = workflowDefinitionSchema.safeParse({
    id: 'empty-workflow',
    name: 'Empty Workflow',
    steps: [],
  });

  expect(result.success).toBe(false);
  });
});