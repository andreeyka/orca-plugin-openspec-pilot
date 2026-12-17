# Spec Delta

## MODIFIED Requirements

### Requirement: Five-stage workflow progression
The system SHALL derive the current workflow stage (`start`, `build-plan`, `review-plan`, `apply`, or `verify-finish`) from the OpenSpec artifact graph, strict validation state, task completion counts, archive status, and pull/merge request state, exposing stage-appropriate procedure buttons with labels and human-readable tooltips in the active UI locale. A binding alone SHALL NOT complete Start. Opening a pull or merge request SHALL NOT complete Implement.

#### Scenario: Five-stage progression in Russian locale
- **WHEN** the panel shows an active OpenSpec workspace with `env.locale` set to `ru-RU`
- **THEN** the five progress segments render centered Russian stage labels (`Старт`, `План`, `Ревью`, `Реализация`, `Проверка и MR`) and the actions card displays a Russian heading, button labels and explanatory tooltips
- **AND** the active stage remains highlighted and the selected procedure and readiness message use the same locale

#### Scenario: Partial planning artifacts expose next-artifact continuation
- **WHEN** `proposal.md` is complete while `specs` or `design` is the next ready artifact in the change's schema
- **THEN** the panel marks `build-plan` active and offers creating the next ready artifact alongside `Explore` and fast-forward options

#### Scenario: Validation error holds the pre-code gate
- **WHEN** all required planning artifacts exist with zero completed tasks, and `openspec validate --strict` reports an `ERROR` issue
- **THEN** the panel marks `review-plan` active, disables `Apply` with the validation reason, and promotes plan reconciliation (`update`) as the primary action

#### Scenario: Workspace and action hierarchy
- **WHEN** the panel shows an active OpenSpec workspace in English
- **THEN** it shows the workspace name above a smaller branch label when available, followed by five progress segments labeled Start, Build plan, Review plan, Implement and Verify & MR
- **AND** completed stages are marked, the current stage has a green caption and a green bar as thick as the other bars, and its action buttons occupy a separate card with explanatory tooltips

#### Scenario: A bound change has no completed planning artifact
- **WHEN** an active change has only metadata and the first artifact is ready to create
- **THEN** Start remains current without a completion mark and Build plan remains pending
- **AND** the lock, change name and available actions for continuing that change are visible
- **AND** the panel offers neither a second change nor a new binding

#### Scenario: First actual planning artifact
- **WHEN** the first planning artifact becomes done and the plan is still incomplete
- **THEN** the stage advances to Build plan on refresh even if the document was written outside the panel and has no commit
- **AND** ready, blocked and skipped artifacts alone do not count as a completed document

#### Scenario: File inspection without CLI status
- **WHEN** status is unavailable and the configured artifact files show an empty or partially completed plan
- **THEN** the same first-document rule applies, including when the schema skips specifications or uses a different first artifact

#### Scenario: An open request arrives while tasks remain
- **WHEN** the plan is complete, no request has merged and an open or draft PR/MR is discovered, including by a background refresh
- **THEN** its status and link appear and the panel stays on Review plan at 0 of 10 tasks or Implement at 3 of 10 tasks
- **AND** the action card continues to offer the procedures for that stage

#### Scenario: The last task completes
- **WHEN** all tasks in a nonempty list are checked, the plan is complete and request status is known or tracking is disabled
- **THEN** Verify & MR becomes current even when no request has been opened
- **AND** marking the stage itself complete still requires workspace completion

#### Scenario: No tasks yet
- **WHEN** the plan is complete, the task count is zero and the change is active and unmerged
- **THEN** the panel stays on Review plan even with an open request

#### Scenario: Request status is unresolved
- **WHEN** all tasks are checked but a configured request search has no known result yet
- **THEN** the panel retains the existing wait or retry behavior until a result is available
- **AND** automatic discovery without an available provider does not hold an otherwise ready change

#### Scenario: Existing completion evidence
- **WHEN** a matching request has merged for a complete plan
- **THEN** the panel retains Verify & MR even with unfinished tasks
- **AND** an archived or branch-delivered change remains sealed in the final stage regardless of available files

### Requirement: Pre-start OpenSpec workflow toggle and one-way session lock
The plugin SHALL default `openspecByDefault` to true and allow switching between OpenSpec and Free chat until a change binds, the workspace completes or Orca accepts a guided message submitted through the panel. Once locked, the workspace SHALL show a non-interactive lock symbol next to OpenSpec in place of the switch, with an accessible explanation of the permanent workspace binding.

#### Scenario: Toggling OpenSpec off before starting a task
- **WHEN** a fresh workspace has no started OpenSpec procedure and no bound change, and the user toggles the header `OpenSpec` switch off
- **THEN** the panel hides guided procedure controls and displays a Free chat composer that sends plain text and allows re-enabling OpenSpec in the same conversation

#### Scenario: One-way lock engages on first procedure or bound change
- **WHEN** Orca accepts a guided action such as `Explore decisions`, `Start step by step` or `Draft full plan`, or a change binds to the workspace
- **THEN** the system persists the workspace lock in plugin storage, hides the `OpenSpec` toggle switch permanently for that workspace, and prevents turning OpenSpec off

#### Scenario: No confirmed delivery
- **WHEN** an unbound workspace has a draft and the user cancels or Orca fails to confirm a guided submission
- **THEN** the switch stays available, cancellation discards the draft and a failed submission leaves the draft available for review

