# Tasks

## 1. Destinations and delivery
Covers: workspace-task-pilot/Native Orca chat-pane agent support, workspace-task-pilot/Guided message review
Files: src/protocol.ts, src/orca-chat.ts, src/handlers.ts, src/message.ts, src/json.ts, src/openspec-cli.ts, src/worker.test.ts, orca-plugin.json, README.md
Depends on: none

- [x] 1.1 Resolve local session IDs and installed agents. Test same-name chats, workspace changes and disconnected sessions.
- [x] 1.2 Launch without user text, deliver only to the confirmed native ID and check the acceptance receipt. Test terminal fallback, missing receipts and duplicate submission.
- [x] 1.3 Document the CLI, grants and limitations in README.md and verify the manifest with Orca plugin validation and inspection.

## 2. Provider checks and workspace lock
Covers: workspace-task-pilot/Strict Superpowers conflict blocking in Pilot mode, workspace-task-pilot/Cross-agent procedure command translation, workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Sealed workspace completion guard
Files: src/agent-profile.ts, src/apply.ts, src/apply.test.ts, src/changes.ts, src/disk-io.ts, src/disk-io.test.ts, src/preflight.ts, src/preflight.test.ts, src/handlers.ts, src/workspace-task.ts, src/workspace-task.test.ts, src/worker.test.ts, README.md
Depends on: 1

- [x] 2.1 Check provider profiles, local conflicts and shared skill discovery. Verify provider syntax, control-character rejection and Free chat availability with unit tests and document the supported checks.
- [x] 2.2 Keep the switch available until accepted guided delivery or binding. Verify rejection, storage failure, committed specification delivery and uncommitted edits in worker tests.

## 3. Workspace panel and inspector
Covers: workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Guided message review, workspace-task-pilot/Native Orca chat-pane agent support, spec-task-inspector/Inputless chat targeting from artifact cards, spec-task-inspector/Reviewable inspector actions
Files: src/panel.tsx, src/panel.check.ts, src/panel.test.tsx, src/handlers.ts, src/message.ts, src/worker.test.ts, README.md
Depends on: 1, 2

- [x] 3.1 Render the two-line header, five progress segments, distinct actions, expandable tab title and workspace selector. Test renaming, switching and a closed destination.
- [x] 3.2 Share review and cancellation across actions, reconciliation and tasks. Test a provider change during drafting, an unavailable action and a completed task. Verify that preparing a reference preserves the note.
- [x] 3.3 Document the interaction in README.md and verify the startup, conflict, active, multi-chat and completed panel scenarios with Orca plugin check.

## 4. Integrated verification
Covers: workspace-task-pilot/Guided message review, spec-task-inspector/Reviewable inspector actions
Files: AGENTS.md, README.md, orca-plugin.json, src/**, openspec/changes/design-button-section/**
Depends on: 1, 2, 3

- [x] 4.1 Run strict change validation, TypeScript, Orca plugin types, validate, test, check and the private reference scan. Check the integrated diff for inconsistent dispatch or lock behavior.
- [x] 4.2 Review README.md, manifest, sample scenarios and both specification deltas against the integrated diff. Check local links, capability names and CLI examples and record verification limits.

## Workflow follow-up

- After acceptance, archive the reviewed change and verify the synchronized specifications and archive before opening a merge request.

## Verification scope

The local checks cover TypeScript, the manifest, worker and panel tests, panel scenarios for all five stages, strict OpenSpec validation and the repository privacy scan. The documentation review covers `README.md`, `AGENTS.md`, the manifest, the panel request contract, local links, board configuration samples, screenshot scenario names and the installed CLI's help. The repository has no separate documentation build.

The session lookup was checked with the local Orca CLI. Launch and delivery were exercised with simulated host responses to avoid posting to live conversations. The installed plugin was left unchanged. The check uses the panel scenario runner and does not regenerate screenshots.
