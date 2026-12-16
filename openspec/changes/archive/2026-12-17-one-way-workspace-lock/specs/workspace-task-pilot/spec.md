# Spec Delta

## ADDED Requirements

### Requirement: Pre-start OpenSpec workflow toggle and one-way session lock
The system SHALL provide a boolean `openspecByDefault` plugin setting (`"Make OpenSpec the default workflow"`, default `true`) and render a header `OpenSpec` switch ONLY while no OpenSpec procedure has been started and no change is bound or completed in the focused workspace; once a procedure runs or a change binds, the session SHALL lock irreversibly to OpenSpec and hide the switch.

#### Scenario: Toggling OpenSpec off before starting a task
- **WHEN** a fresh workspace has no started OpenSpec procedure and no bound change, and the user toggles the header `OpenSpec` switch off
- **THEN** the panel hides guided procedure controls and displays a quiet notice with an action to re-enable the OpenSpec workflow

#### Scenario: One-way lock engages on first procedure or bound change
- **WHEN** the user triggers `Explore decisions`, `Start step by step`, or `Draft full plan` (or a change binds to the workspace)
- **THEN** the system persists the workspace lock in plugin storage, hides the `OpenSpec` toggle switch permanently for that workspace, and prevents turning OpenSpec off

### Requirement: Sealed workspace completion guard
Once a workspace's bound OpenSpec change is archived or its specifications are delivered in the feature branch's Git history (`<base>..HEAD`), the system SHALL seal the workspace in the completed final stage and block starting or binding any second OpenSpec change in that workspace in both the panel and the worker.

#### Scenario: Follow-up commits or archive cleanup after archiving on a feature branch
- **WHEN** `proj-42-webhooks` was archived on branch `feat/proj-42` in an earlier branch commit, and later commits modify code or delete the `openspec/changes/archive/` directory
- **THEN** the workspace remains sealed on `proj-42-webhooks` in `5. Verify & MR` and never reverts to `1. Start`

#### Scenario: Attempting to start a second OpenSpec task in a completed workspace
- **WHEN** a workspace has already completed `proj-42-webhooks` and a `procedure.run` start request or a second change folder `proj-43-billing` appears
- **THEN** the panel displays a completed-workspace notice instructing the developer to create a new Orca workspace, and the worker refuses procedures for any new change

### Requirement: Native Orca chat-pane agent support
The system SHALL detect workspace agents reported by Orca with `terminalId: null` (native chat-pane sessions), evaluate environment preflight and command translation for their agent kind, and return sanitized copy-ready procedure commands in a `CodeView` block when direct PTY terminal injection is unavailable.

#### Scenario: Running a start procedure with a native chat-pane agent
- **WHEN** the focused workspace runs an Antigravity or Claude native chat-pane agent (`terminalId: null`) and the user triggers `Explore decisions`
- **THEN** the worker locks the workspace session to OpenSpec, validates preflight rules, and returns the translated command for display in a copy-ready `CodeView` block

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: Workspace mode switching
**Reason**: Allowing bidirectional switching between `OpenSpec Pilot` and `Free chat` at any point lets developers bypass planning gates mid-session after starting an OpenSpec task, and the `defaultMode` string enum dropdown was replaced by a default-on boolean workflow setting.
**Migration**: Use the `openspecByDefault` boolean plugin setting and the pre-start `OpenSpec` header switch (`Pre-start OpenSpec workflow toggle and one-way session lock`) before starting a task, or open a separate Orca workspace for untracked chat.
