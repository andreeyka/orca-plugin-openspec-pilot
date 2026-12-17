# Spec Delta

## MODIFIED Requirements

### Requirement: Inputless chat targeting from review findings
The stage action composer SHALL remain separate from pointers. A finding with a unique listed file SHALL offer a localized chat action and tooltip to insert a sanitized English reference without pressing Enter only into a terminal in `done` or show a copy-ready block for native chats. Requirement, decision and task rows SHALL offer no chat action. Result notices and refusals SHALL use the active locale.

#### Scenario: Targeting a finding into the main chat
- **WHEN** the user presses the chat action (`To chat ↗` or `В чат ↗`) on a finding about requirement `Idempotent retries` in `specs/webhooks/spec.md` while the selected terminal reports `done`
- **THEN** the worker validates the file against the listed change files, verifies the prefix contains no control characters, calls `terminal.sendText` with `enter: false`, and requests terminal focus when the insertion is accepted and focus is supported

#### Scenario: Targeting a finding when using an Orca native chat-pane agent
- **WHEN** the user presses `"To chat ↗"` on that finding while the selected workspace agent has `terminalId: null`
- **THEN** the worker validates the file and sanitizes the prefix, and the panel displays the prepared pointer inside a copy-ready `CodeView` callout

#### Scenario: Rows of Specs and Tasks
- **WHEN** the `Specs` or `Tasks` tab lists requirements, decisions or tasks
- **THEN** a row holds its mark and its name and no chat or run control

#### Scenario: Rejecting a target containing control characters
- **WHEN** an artifact heading or item passed to `"To chat ↗"` contains a newline, carriage return, escape sequence, or Unicode line separator
- **THEN** the worker refuses the request and neither sends terminal text nor prepares a chat snippet

#### Scenario: A reference is prepared during composition
- **WHEN** a user prepares a reference while a guided message is being drafted
- **THEN** the reference action leaves the note intact and does not submit the guided message

#### Scenario: No identifiable file for a finding
- **WHEN** a finding has no existing eligible source file or its source is ambiguous across specifications
- **THEN** the panel presents the finding without a usable To chat or Open in editor action
- **AND** the worker refuses unresolved file requests without substituting an arbitrary specification
- **AND** a separately eligible Reconcile action remains available for review

#### Scenario: A finding targets a specific file
- **WHEN** a user selects Open in editor or To chat for a finding with a unique listed source file
- **THEN** the action targets that exact file and the worker rechecks membership in the current change before acting
- **AND** if the file has disappeared the worker refuses the action without opening another file or preparing a pointer

#### Scenario: A review reference would interrupt the terminal
- **WHEN** a finding has a unique listed file but the selected terminal is `waiting`, `blocked`, `working` or lacks a confirmed state
- **THEN** the panel disables To chat with a localized reason and keeps Open in editor available
- **AND** a request reaching the worker in that state inserts nothing, requests no terminal focus and leaves any draft intact

#### Scenario: Terminal state changes after the finding is displayed
- **WHEN** the panel showed the selected terminal as `done` but the worker now sees `waiting` when handling To chat
- **THEN** it refuses the insertion without sending text or focusing the terminal
- **AND** returning to `done` does not insert the reference until the user requests it again
