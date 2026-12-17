# spec-task-inspector Specification

## Purpose

Displays specifications, design decisions, task packages, review checkpoints, agent work time and child worker status. The inspector prepares discussion references separately from the message composer used to review stage procedures and plan reconciliation.

## Requirements

### Requirement: Structured specification and design card display
The system SHALL parse `proposal.md`, delta files under `specs/`, and `design.md` into a `Specs` tab alongside `Tasks` and the conditional `Workers`, `PR` or `MR` and `Review` tabs, with no in-panel file-picker tab (`Files`). The `Specs` tab SHALL lead with a verdict and one summary of the plan and list each capability as a row that opens to one line for each of its requirements. The text of a document SHALL be read in Orca's editor, not in the panel.

#### Scenario: Viewing delta requirements during plan review
- **WHEN** a change in `build-plan` or `review-plan` contains `specs/webhooks/spec.md` with an `ADDED` requirement and scenarios
- **THEN** the `Specs` tab opens by default and lists the requirement by name on one line under its capability, with a mark for its delta kind
- **AND** the panel shows neither the requirement's text nor its scenarios
- **AND** no `Files` tab is rendered in the inspector

#### Scenario: The plan at a glance
- **WHEN** the `Specs` tab shows a change with parsed planning documents
- **THEN** one summary block gives the number of requirements with a tinted mark and a count for each delta kind present, and on a second line the number of scenarios and the number of decisions
- **AND** each capability and the decisions are one-line rows that open on a press, with their count at the right edge, and the only capability of a change starts open
- **AND** an open capability lists each requirement with a tinted mark of its delta kind, and a requirement the change adds stands on a green tint
- **AND** a declared capability without requirements is a row that does not open
- **AND** the proposal is reached from its document icon, and the tab says nothing about tasks or task coverage

#### Scenario: Decisions of a design
- **WHEN** the `Decisions` section of `design.md` gives its decisions as `###` subheadings
- **THEN** each subheading is one decision, and the text, tables and lists beneath it belong to that decision however they are numbered or marked
- **AND** a top-level list item is a decision only before the section's first subheading, named by its bold lead when it has one

#### Scenario: Verdict above the content
- **WHEN** the `Specs` or `Tasks` tab is shown
- **THEN** a verdict gives the number of findings that concern that tab with a count for each kind, or says that nothing needs attention
- **AND** the verdict keeps the same height with zero, one or many findings
- **AND** its button opens the `Review` tab, where the findings themselves are listed

#### Scenario: Summary and navigation
- **WHEN** the panel displays a change with planning artifacts and task progress
- **THEN** the overall task count appears in one row with the task progress bar below the change name, and a change without tasks shows neither
- **AND** the inspector tabs immediately follow the summary with no list of findings between them
- **AND** one shared surface contains the summary, tabs, divider and selected content, including on a narrow panel with every tab
- **AND** when the tab names are wider than the panel, the tabs scroll sideways instead of leaving the surface
- **AND** the count is not repeated on the Tasks tab when space is tight

#### Scenario: Ready for verification
- **WHEN** the unsealed workspace displays an active change at Verify & MR with every task in a nonempty list checked
- **THEN** the summary shows a localized readiness message below the progress bar ("All tasks complete. Ready for verification." in English)
- **AND** this message stays hidden for earlier stages, empty or partial task lists, archived changes and completed workspaces

#### Scenario: Review appears without taking focus
- **WHEN** a change with no findings acquires eight findings during refresh
- **THEN** Review (8) appears after the other tabs without changing the active tab or the workflow stage

#### Scenario: The last finding clears
- **WHEN** a refresh leaves zero findings, including on the Review plan stage
- **THEN** the Review tab disappears and no empty findings section occupies space
- **AND** a valid manual selection stays active, otherwise the panel selects Specs for Scope, Build plan and Review plan or Tasks for Implement and Verify & MR

