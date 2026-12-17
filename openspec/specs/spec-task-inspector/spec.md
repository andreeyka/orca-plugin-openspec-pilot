# spec-task-inspector Specification

## Purpose

Displays specifications, design decisions, task packages, review checkpoints, agent work time and child worker status. The inspector prepares discussion references separately from the message composer used to review plan updates and individual tasks.

## Requirements

### Requirement: Structured specification and design card display
The system SHALL parse `proposal.md`, delta files under `specs/`, and `design.md` into a `Specs` tab alongside `Tasks` and a conditional `Review` tab, with no in-panel file-picker tab (`Files`) and with `Open in editor` buttons for the artifacts. The `Specs` tab SHALL lead with a verdict and counters, list each capability as a row that opens to its requirement names, and show the proposal, requirement text, scenarios and decisions only on request.

#### Scenario: Viewing delta requirements during plan review
- **WHEN** a change in `build-plan` or `review-plan` contains `specs/webhooks/spec.md` with an `ADDED` requirement and scenarios
- **THEN** the `Specs` tab opens by default and lists the requirement by name under its capability, with a mark for its delta kind
- **AND** its delta badge, text and `WHEN`/`THEN` scenarios appear when the user asks for its details
- **AND** the capability offers `Open in editor` for its spec file and no `Files` tab is rendered in the inspector

#### Scenario: The plan at a glance
- **WHEN** the `Specs` tab shows a change with parsed planning documents
- **THEN** counters give the number of requirements with how many are added, modified and removed, the number of scenarios and the number of decisions
- **AND** the proposal, each capability and the decisions are rows that open on a press, and the only capability of a change starts open
- **AND** a declared capability without requirements is a row that does not open
- **AND** the tab says nothing about tasks or task coverage

#### Scenario: Verdict above the content
- **WHEN** the `Specs` or `Tasks` tab is shown
- **THEN** a verdict gives the number of findings that concern that tab with a count for each kind, or says that nothing needs attention
- **AND** the verdict keeps the same height with zero, one or many findings
- **AND** its button opens the `Review` tab, where the findings themselves are listed

#### Scenario: Summary and navigation
- **WHEN** the panel displays a change with planning artifacts and task progress
- **THEN** the overall task count appears in one row with the task progress bar below the change name, and a change without tasks shows neither
- **AND** the inspector tabs immediately follow the summary with no list of findings between them
- **AND** one shared surface contains the summary, tabs, divider and selected content, including on a narrow panel with all three tabs
- **AND** the count is not repeated on the Tasks tab when space is tight

#### Scenario: Ready for verification
- **WHEN** the unsealed workspace displays an active change at Verify & MR with every task in a nonempty list checked
- **THEN** the summary shows a localized readiness message below the progress bar ("All tasks complete. Ready for verification." in English)
- **AND** this message stays hidden for earlier stages, empty or partial task lists, archived changes and completed workspaces

#### Scenario: Review appears without taking focus
- **WHEN** a change with no findings acquires eight findings during refresh
- **THEN** Review (8) appears after Specs and Tasks without changing the active tab or the workflow stage

#### Scenario: The last finding clears
- **WHEN** a refresh leaves zero findings, including on the Review plan stage
- **THEN** the Review tab disappears and no empty findings section occupies space
- **AND** a valid manual selection stays active, otherwise the panel selects Specs for Scope, Build plan and Review plan or Tasks for Implement and Verify & MR

### Requirement: Task package metadata and parallel worker readiness
The system SHALL parse `tasks.md` sections with optional `Covers:`, `Files:`, and `Depends on:` metadata lines alongside standard markdown task checkboxes, checking parallel-eligible packages (`Depends on: none`) for overlapping file scopes and uncommitted plan files. The Tasks tab SHALL display all tasks in one flat list in file order, retaining access to their package metadata.

#### Scenario: Parallel task packages have overlapping file scopes
- **WHEN** two task sections with `Depends on: none` declare overlapping paths in `Files:` (such as `src/api` and `src/api/client.ts`)
- **THEN** the panel surfaces a calm review checkpoint naming the overlapping packages and keeps parallel worker dispatch disabled until resolved

#### Scenario: Plain OpenSpec task list without package metadata
- **WHEN** `tasks.md` contains standard `- [ ]` checkboxes under headings without `Covers:`, `Files:`, or `Depends on:` lines
- **THEN** the panel displays every checkbox from every section in file order without reporting metadata errors or requiring sections to be expanded

