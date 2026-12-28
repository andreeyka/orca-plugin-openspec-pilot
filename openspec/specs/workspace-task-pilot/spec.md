# workspace-task-pilot Specification

## Purpose

Resolves the focused Orca workspace to a single OpenSpec change lifecycle, manages OpenSpec Pilot versus Free chat mode with environment preflight checks, and dispatches stage-appropriate OpenSpec procedures translated to the active agent's skill syntax.

## Requirements

### Requirement: Single-workspace task resolution
The system SHALL resolve the focused local Orca workspace to at most one OpenSpec change at a time using plugin-private workspace binding storage, full feature-branch Git history (`<base>..HEAD` over `openspec/changes` and `openspec/specs`), branch/workspace name matching, and active changes not already claimed by sibling local Orca workspaces. No mid-flight multi-change switcher is rendered once a change is shown.

#### Scenario: Active change matches the workspace branch
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and `openspec/changes/proj-42-webhooks` exists alongside other active folders
- **THEN** the panel shows `proj-42-webhooks` as not bound yet with `Bind` and `Not this change`, keeps the `OpenSpec` switch, stores nothing, and renders no multi-change Kanban list or change-switching dropdown

#### Scenario: Confirming a matched change
- **WHEN** the user presses `Bind` on a matched change, or Orca accepts a guided action for it
- **THEN** the worker stores the binding, the match notice disappears and the panel shows the locked `OpenSpec` indicator

#### Scenario: Fresh feature workspace has no matching change yet
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and no active or branch-archived change matches, while `proj-39-auth` matches another open local Orca workspace and `legacy-cleanup` is unclaimed
- **THEN** the panel renders the `1. Scope` state with `proj-42-webhooks` and ticket `PROJ-42` pre-recognized and offers to bind only the unclaimed `legacy-cleanup`

#### Scenario: Untouched change is offered, never assumed
- **WHEN** a feature workspace's branch touched no change folder and `add-dark-mode` is the only unclaimed active change
- **THEN** the panel stays on `1. Scope` and offers `add-dark-mode` with a `Bind` button instead of showing it as the workspace task

#### Scenario: Binding a change the worker did not offer
- **WHEN** a bind request names a change that is claimed elsewhere, missing, or different from the change the workspace is already bound to
- **THEN** the worker refuses it and the stored binding is unchanged

#### Scenario: Archived change remains visible on its feature branch
- **WHEN** `proj-42-webhooks` has been archived on the current feature branch (`<base>..HEAD`) before the branch is merged, regardless of whether `HEAD` itself touched `openspec/changes`
- **THEN** the panel continues displaying `proj-42-webhooks` as completed in the final verification and merge-request stage instead of showing `1. Scope`

#### Scenario: Focused workspace is not on this computer
- **WHEN** the focused workspace is on an SSH host, or on a paired Orca server so that this computer's complete workspace list has no row with its id
- **THEN** the panel shows a neutral `Workspace not found` placeholder that asks for a workspace on this computer instead of a warning, and the worker reads nothing from it
- **AND** when Orca cut the workspace list short, the panel keeps the warning that Orca did not list the focused workspace

### Requirement: Strict Superpowers conflict blocking in Pilot mode
Whenever the OpenSpec workflow is active, the system SHALL inspect the selected agent's effective plugin and skill configuration in read-only mode and block all guided procedure dispatches without bypass when a conflicting `Superpowers` interceptor is active, offering to turn `OpenSpec` off only if the workspace session is not yet locked.

#### Scenario: Global Superpowers is active for the selected agent
- **WHEN** the OpenSpec workflow is active for a Claude or Antigravity agent whose effective configuration enables `Superpowers`
- **THEN** the panel displays a warning callout with disable instructions (offering a `Turn off OpenSpec` button only before the session is locked), and the worker refuses guided procedure dispatch requests

#### Scenario: Project-level Claude setting disables global Superpowers
- **WHEN** `~/.claude/settings.json` enables `Superpowers` globally, but `<workspace>/.claude/settings.local.json` sets that plugin entry to `false`
- **THEN** the preflight check clears the conflict and allows guided procedures in that workspace