### Requirement: Task package metadata and parallel worker readiness
The system SHALL parse `tasks.md` sections with optional `Covers:`, `Files:`, and `Depends on:` metadata lines alongside standard markdown task checkboxes, checking parallel-eligible sections (those declaring `Files:` without `Depends on: serial`) for overlapping file scopes and uncommitted plan files. The Tasks tab SHALL list the sections of `tasks.md` in file order, with the active section in work as a card and each task as one line.

#### Scenario: Parallel task packages have overlapping file scopes
- **WHEN** two task sections with `Depends on: none` declare overlapping paths in `Files:` (such as `src/api` and `src/api/client.ts`)
- **THEN** the panel surfaces a calm review checkpoint naming the overlapping packages and keeps parallel worker dispatch disabled until resolved

#### Scenario: Plain OpenSpec task list without package metadata
- **WHEN** `tasks.md` contains standard `- [ ]` checkboxes under headings without `Covers:`, `Files:`, or `Depends on:` lines
- **THEN** the panel lists every section with its checkboxes in file order without reporting metadata errors

#### Scenario: Mixed completion across sections
- **WHEN** a file contains several sections with completed and open tasks
- **THEN** each section is one row with its heading and, at the right edge, its count of finished tasks, in file order
- **AND** the count of a section with every task finished is green and carries a check mark
- **AND** the first section with an open task starts open and the others start closed
- **AND** an open section lists each of its tasks exactly once on one line, with its original number when present and its checkbox state
- **AND** open and completed tasks have distinct read-only shapes with visible contrast in light and dark themes
- **AND** a section the user opened or closed stays that way over a refresh
- **AND** a task row carries no controls of its own, and the tab lists no child workers

#### Scenario: The section in work
- **WHEN** a change that is not archived has a section with an open task
- **THEN** the first such section is a card on a green tint with a green border, and the other sections stay one-line rows
- **AND** the card carries a label, the count of its finished tasks in words ("1 of 3" in English), its heading, a progress bar of the section and its tasks
- **AND** the label says the work is there now from Implement on ("Now", «Сейчас»), and that the section comes first before implementation ("First", «Сначала»)
- **AND** the first open task of the card stands on a surface of its own in stronger type, and a finished task is dimmed
- **AND** closing the card hides its bar and tasks and keeps its label, count and heading
- **AND** an archived change and a change with every task finished show no such card

#### Scenario: A section's coverage, files and dependencies
- **WHEN** a section declares `Covers:`, `Files:` or `Depends on:`
- **THEN** the panel does not repeat those lines, and a press on a task of the section opens the task file where they stand

#### Scenario: A lone section and tasks without one
- **WHEN** `tasks.md` has a single section, or checkboxes above its first heading
- **THEN** the single section starts open, and the tasks above the first heading are listed without a section row

#### Scenario: Completed work remains readable
- **WHEN** a completed or archived change still has a task file
- **THEN** every section is listed with its count and opens to its tasks, and the panel does not write checkbox changes to disk

### Requirement: Calm pre-code review checkpoints
The system SHALL present pre-code findings in a non-alarmist localized `Review (N)` tab (`Замечания (N)` in Russian) combining `openspec validate --strict` issues, unresolved `Open Questions` bullets, declared capabilities missing spec files, uncovered `ADDED` or `MODIFIED` requirements, overlapping parallel `Files:` scopes, uncommitted parallel plans, and artifact timestamp drift. Raw CLI validation text SHALL stay verbatim.

#### Scenario: Review checkpoints in Russian locale
- **WHEN** the active UI locale is `ru` and an uncovered requirement or overlapping parallel `Files:` scope exists
- **THEN** the `Замечания (N)` tab renders Russian headings, checkpoint titles, details, and button tooltips while preserving file paths and requirement names verbatim

#### Scenario: Open question and uncovered requirement before coding
- **WHEN** `design.md` lists an item under `## Open Questions` and an `ADDED` requirement in `specs/` is not covered by any task in `tasks.md`
- **THEN** the Review tab shows both findings with their details and eligible actions to focus them in chat or reconcile the plan