#### Scenario: Mixed completion across sections
- **WHEN** a file contains several sections with completed and open tasks
- **THEN** the list includes every task exactly once, including completed tasks, with its original number when present, full text and checkbox state
- **AND** open and completed tasks have distinct read-only shapes with visible contrast in light and dark themes
- **AND** no section headers, group counters or expand controls stand between the task rows
- **AND** the user can inspect the relevant coverage, files and dependencies, see live child worker status and open the task file
- **AND** task pointers remain available and only eligible open tasks can start a run

#### Scenario: Completed work remains readable
- **WHEN** a completed or archived change still has a task file
- **THEN** all tasks are directly visible in order without expanding any groups and the panel does not write checkbox changes to disk

### Requirement: Calm pre-code review checkpoints
The system SHALL present pre-code findings in a non-alarmist localized section (`Points to review` inside `Review (N)` in English, `Замечания (N)` in Russian) combining `openspec validate --strict` issues, unresolved `Open Questions` bullets, declared capabilities missing spec files, uncovered `ADDED` or `MODIFIED` requirements, and artifact timestamp drift. Raw CLI validation text SHALL stay verbatim.

#### Scenario: Review checkpoints in Russian locale
- **WHEN** the active UI locale is `ru` and an uncovered requirement or overlapping parallel `Files:` scope exists
- **THEN** the `Замечания (N)` tab renders Russian headings, checkpoint titles, details, and button tooltips while preserving file paths and requirement names verbatim

#### Scenario: Open question and uncovered requirement before coding
- **WHEN** `design.md` lists an item under `## Open Questions` and an `ADDED` requirement in `specs/` is not covered by any task in `tasks.md`
- **THEN** the Review tab shows both findings with their details and eligible actions to focus them in chat or reconcile the plan

#### Scenario: An empty change is ready for its first document
- **WHEN** the only expected diagnostic on a metadata-only change is the absence of specification deltas
- **THEN** the panel explains how to start the first document on Scope without counting that diagnostic as a finding or opening Review
- **AND** other errors remain visible and strict validation still governs implementation

#### Scenario: A plan is missing required deltas
- **WHEN** planning documents exist and strict validation reports missing required deltas
- **THEN** the finding appears in Review and a blocking error still prevents implementation

#### Scenario: Many advisory findings
- **WHEN** seven requirements have no task and one finding reports older tasks
- **THEN** Review (8) groups related findings by kind and shows each group count, with access to every detail and its available actions
- **AND** a group lists its first five findings and offers to show the rest
- **AND** these eight findings alone do not disable implementation, and above Specs and Tasks they appear only as counts in the verdict

#### Scenario: Different restrictions for different actions
- **WHEN** some findings prevent implementation or parallel dispatch
- **THEN** the user can see the number of findings affecting each restricted action, a brief reason and a way to reach Review from that action
- **AND** a file overlap or uncommitted parallel plan alone restricts parallel dispatch and leaves otherwise eligible individual work available

### Requirement: Planning document icons beside the change name
The system SHALL show each planning artifact the schema does not skip as an icon button beside the change name, in place of status labels. An artifact with a listed file SHALL open it in Orca's editor on a press, and one without SHALL be disabled. The worker SHALL take an artifact's files only from its own listing of the change.

#### Scenario: Opening a document from its icon
- **WHEN** a change has `proposal.md` and the user presses the proposal icon
- **THEN** Orca's editor opens `proposal.md` of that change
- **AND** the icon's tooltip names the document and the file it opens

#### Scenario: A document with several files
- **WHEN** the specs artifact has two or more listed delta files and the user presses its icon
- **THEN** the files are listed under the change name and each opens on a press
- **AND** pressing the icon again hides the list

#### Scenario: A document that does not exist yet
- **WHEN** an artifact is ready or blocked and has no listed file
- **THEN** its icon is disabled and its tooltip names the file to be created
- **AND** a blocked artifact's tooltip names the documents it waits for

#### Scenario: Telling finished documents apart
- **WHEN** some artifacts of a change are done and others are ready or blocked
- **THEN** only the icons of the done artifacts stand on a tinted background
- **AND** the current stage stays the only bordered green bar in the panel

#### Scenario: A skipped artifact
- **WHEN** the change's schema skips an artifact
- **THEN** no icon is shown for it

#### Scenario: Files of an artifact
- **WHEN** `openspec status` reports an artifact's output pattern inside the change, such as `specs/**/*.md`
- **THEN** the artifact's files are the listed files of the change that match the pattern
- **AND** a reported pattern that is absolute or leaves the change is ignored in favour of the conventional file name