#### Scenario: A different provider is selected
- **WHEN** the user changes the destination from a provider with a local Superpowers conflict to another provider
- **THEN** the panel checks the new provider's settings and shared skill locations, and the worker repeats those checks on guided submission

#### Scenario: Free chat before binding
- **WHEN** a Superpowers conflict prevents guided work in an unlocked workspace and the user switches to Free chat
- **THEN** the user can send a plain message and the workspace stays unlocked

### Requirement: OpenSpec profile readiness and graceful fallback
In `OpenSpec Pilot` mode, the system SHALL check for the `openspec` CLI, installed OpenSpec workflow skills, and optional `orca-openspec` coordinator skill, falling back gracefully to core procedures when extended skills (`continue`, `verify`) are absent.

#### Scenario: Core-only OpenSpec skill profile is installed
- **WHEN** `openspec-propose` and `openspec-apply-change` are installed but `openspec-continue-change` and `openspec-verify-change` are absent
- **THEN** the panel displays a non-blocking profile upgrade hint and substitutes `propose` and the built-in finish check so the workflow remains operable

### Requirement: Five-stage workflow progression
The system SHALL derive the current workflow stage (`start`, `build-plan`, `review-plan`, `apply`, or `verify-finish`) from the OpenSpec artifact graph, strict validation state, task completion counts, dispatched child workers, archive status, and pull/merge request state, exposing stage-appropriate procedure buttons with labels and human-readable tooltips in the active UI locale. A binding alone SHALL NOT complete Scope. Opening a pull or merge request SHALL NOT complete Implement.

#### Scenario: Setup comes before guided discussion
- **WHEN** a fresh workspace has no local OpenSpec root and the guided workflow is on
- **THEN** Scope explains the prerequisite above the actions, offers only initialization for dispatch and keeps Explore visible but disabled
- **AND** the new chat submit button names setup, the worker refuses an Explore request before launching or sending, and Free chat remains available before lock

#### Scenario: Setup requested but still incomplete
- **WHEN** Orca accepts the initialization message
- **THEN** guided discussion and planning still require the worker to detect the local OpenSpec root
- **AND** a refresh after the root appears offers the usual start actions regardless of who created it

#### Scenario: Five-stage progression in Russian locale
- **WHEN** Full view shows an active OpenSpec workspace with `orca.locale` set to `ru-RU`
- **THEN** the five progress segments render centered Russian stage labels (`Постановка`, `План`, `Ревью плана`, `Код`, `Приёмка`) and the actions card displays a Russian heading, button labels and explanatory tooltips
- **AND** the active stage remains highlighted and the selected procedure and readiness message use the same locale

#### Scenario: Partial planning artifacts expose next-artifact continuation
- **WHEN** `proposal.md` is complete while `specs` or `design` is the next ready artifact in the change's schema
- **THEN** the panel marks `build-plan` active and offers creating the next ready artifact alongside `Explore` and fast-forward options

#### Scenario: Validation error holds the pre-code gate
- **WHEN** all required planning artifacts exist with zero completed tasks, and `openspec validate --strict` reports an `ERROR` issue
- **THEN** the panel marks `review-plan` active, disables `Apply` with the validation reason, and promotes plan reconciliation (`update`) as the primary action

#### Scenario: Workspace and action hierarchy
- **WHEN** Full view shows an active OpenSpec workspace in English
- **THEN** it shows the workspace name above a smaller branch label when available, followed by five progress segments labeled Scope, Build plan, Review plan, Implement and Verify & MR
- **AND** completed stages are marked, the current stage has a green caption and a green bar as thick as the other bars, and its action buttons occupy a separate card with explanatory tooltips

#### Scenario: A bound change has no completed planning artifact
- **WHEN** an active change has only metadata and the first artifact is ready to create
- **THEN** Scope remains current without a completion mark and Build plan remains pending
- **AND** the lock, change name and available actions for continuing that change are visible
- **AND** the panel offers neither a second change nor a new binding

