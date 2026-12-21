# DURION 2.0 — Durable Workflow Engine

> A learning-driven implementation of a durable workflow execution engine using TypeScript, Node.js, PostgreSQL, and explicit application/domain/infrastructure boundaries.

**Project:** DURION 2.0  
**Repository:** [ARYAN0-work/DURION](https://github.com/ARYAN0-work/DURION)  
**Current scope:** Sequential workflow execution, step lifecycle tracking, PostgreSQL persistence, workflow registration, cancellation, and isolated execution contexts.  
**Status:** Active learning project — not production-ready.

---

## Table of Contents

1. [What DURION Is](#1-what-durion-is)
2. [Why This Project Exists](#2-why-this-project-exists)
3. [Goals and Non-Goals](#3-goals-and-non-goals)
4. [Current Capabilities](#4-current-capabilities)
5. [Architecture at a Glance](#5-architecture-at-a-glance)
6. [Repository Structure](#6-repository-structure)
7. [Technology Stack](#7-technology-stack)
8. [Core Domain Concepts](#8-core-domain-concepts)
9. [Workflow Definition and Validation](#9-workflow-definition-and-validation)
10. [Execution Lifecycle and State Machines](#10-execution-lifecycle-and-state-machines)
11. [Workflow Runner: End-to-End Execution](#11-workflow-runner-end-to-end-execution)
12. [Execution Context and Data Isolation](#12-execution-context-and-data-isolation)
13. [Cancellation Semantics](#13-cancellation-semantics)
14. [Application Layer and Ports](#14-application-layer-and-ports)
15. [Workflow Registry](#15-workflow-registry)
16. [Concurrency Limiter](#16-concurrency-limiter)
17. [Infrastructure Layer](#17-infrastructure-layer)
18. [PostgreSQL Persistence Design](#18-postgresql-persistence-design)
19. [Database Schema and Migrations](#19-database-schema-and-migrations)
20. [Transactions, Locks, and Checkpoints](#20-transactions-locks-and-checkpoints)
21. [Dependency Injection and SOLID](#21-dependency-injection-and-solid)
22. [Experiments and Learning Work](#22-experiments-and-learning-work)
23. [Testing Strategy](#23-testing-strategy)
24. [Local Development Setup](#24-local-development-setup)
25. [Environment Configuration](#25-environment-configuration)
26. [Useful Commands](#26-useful-commands)
27. [Day-by-Day Development Record](#27-day-by-day-development-record)
28. [Design Decisions and Trade-Offs](#28-design-decisions-and-trade-offs)
29. [Current Limitations and Known Gaps](#29-current-limitations-and-known-gaps)
30. [Potential Future Work](#30-potential-future-work)
31. [Glossary](#31-glossary)

---

## 1. What DURION Is

DURION is an experimental durable workflow engine. It models a workflow as an ordered collection of asynchronous steps and records the progress of each workflow execution in PostgreSQL.

A workflow might look like:

```text
User Registration
  |
  +--> Validate User
  |
  +--> Create User
  |
  +--> Send Welcome Email
  |
  +--> COMPLETED
```

Each step receives the context produced by the previous step and returns the next context. DURION tracks:

- Which workflow is being executed.
- Which individual execution instance is running.
- Which step is currently being processed.
- The input and output associated with each step.
- The lifecycle status of the workflow and its steps.
- The latest persisted workflow context and checkpoint.
- Whether execution completed, failed, or was cancelled.

The word **durable** refers to the intention to persist execution state and step history outside the Node.js process. PostgreSQL stores the workflow execution record and its step records. The current implementation persists checkpoints, but it does **not yet implement automatic crash recovery or resumption**. That distinction is important: persistence is implemented; full durable recovery is future work.

## 2. Why This Project Exists

DURION is primarily a systems-learning project. It is being built to understand the engineering decisions behind workflow engines rather than to wrap a queue library or copy an existing implementation.

The project explores:

- Asynchronous execution in Node.js.
- Event-loop behavior and CPU-bound work.
- Worker threads and concurrency.
- Race conditions and synchronization.
- TypeScript's type system and runtime validation.
- Domain modeling and state transitions.
- Layered architecture, ports, adapters, and dependency injection.
- PostgreSQL transactions, row locks, JSONB, and checkpoint persistence.
- Context isolation between steps and independent executions.
- Cancellation and the limits of cooperative cancellation.

The implementation is intentionally incremental. Each development stage adds a concept, tests it, and records the decisions that led to the current design.

## 3. Goals and Non-Goals

### Goals

1. Define workflows using typed TypeScript contracts.
2. Validate workflow definitions at runtime.
3. Execute workflow steps sequentially.
4. Track workflow and step lifecycle states.
5. Persist workflow executions and step history in PostgreSQL.
6. Persist the step result and next checkpoint atomically.
7. Keep domain logic independent of PostgreSQL and Node-specific infrastructure.
8. Inject clocks, ID generation, and persistence dependencies.
9. Support cancellation through `AbortSignal`.
10. Avoid accidental mutation sharing between workflow executions.
11. Keep the codebase testable through small interfaces and deterministic test doubles.

### Explicit non-goals in the current version

The following are not implemented as complete features:

- Automatic recovery after a process crash.
- Resuming a workflow from its last persisted checkpoint.
- Retry policies or retry scheduling.
- Distributed workers or multi-process coordination.
- A persistent workflow-definition registry.
- Workflow scheduling or cron triggers.
- A Redis-backed queue.
- Parallel execution of steps within one workflow.
- A public HTTP API, dashboard, or production CLI.
- A production migration-management system.

Some database fields and standalone utilities anticipate future work, but their presence does not mean the corresponding feature is complete.

## 4. Current Capabilities

| Capability | Current implementation |
| --- | --- |
| Workflow definitions | Typed definition interface and class |
| Runtime definition validation | Zod schema |
| Duplicate step-ID validation | Yes |
| Workflow execution | Sequential |
| Step execution history | PostgreSQL |
| Workflow execution persistence | PostgreSQL |
| Checkpoint persistence | Transactional with step completion |
| Workflow lifecycle | PENDING, RUNNING, COMPLETED, FAILED, CANCELLED |
| Step lifecycle | PENDING, RUNNING, COMPLETED, FAILED, CANCELLED |
| Cancellation | Cooperative `AbortSignal` support |
| Workflow registry | In-memory Map |
| Concurrency limiter | Standalone queue-based utility |
| Dependency injection | Constructor injection |
| Database migrations | Two SQL migration files, applied manually |
| Crash recovery | Not implemented |
| Retries | Not implemented |
| Distributed execution | Not implemented |

## 5. Architecture at a Glance

DURION follows a lightweight layered / clean-architecture-inspired structure.

```text
                    OUTER APPLICATION / COMPOSITION ROOT
                    (not yet implemented as a dedicated module)
                                  |
                                  v
+----------------------------------------------------------------+
|                         APPLICATION                             |
|                                                                |
|  WorkflowRunner       WorkflowRegistry       ConcurrencyLimiter|
|       |                    |                       |            |
|       +--------------------+-----------------------+            |
|       |                                                        |
|       +--> ExecutionRepository port                            |
|       +--> IdGenerator port                                    |
|       +--> Clock abstraction (domain contract)                 |
+-------------------------------|--------------------------------+
                                |
                                v
+----------------------------------------------------------------+
|                            DOMAIN                              |
|                                                                |
|  WorkflowDefinition / WorkflowStep                             |
|  WorkflowExecution / StepExecutionEntity                       |
|  WorkflowStatus / StepExecution types                          |
|  Workflow definition validation schema                         |
|  Execution context cloning helper                              |
|  Clock interface                                               |
+----------------------------------------------------------------+
                                ^
                                |
                         implements ports
                                |
+----------------------------------------------------------------+
|                        INFRASTRUCTURE                          |
|                                                                |
|  PostgresExecutionRepository                                   |
|  PostgreSQL Pool                                               |
|  SystemClock                                                   |
|  UUIDGenerator                                                 |
+----------------------------------------------------------------+
                                |
                                v
                           PostgreSQL
```

### Dependency direction

- The application layer coordinates use cases.
- The domain layer models workflow concepts and lifecycle rules.
- Infrastructure implements external capabilities.
- The application depends on repository and ID-generation interfaces, not their concrete infrastructure implementations.
- PostgreSQL-specific SQL stays in the infrastructure layer.

There is not yet a dedicated production composition-root module that constructs the pool, repository, clock, ID generator, and runner together. The components are designed for constructor injection; final application wiring remains an outer-layer responsibility.

## 6. Repository Structure

The following represents the current source layout. The exact tree may evolve as the project grows.

```text
DURION/
├── experiments/
│   ├── concurrency_race-cond/
│   │   ├── concurrent.ts
│   │   ├── mutex.ts
│   │   ├── promise-all-settled.ts
│   │   ├── race-condition.ts
│   │   └── sequential.ts
│   └── node-runtime/
│       ├── cpu-worker.ts
│       ├── event-loop-blocking.ts
│       ├── event-loop.ts
│       ├── filesystem-io.ts
│       ├── non-blocking.ts
│       └── worker-thread.ts
│
├── migrations/
│   ├── 001_create_execution_tables.sql
│   └── 002_add_cancelled_status.sql
│
├── notes/
│   └── day-by-day learning notes (where committed)
│
├── src/
│   ├── domain/
│   │   ├── clock.ts
│   │   ├── execution/
│   │   │   ├── execution-context.ts
│   │   │   ├── execution.types.ts
│   │   │   └── entities/
│   │   │       ├── workflow-execution.ts
│   │   │       └── step-execution.ts
│   │   └── workflow/
│   │       ├── workflow.types.ts
│   │       ├── workflow.schemas.ts
│   │       └── workflow-defnition.ts
│   │
│   ├── application/
│   │   ├── ports/
│   │   │   ├── execution.repository.ts
│   │   │   └── id-generator.ts
│   │   └── services/
│   │       ├── concurrency-limiter.ts
│   │       ├── workflow-registry.ts
│   │       └── workflow-runner.ts
│   │
│   └── infrastructure/
│       ├── identity/
│       │   └── uuid-generator.ts
│       ├── persistence/
│       │   ├── database.ts
│       │   └── postgres-execution.repository.ts
│       └── time/
│           └── system-clock.ts
│
├── tests/
│   ├── concurrency/
│   ├── execution/
│   ├── persistence/
│   └── workflow/
│
├── .env                    # local secrets; never commit
├── docker-compose.yml
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
└── tsconfig.json
```

### Important naming note

The file is currently named `workflow-defnition.ts` (the spelling is part of the existing repository path). Imports in the project use that exact filename. This README documents the current repository rather than silently renaming source files.

## 7. Technology Stack

| Technology | Responsibility |
| --- | --- |
| TypeScript | Static types, interfaces, domain/application contracts |
| Node.js | Runtime |
| PostgreSQL | Durable execution and step-history storage |
| `pg` | PostgreSQL connection pool and queries |
| Docker Compose | Local PostgreSQL service |
| Zod | Runtime workflow-definition validation |
| Vitest | Unit and integration testing |
| `tsx` | TypeScript execution during development |
| `dotenv` | Load local environment variables |
| pnpm | Package manager |

The project uses native Node.js capabilities such as `node:crypto`, `structuredClone`, `AbortController`, and worker threads.

## 8. Core Domain Concepts

### Workflow

A workflow is a named, ordered definition containing one or more steps. A definition describes what should run; it is not itself a particular execution.

### Workflow execution

A workflow execution is one runtime instance of a workflow definition. Two calls to execute the same workflow create two separate execution IDs and should have isolated contexts.

### Step

A step is one unit of asynchronous work. It receives a context and returns an updated context.

The current contract is conceptually:

```ts
interface WorkflowStep<TContext extends Record<string, unknown>> {
  readonly id: string;
  readonly name: string;
  execute(context: TContext, signal?: AbortSignal): Promise<TContext>;
}
```

A step can use the optional signal to stop its own work cooperatively.

### Execution context

The context is the data passed from one step to the next. For example:

```ts
{
  userId: "user-123",
  isValid: true,
  welcomeEmailQueued: true
}
```

The current type constraint is `Record<string, unknown>`. Context is copied at important boundaries to avoid sharing mutable nested objects accidentally.

### Checkpoint

`current_step` is the persisted progress marker for an execution. The runner begins at index `0`; after a successful step, the next checkpoint is calculated as the current index plus one.

A checkpoint and the completed step record are written in the same PostgreSQL transaction.

## 9. Workflow Definition and Validation

Relevant files:

- `src/domain/workflow/workflow.types.ts`
- `src/domain/workflow/workflow.schemas.ts`
- `src/domain/workflow/workflow-defnition.ts`

The TypeScript interface describes the compile-time contract. The `WorkflowDefinition` class is a concrete domain representation and validates its constructor input using Zod.

The schema checks:

1. Workflow ID is a string containing at least one non-whitespace character.
2. Workflow name is a string containing at least one non-whitespace character.
3. A workflow has at least one step.
4. Each step has a non-empty ID and name.
5. Each step's `execute` property is a function.
6. Step IDs are unique within one workflow.

Duplicate IDs are detected using `superRefine`, and the issue is attached to the duplicate step's `steps[index].id` path.

The non-empty-string validation checks `value.trim().length > 0`; it does not replace the original value with its trimmed form.

The registry validates again at registration time. This is deliberate boundary validation: callers can pass structurally compatible objects without necessarily constructing them through the class.

### Compile-time and runtime validation are different

TypeScript types disappear at runtime. A type assertion does not validate untrusted data:

```ts
const definition = JSON.parse(raw) as WorkflowDefinition;
```

The assertion only tells the compiler to trust the programmer. Zod performs runtime checks. The two mechanisms serve different purposes and are both useful.

## 10. Execution Lifecycle and State Machines

### Workflow lifecycle

The current workflow status union is:

```text
PENDING
   |
   v
RUNNING
   |--------------------|
   v                    v
COMPLETED              FAILED

PENDING or RUNNING
   |
   v
CANCELLED
```

Allowed transitions:

| From | To | Meaning |
| --- | --- | --- |
| PENDING | RUNNING | Execution begins |
| RUNNING | COMPLETED | All steps finish successfully |
| RUNNING | FAILED | A step fails |
| PENDING | CANCELLED | Cancelled before work starts |
| RUNNING | CANCELLED | Cancelled while execution is active |

Terminal states cannot be started, completed, failed, or cancelled again.

### Step lifecycle

```text
PENDING --> RUNNING --> COMPLETED
                    \-> FAILED
PENDING -------------> CANCELLED
RUNNING -------------> CANCELLED
```

A step snapshot is a discriminated union. Its fields depend on its status:

| Status | Relevant fields |
| --- | --- |
| PENDING | input |
| RUNNING | input, optional startedAt |
| COMPLETED | input, output, optional timestamps |
| FAILED | input, error, optional timestamps |
| CANCELLED | input, optional startedAt, completedAt |

This makes invalid state-specific property access harder to express in TypeScript. For example, a completed step has an output, while a failed step has an error.

The repository's `completeStep` contract uses:

```ts
Extract<StepExecution, { status: 'COMPLETED' }>
```

That restricts the argument to the completed branch of the union at compile time.

### Domain entities

`WorkflowExecution` and `StepExecutionEntity` own their lifecycle transitions. The runner asks an entity to start, complete, fail, cancel, or advance; it does not directly mutate the entity's private state.

Both entities receive a `Clock` dependency. This keeps time generation replaceable and makes tests deterministic.

## 11. Workflow Runner: End-to-End Execution

Main file: `src/application/services/workflow-runner.ts`.

The runner is an application service. It coordinates the domain entities, step functions, and repository port.

Its constructor receives:

- `ExecutionRepository`
- `Clock`
- `IdGenerator`

It does not construct a PostgreSQL pool or generate UUIDs directly.

### Current execution sequence

1. Generate a workflow execution ID.
2. Clone the initial context.
3. Create a `WorkflowExecution` in PENDING state.
4. Transition it to RUNNING.
5. Persist the initial workflow execution.
6. Iterate through the workflow's steps in order.
7. Before a step, check whether the supplied signal is already aborted.
8. Create a `StepExecutionEntity` with a new ID, input context, and retry count `0`.
9. Persist the step in PENDING state.
10. Check cancellation again.
11. Transition the step entity to RUNNING and persist that transition.
12. Check cancellation again.
13. Execute the step with a cloned context and optional signal.
14. Clone the returned context.
15. If cancellation was requested while the step was running, do not persist its returned result; cancel the execution.
16. If the step throws, mark the in-memory entities as failed, persist failure through `failStep`, and return a FAILED result.
17. If the step succeeds, mark its step entity completed.
18. Calculate the next checkpoint.
19. Advance the in-memory workflow entity and its context.
20. Call repository `completeStep` to atomically persist the completed step and the next workflow checkpoint/context.
21. Continue to the next step.
22. After all steps, check cancellation once more.
23. Mark the workflow entity complete and persist workflow completion.
24. Return a COMPLETED result.

### Result type

The runner returns a discriminated union with three outcomes:

- `COMPLETED`: execution ID, workflow ID, and final context.
- `FAILED`: execution ID, workflow ID, context at the last committed step, failed step ID, and error.
- `CANCELLED`: execution ID, workflow ID, and context at the last committed step.

The result is a useful API for callers because narrowing on `status` reveals the outcome-specific fields.

### Failure boundary

A step failure and a persistence failure are not the same event.

- A thrown step error is treated as workflow failure and sent through `failStep`.
- A repository error while persisting a successful step propagates as a persistence error. The runner does not mislabel it as a business-step failure.

The current runner advances its in-memory execution entity immediately before awaiting `repository.completeStep`. The repository operation is the durable commit boundary. If it rejects, `execute` rejects and no later step is run. There is no automatic in-memory rollback or automatic retry around this operation.

## 12. Execution Context and Data Isolation

Main file: `src/domain/execution/execution-context.ts`.

The current helper is:

```ts
export function cloneExecutionContext<
  TContext extends Record<string, unknown>
>(context: TContext): TContext {
  return structuredClone(context);
}
```

It creates a structured clone so that nested objects are not shared by reference across important execution boundaries.

The helper is used by the runner and execution entities. This protects against cases such as:

- The caller mutating the original initial context after starting a workflow.
- A step mutating its input object.
- A failed step mutating a nested object before throwing.
- One execution mutating an object reused as input to another concurrent execution.
- A caller mutating an object returned by an entity getter.

### Why context isolation matters

Suppose two workflow executions receive the same object:

```ts
const initialContext = {
  user: { visits: 0 },
};

await Promise.all([
  runner.execute(workflow, initialContext),
  runner.execute(workflow, initialContext),
]);
```

Each execution should get an independent context copy. A mutation inside one execution must not affect the other execution or the caller's original object.

### JSONB compatibility is a design constraint

The context is persisted into PostgreSQL JSONB using JSON serialization. The intended context contract is therefore JSON-compatible data.

**Important current limitation:** the committed `cloneExecutionContext` implementation currently delegates to `structuredClone`; it does not itself recursively enforce a strict JSON-only value schema. Structured cloning and JSON serialization have different supported value sets. Values such as `Date`, `Map`, `Set`, `BigInt`, `undefined`, or cyclic structures need explicit policy before they can safely be treated as JSONB context. A strict recursive JSON validator is a sensible follow-up rather than an existing guarantee.

The generic TypeScript constraint `Record<string, unknown>` is not a runtime JSON validator.

## 13. Cancellation Semantics

Cancellation is initiated by passing an `AbortSignal` to `WorkflowRunner.execute`.

```ts
const controller = new AbortController();

const executionPromise = runner.execute(
  workflow,
  initialContext,
  { signal: controller.signal },
);

// At some later point:
controller.abort();
```

Each step receives the signal and can listen for its abort event.

### What the runner guarantees

- It checks the signal between important execution phases.
- It does not start later steps after cancellation is observed.
- If a running step rejects after abort, the runner treats that path as cancellation rather than ordinary failure.
- If a step resolves after abort, the runner does not persist that step's result.
- The repository cancels the workflow and its PENDING/RUNNING steps in a transaction.
- COMPLETED and FAILED steps remain in their terminal states.

### Cooperative cancellation, not forced termination

An `AbortSignal` is a notification mechanism. It cannot forcibly terminate arbitrary JavaScript code or cancel every promise.

A step must cooperate by checking the signal, listening for the abort event, or passing the signal to an API that supports it. A step that ignores the signal may continue running until it settles. The runner can only react when control returns to it.

### Completion race

Once the runner has passed its final cancellation check and started persisting completion, a later abort does not retroactively change the outcome. The integration tests cover the case where cancellation arrives while final completion persistence is pending: completion remains COMPLETED.

## 14. Application Layer and Ports

### ExecutionRepository

File: `src/application/ports/execution.repository.ts`.

The interface describes the persistence operations the application needs:

| Method | Responsibility |
| --- | --- |
| `createExecution` | Insert a workflow execution |
| `findExecutionById` | Retrieve one execution |
| `createStepExecution` | Insert a step snapshot |
| `markStepRunning` | Persist the PENDING → RUNNING transition |
| `completeStep` | Persist completed step and next checkpoint |
| `completeExecution` | Mark the workflow COMPLETED |
| `cancelExecution` | Cancel workflow and active steps |
| `failStep` | Persist step and workflow failure |
| `findStepExecutions` | Retrieve step history |

The application depends on this interface. PostgreSQL is one adapter, not a requirement imposed on the domain or runner.

### IdGenerator

File: `src/application/ports/id-generator.ts`.

`IdGenerator.generate()` returns an ID string. The application does not need to know whether IDs are UUIDs, deterministic test IDs, or generated by another strategy.

### Clock

File: `src/domain/clock.ts`.

`Clock.now()` returns a Date. The production adapter uses the system clock; tests can inject a fixed clock.

## 15. Workflow Registry

File: `src/application/services/workflow-registry.ts`.

The registry stores workflow definitions in an in-memory `Map`, keyed by workflow ID.

Public operations:

| Method | Behavior |
| --- | --- |
| `register(workflow)` | Validate, reject duplicates, freeze a stored copy |
| `get(id)` | Return a workflow or throw `WorkflowNotFoundError` |
| `has(id)` | Return whether an ID exists |
| `list()` | Return a frozen array snapshot |
| `unregister(id)` | Remove an entry and return a boolean |

Two explicit errors are used:

- `DuplicateWorkflowError`
- `WorkflowNotFoundError`

### Immutability behavior

Registration creates a shallow copied workflow object, a copied steps array, and shallow copies of the step objects. Those layers are frozen with `Object.freeze`.

This prevents ordinary reassignment of the registered definition and its direct step objects. It does not freeze closure state, function internals, or arbitrary nested objects referenced by a step.

### Registry limitations

- Definitions exist only in memory.
- Restarting the process loses registrations.
- There is no workflow versioning.
- There is no distributed registry.
- The generic context type returned by `get<TContext>()` is a compile-time assertion; the registry does not validate the actual context type.
- Unregistering a definition does not cancel executions that are already running.
- The registry is not automatically wired into the runner; a future application coordinator can retrieve a definition and pass it to the runner.

## 16. Concurrency Limiter

File: `src/application/services/concurrency-limiter.ts`.

The limiter is a small queue-based utility. It accepts a positive integer maximum concurrency and exposes:

- `activeCount`
- `pendingCount`
- `run(task)`

Tasks are queued. The internal drain method starts tasks while the number of active tasks is below the configured limit. Each task's result or error is propagated to its caller. The active count is decremented in `finally`, and the queue is drained again even when a task fails.

The limiter is tested independently.

**It is not currently integrated into `WorkflowRunner`.** Workflow steps within one workflow remain sequential. The utility is a building block for a future application-level policy, not proof of distributed or workflow-level parallelism.

## 17. Infrastructure Layer

### SystemClock

File: `src/infrastructure/time/system-clock.ts`.

Implements `Clock` using `new Date()`.

### UUIDGenerator

File: `src/infrastructure/identity/uuid-generator.ts`.

Implements `IdGenerator` using Node's `randomUUID` from `node:crypto`.

### Database pool

File: `src/infrastructure/persistence/database.ts`.

Creates a PostgreSQL `Pool` using the `pg` package and environment variables.

Current pool configuration:

| Setting | Value |
| --- | --- |
| Host | `localhost` |
| Port | `POSTGRES_PORT`, fallback `5433` |
| User | `POSTGRES_USER` |
| Password | `POSTGRES_PASSWORD` |
| Database | `POSTGRES_DB` |
| Maximum connections | 10 |
| Idle timeout | 30 seconds |
| Connection timeout | 5 seconds |

An error listener logs unexpected pool errors.

### PostgresExecutionRepository

File: `src/infrastructure/persistence/postgres-execution.repository.ts`.

Implements the application repository port. It contains SQL and PostgreSQL-specific transaction handling. Its constructor receives a `Pool`, which keeps the repository testable and avoids constructing global database dependencies inside the repository.

Queries use parameterized values rather than interpolating user-controlled values into SQL.

## 18. PostgreSQL Persistence Design

Two tables represent the persisted execution model:

- `workflow_executions`: one row per workflow execution.
- `step_executions`: one row per step execution within a workflow execution.

The workflow row stores the current checkpoint and latest committed context. Step rows preserve the history of individual steps, including their input, output or error, retry count, and timestamps.

The repository maps database snake_case columns into the TypeScript snapshot shape.

### Persistence operations

**Create workflow execution**

Inserts the execution ID, workflow ID, status, checkpoint, JSON context, and timestamps.

**Create step execution**

Inserts a step snapshot. Output is stored for COMPLETED steps; error is stored for FAILED steps. Timestamp fields depend on the step status.

**Mark step running**

Runs in a transaction:

1. Lock the workflow execution row using `SELECT ... FOR UPDATE`.
2. Confirm the workflow is RUNNING.
3. Update the matching PENDING step to RUNNING.
4. Set `started_at` using PostgreSQL `NOW()`.
5. Require exactly one updated step.
6. Commit; otherwise roll back.

**Complete step**

Runs in a transaction:

1. Lock the workflow row.
2. Confirm the workflow is RUNNING.
3. Update the RUNNING step to COMPLETED and persist its output.
4. Update the workflow checkpoint and context.
5. Require the expected rows to be updated.
6. Commit both changes together; otherwise roll back both.

**Fail step**

Runs in a transaction, locks the workflow row, changes the RUNNING step to FAILED, changes the RUNNING workflow to FAILED, and commits both changes together.

**Cancel execution**

Runs in a transaction, locks the workflow row, verifies that the workflow is PENDING or RUNNING, marks its PENDING/RUNNING steps CANCELLED, and marks the workflow CANCELLED. Completed and failed steps are not overwritten.

**Complete execution**

Updates a RUNNING workflow to COMPLETED and requires exactly one row to be updated.

### Timestamp distinction

Domain entities use the injected `Clock`. PostgreSQL persistence transitions use database `NOW()`. These are separate time sources in the current design; their values may differ slightly. A future consistency decision could choose a single authoritative timestamp source or explicitly retain database-generated persistence timestamps.

## 19. Database Schema and Migrations

### Migration 001 — create execution tables

File: `migrations/001_create_execution_tables.sql`.

#### workflow_executions

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | UUID primary key | Unique execution ID |
| `workflow_id` | TEXT | Logical workflow definition ID |
| `status` | TEXT | Lifecycle state |
| `current_step` | INTEGER | Next/current checkpoint index |
| `context` | JSONB | Latest persisted context |
| `created_at` | TIMESTAMPTZ | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last persisted update |

Constraints:

- Status is restricted to the allowed lifecycle values.
- `current_step` must be greater than or equal to zero.
- Context is non-null and defaults to an empty JSON object.

#### step_executions

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | UUID primary key | Unique step-execution ID |
| `execution_id` | UUID foreign key | Parent workflow execution |
| `step_id` | TEXT | Logical step ID within the workflow |
| `step_name` | TEXT | Human-readable step name |
| `status` | TEXT | Step lifecycle state |
| `input` | JSONB | Input context |
| `output` | JSONB | Successful output context |
| `error` | TEXT | Failure message |
| `retry_count` | INTEGER | Retry counter field |
| `started_at` | TIMESTAMPTZ | Start time |
| `completed_at` | TIMESTAMPTZ | Terminal time |

Constraints:

- `execution_id` references `workflow_executions(id)`.
- Deleting a workflow execution cascades to its step records.
- `retry_count` must be non-negative.
- `(execution_id, step_id)` is unique.
- Status is restricted to the allowed values.

The schema includes a retry counter, but retry behavior is not implemented.

#### Indexes

- `idx_workflow_executions_status` on workflow status.
- `idx_step_executions_execution_id` on the parent execution ID.
- `idx_step_executions_status` on step status.

### Migration 002 — add CANCELLED status

File: `migrations/002_add_cancelled_status.sql`.

The first migration creates status checks for PENDING, RUNNING, COMPLETED, and FAILED. The second migration replaces those check constraints to also allow CANCELLED for workflow and step rows.

The migration is wrapped in a transaction.

### Applying migrations

There is currently no application migration runner. Apply the SQL files manually, in numerical order, using a PostgreSQL client or a database GUI:

```bash
psql "$DATABASE_URL" -f migrations/001_create_execution_tables.sql
psql "$DATABASE_URL" -f migrations/002_add_cancelled_status.sql
```

If using the project's individual `POSTGRES_*` variables rather than `DATABASE_URL`, connect with the matching host, port, user, and database values. Do not commit credentials.

## 20. Transactions, Locks, and Checkpoints

The most important persistence invariant is:

> A step must not be durably marked COMPLETED while the workflow checkpoint still points before that step, or vice versa.

The repository's `completeStep` method updates both records in one transaction. If the checkpoint update fails, the completed-step update is rolled back as well.

The workflow row is locked with `FOR UPDATE` before checking and changing lifecycle state. This serializes conflicting transitions that operate on the same workflow row.

The integration tests include a rollback scenario: an invalid checkpoint violates the database constraint, and the test verifies that the step remains RUNNING and the workflow checkpoint/context remain unchanged.

This is a useful foundation for future recovery work, but it is not yet a complete recovery protocol. A restarted process does not currently scan and resume RUNNING executions.

## 21. Dependency Injection and SOLID

The project moved toward Domain / Application / Infrastructure separation so that core orchestration would not depend on specific technical implementations.

### Dependency injection

The runner receives its dependencies through its constructor:

```ts
new WorkflowRunner(repository, clock, idGenerator);
```

Production code can supply PostgreSQL, system time, and UUIDs. Tests can supply a fake repository, fixed clock, and deterministic ID generator.

### SOLID principles applied

- **Single Responsibility Principle:** workflow orchestration, domain lifecycle, ID generation, time, and persistence are separate responsibilities.
- **Open/Closed Principle:** alternative repository, clock, or ID-generator implementations can be supplied without rewriting the runner.
- **Liskov Substitution Principle:** test doubles and alternative adapters should honor the contracts of the interfaces they implement.
- **Interface Segregation Principle:** ports are intentionally small; the clock only exposes `now()`, and the ID generator only exposes `generate()`.
- **Dependency Inversion Principle:** the application depends on abstractions, while infrastructure implements those abstractions.

### Interfaces versus abstract classes

The project uses interfaces for ports and contracts. It does not introduce abstract base classes merely to create an inheritance hierarchy. A concrete adapter implementing a focused interface is sufficient for the current requirements.

## 22. Experiments and Learning Work

The `experiments/` directory contains small programs used to understand runtime and concurrency behavior independently of the workflow engine.

### Node runtime experiments

The experiments cover:

- Event-loop ordering.
- Blocking synchronous work.
- Non-blocking asynchronous work.
- Filesystem I/O.
- CPU-bound work.
- Worker-thread execution and messaging.

For example, `event-loop-blocking.ts` schedules a timer and then performs synchronous CPU-bound work. The timer callback cannot run while the main thread is blocked. The worker-thread experiment moves CPU-bound work to a worker so the main thread can remain responsive.

The purpose is to understand why asynchronous I/O and CPU parallelism are different problems. A Promise does not automatically move CPU-bound JavaScript off the main thread.

### Concurrency and race-condition experiments

The `concurrency_race-cond/` experiments explore:

- Sequential execution.
- Concurrent operations.
- Race conditions.
- Promise aggregation with `Promise.allSettled`.
- Mutex-style synchronization.

These experiments inform the design of the standalone concurrency limiter and the decision to make persistence transitions transactional.

Experiments are learning tools. They are not necessarily production modules or part of the runtime execution path.

## 23. Testing Strategy

The project uses Vitest.

Tests are grouped by responsibility:

| Test area | What it verifies |
| --- | --- |
| `tests/workflow` | Definition validation, constructor validation, registry behavior |
| `tests/execution` | Workflow and step lifecycle, runner behavior, context isolation, cancellation |
| `tests/persistence` | Actual PostgreSQL repository behavior and transaction guarantees |
| `tests/concurrency` | Concurrency limiter queue and failure behavior |

### Important test scenarios

- Valid and invalid workflow definitions.
- Empty workflow and step names/IDs.
- Duplicate step IDs.
- Invalid step execute values.
- Valid workflow and step lifecycle transitions.
- Rejection of illegal state transitions.
- Sequential step execution.
- Stop after a failed step.
- Propagation of repository errors.
- Cancellation before execution and while a step is running.
- Do not start subsequent steps after cancellation.
- Preserve completion if abort arrives after final persistence has started.
- Isolate initial context and nested object mutations.
- Prevent failed-step mutations from leaking into the returned committed context.
- Isolate context across concurrent executions.
- Workflow registration, duplicate rejection, retrieval, listing, unregistering, and freezing.
- Concurrency limits, task result propagation, and continued queue processing after a failure.
- PostgreSQL row creation and retrieval.
- Atomic checkpoint and step completion.
- Rollback when checkpoint persistence fails.
- Cancellation of active steps while preserving terminal step states.

### Unit tests versus integration tests

Most tests use fakes or in-memory objects. The PostgreSQL repository tests connect to a real PostgreSQL database and therefore require the database service and migrations to be available.

The persistence test file creates fixture records and removes them afterward. It also closes the imported pool in its `afterAll` hook. Keep this in mind if changing how the test suite is split or run.

## 24. Local Development Setup

### Prerequisites

- Node.js with native `structuredClone`, `AbortController`, and worker-thread support. Node 22 is a suitable development baseline for this project.
- pnpm version `12.29.0`, as declared in `package.json`.
- Docker Engine and Docker Compose.
- Git.
- PostgreSQL client tools such as `psql` are useful for manually applying migrations.

### Clone the repository

```bash
git clone https://github.com/ARYAN0-work/DURION.git
cd DURION
```

### Install dependencies

```bash
pnpm install
```

### Configure environment

Create a local `.env` file in the repository root. Use the variable names in the next section. Do not commit the file or share its values.

### Start PostgreSQL

```bash
docker compose up -d postgres
docker compose ps
```

The Compose service uses PostgreSQL 17 Alpine and a named volume for persistent local database data.

### Apply migrations

Apply the two SQL migrations in order:

```bash
psql -h localhost -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f migrations/001_create_execution_tables.sql
psql -h localhost -p "$POSTGRES_PORT" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f migrations/002_add_cancelled_status.sql
```

You may be prompted for the database password. Alternatively, use a database GUI.

### Verify the project

```bash
pnpm typecheck
pnpm test
```

The full test command includes PostgreSQL integration tests, so the database must be running and migrated.

**Development-entrypoint note:** the current package script declares `dev: tsx src/index.ts`, but a corresponding `src/index.ts` entrypoint is not present in the inspected source tree. Treat that script as a placeholder until a composition root / entrypoint is added.

## 25. Environment Configuration

The database adapter and Compose configuration use these variable names:

| Variable | Purpose |
| --- | --- |
| `POSTGRES_USER` | PostgreSQL user |
| `POSTGRES_PASSWORD` | PostgreSQL password |
| `POSTGRES_DB` | Database name |
| `POSTGRES_PORT` | Host port mapped to the PostgreSQL container |

Example shape only:

```dotenv
POSTGRES_USER=durion_user
POSTGRES_PASSWORD=replace_with_a_local_password
POSTGRES_DB=durion
POSTGRES_PORT=5433
```

Do not use the example password in a shared environment. Keep `.env` out of version control.

### Port consistency

The Compose file maps `${POSTGRES_PORT:-5432}:5432`. The Node database pool uses `POSTGRES_PORT` with a fallback of `5433`.

For local development, explicitly set `POSTGRES_PORT=5433` (or change both configurations to the same port). If the variable is omitted, Compose and the Node pool currently choose different fallback ports.

## 26. Useful Commands

```bash
# Install dependencies
pnpm install

# Type-check source, tests, and experiments
pnpm typecheck

# Run all Vitest tests
pnpm test

# Run tests in watch mode
pnpm test:watch

# Start PostgreSQL
docker compose up -d postgres

# Stop PostgreSQL
docker compose down

# Inspect containers
docker compose ps

# View PostgreSQL logs
docker compose logs -f postgres

# Inspect working tree
git status --short

# Review recent commits
git log --oneline --decorate -20
```

To remove the local database volume as well as stop the containers, use `docker compose down -v`. **This deletes local PostgreSQL data.** Do not run it if you need to preserve your development database.

## 27. Day-by-Day Development Record

DURION has been built as a sequence of focused learning and implementation stages. This section records the progression and the reasoning behind the major milestones. The current source tree is authoritative if an earlier day's file paths or implementation details differ.

### Day 1 — Workflow execution foundation

The initial goal was to understand the difference between a workflow definition and a workflow execution.

Core ideas introduced:

- A workflow definition describes steps.
- A workflow execution is one run of that definition.
- A step is a unit of asynchronous work.
- Execution status must be explicit.
- Step order and checkpoint progression matter.
- Execution identity must be distinct from workflow identity.

The initial runner was intentionally simple and sequential. The first implementation focused on understanding orchestration before introducing persistence and more complex infrastructure.

### Day 2 — PostgreSQL persistence

The next stage introduced durable storage for workflow and step execution records.

Work included:

- Docker Compose for local PostgreSQL.
- PostgreSQL schema for workflow executions.
- PostgreSQL schema for step executions.
- Repository abstraction and PostgreSQL implementation.
- Connection pooling.
- Persisting workflow and step snapshots.
- Testing repository operations against a real database.

A local port conflict required using a non-default host port during development. The current configuration supports `POSTGRES_PORT`.

### Day 3 — Node.js runtime behavior

This stage focused on how Node.js handles asynchronous work and CPU-bound work.

Experiments covered:

- Event-loop ordering.
- Synchronous blocking.
- Non-blocking operations.
- Filesystem I/O.
- Worker threads.
- Main-thread responsiveness while a worker performs CPU-intensive work.

The central lesson was that asynchronous syntax alone does not make CPU-bound JavaScript parallel. A worker thread is a separate execution resource for CPU-bound work.

### Day 4 — TypeScript modeling and runtime validation

This stage improved the contracts around workflow definitions and execution states.

Work included:

- TypeScript interfaces and discriminated unions.
- State-specific step execution properties.
- `Extract` for the completed-step repository contract.
- Workflow execution result narrowing.
- Zod runtime validation.
- Duplicate step-ID detection.
- Constructor validation and fail-fast behavior.
- Understanding `as const` and `satisfies`.

A key distinction was established: TypeScript provides compile-time checks; Zod validates runtime values.

### Day 5 — Domain / Application / Infrastructure refactor

The project was reorganized to separate core concepts from orchestration and technical adapters.

Work included:

- Moving workflow and execution concepts into the domain layer.
- Moving orchestration into the application layer.
- Introducing the `ExecutionRepository` port.
- Moving PostgreSQL implementation into infrastructure.
- Introducing the `Clock` abstraction and `SystemClock`.
- Introducing the `IdGenerator` abstraction and `UUIDGenerator`.
- Constructor injection into `WorkflowRunner`.
- Moving lifecycle transitions into domain entities.

The objective was not to add abstraction for its own sake. It was to make the existing responsibilities explicit and allow infrastructure implementations to change without rewriting orchestration.

### Days 6–7 — Asynchronous execution and concurrency learning

These stages continued the runtime and concurrency learning track.

The experiments examine sequential versus concurrent execution, race conditions, Promise aggregation, and synchronization. They build the conceptual foundation for safe concurrency and database coordination.

The project deliberately kept the main workflow runner sequential while these ideas were explored independently.

### Day 8 — Workflow registration

A standalone in-memory `WorkflowRegistry` was introduced.

Work included:

- Registering workflow definitions by ID.
- Rejecting duplicate IDs.
- Retrieving definitions.
- Checking whether a definition exists.
- Listing definitions.
- Unregistering definitions.
- Re-validating at the registration boundary.
- Freezing copied workflow and step objects.

The main architectural lesson was that defining, registering, retrieving, executing, and persisting workflows are separate responsibilities.

### Day 9 — Context isolation, persistence safety, and cancellation

The current implementation adds or consolidates:

- Context cloning at execution boundaries.
- Isolation between initial context and execution.
- Isolation between concurrent workflow executions.
- Workflow and step cancellation states.
- AbortSignal propagation to step functions.
- PostgreSQL support for CANCELLED status.
- Transactional cancellation of workflow and active step rows.
- Regression coverage for checkpoint persistence failure.
- Explicit handling of cancellation races.

The day also reinforced an important boundary: a persistence failure must not be mislabeled as a step's business failure.

### Historical versus current implementation

Earlier learning stages used a flatter source layout. The current Domain / Application / Infrastructure paths are the source of truth. Historical notes explain why the design evolved; they should not be treated as a guarantee that old paths still exist.

## 28. Design Decisions and Trade-Offs

### Sequential execution first

Steps run sequentially because each step consumes the context produced by the previous step. This keeps ordering and checkpoint semantics explicit. Parallel workflow execution introduces additional questions around shared context, ordering, failure handling, and commit coordination.

### Domain entities own lifecycle transitions

Lifecycle changes are methods on entities rather than arbitrary assignments in the runner. This centralizes transition rules and makes invalid transitions testable.

### Repository interface is in the application layer

The application needs persistence operations, but it should not know whether data is stored in PostgreSQL, memory, or another database. The port expresses the required behavior; the adapter supplies the implementation.

### Constructor injection

Dependencies are supplied from outside the runner. This makes the runner deterministic in tests and avoids hidden global infrastructure dependencies.

### Zod at runtime boundaries

TypeScript interfaces cannot validate arbitrary runtime input. Zod is used where workflow definitions enter the system, including class construction and registry registration.

### Explicit discriminated unions

State-specific properties belong to the state that guarantees them. This improves narrowing and reduces ambiguous optional fields.

### Context cloning

A step should not accidentally mutate the caller's original input or another execution's context. Structured cloning is used to isolate data at boundaries. A stricter JSON-only validation layer remains a known improvement.

### PostgreSQL transaction for checkpoint advancement

Step completion and workflow checkpoint advancement are one logical persistence operation. They belong in one transaction so a partial update cannot be committed.

### No premature abstract base classes

Interfaces are sufficient for the current ports. Abstract classes would add inheritance coupling without solving a present problem.

### Keep the registry in memory for now

Persistence and versioning of workflow definitions are separate design concerns. The current registry is deliberately simple and does not pretend to solve distributed registration.

## 29. Current Limitations and Known Gaps

This section is intentionally explicit. A durable workflow engine requires more than saving a few rows.

1. **No crash recovery:** persisted RUNNING executions are not automatically discovered and resumed after process restart.
2. **No resume protocol:** the runner does not yet reconstruct the workflow definition and restart from `current_step`.
3. **No retries:** `retry_count` exists in the schema and step model, but no retry policy, backoff, or retry transition is implemented.
4. **Sequential runner:** steps in one workflow are executed one after another.
5. **Limiter not wired in:** `ConcurrencyLimiter` is standalone and does not limit workflow runs or steps globally.
6. **In-memory registry:** registered definitions disappear when the process exits.
7. **No workflow versioning:** executions do not pin a durable version of the workflow definition.
8. **No distributed coordination model:** there are no worker leases, ownership tokens, heartbeats, or claim/lock protocol for distributed workers.
9. **Cooperative cancellation only:** non-cooperative step code cannot be forcibly terminated.
10. **Context JSON contract is not fully enforced:** the current clone helper uses `structuredClone`; it does not recursively reject all values that JSONB cannot represent.
11. **No runtime context schema per workflow:** generic TypeScript context types are not runtime validation.
12. **No database-row validation layer:** rows are mapped from PostgreSQL results without a dedicated Zod schema for every persisted record.
13. **Manual migrations:** SQL migrations are applied manually; no migration runner or migration-history table exists.
14. **No dedicated composition root:** there is no complete application bootstrap that wires every production dependency.
15. **Development entrypoint gap:** package.json points `dev` at `src/index.ts`, which was not present in the inspected source tree.
16. **Timestamp sources differ:** domain time comes from the injected Clock; SQL transitions use PostgreSQL `NOW()`.
17. **Shallow registry immutability:** frozen objects do not freeze closure state or all nested values.
18. **No external API:** the repository currently focuses on engine internals rather than exposing a service interface.
19. **Persistence errors propagate:** there is no automated retry or reconciliation if a transaction fails after in-memory entity state has advanced.
20. **No operational observability layer:** structured execution logs, metrics, tracing, and administrative inspection endpoints are not yet implemented.

These are known scope boundaries, not claims that the project already solves them.

## 30. Potential Future Work

Possible next steps, in a sensible engineering order:

### Foundation and correctness

- Add a strict recursive JSON-value validator for execution contexts.
- Add runtime validation for rows read from PostgreSQL.
- Add a dedicated composition root and a real application entrypoint.
- Add a migration runner with a migration-history table.
- Make timestamp ownership explicit.
- Add more tests around repository errors and lifecycle race conditions.

### Durability and recovery

- Define the exact recovery protocol for RUNNING executions.
- Persist or otherwise resolve the workflow definition version needed to resume an execution.
- Reconstruct context and the next step from the persisted checkpoint.
- Add idempotency requirements for steps that may be re-executed after a crash.
- Define handling for a process crash between an external side effect and checkpoint commit.

### Retries

- Introduce explicit retry policies.
- Define retryable versus non-retryable errors.
- Add attempt history or a clearly defined meaning for `retry_count`.
- Add backoff and maximum-attempt policies.
- Ensure retry behavior does not violate step idempotency.

### Concurrency and workers

- Decide whether the concurrency limiter applies to workflow runs, individual steps, or both.
- Add worker ownership / claiming semantics.
- Add leases, heartbeats, and stale-worker handling before attempting distributed execution.
- Define how cancellation interacts with queued work and worker ownership.

### Product surface and operations

- Add an application composition root.
- Add an HTTP API or CLI only after core execution semantics are stable.
- Add structured logging, metrics, tracing, and operational inspection.
- Consider a persistent, versioned workflow registry.
- Consider Redis or another queue only when a concrete scheduling/dispatch requirement exists.

These are proposals, not commitments or implemented features.

## 31. Glossary

| Term | Meaning |
| --- | --- |
| Workflow definition | The ordered description of steps |
| Workflow execution | One runtime instance of a workflow |
| Step | One asynchronous unit of workflow work |
| Step execution | One recorded attempt/instance of a step |
| Context | Data passed between workflow steps |
| Checkpoint | Persisted workflow progress index |
| Repository port | Application-facing persistence contract |
| Adapter | Concrete implementation of a port |
| Domain entity | Object that owns domain state and lifecycle rules |
| Discriminated union | TypeScript union narrowed by a shared literal property |
| Runtime validation | Checking actual values while the program runs |
| Cooperative cancellation | Cancellation where running work must observe and honor a signal |
| Idempotency | Repeating an operation without causing unintended duplicate effects |
| Recovery | Reconstructing and continuing work after interruption |
| Composition root | Outer application boundary where concrete dependencies are wired together |

---

## Final Note

DURION is being developed to understand the engineering behind workflow execution systems: state transitions, persistence boundaries, isolation, cancellation, and concurrency. Its current implementation is a foundation for that learning. It should not be described as a production-grade durable workflow platform until recovery, retries, worker coordination, operational guarantees, and the remaining gaps above have been designed and implemented.
