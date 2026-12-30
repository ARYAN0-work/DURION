ALTER TABLE workflow_executions
ADD COLUMN worker_id TEXT,
ADD COLUMN fencing_token BIGINT NOT NULL DEFAULT 0;

ALTER TABLE workflow_executions
ADD CONSTRAINT workflow_executions_fencing_token_non_negative
CHECK (fencing_token >= 0);
