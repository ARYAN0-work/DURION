-- 1. Workflow executions
CREATE TABLE workflow_executions (
    id UUID PRIMARY KEY,
    workflow_id TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),

    current_step INTEGER NOT NULL DEFAULT 0
        CHECK (current_step >= 0),

    context JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 2. Individual step executions
CREATE TABLE step_executions (
    id UUID PRIMARY KEY,

    execution_id UUID NOT NULL
        REFERENCES workflow_executions(id)
        ON DELETE CASCADE,

    step_id TEXT NOT NULL,
    step_name TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),

    input JSONB,
    output JSONB,
    error TEXT,

    retry_count INTEGER NOT NULL DEFAULT 0
        CHECK (retry_count >= 0),

    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,

    UNIQUE (execution_id, step_id)
);


-- 3. Indexes for common queries
CREATE INDEX idx_workflow_executions_status
    ON workflow_executions(status);

CREATE INDEX idx_step_executions_execution_id
    ON step_executions(execution_id);

CREATE INDEX idx_step_executions_status
    ON step_executions(status);