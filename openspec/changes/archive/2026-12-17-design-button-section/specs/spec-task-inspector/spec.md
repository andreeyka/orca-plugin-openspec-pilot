# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
