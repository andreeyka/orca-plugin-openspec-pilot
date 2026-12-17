# Spec Delta

## MODIFIED Requirements

### Requirement: Calm pre-code review checkpoints
The system SHALL present pre-code findings in a non-alarmist review section (`Points to review` in English, localized in other supported UI locales) combining `openspec validate --strict` issues, unresolved `Open Questions` bullets, declared capabilities missing spec files, uncovered `ADDED` or `MODIFIED` requirements, and artifact timestamp drift, with localized titles, explanations, and action tooltips while preserving raw CLI validation text verbatim.

#### Scenario: Open question and uncovered requirement before coding
- **WHEN** `design.md` lists an item under `## Open Questions` and an `ADDED` requirement in `specs/` is not covered by any task in `tasks.md`
- **THEN** the review section displays neutral/warning cards for both items with localized titles, details, and actions to focus them in chat or reconcile the plan

#### Scenario: Review checkpoints in Russian locale
- **WHEN** the active UI locale is `ru` and an uncovered requirement or overlapping parallel `Files:` scope exists
- **THEN** the review section renders Russian headings, checkpoint titles, details, and button tooltips while preserving file paths and requirement names verbatim

### Requirement: Inputless chat targeting from artifact cards
The stage action composer SHALL remain separate from artifact pointers. Cards for checkpoints, requirements, design items, and task sections SHALL offer a localized chat-targeting action (`"To chat ↗"` in English, `"В чат ↗"` in Russian) with a localized tooltip that inserts a sanitized English context prefix into a PTY agent terminal (`enter: false` with focus) or renders a copy-ready `CodeView` block for native Orca chats (`terminalId: null`).

#### Scenario: Targeting a spec requirement into the main chat
- **WHEN** the user presses the chat-targeting action on requirement `Idempotent retries` in `specs/webhooks/spec.md` while a PTY terminal agent is idle
- **THEN** the worker validates the file against the listed change files, verifies the prefix contains no control characters, calls `terminal.sendText` with `enter: false`, and focuses the agent terminal

#### Scenario: Targeting a spec requirement when using an Orca native chat-pane agent
- **WHEN** the user presses the chat-targeting action on requirement `Idempotent retries` while the selected workspace agent has `terminalId: null`
- **THEN** the worker validates the file and sanitizes the English prefix, and the panel displays the prepared pointer inside a copy-ready `CodeView` callout with localized title and notice

#### Scenario: Rejecting a target containing control characters
- **WHEN** an artifact heading or item passed to the chat-targeting action contains a newline, carriage return, escape sequence, or Unicode line separator
- **THEN** the worker refuses the request with a localized error and neither sends terminal text nor prepares a chat snippet

#### Scenario: A reference is prepared during composition
- **WHEN** a user prepares a reference while a guided message is being drafted
- **THEN** the reference action leaves the note intact and does not submit the guided message
