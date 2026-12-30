import { describe, expect, it } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';

import {
  WorkflowRegistry,
  DuplicateWorkflowError,
  WorkflowNotFoundError,
} from '../../src/application/services/workflow-registry.js';

describe('WorkflowRegistry', () => {
  const createWorkflow = (id = 'user-registration') =>
    new WorkflowDefinition(
      id,
      'User Registration',
      [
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
    );

  it('should register a workflow', () => {
    const registry = new WorkflowRegistry();
    const workflow = createWorkflow();

    registry.register(workflow);

    expect(registry.has(workflow.id)).toBe(true);
  });

  it('should retrieve a registered workflow', () => {
    const registry = new WorkflowRegistry();
    const workflow = createWorkflow();

    registry.register(workflow);

    expect(registry.get(workflow.id)).toEqual(workflow);
  });

  it('should reject duplicate workflow IDs', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());

    expect(() => {
      registry.register(createWorkflow());
    }).toThrow(DuplicateWorkflowError);
  });

  it('should throw when retrieving a missing workflow', () => {
    const registry = new WorkflowRegistry();

    expect(() => {
      registry.get('missing-workflow');
    }).toThrow(WorkflowNotFoundError);
  });

  it('should check workflow existence', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());

    expect(registry.has('user-registration')).toBe(true);
    expect(registry.has('missing-workflow')).toBe(false);
  });

  it('should list all registered workflows', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow('workflow-1'));
    registry.register(createWorkflow('workflow-2'));

    expect(registry.list()).toHaveLength(2);
  });

  it('should unregister a workflow', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());

    expect(registry.unregister('user-registration')).toBe(true);
    expect(registry.has('user-registration')).toBe(false);
  });

  it('should return false when unregistering a missing workflow', () => {
    const registry = new WorkflowRegistry();

    expect(registry.unregister('missing-workflow')).toBe(false);
  });

  it('should allow registration after unregistration', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());
    registry.unregister('user-registration');

    expect(() => {
      registry.register(createWorkflow());
    }).not.toThrow();
  });

  it('should prevent modification of registered definitions', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());

    const registered = registry.get('user-registration');

    expect(Object.isFrozen(registered)).toBe(true);
    expect(Object.isFrozen(registered.steps)).toBe(true);
    expect(Object.isFrozen(registered.steps[0])).toBe(true);
  });

  it('should return an immutable workflow list', () => {
    const registry = new WorkflowRegistry();

    registry.register(createWorkflow());

    expect(Object.isFrozen(registry.list())).toBe(true);
  });
});
