# Spec Delta

## MODIFIED Requirements

### Requirement: Structured specification and design card display
The system SHALL parse `proposal.md`, delta files under `specs/`, and `design.md` into structured cards inside a dedicated `Specs` tab alongside `Tasks` (and optional `Agent runs`), omitting any in-panel raw markdown file-picker tab (`Files`) while providing one-click `Open in editor` buttons to open artifacts in Orca's editor.

#### Scenario: Viewing delta requirements during plan review
- **WHEN** a change in `build-plan` or `review-plan` contains `specs/webhooks/spec.md` with an `ADDED` requirement and scenarios
- **THEN** the `Specs` tab opens by default, renders the requirement with its delta badge, collapsible `WHEN`/`THEN` scenarios, linked task count, and `Open in editor` action, and no `Files` tab is rendered in the inspector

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
