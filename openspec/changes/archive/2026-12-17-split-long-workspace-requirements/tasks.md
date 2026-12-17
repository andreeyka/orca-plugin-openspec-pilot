# Tasks

## 1. Type-check on main
Covers: maintenance
Files: src/handlers.ts, src/worker.test.ts
Depends on: none

- [x] 1.1 Pass the stored workspace lock to plugin storage as a spread copy. Verify that the TypeScript check against `.orca/types/tsconfig.json` reports no error in `src/handlers.ts` and that the stored record keeps exactly the fields it had before.
- [x] 1.2 Type the seeded test storage as a mapped copy of `WorkspaceLockRecord`. Verify that the TypeScript check passes with no errors and that `orca plugin test .` still passes every test.

## 2. Split the long workspace requirements
Covers: workspace-task-pilot/Single-workspace task resolution, workspace-task-pilot/Workspace binding reset, workspace-task-pilot/Explicit change binding, workspace-task-pilot/Unconfirmed change match, workspace-task-pilot/Inference stops after a reset, workspace-task-pilot/Bind and reset refusals
Files: openspec/changes/split-long-workspace-requirements/specs/workspace-task-pilot/spec.md
Depends on: none

- [x] 2.1 Shorten both requirement descriptions under MODIFIED and keep their headers and every scenario unchanged. Verify by comparing each block with the current spec that only the moved sentences differ.
- [x] 2.2 Add the four requirements with the moved sentences and scenarios of their own. Verify each new scenario against the test named in `design.md` and run `openspec validate split-long-workspace-requirements --strict`.

## 3. Coordinator review
Covers: workspace-task-pilot/Single-workspace task resolution, workspace-task-pilot/Workspace binding reset
Files: README.md, AGENTS.md, openspec/specs/workspace-task-pilot/spec.md
Depends on: 1, 2

- [x] 3.1 Review README.md and AGENTS.md against the integrated diff. No behavior, setting or contract changes, so no edits are expected. Confirm that neither document quotes the shortened requirement text.
- [x] 3.2 Run `orca plugin types .`, the TypeScript check, `orca plugin validate .`, `orca plugin test .`, `orca plugin check .` and `scripts/check-no-private-refs.sh`. After the archive, run `openspec validate --all --strict` and `openspec validate --archived` and record the results.

## Results

- `orca plugin types .`, `orca plugin validate .` and `scripts/check-no-private-refs.sh` pass. The TypeScript check reports no errors. `orca plugin test .` passes all 214 tests and `orca plugin check .` renders every panel scenario.
- `openspec validate --all --strict` passes for all six items. `openspec validate --archived` passes for this change. `2026-12-17-add-plugin-update` is still reported, because its task 5.2 (checking the update in desktop Orca) is still open on purpose.
- README.md and AGENTS.md do not quote either shortened requirement, so neither needed an edit.