#### Scenario: A plan request finished without documents
- **WHEN** Orca confirmed a request to create a plan and the agent finishes before any artifact is complete
- **THEN** the control panel stays on Scope, identifies the missing files and offers to check again without sending a message
- **AND** this state survives a restart and a metadata-only change directory
- **AND** requesting the plan again requires a separate review even with first-press sending enabled

#### Scenario: First actual planning artifact
- **WHEN** the first planning artifact becomes done and the plan is still incomplete
- **THEN** the stage advances to Build plan on refresh even if the document was written outside the panel and has no commit
- **AND** ready, blocked and skipped artifacts alone do not count as a completed document

#### Scenario: File inspection without CLI status
- **WHEN** status is unavailable and the configured artifact files show an empty or partially completed plan
- **THEN** the same first-document rule applies, including when the schema skips specifications or uses a different first artifact

#### Scenario: An open request arrives while tasks remain
- **WHEN** the plan is complete, no request has merged and an open or draft PR/MR is discovered, including by a background refresh
- **THEN** it appears with its state on a tab of its own and the panel stays on Review plan at 0 of 10 tasks or Implement at 3 of 10 tasks
- **AND** the action card continues to offer the procedures for that stage

#### Scenario: Workers are dispatched before the first task is checked
- **WHEN** the plan is complete, no task is checked and at least one child worker of the change exists, in any repository and whatever its agent state
- **THEN** Implement becomes current and the action card offers continuing implementation instead of starting it
- **AND** the stage is Review plan again only while no task is checked and no such worker remains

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

### Requirement: Cross-agent procedure command translation
The system SHALL translate canonical `/opsx:<command>` references in the guided instruction for the selected provider while keeping built-in commands and prompts in English across all UI locales, preserve user notes as literal text and reject control characters in commands and terminal input with localized refusal messages. Native chat notes may include line feeds.

#### Scenario: Translating a procedure across Claude and Codex terminals
- **WHEN** the `continue` procedure is triggered for change `proj-42`
- **THEN** the worker sends `/openspec-continue-change proj-42` to a Claude terminal, `$openspec-continue-change proj-42` to a Codex terminal, and a natural-language skill prompt to agents without slash skill syntax

#### Scenario: Provider change while drafting
- **WHEN** the user changes from Codex to Pi or Kimi with a guided draft open
- **THEN** the preview uses the new agent's skill prefix and retains the typed note verbatim apart from outer whitespace

#### Scenario: Multiline input
- **WHEN** a user adds two lines to a guided instruction
- **THEN** the native chat receives one message with both lines and a terminal destination refuses the input with a localized error before typing anything

#### Scenario: English command preserved under Russian UI locale
- **WHEN** `orca.locale` is `ru-RU` and the user prepares a guided procedure with a Russian note
- **THEN** the translated command remains in English for the selected provider while the refusal and preview UI chrome render in Russian

### Requirement: Pre-start OpenSpec workflow toggle and session lock
The plugin SHALL default `openspecByDefault` to true and allow switching between OpenSpec and Free chat until the user binds a change, the workspace completes or Orca accepts a guided message submitted through the panel. Once locked, the workspace SHALL show a non-interactive lock symbol next to OpenSpec in place of the switch, with an accessible explanation of the workspace lock and a reset control beside it.

#### Scenario: Toggling OpenSpec off before starting a task
- **WHEN** a fresh workspace has no started OpenSpec procedure and no bound change, and the user toggles the header `OpenSpec` switch off
- **THEN** the panel hides guided procedure controls and displays a Free chat composer that sends plain text and allows re-enabling OpenSpec in the same conversation

#### Scenario: Lock engages on first procedure or bound change
- **WHEN** Orca accepts a guided action such as `Explore decisions`, `Start step by step` or `Draft full plan`, or the user binds a change to the workspace
- **THEN** the system persists the workspace lock in plugin storage, replaces the `OpenSpec` toggle switch with the lock symbol, and prevents turning OpenSpec off until the workspace is reset

