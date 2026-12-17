# Tasks

## 1. Terminal readiness and worker enforcement
Covers: workspace-task-pilot/Terminal input readiness, spec-task-inspector/Inputless chat targeting from review findings
Files: src/message.ts, src/message.test.ts, src/orca-chat.ts, src/handlers.ts, src/worker.test.ts, src/i18n/en.json, src/i18n/ru.json
Depends on: none

- [x] 1.1 Define one typed terminal readiness rule in the shared message module. Add English and Russian guidance for prompts requiring a person. Verify with unit tests that only `done` passes and every other state, including an absent state, has a localized reason.
- [x] 1.2 Apply the shared rule to the selected recipient at the existing destination recheck. Use `done` in successful terminal fixtures. Test guided sends, Free chat and review references against all four states. Assert zero input, focus or binding changes on refusal, and verify the Enter flag for each successful path.
- [x] 1.3 Simulate a terminal changing from `done` to `waiting` after the panel's lookup. Verify the worker refuses both a message and a reference, preserves the original binding and never redirects either request to another available terminal.

## 2. Panel controls and guidance
Covers: workspace-task-pilot/Selected agent readiness, workspace-task-pilot/Terminal input readiness, workspace-task-pilot/First-press sending, spec-task-inspector/Inputless chat targeting from review findings
Files: src/panel.tsx, src/panel.test.tsx, src/i18n/en.json, src/i18n/ru.json, README.md
Depends on: 1

- [x] 2.1 Use the shared rule for controls and running highlights in the panel, and make successful terminal fixtures use `done`. Test disabled stage, Reconcile, Free chat and To chat controls with localized reasons for each unavailable state, including when review is set to `never`. Verify the editor action stays available.
- [x] 2.2 Exercise a draft across `done`, `waiting` and back to `done` in panel tests. Verify the draft survives refusal and refresh, no request is replayed, and a fresh explicit submission sends once. Check that a native chat becoming busy after the final check still reports queued delivery and a native review reference remains copyable.
- [x] 2.3 Update the sending and review guidance in README.md. Check the documented behavior against the controls for a pending question, a working terminal and a ready terminal, including the difference between submitting a message and inserting a reference.

## 3. Integrated verification
Covers: workspace-task-pilot/Selected agent readiness, workspace-task-pilot/Terminal input readiness, workspace-task-pilot/First-press sending, spec-task-inspector/Inputless chat targeting from review findings
Files: AGENTS.md, README.md, orca-plugin.json, src/**, openspec/changes/inspect-orca-upstream-changes/**
Depends on: 1, 2

- [x] 3.1 Verify the integrated change with the repository's Orca plugin types, validate, test and check commands, TypeScript, the private reference scan and strict OpenSpec validation. Confirm all terminal writes use the same readiness rule and native chat and model selection remain unchanged.
- [x] 3.2 Have the coordinator review README.md, the manifest, both locales and the two spec deltas against the integrated diff. Verify local links and examples, confirm the minimum Orca version and permissions are unchanged, and report any verification limits.
