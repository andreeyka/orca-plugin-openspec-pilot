# Spec Delta

## MODIFIED Requirements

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
- **THEN** the panel renders the `1. Start` state with `proj-42-webhooks` and ticket `PROJ-42` pre-recognized and offers to bind only the unclaimed `legacy-cleanup`

#### Scenario: Untouched change is offered, never assumed
- **WHEN** a feature workspace's branch touched no change folder and `add-dark-mode` is the only unclaimed active change
- **THEN** the panel stays on `1. Start` and offers `add-dark-mode` with a `Bind` button instead of showing it as the workspace task

#### Scenario: Binding a change the worker did not offer
- **WHEN** a bind request names a change that is claimed elsewhere, missing, or different from the change the workspace is already bound to
- **THEN** the worker refuses it and the stored binding is unchanged

#### Scenario: Archived change remains visible on its feature branch
- **WHEN** `proj-42-webhooks` has been archived on the current feature branch (`<base>..HEAD`) before the branch is merged, regardless of whether `HEAD` itself touched `openspec/changes`
- **THEN** the panel continues displaying `proj-42-webhooks` as completed in the final verification and merge-request stage instead of showing `1. Start`

### Requirement: Workspace binding reset
The system SHALL let the user reset a locked, matched or sealed workspace, asking for confirmation whenever the workspace is locked. A reset SHALL clear the stored lock, binding and completion without changing any file and return the panel to `1. Start` with the `OpenSpec` switch.

#### Scenario: Resetting a wrongly sealed workspace
- **WHEN** a workspace is sealed on `proj-42-webhooks` because the branch history contains its archive, and the user presses the reset control and confirms
- **THEN** the panel returns to `1. Start`, and neither the branch history nor the branch name seals or matches the workspace again

#### Scenario: Declining the confirmation
- **WHEN** the user opens the reset confirmation in a locked workspace and chooses `Keep`
- **THEN** the binding, the lock and the panel state are unchanged

#### Scenario: Rejecting a match before the lock
- **WHEN** an unlocked workspace shows a matched change and the user chooses `Not this change`
- **THEN** the workspace is reset without a further question, the match is not shown again and unclaimed changes are offered for binding on `1. Start`

#### Scenario: New change reuses the name of an archived one
- **WHEN** after a reset the user starts `proj-42-webhooks` again while `archive/2026-12-01-proj-42-webhooks` already exists
- **THEN** the earlier archive does not complete the new change, and a later archive of it seals the workspace

## ADDED Requirements

### Requirement: Explicit change binding
A change SHALL become bound only when the user binds it or Orca accepts a guided action for it.

#### Scenario: Choosing one of several unclaimed changes
- **WHEN** `1. Start` offers the unclaimed changes `proj-8-billing` and `proj-9-search` and the user selects `proj-9-search` to bind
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
- **THEN** no change is shown as a match and the panel stays on `1. Start`

### Requirement: Inference stops after a reset
After a reset the system SHALL stop inference for that workspace: only an explicit bind or an accepted guided action binds a change, and only an archive of the bound change that did not exist when it was bound completes it.

#### Scenario: Binding after a reset
- **WHEN** after a reset the workspace name still matches `proj-42-webhooks` and the user binds `proj-43-billing` from `1. Start`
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