#### Scenario: A match alone does not lock
- **WHEN** a change is matched by name in a workspace with no accepted guided action and no bound change
- **THEN** the `OpenSpec` switch stays available and the user can turn it off to use Free chat

#### Scenario: No confirmed delivery
- **WHEN** an unbound workspace has a draft and the user cancels or Orca fails to confirm a guided submission
- **THEN** the switch stays available, cancellation discards the draft and a failed submission leaves the draft available for review

#### Scenario: Locked while still discussing
- **WHEN** OpenSpec is locked before any planning document is complete
- **THEN** the header shows the lock and OpenSpec at the right, with Refresh as a separate control
- **AND** the user can learn why switching is unavailable without hovering
- **AND** the lock does not mark Scope complete or imply the workspace is sealed

### Requirement: Sealed workspace completion guard
Once a workspace's bound OpenSpec change is archived or its specifications are delivered in the feature branch's Git history (`<base>..HEAD`), the system SHALL seal the workspace in the completed final stage and block starting or binding any second OpenSpec change in that workspace in both the panel and the worker, until the user resets the workspace. The system SHALL store a completion only for a change the workspace was bound to.

#### Scenario: Follow-up commits or archive cleanup after archiving on a feature branch
- **WHEN** `proj-42-webhooks` was archived on branch `feat/proj-42` in an earlier branch commit, and later commits modify code or delete the `openspec/changes/archive/` directory
- **THEN** the workspace remains sealed on `proj-42-webhooks` in `5. Verify & MR` and does not revert to `1. Scope` on its own

#### Scenario: Attempting to start a second OpenSpec task in a completed workspace
- **WHEN** a workspace has already completed `proj-42-webhooks` and a guided start request or a second change folder `proj-43-billing` appears
- **THEN** the panel displays a completed-workspace notice instructing the developer to create a new Orca workspace, and the worker refuses procedures for any new change

#### Scenario: Uncommitted edits to a main specification
- **WHEN** an otherwise fresh workspace contains a local edit to a main specification without a delivery commit
- **THEN** the workspace remains unsealed

### Requirement: Workspace binding reset
The system SHALL let the user reset a locked, matched or sealed workspace, asking for confirmation whenever the workspace is locked. A reset SHALL clear the stored lock, binding and completion without changing any file and return the panel to `1. Scope` with the `OpenSpec` switch.

#### Scenario: Resetting a wrongly sealed workspace
- **WHEN** a workspace is sealed on `proj-42-webhooks` because the branch history contains its archive, and the user presses the reset control and confirms
- **THEN** the panel returns to `1. Scope`, and neither the branch history nor the branch name seals or matches the workspace again

#### Scenario: Declining the confirmation
- **WHEN** the user opens the reset confirmation in a locked workspace and chooses `Keep`
- **THEN** the binding, the lock and the panel state are unchanged

#### Scenario: Rejecting a match before the lock
- **WHEN** an unlocked workspace shows a matched change and the user chooses `Not this change`
- **THEN** the workspace is reset without a further question, the match is not shown again and unclaimed changes are offered for binding on `1. Scope`

#### Scenario: New change reuses the name of an archived one
- **WHEN** after a reset the user starts `proj-42-webhooks` again while `archive/2026-12-01-proj-42-webhooks` already exists
- **THEN** the earlier archive does not complete the new change, and a later archive of it seals the workspace

### Requirement: Workspace session ownership
Pilot SHALL persist the exact recipient of the first confirmed guided delivery for each workspace. Both views and the worker SHALL enforce this link. A confirmed workspace reset SHALL remove it.

#### Scenario: Choosing another tab
- **WHEN** the user switches away from the linked chat or terminal pane, including to an unstarted chat tab
- **THEN** both views show where to return and hide the workspace actions and recipient selector
- **AND** the worker neither reads the other chat's messages nor allows dispatch, binding or reset from that tab
- **AND** returning to the linked session restores the current stage

