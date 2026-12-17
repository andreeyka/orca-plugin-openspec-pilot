# spec-task-inspector Specification

## Purpose

Displays specifications, design decisions, task packages, review checkpoints and child worker status. The inspector prepares discussion references separately from the message composer used to review plan updates and individual tasks.

## Requirements

### Requirement: Structured specification and design card display
The system SHALL parse `proposal.md`, delta files under `specs/`, and `design.md` into structured cards inside a dedicated `Specs` tab alongside `Tasks` (and optional `Agent runs`), omitting any in-panel raw markdown file-picker tab (`Files`) while providing one-click `Open in editor` buttons to open artifacts in Orca's editor.

#### Scenario: Viewing delta requirements during plan review
- **WHEN** a change in `build-plan` or `review-plan` contains `specs/webhooks/spec.md` with an `ADDED` requirement and scenarios
- **THEN** the `Specs` tab opens by default, renders the requirement with its delta badge, collapsible `WHEN`/`THEN` scenarios, linked task count, and `Open in editor` action, and no `Files` tab is rendered in the inspector

### Requirement: Task package metadata and parallel worker readiness
The system SHALL parse `tasks.md` sections with optional `Covers:`, `Files:`, and `Depends on:` metadata lines alongside standard markdown task checkboxes, checking parallel-eligible packages (`Depends on: none`) for overlapping file scopes and uncommitted plan files.

#### Scenario: Parallel task packages have overlapping file scopes
- **WHEN** two task sections with `Depends on: none` declare overlapping paths in `Files:` (such as `src/api` and `src/api/client.ts`)
- **THEN** the panel surfaces a calm review checkpoint naming the overlapping packages and keeps parallel worker dispatch disabled until resolved

#### Scenario: Plain OpenSpec task list without package metadata
- **WHEN** `tasks.md` contains standard `- [ ]` checkboxes under headings without `Covers:`, `Files:`, or `Depends on:` lines
- **THEN** the panel renders every section and checkbox normally without reporting metadata errors

### Requirement: Calm pre-code review checkpoints
The system SHALL present pre-code findings in a non-alarmist `Points to review` section combining `openspec validate --strict` issues, unresolved `Open Questions` bullets, declared capabilities missing spec files, uncovered `ADDED` or `MODIFIED` requirements, and artifact timestamp drift.

#### Scenario: Open question and uncovered requirement before coding
- **WHEN** `design.md` lists an item under `## Open Questions` and an `ADDED` requirement in `specs/` is not covered by any task in `tasks.md`
- **THEN** `Points to review` displays neutral/warning cards for both items with actions to focus them in chat or reconcile the plan

### Requirement: Inputless chat targeting from artifact cards
The stage action composer SHALL remain separate from artifact pointers. Cards for checkpoints, requirements, design items, and task sections SHALL offer a `"To chat ↗"` action that inserts a sanitized context prefix into a PTY agent terminal (`enter: false` with focus) or renders a copy-ready `CodeView` block when the selected agent runs in Orca's native chat pane (`terminalId: null`).

#### Scenario: Targeting a spec requirement into the main chat
- **WHEN** the user presses `"To chat ↗"` on requirement `Idempotent retries` in `specs/webhooks/spec.md` while a PTY terminal agent is idle
- **THEN** the worker validates the file against the listed change files, verifies the prefix contains no control characters, calls `terminal.sendText` with `enter: false`, and focuses the agent terminal

#### Scenario: Targeting a spec requirement when using an Orca native chat-pane agent
- **WHEN** the user presses `"To chat ↗"` on requirement `Idempotent retries` while the selected workspace agent has `terminalId: null`
- **THEN** the worker validates the file and sanitizes the prefix, and the panel displays the prepared pointer inside a copy-ready `CodeView` callout

#### Scenario: Rejecting a target containing control characters
- **WHEN** an artifact heading or item passed to `"To chat ↗"` contains a newline, carriage return, escape sequence, or Unicode line separator
- **THEN** the worker refuses the request and neither sends terminal text nor prepares a chat snippet

#### Scenario: A reference is prepared during composition
- **WHEN** a user prepares a reference while a guided message is being drafted
- **THEN** the reference action leaves the note intact and does not submit the guided message

### Requirement: Child Orca worker status display
While a change is in implementation, the `Tasks` view SHALL list any local child Orca workspaces associated with the current task or branch alongside their live agent execution status from Orca.

#### Scenario: Parallel child worktrees are running tasks
- **WHEN** `workspace.list` with status reports child workspaces matching the current task's branch or key
- **THEN** the `Tasks` tab displays each child workspace's name and current status (`working`, `permission`, `done`, `active`, or `inactive`)

### Requirement: Reviewable inspector actions
The inspector SHALL open the shared action composer for reconciliation and single-task actions. Submission SHALL use the current destination, the active change and an eligible action or open task.

#### Scenario: Reconcile from a checkpoint
- **WHEN** the user selects an available `Reconcile` action from a review checkpoint
- **THEN** the prepared message uses the change's update instruction and awaits explicit submission

#### Scenario: A plan error blocks implementation
- **WHEN** a blocking review issue prevents implementation
- **THEN** the panel disables single-task runs and the worker refuses them under the same rule as the Apply action

#### Scenario: An open task completes during review
- **WHEN** the user prepares a single task and it completes before submission
- **THEN** the worker refuses to dispatch it and leaves the user's draft available
