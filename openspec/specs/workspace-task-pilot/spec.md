# workspace-task-pilot Specification

## Purpose

Resolves the focused Orca workspace to a single OpenSpec change lifecycle, manages OpenSpec Pilot versus Free chat mode with environment preflight checks, and dispatches stage-appropriate OpenSpec procedures translated to the active agent's skill syntax.

## Requirements

### Requirement: Single-workspace task resolution
The system SHALL resolve the focused local Orca workspace to at most one OpenSpec change across its entire lifetime using plugin-private workspace binding storage, full feature-branch Git history (`<base>..HEAD` over `openspec/changes` and `openspec/specs`), branch/workspace name matching, and active changes not already claimed by sibling local Orca workspaces, removing any mid-flight multi-change switcher once bound.

#### Scenario: Active change matches the workspace branch
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and `openspec/changes/proj-42-webhooks` exists alongside other active folders
- **THEN** the panel binds permanently to `proj-42-webhooks` without rendering a multi-change Kanban list or change-switching dropdown

#### Scenario: Fresh feature workspace has no matching change yet
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and no active or branch-archived change matches, while `proj-39-auth` matches another open local Orca workspace and `legacy-cleanup` is unclaimed
- **THEN** the panel renders the `1. Start` state with `proj-42-webhooks` and ticket `PROJ-42` pre-recognized and offers a pre-lock picker listing only unclaimed `legacy-cleanup`

#### Scenario: Archived change remains visible on its feature branch
- **WHEN** `proj-42-webhooks` has been archived on the current feature branch (`<base>..HEAD`) before the branch is merged, regardless of whether `HEAD` itself touched `openspec/changes`
- **THEN** the panel continues displaying `proj-42-webhooks` as completed in the final verification and merge-request stage instead of showing `1. Start`

### Requirement: Strict Superpowers conflict blocking in Pilot mode
Whenever the OpenSpec workflow is active, the system SHALL inspect the selected agent's effective plugin and skill configuration in read-only mode and block all guided procedure and task dispatches without bypass when a conflicting `Superpowers` interceptor is active, offering to turn `OpenSpec` off only if the workspace session is not yet locked.

#### Scenario: Global Superpowers is active for the selected agent
- **WHEN** the OpenSpec workflow is active for a Claude or Antigravity agent whose effective configuration enables `Superpowers`
- **THEN** the panel displays a warning callout with disable instructions (offering a `Turn off OpenSpec` button only before the session is locked), and the worker refuses procedure and task dispatch requests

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
The system SHALL derive the current workflow stage (`start`, `build-plan`, `review-plan`, `apply`, or `verify-finish`) from the OpenSpec artifact graph, strict validation state, task completion counts, archive status, and pull/merge request state, exposing stage-appropriate procedure buttons with labels and human-readable tooltips in the active UI locale.

#### Scenario: Partial planning artifacts expose next-artifact continuation
- **WHEN** `proposal.md` is complete while `specs` or `design` is the next ready artifact in the change's schema
- **THEN** the panel marks `build-plan` active and offers creating the next ready artifact alongside `Explore` and fast-forward options

#### Scenario: Validation error holds the pre-code gate
- **WHEN** all required planning artifacts exist with zero completed tasks, and `openspec validate --strict` reports an `ERROR` issue
- **THEN** the panel marks `review-plan` active, disables `Apply` with the localized validation reason, and promotes plan reconciliation (`update`) as the primary action

#### Scenario: Workspace and action hierarchy
- **WHEN** the panel shows an active OpenSpec workspace in English (`en`)
- **THEN** it shows the workspace name above a smaller branch label when available, followed by five progress segments labeled `Start`, `Build plan`, `Review plan`, `Implement` and `Verify & MR`
- **AND** completed stages are marked, the current stage is emphasized and its action buttons occupy a separate card with human-readable tooltips