#### Scenario: Notes beneath an open question
- **WHEN** an item under `## Open Questions` has items indented beneath it
- **THEN** the Review tab shows one finding for that question and none for the indented items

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
- **AND** the current stage stays the only bordered green bar in the panel, while the only green-bordered cards are the active section-in-work card on `Tasks` and the `Working now` card on `Workers`

#### Scenario: A skipped artifact
- **WHEN** the change's schema skips an artifact
- **THEN** no icon is shown for it

#### Scenario: Files of an artifact
- **WHEN** `openspec status` reports an artifact's output pattern inside the change, such as `specs/**/*.md`
- **THEN** the artifact's files are the listed files of the change that match the pattern
- **AND** a reported pattern that is absolute or leaves the change is ignored in favour of the conventional file name

### Requirement: Opening a place in Orca's editor
A requirement, a decision and a task SHALL each be one line of the panel, and a press anywhere on that line SHALL show the line it stands on in Orca's editor. The worker SHALL open only a file it listed for the change, and SHALL pass a line to the local Orca CLI only when it is a whole number from 1.

#### Scenario: Opening a requirement
- **WHEN** the user presses the name of requirement `Idempotent retries` of `specs/webhooks/spec.md`
- **THEN** Orca's editor shows that file with the cursor on the requirement's heading

#### Scenario: Opening a task or a decision
- **WHEN** the user presses a task of `tasks.md` or a decision of `design.md`
- **THEN** Orca's editor shows that file with the cursor on the task's checkbox or on the decision

#### Scenario: A name longer than the panel is wide
- **WHEN** a requirement name, a decision or a task does not fit on one line
- **THEN** it is cut to one line that ends in an ellipsis, as plain words without Markdown marks
- **AND** the rows of the tabs begin 12 px from the side edges of the card, like the summary above them

#### Scenario: Lines after comments and fenced blocks
- **WHEN** a file has HTML comments, fenced code blocks or Windows line ends above an item
- **THEN** the item's line is still the line it stands on in the file

#### Scenario: An Orca that cannot place the cursor
- **WHEN** the Orca CLI is missing, refuses the request or does not confirm that the file opened
- **THEN** the worker opens the file in Orca's editor without a position

#### Scenario: A line that is not a line
- **WHEN** the panel sends a line that is zero, negative, fractional or beyond a million
- **THEN** the worker opens the file without a position and passes no such value to the command line

#### Scenario: A file outside the change
- **WHEN** the panel names a file the worker did not list for the change, with or without a line
- **THEN** the worker opens nothing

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

### Requirement: Child Orca worker status display
While local child Orca workspaces are associated with the current change or branch, the inspector SHALL show a `Workers` tab named with their count that lists each of them with its live agent execution status from Orca. Without such workspaces the inspector SHALL show no `Workers` tab.

#### Scenario: Parallel child worktrees are running tasks
- **WHEN** `workspace.list` with status reports child workspaces matching the current task's branch or key
- **THEN** a `Workers (N)` tab («Воркеры (N)» in Russian) stands after `Tasks` and before `Review`
- **AND** each child workspace is one line with a mark of its current status (`working`, `permission`, `done`, `active`, or `inactive`), its name and, at the right edge, its status in words, with no heading, branch or badge
- **AND** the mark of a working workspace is a spinner, and the name of a finished or inactive one is dimmed
- **AND** the `Tasks` tab lists no child workspaces, and the summary above the tabs carries no badge counting them

#### Scenario: A worker waits for the person
- **WHEN** a child workspace of the change is in `permission`
- **THEN** the `Workers` tab leads with a card on a yellow tint with a yellow border, like the section in work on `Tasks`
- **AND** the card carries a label that says they wait for the person ("Waiting for you", «Ждёт вас» or «Ждут вас»), how many of all the workers wait ("1 of 3" in English) and each waiting workspace on a surface of its own in stronger type
- **AND** the other workspaces are lines below the card

