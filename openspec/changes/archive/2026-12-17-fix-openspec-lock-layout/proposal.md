# Proposal

## Why

The panel can mark Start complete on an empty change and Implement complete when a draft pull request appears. A missing lock symbol, a long list of findings above the tabs and conflicting send notices make it hard to tell what has happened and what the user can safely do next.

## What Changes

- Preserve the localized interface, centered stage labels and current stage highlight from the updated main branch. Keep commands and pointers in English.
- Show the OpenSpec lock and explain it in the workspace header. Keep the branch, mode, refresh control, progress labels and stage actions usable in narrow panels.
- Keep a bound change on Start until its first planning artifact is done. Offer the next action on that same change. Treat expected missing deltas on an empty change as guidance and preserve real validation failures.
- Keep open and draft pull or merge requests visible without advancing the stage. For an active unmerged change, verification follows completion of a nonempty task list. Preserve merged, archived and delivered states.
- Keep each action's icon and identify the selected procedure by name in the composer. Make the destination status, expandable chat title and send control easy to distinguish. Show one consistent delivery result near the action, keep uncertain drafts recoverable and prevent unintended resubmission.
- Group the summary, tabs and active content in one inspector. Indicate when all tasks are complete and ready for verification. Move findings into a conditional `Review (N)` tab, group related findings and explain any blocked action where the user encounters it. Only offer file actions with a verified target.
- Show every task in source order with distinct, read-only markers for open and completed work. Keep package metadata, worker status, task actions, coverage checks and optional spend data available.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-task-pilot`
- `spec-task-inspector`

## Impact

The change affects stage selection, validation and delivery results in the worker, the private worker–panel contract, the component panel, its tests and scenarios, and the [usage guide](../../../../README.md). The [request lookup contract](../../../specs/branch-merge-requests/spec.md) stays intact. No new permissions, repository writes by the worker, runtime dependencies, configuration changes or data migrations are required.