#### Scenario: The linked chat closes
- **WHEN** the linked recipient is missing from a complete list and the user opens another chat in the same workspace, including an unstarted chat tab
- **THEN** the user can review the new recipient and confirm moving Pilot
- **AND** the worker rechecks the workspace, active session and absence of the previous recipient
- **AND** only the recipient changes, preserving the plan, stage and pending plan request without sending anything

#### Scenario: The transfer becomes stale
- **WHEN** the old session returns, the selected chat changes, the list is incomplete or another operation is changing the link
- **THEN** the worker rejects the transfer and preserves the existing link

#### Scenario: A workspace was bound without a saved recipient
- **WHEN** the user opens an existing bound change
- **THEN** Pilot allows explicit confirmation of the active chat without resending a procedure
- **AND** opening a tab by itself never creates the link

### Requirement: Native Orca chat-pane agent support
The panel SHALL use native chats in the focused local workspace and address each by its Orca session ID. It SHALL use the selected agent's preflight and invocation syntax. If no agent is running, it SHALL offer installed agents for starting a chat. It SHALL never deliver a chat message to a fallback terminal. A single chat SHALL expose a visible status marker with text and a non-interactive title when available.

#### Scenario: Running a start procedure with a native chat-pane agent
- **WHEN** the focused workspace is not locked yet, has one native chat and the user selects `Explore decisions`
- **THEN** the composer targets that chat, shows the provider and status separately from the tab title and sends only on explicit submission

#### Scenario: First message
- **WHEN** a user submits a draft with a new chat selected
- **THEN** the panel requests a native chat and sends the message only after Orca returns a confirmed native session handle
- **AND** subsequent messages target the created chat while it remains open

#### Scenario: Multiple conversations
- **WHEN** two chats share a provider and a title before Pilot is linked
- **THEN** the selector above the header distinguishes their sessions and remembers the user's choice per workspace across reordering and renaming
- **AND** if no saved session is available the user chooses the destination explicitly

#### Scenario: Switching conversations in the same workspace
- **WHEN** the control panel detects a different active chat before Pilot is linked
- **THEN** it replaces the previous prompt, actions and recipient details with loading placeholders while keeping the stage and materials available
- **AND** delivery remains disabled until Pilot confirms the selected session and its commands
- **AND** a later selection supersedes pending results, including failures
- **AND** an ordinary status refresh for the same chat leaves its controls in place

#### Scenario: An unstarted native chat tab is already open
- **WHEN** the focused workspace has an active native chat tab whose session is not yet listed by `orca agent list`, and Orca confirms it as an empty native chat with no prior entries
- **THEN** the control panel recognizes that open chat as ready, previews commands for its agent and delivers directly to its session ID without launching a second chat tab
- **AND** if Orca reports an unlisted chat as already working, blocked or waiting, Pilot shows that status and blocks dispatch instead of showing an unknown-chat error
- **AND** an unlisted transcript with prior entries and no live state stays unconfirmed and never falls back to another chat

#### Scenario: The tab layout and chat list settle at different times
- **WHEN** Pilot cannot confirm the recipient during a chat or workspace switch
- **THEN** the panel keeps the loading placeholders while it retries on the next two visible focus checks
- **AND** a successful check resumes loading the selected chat without showing a temporary warning
- **AND** if the recipient remains uncertain, Pilot shows the reason, keeps delivery disabled and quietly rechecks while visible so a slow session startup recovers without manual refresh
- **AND** switching to an unfocused or non-local workspace resolves immediately without waiting for focus retries

#### Scenario: Selected conversation closes
- **WHEN** the chosen chat disappears while a draft is open before Pilot is linked
- **THEN** the draft remains available and another destination requires explicit selection even if only one remains

#### Scenario: A chat becomes busy during delivery
- **WHEN** the chat was ready at the final status check and Orca queues the message
- **THEN** the panel reports queuing only for a matching receipt

#### Scenario: Reading the selected conversation
- **WHEN** one native chat has a long title and its state changes from waiting to busy
- **THEN** both the visual marker and readable status reflect that state independently of the title
- **AND** the agent card shows the chat title directly below the provider and status without a separate “Active chat” heading or disclosure control
- **AND** selecting text in the title leaves the recipient unchanged