### Requirement: Inputless chat targeting from artifact cards
The stage action composer SHALL remain separate from artifact pointers. Checkpoints, requirements, design items and task rows with a unique listed file SHALL offer a localized chat action and tooltip to insert a sanitized English reference into an idle terminal without pressing Enter or show a copy-ready block for native chats. Result notices and refusals SHALL use the active locale.

#### Scenario: Targeting a spec requirement into the main chat
- **WHEN** the user presses the chat action (`To chat ↗` or `В чат ↗`) on requirement `Idempotent retries` in `specs/webhooks/spec.md` while a PTY terminal agent is idle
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

#### Scenario: No identifiable file for a finding
- **WHEN** a finding has no existing eligible source file or its source is ambiguous across specifications
- **THEN** the panel presents the finding without a usable To chat or Open in editor action
- **AND** the worker refuses unresolved file requests without substituting an arbitrary specification
- **AND** a separately eligible Reconcile action remains available for review

#### Scenario: A finding targets a specific file
- **WHEN** a user selects Open in editor or To chat for a finding with a unique listed source file
- **THEN** the action targets that exact file and the worker rechecks membership in the current change before acting
- **AND** if the file has disappeared the worker refuses the action without opening another file or preparing a pointer

### Requirement: Child Orca worker status display
While a change is in implementation, the `Tasks` view SHALL list any local child Orca workspaces associated with the current task or branch alongside their live agent execution status from Orca.

#### Scenario: Parallel child worktrees are running tasks
- **WHEN** `workspace.list` with status reports child workspaces matching the current task's branch or key
- **THEN** the `Tasks` tab displays each child workspace's name and current status (`working`, `permission`, `done`, `active`, or `inactive`)

### Requirement: Agent work time from the run log
When `runs` is set in `openspec/board.json`, the worker SHALL read run durations from the change's run log, and the `Tasks` tab SHALL show how long the agent has worked on the change and an estimate of how long the open tasks will take. The estimate SHALL be the number of open tasks at the mean time of a finished task, given with a range. Without `runs` the worker SHALL read no run log and the panel SHALL show no time.

#### Scenario: A change with finished tasks
- **WHEN** the run log records durations for at least three checked tasks and other tasks are open
- **THEN** the `Tasks` tab shows the estimated time left with its range, and the time spent so far as the sum of every recorded run
- **AND** the estimate rests on this change's finished tasks alone

#### Scenario: A change that has just started
- **WHEN** fewer than three checked tasks of the change have a recorded duration and tasks are open
- **THEN** the estimate also counts the task times in the run logs of the most recently archived changes and in the folders listed in `runs.folders`
- **AND** with no finished task to go by, a dash stands in place of the estimate with a note that it appears after the first finished task

#### Scenario: A finished change
- **WHEN** every task is checked and the run log records durations
- **THEN** the `Tasks` tab shows the time spent and no estimate

#### Scenario: A run without a duration
- **WHEN** a line of the run log is not a JSON object or carries no positive `durationMs`
- **THEN** the line is skipped and the remaining lines still count

#### Scenario: No run log configured
- **WHEN** `runs` is not set in `openspec/board.json`
- **THEN** the `Tasks` tab shows no time and no cost, token or run tables appear anywhere in the panel

### Requirement: Reviewable inspector actions
The inspector SHALL send reconciliation and single-task actions under the same rules as stage actions: on the first press where no review is required, otherwise through the shared action composer. Submission SHALL use the current destination, the active change and an eligible action or open task. A first-press outcome SHALL also appear beside the button that sent it.

#### Scenario: Reconcile from a checkpoint
- **WHEN** the user selects an available `Reconcile` action from a review checkpoint
- **THEN** the message uses the change's update instruction and goes to an open destination at once, or awaits explicit submission where review is required
- **AND** after a first-press send the outcome appears under the `Reconcile` button

#### Scenario: Running a single task during implementation
- **WHEN** the change is on Implement, a chat is open and the user presses the run button of an open task
- **THEN** the task instruction is sent on the first press and the row shows the outcome
- **AND** on Review plan the same button opens the composer, because it starts implementation

#### Scenario: A plan error blocks implementation
- **WHEN** a blocking review issue prevents implementation
- **THEN** the panel disables single-task runs and the worker refuses them under the same rule as the Apply action

#### Scenario: An open task completes during review
- **WHEN** the user prepares a single task and it completes before submission
- **THEN** the worker refuses to dispatch it and leaves the user's draft available
