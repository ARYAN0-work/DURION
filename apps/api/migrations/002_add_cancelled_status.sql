BEGIN;

-- Allow CANCELLED workflow executions.
ALTER TABLE workflow_executions
    DROP CONSTRAINT workflow_executions_status_check;

ALTER TABLE workflow_executions
    ADD CONSTRAINT workflow_executions_status_check
    CHECK (
        status IN (
            'PENDING',
            'RUNNING',
            'COMPLETED',
            'FAILED',
            'CANCELLED'
        )
    );


-- Allow CANCELLED step executions.
ALTER TABLE step_executions
    DROP CONSTRAINT step_executions_status_check;

ALTER TABLE step_executions
    ADD CONSTRAINT step_executions_status_check
    CHECK (
        status IN (
            'PENDING',
            'RUNNING',
            'COMPLETED',
            'FAILED',
            'CANCELLED'
        )
    );

COMMIT;