### Requirement: Selected agent readiness
The panel and worker SHALL allow sends to a manually selected native chat in `waiting` or `done`, and to a followed chat or a terminal only in `done`. The worker SHALL recheck the selected recipient before delivery.

#### Scenario: Working or awaiting approval
- **WHEN** the selected agent is `working` or `blocked`
- **THEN** the control panel shows one status next to the agent name in the card below the stage and hides the primary action
- **AND** an active turn shows an inline spinner while an approval request expands that same card with instructions
- **AND** Full view keeps the stage buttons visible and disabled
- **AND** both views prevent dispatch including reconciliation, Free chat and keyboard submission, and preserve drafts
- **AND** a stale submission causes no send, launch or lock change

#### Scenario: A blocking question and an optional follow-up
- **WHEN** the followed chat waits for an answer
- **THEN** the agent card shows the question when available and directs the user to answer in Orca
- **AND** a question at the end of a finished reply keeps the ready status and the eligible next action
- **AND** each new status replaces the previous prompt without moving the agent name or chat title

#### Scenario: Tracking an accepted action
- **WHEN** the panel submits a procedure and Orca accepts it
- **THEN** controls stay disabled through the first fresh agent listing and while the recipient remains busy
- **AND** the submitted procedure stays highlighted while present on the current stage

#### Scenario: Ready for the next message
- **WHEN** a manually selected native chat enters `waiting` or `done`, or the followed chat or selected terminal enters `done`
- **THEN** the panel restores eligible actions, clears the running highlight and never submits a draft automatically
- **AND** another busy chat does not block the selected recipient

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

### Requirement: First-press sending
With a ready native chat or a terminal in `done` selected and no draft open, Full view SHALL send a stage action or a reconciliation on the first press and SHALL name the action and its outcome in the action card. By default it SHALL open the composer for the first guided message of a workspace, the start of implementation, parallel dispatch and finishing. The `confirmBeforeSend` setting SHALL control review of ordinary actions. Repeating a pending plan request SHALL always require confirmation.

#### Scenario: Continuing implementation
- **WHEN** a locked workspace on Implement has a ready chat and the user presses `Continue implementation`
- **THEN** the panel sends the instruction without opening the composer
- **AND** the action card names the action next to the confirmed outcome

#### Scenario: An action that is hard to take back
- **WHEN** the user presses `Start implementation`, `Dispatch parallel workers` or `Finish & archive` with the default setting
- **THEN** the composer opens with the instruction preview and nothing is sent until the user submits

#### Scenario: The first guided message
- **WHEN** the workspace is not locked, including a matched change that is not bound yet, and the user presses a stage action
- **THEN** the composer opens and says that sending locks the workspace
- **AND** once the change is bound, the same action is sent on the first press

#### Scenario: Adding instructions
- **WHEN** an action would be sent on the first press and the user presses `Add instructions…`
- **THEN** the composer opens for the main action of the stage and the note travels with it on submission

#### Scenario: A draft is already open
- **WHEN** a draft is open and the user presses another action
- **THEN** the composer takes that action and nothing is sent

#### Scenario: Nothing can receive the action
- **WHEN** no agent is open, the selected native chat is busy, the selected terminal lacks a confirmed `done` state, no destination is chosen or the action is blocked
- **THEN** the press sends nothing and the action card explains the restriction

#### Scenario: A first-press send fails
- **WHEN** a first-press send is refused or its confirmation is missing
- **THEN** the action card names the action with the refusal or a prompt to check the conversation
- **AND** the actions stay available and the panel does not send again by itself

#### Scenario: Review setting
- **WHEN** `confirmBeforeSend` is `always`
- **THEN** every eligible guided action opens the composer and `Add instructions…` is not offered
- **AND** with `never` every eligible guided action except repeating a pending plan request goes to a ready native chat or a terminal in `done` on the first press, including the one that locks the workspace
- **AND** a missing or unrecognised value means `irreversible`

