BEGIN;

-- Record cancellation requests independently from terminal cancellation.
ALTER TABLE workflow_executions
ADD COLUMN cancellation_requested_at TIMESTAMPTZ;

COMMIT;
