# spec-task-inspector Specification

## Purpose

Parses change artifacts into visual specification, design, and task-package cards, surfaces calm pre-code review checkpoints and child Orca worker statuses, and routes item-level discussion pointers straight into the main agent chat without panel text inputs.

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
The panel SHALL contain no text-entry fields (`Input` or `Textarea`); instead, cards for checkpoints, requirements, design items, and task sections SHALL offer a `"To chat ↗"` action that inserts a sanitized context prefix into a PTY agent terminal (`enter: false` with focus) or renders a copy-ready `CodeView` block when the selected agent runs in Orca's native chat pane (`terminalId: null`).

#### Scenario: Targeting a spec requirement into the main chat
- **WHEN** the user presses `"To chat ↗"` on requirement `Idempotent retries` in `specs/webhooks/spec.md` while a PTY terminal agent is idle
- **THEN** the worker validates the file against the listed change files, verifies the prefix contains no control characters, calls `terminal.sendText` with `enter: false`, and focuses the agent terminal

#### Scenario: Targeting a spec requirement when using an Orca native chat-pane agent
- **WHEN** the user presses `"To chat ↗"` on requirement `Idempotent retries` while the selected workspace agent has `terminalId: null`
- **THEN** the worker validates the file and sanitizes the prefix, and the panel displays the prepared pointer inside a copy-ready `CodeView` callout

#### Scenario: Rejecting a target containing control characters
- **WHEN** an artifact heading or item passed to `"To chat ↗"` contains a newline, carriage return, escape sequence, or Unicode line separator
- **THEN** the worker refuses the request and neither sends terminal text nor prepares a chat snippet

### Requirement: Child Orca worker status display
While a change is in implementation, the `Tasks` view SHALL list any local child Orca workspaces associated with the current task or branch alongside their live agent execution status from Orca.

#### Scenario: Parallel child worktrees are running tasks
- **WHEN** `workspace.list` with status reports child workspaces matching the current task's branch or key
- **THEN** the `Tasks` tab displays each child workspace's name and current status (`working`, `permission`, `done`, `active`, or `inactive`)