#### Scenario: Skipping review does not bypass terminal readiness
- **WHEN** `confirmBeforeSend` is `never` and the selected terminal is `waiting`
- **THEN** both stage actions and Reconcile are disabled and neither can send a message on the first press

### Requirement: Model choice for a new chat
Before a chat exists, the panel SHALL offer the models Orca lists for the chosen agent and the reasoning efforts of the chosen model, with the agent's default preselected, and SHALL remember the choice. The worker SHALL launch a chat only with a model and an effort from its own listing for that agent and SHALL refuse anything else without starting a chat. A chat that is already open SHALL NOT be offered another model.

#### Scenario: Starting with a chosen model
- **WHEN** no agent is open and the user chooses a model and a reasoning effort and presses the start-chat submit button (`Start chat with <agent>` or `Start chat to set up OpenSpec`)
- **THEN** the worker launches the native chat with that model and effort and sends the message only after Orca returns the session handle

#### Scenario: Keeping the default
- **WHEN** the user leaves the model on its default
- **THEN** the launch names no model and no effort

#### Scenario: No models are listed
- **WHEN** Orca lists no models for the agent or the listing fails
- **THEN** the panel shows no model controls and the chat starts with the agent's default

#### Scenario: A model the worker did not list
- **WHEN** a send names a model or an effort outside the worker's listing, or an effort without a model
- **THEN** the worker refuses it and starts no chat

#### Scenario: A remembered model is gone
- **WHEN** the remembered model or effort is not in the current listing
- **THEN** the panel falls back to the default for it

#### Scenario: An agent is already open
- **WHEN** the workspace already has an open agent
- **THEN** the worker lists no models and the panel shows no model controls

### Requirement: Adaptive stage and action layout
The panel SHALL keep workspace identity, refresh and stage progress legible at supported sidebar widths. The control panel SHALL show the current stage name and position across five segments. Full view SHALL show the mode and all five stage labels. Both views SHALL distinguish the selected action and primary send control in light and dark themes.

#### Scenario: A long branch in a narrow header
- **WHEN** Full view is 320 px wide and the workspace and branch names are long
- **THEN** the branch has a visible Git marker and the mode and refresh controls stay at the right
- **AND** shortened labels retain access to their full text and the optional ticket control remains reachable

#### Scenario: Reading workspace and chat names in either view
- **WHEN** a workspace name or chat title is longer than the available width
- **THEN** it wraps to at most two lines with the full text available on hover and no expand or collapse control
- **AND** the control panel shows the full branch and current change when the user opens More actions or reviews an assignment

#### Scenario: Control panel before materials appear
- **WHEN** the current stage has no materials to show
- **THEN** the stage, agent card and primary action use the full available width

#### Scenario: Control panel with materials
- **WHEN** materials are available for the current change
- **THEN** the Materials heading is inside its card
- **AND** at 720 px and above the card sits beside the stage with their top edges and labels aligned
- **AND** below 720 px the card sits below the actions at full width

#### Scenario: Navigating materials in the control panel
- **WHEN** the user opens a section under Materials
- **THEN** the card keeps the back arrow and section title visible as its contents scroll
- **AND** the arrow or Escape returns to the previous page and restores the scroll position and focus to the opening control if it remains available

#### Scenario: Inspecting plan findings from a material
- **WHEN** the user follows a finding or blocking issue link from Specs or Tasks
- **THEN** the control panel opens Plan checks
- **AND** returning once restores the source section and returning again restores Materials

#### Scenario: Progress labels fit without splitting words
- **WHEN** Full view is shown at 320, 375 or 450 px
- **THEN** centered captions omit stage numbers, keep each word including Implement and Постановка intact and use at most two lines per label at 320 px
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

### Requirement: Explicit change binding
A change SHALL become bound only when the user binds it or Orca accepts a guided action for it.

#### Scenario: Choosing one of several unclaimed changes
- **WHEN** `1. Scope` offers the unclaimed changes `proj-8-billing` and `proj-9-search` and the user selects `proj-9-search` to bind
- **THEN** the panel asks the worker to bind `proj-9-search` and nothing else
- **AND** if the worker refuses, the panel shows its reason and keeps the `OpenSpec` switch