#### Scenario: Five-stage progression in Russian locale
- **WHEN** the panel shows an active OpenSpec workspace with `env.locale` set to `ru-RU`
- **THEN** the five progress segments render compact Russian stage labels (`Старт`, `План`, `Ревью`, `Реализация`, `Проверка и MR`) and the actions card displays Russian heading, button labels, and explanatory tooltips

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
- **WHEN** `env.locale` is `ru-RU` and the user prepares a guided procedure with a Russian note
- **THEN** the translated command remains in English for the selected provider while the refusal and preview UI chrome render in Russian

### Requirement: Pre-start OpenSpec workflow toggle and one-way session lock
The plugin SHALL default `openspecByDefault` to true and allow switching between OpenSpec and Free chat until a change binds, the workspace completes or Orca accepts a guided message submitted through the panel. Once locked, the workspace SHALL show a mode indicator in place of the switch.

#### Scenario: Toggling OpenSpec off before starting a task
- **WHEN** a fresh workspace has no started OpenSpec procedure and no bound change, and the user toggles the header `OpenSpec` switch off
- **THEN** the panel hides guided procedure controls and displays a Free chat composer that sends plain text and allows re-enabling OpenSpec in the same conversation

#### Scenario: One-way lock engages on first procedure or bound change
- **WHEN** Orca accepts a guided action such as `Explore decisions`, `Start step by step` or `Draft full plan`, or a change binds to the workspace
- **THEN** the system persists the workspace lock in plugin storage, hides the `OpenSpec` toggle switch permanently for that workspace, and prevents turning OpenSpec off

#### Scenario: No confirmed delivery
- **WHEN** an unbound workspace has a draft and the user cancels or Orca fails to confirm a guided submission
- **THEN** the switch stays available, cancellation discards the draft and a failed submission leaves the draft available for review

### Requirement: Sealed workspace completion guard
Once a workspace's bound OpenSpec change is archived or its specifications are delivered in the feature branch's Git history (`<base>..HEAD`), the system SHALL seal the workspace in the completed final stage and block starting or binding any second OpenSpec change in that workspace in both the panel and the worker.

#### Scenario: Follow-up commits or archive cleanup after archiving on a feature branch
- **WHEN** `proj-42-webhooks` was archived on branch `feat/proj-42` in an earlier branch commit, and later commits modify code or delete the `openspec/changes/archive/` directory
- **THEN** the workspace remains sealed on `proj-42-webhooks` in `5. Verify & MR` and never reverts to `1. Start`

#### Scenario: Attempting to start a second OpenSpec task in a completed workspace
- **WHEN** a workspace has already completed `proj-42-webhooks` and a guided start request or a second change folder `proj-43-billing` appears
- **THEN** the panel displays a completed-workspace notice instructing the developer to create a new Orca workspace, and the worker refuses procedures for any new change

#### Scenario: Uncommitted edits to a main specification
- **WHEN** an otherwise fresh workspace contains a local edit to a main specification without a delivery commit
- **THEN** the workspace remains unsealed

### Requirement: Native Orca chat-pane agent support
The panel SHALL use native chats in the focused local workspace and address each by its Orca session ID. It SHALL use the selected agent's preflight and invocation syntax. If no agent is running, it SHALL offer installed agents for starting a chat. It SHALL never deliver a chat message to a fallback terminal.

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

### Requirement: Guided message review
The system SHALL let users prepare a stage action before a chat exists, add an optional note, review the combined message and cancel or submit. It SHALL recheck the workspace, destination, stage, agent and instruction before sending. The panel SHALL avoid repeated dispatch while a send is pending and automatic retries when delivery is uncertain.

#### Scenario: Preparing the first plan
- **WHEN** a user selects `Draft full plan` and adds a note
- **THEN** the panel shows a preview of the instruction followed by the note and starts no agent until the user submits

#### Scenario: Changed instruction
- **WHEN** the worker detects that the selected stage action is no longer available or that its instruction differs from the reviewed command
- **THEN** it refuses delivery and requests review of the current action

#### Scenario: Uncertain delivery
- **WHEN** an attempted native send times out or returns a receipt for another chat
- **THEN** the user sees a warning to check the conversation and the panel does not automatically resend
