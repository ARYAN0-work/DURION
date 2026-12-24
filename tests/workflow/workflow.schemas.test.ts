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

  it('should accept valid step dependencies', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        { ...validWorkflow.steps[0] },
        {
          ...validWorkflow.steps[1],
          dependsOn: ['create-user'],
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('should reject unknown dependencies', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        {
          ...validWorkflow.steps[0],
          dependsOn: ['unknown-step'],
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject self dependencies', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        {
          ...validWorkflow.steps[0],
          dependsOn: ['create-user'],
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject duplicate dependencies', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [
        validWorkflow.steps[0],
        {
          ...validWorkflow.steps[1],
          dependsOn: ['create-user', 'create-user'],
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should reject circular dependencies', () => {
    const result = workflowDefinitionSchema.safeParse({
      id: 'circular-workflow',
      name: 'Circular Workflow',
      steps: [
        {
          id: 'A',
          name: 'Step A',
          dependsOn: ['C'],
          execute: async (context: Record<string, unknown>) => context,
        },
        {
          id: 'B',
          name: 'Step B',
          dependsOn: ['A'],
          execute: async (context: Record<string, unknown>) => context,
        },
        {
          id: 'C',
          name: 'Step C',
          dependsOn: ['B'],
          execute: async (context: Record<string, unknown>) => context,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it('should accept independent steps', () => {
    const result = workflowDefinitionSchema.safeParse({
      id: 'parallel-workflow',
      name: 'Parallel Workflow',
      steps: [
        {
          id: 'A',
          name: 'Step A',
          execute: async (context: Record<string, unknown>) => context,
        },
        {
          id: 'B',
          name: 'Step B',
          execute: async (context: Record<string, unknown>) => context,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('should accept a valid step timeout', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [{ ...validWorkflow.steps[0], timeoutMs: 5000 }],
    });
    expect(result.success).toBe(true);
  });

  it('should accept steps without a timeout', () => {
    expect(workflowDefinitionSchema.safeParse(validWorkflow).success).toBe(true);
  });

  it('should reject a zero timeout', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [{ ...validWorkflow.steps[0], timeoutMs: 0 }],
    });
    expect(result.success).toBe(false);
  });

  it('should reject a negative timeout', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [{ ...validWorkflow.steps[0], timeoutMs: -100 }],
    });
    expect(result.success).toBe(false);
  });

  it('should reject a fractional timeout', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [{ ...validWorkflow.steps[0], timeoutMs: 100.5 }],
    });
    expect(result.success).toBe(false);
  });

  it('should reject a timeout exceeding the maximum timer delay', () => {
    const result = workflowDefinitionSchema.safeParse({
      ...validWorkflow,
      steps: [{ ...validWorkflow.steps[0], timeoutMs: 2_147_483_648 }],
    });
    expect(result.success).toBe(false);
  });

});