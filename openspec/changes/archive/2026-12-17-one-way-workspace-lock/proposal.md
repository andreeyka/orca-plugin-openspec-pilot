# Proposal

## Why

A workspace pilot loses its single-task isolation guarantee if developers can disable the OpenSpec workflow mid-flight after planning starts, switch between multiple changes in the same workspace, or fall back to `1. Start` and launch a second OpenSpec task after archiving or adding follow-up commits on a feature branch. At the same time, the legacy `defaultMode` (`pilot` / `free`) dropdown, the legacy `Files` markdown-preview tab, and terminal-only agent discovery clutter the UI and miss agents running in Orca's native chat pane.

## What Changes

- **BREAKING**: Replace the `defaultMode` (`pilot` / `free`) setting and mode-selector dropdown with a boolean `openspecByDefault` setting (`"Make OpenSpec the default workflow"`, default `true`) and a compact header `OpenSpec` switch that is available **only** before an OpenSpec session starts in the workspace.
- Introduce a **one-way workspace session lock**: as soon as any OpenSpec procedure is triggered or a change is bound/created on the workspace branch, the `OpenSpec` switch disappears and the workspace locks irreversibly to that single OpenSpec lifecycle.
- Seal completed workspaces against reuse: inspect full feature-branch Git history (`<base>..HEAD` across `openspec/changes` and `openspec/specs`, not only `HEAD`) alongside plugin-private per-workspace lock storage (`storage:own`) so a workspace whose change was archived (even after follow-up commits or archive-folder cleanup) stays sealed in `5. Verify & MR` and blocks starting or binding a second OpenSpec change in both the UI and worker.
- **BREAKING**: Remove the legacy `Files` markdown-viewer tab, the free-mode file viewer, and the `change.files` / `change.read` panel-worker requests, keeping only clean `Specs` and `Tasks` inspector tabs (plus `Agent runs` when run logging is configured) with direct `Open in editor` actions.
- Support Orca native chat-pane agents (`terminalId: null` in `agents.list`) for preflight checks, agent-specific command translation, and copy-ready `CodeView` command/pointer preparation when no PTY terminal is attached.

## Capabilities

### New Capabilities

<!-- None: all changes refine existing capabilities. -->

### Modified Capabilities

- `workspace-task-pilot`: Replace free-switching workspace modes and `HEAD`-only archive lookup with the `openspecByDefault` boolean setting, pre-start `OpenSpec` toggle, irreversible one-way session lock, full-branch (`<base>..HEAD`) completion sealing that forbids starting a second change in the same workspace, and native Orca chat-pane agent support.
- `spec-task-inspector`: Remove the legacy `Files` markdown-dropdown tab so the inspector presents only `Specs` and `Tasks` (plus optional `Agent runs`), and prepare copy-ready chat pointers in `CodeView` when the selected workspace agent runs in Orca's native chat pane (`terminalId: null`).

## Impact

- **Manifest & Settings**: `orca-plugin.json` (`contributes.settings`: replace `defaultMode` string enum with `openspecByDefault` boolean, bump target release to `1.1.0`).
- **Protocol & Worker**: `src/protocol.ts`, `src/workspace-task.ts`, `src/handlers.ts`, `src/changes.ts` (remove `change.files` and `change.read`, add full-branch `<base>..HEAD` OpenSpec history detection, add durable `orca.storage` per-workspace lock/seal state, enforce single-change lock in `procedure.run` / `task.run`, support `terminalId: null` native chat agents).
- **Panel UI & Tests**: `src/panel.tsx`, `src/panel.test.tsx`, `src/panel.check.ts`, `src/workspace-task.test.ts`, `src/worker.test.ts`, `README.md`.
