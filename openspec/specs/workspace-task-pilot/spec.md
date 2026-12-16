# workspace-task-pilot Specification

## Purpose

Resolves the focused Orca workspace to a single OpenSpec change lifecycle, manages OpenSpec Pilot versus Free chat mode with environment preflight checks, and dispatches stage-appropriate OpenSpec procedures translated to the active agent's skill syntax.

## Requirements

### Requirement: Single-workspace task resolution
The system SHALL resolve the focused local Orca workspace to one target state in priority order: an explicitly selected active change for that workspace, an active change matching the workspace name or branch, the sole active change on a non-default feature branch, a change archived on the current branch, or a Step 0 start state.

#### Scenario: Active change matches the workspace branch
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and `openspec/changes/proj-42-webhooks` exists alongside other active folders
- **THEN** the panel binds directly to `proj-42-webhooks` without rendering a multi-change Kanban list

#### Scenario: Fresh feature workspace has no matching change yet
- **WHEN** the focused workspace is on branch `feat/proj-42-webhooks` and no active or branch-archived change matches
- **THEN** the panel renders the Step 0 start state with `proj-42-webhooks` and ticket `PROJ-42` pre-recognized and offers a compact picker for any inherited changes

#### Scenario: Archived change remains visible on its feature branch
- **WHEN** `proj-42-webhooks` has been moved to `openspec/changes/archive/` on the current feature branch before the branch is merged
- **THEN** the panel continues displaying `proj-42-webhooks` in the final verification and merge-request stage instead of showing an empty state

### Requirement: Workspace mode switching
The system SHALL provide a workspace mode control switching between `OpenSpec Pilot` and `Free chat`, initialized from the plugin's `defaultMode` setting and persisted per workspace without modifying repository files.

#### Scenario: Switching a workspace to Free chat
- **WHEN** the user switches the focused workspace mode to `Free chat`
- **THEN** the panel hides guided procedure controls, shows a quiet free-chat state, and performs no workflow enforcement in that workspace

### Requirement: Strict Superpowers conflict blocking in Pilot mode
In `OpenSpec Pilot` mode, the system SHALL inspect the active agent's effective plugin and skill configuration in read-only mode and block all guided procedure and task dispatches without bypass whenever a conflicting `Superpowers` planning interceptor is active.

#### Scenario: Global Superpowers is active for the selected agent
- **WHEN** `OpenSpec Pilot` mode is active for a Claude or Antigravity agent whose effective configuration enables `Superpowers`
- **THEN** the panel displays a warning callout with disable instructions and a `Free chat` switch button, and the worker refuses procedure dispatch requests

#### Scenario: Project-level Claude setting disables global Superpowers
- **WHEN** `~/.claude/settings.json` enables `Superpowers` globally, but `<workspace>/.claude/settings.local.json` sets that plugin entry to `false`
- **THEN** the preflight check clears the conflict and allows guided procedures in that workspace

### Requirement: OpenSpec profile readiness and graceful fallback
In `OpenSpec Pilot` mode, the system SHALL check for the `openspec` CLI, installed OpenSpec workflow skills, and optional `orca-openspec` coordinator skill, falling back gracefully to core procedures when extended skills (`continue`, `verify`) are absent.

#### Scenario: Core-only OpenSpec skill profile is installed
- **WHEN** `openspec-propose` and `openspec-apply-change` are installed but `openspec-continue-change` and `openspec-verify-change` are absent
- **THEN** the panel displays a non-blocking profile upgrade hint and substitutes `propose` and the built-in finish check so the workflow remains operable

### Requirement: Five-stage workflow progression
The system SHALL derive the current workflow stage (`start`, `build-plan`, `review-plan`, `apply`, or `verify-finish`) from the OpenSpec artifact graph, strict validation state, task completion counts, archive status, and pull/merge request state, exposing stage-appropriate procedure buttons.

#### Scenario: Partial planning artifacts expose next-artifact continuation
- **WHEN** `proposal.md` is complete while `specs` or `design` is the next ready artifact in the change's schema
- **THEN** the panel marks `build-plan` active and offers creating the next ready artifact alongside `Explore` and fast-forward options

#### Scenario: Validation error holds the pre-code gate
- **WHEN** all required planning artifacts exist with zero completed tasks, and `openspec validate --strict` reports an `ERROR` issue
- **THEN** the panel marks `review-plan` active, disables `Apply` with the validation reason, and promotes plan reconciliation (`update`) as the primary action

### Requirement: Cross-agent procedure command translation
Before sending any procedure or task command to a selected agent terminal, the system SHALL translate canonical `/opsx:<command>` references into the invocation syntax required by that terminal's agent kind and reject any resulting string containing control characters.

#### Scenario: Translating a procedure across Claude and Codex terminals
- **WHEN** the `continue` procedure is triggered for change `proj-42`
- **THEN** the worker sends `/openspec-continue-change proj-42` to a Claude terminal, `$openspec-continue-change proj-42` to a Codex terminal, and a natural-language skill prompt to agents without slash skill syntax