#### Scenario: Starting after a reset
- **WHEN** after a reset Orca accepts a guided start for `proj-42-webhooks`
- **THEN** the workspace is bound to `proj-42-webhooks` and locked, and it stays unsealed while the change is being created

### Requirement: Unconfirmed change match
Until a change is bound, a change matched by the branch, workspace or ticket name, or the only active change the feature branch touched, SHALL be shown as a match awaiting confirmation, and reading the workspace SHALL NOT store a binding.

#### Scenario: The only change the branch touched
- **WHEN** a branch named `feat/misc-cleanup` has commits under `openspec/changes/beta-task` and none under the other active change `alpha-task`
- **THEN** the panel shows `beta-task` as not bound yet, explains that it is the only change the branch touched, and offers `Bind` and `Not this change`

#### Scenario: The branch touched several changes
- **WHEN** no name matches and the branch has commits under both `alpha-task` and `beta-task`
- **THEN** no change is shown as a match and the panel stays on `1. Scope`

### Requirement: Inference stops after a reset
After a reset the system SHALL stop inference for that workspace: only an explicit bind or an accepted guided action binds a change, and only an archive of the bound change that did not exist when it was bound completes it.

#### Scenario: Binding after a reset
- **WHEN** after a reset the workspace name still matches `proj-42-webhooks` and the user binds `proj-43-billing` from `1. Scope`
- **THEN** the workspace is locked on `proj-43-billing`, not on the change its name matches

#### Scenario: Archiving a change bound after a reset
- **WHEN** after a reset the user binds `add-dark-mode` and later archives it as `archive/2026-12-18-add-dark-mode`
- **THEN** that new archive seals the workspace on `add-dark-mode` in the final stage

### Requirement: Bind and reset refusals
The worker SHALL refuse a bind or reset for a workspace that is not focused or while a message is being sent to it.

#### Scenario: A request for another workspace
- **WHEN** a bind or reset request names a workspace other than the focused one
- **THEN** the worker refuses it and the stored binding is unchanged

#### Scenario: A request during a send
- **WHEN** a reset or bind request arrives while a guided message to the same workspace is being sent
- **THEN** the worker refuses it, saying that a message is already being sent, and keeps the binding the send made

### Requirement: Terminal input readiness
The panel SHALL allow terminal input only for a selected terminal in `done`. The worker SHALL independently recheck that same terminal in the focused workspace before sending any text and refuse unless its current state is `done`. This rule covers stage actions, Reconcile, Free chat and review references. A refusal SHALL preserve existing drafts and workspace bindings.

#### Scenario: The agent needs a person
- **WHEN** the selected terminal reports `waiting` or `blocked`
- **THEN** the panel disables terminal submission and explains in the active locale that the agent needs the user's attention in the terminal
- **AND** the worker refuses a direct send request in the active locale without typing, pressing Enter or locking an unlocked workspace

#### Scenario: An agent is working or readiness cannot be confirmed
- **WHEN** the terminal is `working`, its state is missing or unrecognized, or the selected terminal disappears before submission
- **THEN** the worker sends nothing and does not redirect the message or change the workspace binding
- **AND** the panel explains the restriction when it learns of the unavailable destination

#### Scenario: The terminal asks a question while the user drafts
- **WHEN** a guided or Free chat draft targets a terminal last shown as `done` and the worker observes `waiting` on submission
- **THEN** the worker refuses the message without sending text or Enter and the panel retains the draft
- **AND** a later refresh showing `done` does not send the draft automatically

#### Scenario: The user submits to a ready terminal
- **WHEN** the user submits an eligible message and the selected terminal is still in `done` at the worker's check
- **THEN** Pilot sends the validated text once with Enter
- **AND** only a confirmed guided delivery can establish a new binding through this send

#### Scenario: A waiting native chat can still receive a message
- **WHEN** the manually selected native chat reports `waiting` at the last check and Orca then acknowledges the message as queued for that session
- **THEN** the panel reports the queued delivery without requiring the chat to enter `done`