#### Scenario: Workers are working and nobody waits
- **WHEN** no child workspace of the change is in `permission` and at least one is in `working`
- **THEN** the card is on a green tint with a green border, says that they work now ("Working now", «Сейчас работает» or «Сейчас работают») and holds the working workspaces
- **AND** with no workspace in `permission` or `working` there is no card

#### Scenario: Workers appear without taking focus
- **WHEN** a refresh finds the first child workspace of the change
- **THEN** the `Workers` tab appears without changing the active tab or the workflow stage

#### Scenario: The last worker goes
- **WHEN** a refresh finds no child workspace of the change
- **THEN** the `Workers` tab disappears and, if it was selected, the panel selects the tab of the current stage

### Requirement: Pull and merge requests on a tab of their own
While pull or merge requests of the change's branch or ticket are known, the inspector SHALL show a tab named with their kind and count that lists each of them on one line, and the summary above the tabs SHALL name none of them. Without known requests the inspector SHALL show no such tab. A press on a request SHALL open it in the default browser through Orca.

#### Scenario: A change with several requests
- **WHEN** a change has an open, a draft, a merged and a closed merge request on GitLab
- **THEN** an `MR (4)` tab stands after `Workers` and before `Review`, and for pull requests on GitHub the tab is named `PR (4)`
- **AND** each request is one line with a mark of its state, its title cut to one line and, at the right edge, the number of an open request as its host writes it (`!111`, `#14`) or the state of any other in words ("draft", "merged", "closed")
- **AND** the title of a merged or closed request is dimmed, and a merged one has a green check mark
- **AND** the summary above the tabs shows no badge, link or title of a request

#### Scenario: Open requests lead the tab
- **WHEN** at least one request of the change is open, a draft included
- **THEN** the tab leads with a card on a grey tint with a hairline border, like the card that leads `Workers`
- **AND** the card carries a label that says they are open ("Open", «Открыт» or «Открыты»), how many of all the requests are open ("2 of 4" in English) and each open request on a surface of its own in stronger type
- **AND** the merged and closed requests are lines below the card, and with no open request there is no card

#### Scenario: Opening a request
- **WHEN** the user presses anywhere on the line of merge request `!111`
- **THEN** Orca opens its address in the default browser, first asking the person about a host it has not allowed the plugin
- **AND** a cancelled question leaves no message, and a request Orca could not open is named in a short notice

#### Scenario: Requests appear without taking focus
- **WHEN** a refresh finds the first request of the change
- **THEN** the tab appears without changing the active tab or the workflow stage
- **AND** when a refresh finds none, the tab disappears and, if it was selected, the panel selects the tab of the current stage

#### Scenario: A ticket search that has not answered
- **WHEN** a configured ticket search has no known result yet
- **THEN** the summary says in one muted line that the requests are being checked, or that they could not be checked and Refresh tries again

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
The inspector SHALL send reconciliation under the same rules as stage actions: on the first press where no review is required, otherwise through the shared action composer. Submission SHALL use the current destination, the active change and an eligible action. A first-press outcome SHALL also appear beside the button that sent it. The inspector SHALL NOT offer a run for a single task: tasks are started from the stage actions.

#### Scenario: Reconcile from a checkpoint
- **WHEN** the user selects an available `Reconcile` action from a review checkpoint
- **THEN** the message uses the change's update instruction and goes to an open destination at once, or awaits explicit submission where review is required
- **AND** after a first-press send the outcome appears under the `Reconcile` button

#### Scenario: A plan error blocks implementation
- **WHEN** a blocking review issue prevents implementation
- **THEN** the panel disables the implementation action and the worker refuses it, while an available `Reconcile` stays usable

#### Scenario: A single-task request from an older panel
- **WHEN** the worker receives a request to run one task, as a panel of an earlier version sent
- **THEN** the worker refuses it and sends nothing

#### Scenario: A board that still names a single-task template
- **WHEN** `openspec/board.json` has a `task` template from an earlier version
- **THEN** the board loads without a configuration problem and the template is not used
