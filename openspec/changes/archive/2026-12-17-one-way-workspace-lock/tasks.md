# Tasks

## 1. Manifest Setting and Protocol Contract

Covers: workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Sealed workspace completion guard, workspace-task-pilot/Native Orca chat-pane agent support, spec-task-inspector/Structured specification and design card display, spec-task-inspector/Inputless chat targeting from artifact cards
Files: orca-plugin.json, src/protocol.ts, src/changes.ts, src/changes.test.ts, src/preflight.ts, src/preflight.test.ts
Depends on: none

- [x] 1.1 Replace `defaultMode` with boolean `openspecByDefault` (`"Make OpenSpec the default workflow"`, default `true`) and bump `version` to `1.1.0` in `orca-plugin.json`, update `SUPERPOWERS_BLOCK_REASON` in `src/changes.ts` and `src/changes.test.ts`, and verify `orca plugin validate .` passes
- [x] 1.2 Update `src/protocol.ts` to replace `defaultMode` with `openspecByDefault: boolean`, add `sessionLocked: boolean`, `workspaceSealed: boolean`, and `sealedNotice: string | null` to `WorkspaceSnapshot`, accept `terminalId: string | null` and `agent?: string | null` with optional `preparedText?: string | null` on `procedure.run` / `task.run` / `chat.target`, and remove `change.files` and `change.read`, verifying protocol imports compile cleanly

## 2. Full-Branch Resolution and Worker Single-Change Lock

Covers: workspace-task-pilot/Single-workspace task resolution, workspace-task-pilot/Sealed workspace completion guard, workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Strict Superpowers conflict blocking in Pilot mode, workspace-task-pilot/Native Orca chat-pane agent support, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/workspace-task.ts, src/workspace-task.test.ts, src/handlers.ts, src/worker.test.ts
Depends on: 1

- [x] 2.1 Extend `resolveWorkspaceTask` in `src/workspace-task.ts` to enforce persisted workspace lock/completion bindings (`boundChange`, `completedChange`), exclude changes claimed by sibling local Orca workspaces, retain history-archived changes (`<base>..HEAD` over `openspec/changes/archive/` even if deleted on disk) and branch-delivered `openspec/specs/` completions, and verify all unit tests in `src/workspace-task.test.ts` pass
- [x] 2.2 Implement `<baseRef>..HEAD` Git OpenSpec history detection, `orca.storage` one-way session locking and workspace sealing, hard refusal of second changes in `procedure.run` / `task.run`, `terminalId: null` native chat-pane `preparedText` support in `procedure.run` / `task.run` / `chat.target`, and removal of `change.files` / `change.read` in `src/handlers.ts`, and verify unit tests in `src/worker.test.ts` pass

## 3. Panel One-Way Switch, Sealed Cockpit, Native Chat Snippets, and Files Tab Removal

Covers: workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Sealed workspace completion guard, workspace-task-pilot/Strict Superpowers conflict blocking in Pilot mode, workspace-task-pilot/Native Orca chat-pane agent support, spec-task-inspector/Structured specification and design card display, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts
Depends on: 1

- [x] 3.1 Update `src/panel.tsx` to replace the mode dropdown with a pre-start-only `<Switch label="OpenSpec">` and compact refresh `IconButton`, lock and hide the switch and multi-change selector once `sessionLocked` is true, render the sealed-workspace completion callout when `workspaceSealed` is true, support `terminalId: null` native chat-pane agents with a dismissible `CodeView` snippet card, offer `Turn off OpenSpec` on Superpowers conflict only before lock, and remove `FilesTab` so only `Specs`, `Tasks`, and optional `Agent runs` tabs remain
- [x] 3.2 Update `src/panel.test.tsx` and `src/panel.check.ts` to cover pre-start `OpenSpec` toggling, one-way session lock, sealed completed workspaces, native chat-pane `CodeView` output, zero `Input`/`Textarea` controls, and absence of the `Files` tab, and verify `orca plugin test .` and `orca plugin check .` pass

## 4. Coordinator Documentation Review and Integrated Verification

Covers: workspace-task-pilot/Single-workspace task resolution, workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Sealed workspace completion guard, spec-task-inspector/Structured specification and design card display
Files: README.md, AGENTS.md, scripts/screenshots.sh
Depends on: 2, 3

- [x] 4.1 Update `README.md` (and check `AGENTS.md`) against the integrated diff to document `openspecByDefault`, the pre-start `OpenSpec` toggle, one-way session lock, sealed workspace completion guard, native Orca chat-pane support, and the `Specs` / `Tasks` inspector without `Files` or `Free chat` dropdowns, and verify `orca plugin types .`, `npx tsc -p .`, `orca plugin validate .`, `orca plugin test .`, `orca plugin check .`, and `scripts/check-no-private-refs.sh` all exit 0

## Workflow follow-up

- Run `openspec-verify-change` and `workflow.py ready one-way-workspace-lock`, then archive `one-way-workspace-lock` into `openspec/specs/` before merging `feat/one-way-workspace-lock` and tagging `v1.1.0`.