#### Scenario: Locked while still discussing
- **WHEN** OpenSpec is locked before any planning document is complete
- **THEN** the header shows the lock and OpenSpec at the right, with Refresh as a separate control
- **AND** the user can learn why switching is unavailable without hovering
- **AND** the lock does not mark Start complete or imply the workspace is sealed

### Requirement: Native Orca chat-pane agent support
The panel SHALL use native chats in the focused local workspace and address each by its Orca session ID. It SHALL use the selected agent's preflight and invocation syntax. If no agent is running, it SHALL offer installed agents for starting a chat. It SHALL never deliver a chat message to a fallback terminal. A single chat SHALL expose a visible status marker with text and an expandable title.

#### Scenario: Running a start procedure with a native chat-pane agent
- **WHEN** the focused workspace has one native chat and the user selects `Explore decisions`
- **THEN** the composer targets that chat, shows the provider and status separately from the expandable tab title and sends only on explicit submission

#### Scenario: First message
- **WHEN** a user submits a draft with a new chat selected
- **THEN** the panel requests a native chat and sends the message only after Orca returns a confirmed native session handle
- **AND** subsequent messages target the created chat while it remains open

#### Scenario: Multiple conversations
- **WHEN** two chats share a provider and a title
- **THEN** the selector above the header distinguishes their sessions and remembers the user's choice per workspace across reordering and renaming
- **AND** if no saved session is available the user chooses the destination explicitly

#### Scenario: Selected conversation closes
- **WHEN** the chosen chat disappears while a draft is open
- **THEN** the draft remains available and another destination requires explicit selection even if only one remains

#### Scenario: Busy chat
- **WHEN** the user submits to a working native chat
- **THEN** Orca can queue the message and the panel reports acceptance only for a matching receipt

#### Scenario: Reading the selected conversation
- **WHEN** one native chat has a long title and its state changes from waiting to busy
- **THEN** both the visual marker and readable status reflect that state independently of the title
- **AND** activating the title row with the pointer or keyboard reveals and collapses the title supplied by Orca without changing the recipient

### Requirement: Guided message review
The system SHALL let users prepare a stage action before a chat exists, add an optional note, review the combined message and cancel or submit. It SHALL recheck the workspace, destination, stage, agent and instruction before sending. The panel SHALL avoid repeated dispatch while a send is pending and automatic retries when delivery is uncertain. It SHALL show consistent feedback beside the active composer or its action card and preserve unsent text when context changes.

#### Scenario: Preparing the first plan
- **WHEN** a user selects `Draft full plan` and adds a note
- **THEN** the panel shows a preview of the instruction followed by the note and starts no agent until the user submits

#### Scenario: Changed instruction
- **WHEN** the worker detects that the selected stage action is no longer available or that its instruction differs from the reviewed command
- **THEN** it refuses delivery and requests review of the current action

#### Scenario: Uncertain delivery
- **WHEN** an attempted native send times out or returns a receipt for another chat
- **THEN** the user sees a warning to check the conversation and the panel does not automatically resend

#### Scenario: Confirmed dispatch
- **WHEN** the intended chat returns a matching acceptance receipt
- **THEN** the panel clears the submitted draft and shows the confirmed outcome in the action card, distinguishing immediate acceptance, queuing and a newly opened chat
- **AND** the result does not displace the stage display or imply that the agent finished the work
- **AND** a failure to persist the lock is reported separately from delivery and retrying storage does not send the message again

#### Scenario: A draft outlives the action it was prepared for
- **WHEN** a refresh binds a change or invalidates the selected action while a draft remains
- **THEN** the note stays available for explicit review and no new action inherits authorization to send it
- **AND** the panel identifies the required next step without showing the stale instruction as a current selection

#### Scenario: A busy destination cannot receive the current draft
- **WHEN** the selected chat is busy and a pending request, stale command or blocking condition prevents submission
- **THEN** the action area explains the current restriction without promising to queue the message
- **AND** any uncertain delivery stays visible with a prompt to check the conversation before retrying

## ADDED Requirements

### Requirement: Adaptive stage and action layout
The panel SHALL keep workspace identity, mode, refresh and all five stage labels legible at supported sidebar widths. It SHALL distinguish the selected action and primary send control in both light and dark themes.

#### Scenario: A long branch in a narrow header
- **WHEN** the sidebar is 320 px wide and the workspace and branch names are long
- **THEN** the branch has a visible Git marker and the mode and refresh controls stay at the right
- **AND** shortened labels retain access to their full text and optional ticket and Spend controls remain reachable

#### Scenario: Progress labels fit without splitting words
- **WHEN** the stage display is shown at 320, 375 or 450 px
- **THEN** centered captions omit stage numbers, keep each word including Implement and Проверка intact and use at most two lines per label at 320 px
- **AND** the user can distinguish completed, current and upcoming stages without relying on color alone

#### Scenario: Actions wrap onto multiple rows
- **WHEN** the panel stacks actions at 320 or 375 px or wraps a third action onto a row of its own at 450 px
- **THEN** each single button fills its row and adjacent buttons share the available width
- **AND** long action labels remain readable and the selected action is identifiable independently of its fill color

#### Scenario: Switching between verification and archiving
- **WHEN** the user selects Verify against specs and then Finish & archive
- **THEN** Verify retains its check icon and Finish retains its flag, and the composer names only the currently selected action
- **AND** the selection label disappears when the action is cancelled, becomes stale or is cleared after submission

#### Scenario: Sending or cancelling
- **WHEN** a guided or Free chat composer is open
- **THEN** the destination-specific send control has clear precedence over cancel or clear and visibly indicates an in-flight submission
