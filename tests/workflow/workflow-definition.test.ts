import { describe, expect, it } from 'vitest';

import { WorkflowDefinition } from '../../src/domain/workflow/workflow-defnition.js';

describe('WorkflowDefinition', () => {
  it('should reject an invalid workflow during construction', () => {
    expect(() => {
      new WorkflowDefinition(
        '',
        'User Registration',
        [],
      );
    }).toThrow();
  });
});