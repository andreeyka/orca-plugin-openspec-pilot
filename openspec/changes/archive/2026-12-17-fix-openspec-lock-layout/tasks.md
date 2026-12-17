# Tasks

## 1. Stage selection and workspace binding
Covers: workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock
Files: src/changes.ts, src/changes.test.ts, src/handlers.ts, src/worker.test.ts, src/openspec-cli.test.ts, src/panel.check.ts, README.md
Depends on: none

- [x] 1.1 Derive Start and Build plan from the resolved artifact graph. Test metadata only, ready and skipped nodes, first done document, custom order and file fallback.
- [x] 1.2 Keep a bound Start on its existing change with eligible planning actions. Verify the worker retains the lock at 0/4, refuses a second change and advances after an uncommitted proposal appears.
- [x] 1.3 Separate open requests from completion in initial and refreshed snapshots. Test draft and open requests at 0/0, 0/10, 3/10 and 10/10, plus unknown, disabled, merged, archived and delivered cases.
- [x] 1.4 Update the README stage table and scenario data. Check that worker responses before and after asynchronous PR/MR lookup agree with the documented stage, visible link and available actions.

## 2. Findings and trusted file references
Covers: spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Inputless chat targeting from artifact cards, workspace-task-pilot/Five-stage workflow progression
Files: src/openspec-cli.ts, src/openspec-cli.test.ts, src/spec-parser.ts, src/spec-parser.test.ts, src/changes.ts, src/changes.test.ts, src/handlers.ts, src/protocol.ts, src/worker.test.ts, src/panel.check.ts, src/panel.test.tsx, README.md
Depends on: 1

- [x] 2.1 Classify the expected no-deltas diagnostic on an empty change and retain the strict result. Test that this alone produces no review finding, while concurrent errors, unknown diagnostics and incomplete material remain visible.
- [x] 2.2 Give each finding a typed kind and action restrictions shared by the worker and panel. Test implementation errors, overlapping files, uncommitted parallel plans and advisory findings alone and together. Verify per-action counts and worker refusals.
- [x] 2.3 Resolve exact listed file targets and remove first-spec substitution. Test zero, one and multiple possible sources, an exact match, stale and excluded files, traversal and unsafe pointer text for both editor and chat requests.
- [x] 2.4 Document validation and file eligibility in README.md. Check the examples against parser and worker tests, including independent Reconcile availability and a valid pointer that sends no message.

## 3. Summary and conditional Review tab
Covers: spec-task-inspector/Structured specification and design card display, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts, README.md
Depends on: 2

- [x] 3.1 Move the overall count next to the change name and place the tabs directly under the summary. Verify that empty-plan guidance, progress, request links and optional spend remain visible without duplicate counts on narrow panels.
- [x] 3.2 Show Review only for positive finding counts. Test 0 → 8 → 0, manual selection, stage defaults, workspace changes, disappearance of the active tab and coexistence with Agent runs.
- [x] 3.3 Render findings grouped by kind only inside Review. Check that seven uncovered requirements and one stale task list give two groups and Review (8), with all details accessible and no list above Specs or Tasks.
- [x] 3.4 Show the affected count, reason and route to Review beside restricted actions. Test advisory-only, parallel-only and blocking cases, unavailable file targets, eligible Reconcile and preservation of a pending note.
- [x] 3.5 Update README.md and the panel scenarios. Verify the distinction between the Review plan stage and Review tab with zero findings and with a blocked implementation.

## 4. Flat task list
Covers: spec-task-inspector/Task package metadata and parallel worker readiness
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts, src/spec-parser.test.ts, README.md
Depends on: 3

- [x] 4.1 Replace collapsible package blocks with one ordered list of task rows. Test mixed completion, unnumbered and repeated labels, long text, empty lists and archived files. Assert that every source task appears once without group headers.
- [x] 4.2 Preserve access to package metadata, child workers, editor and chat pointers. Test that only eligible unfinished rows prepare a run, completed rows remain visible and display changes never write task state.
- [x] 4.3 Update the README inspector description and retain its package metadata example. Verify that coverage and file overlap tests still pass and that the example renders in source order.

## 5. Header, progress and action layout
Covers: workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock, workspace-task-pilot/Adaptive stage and action layout, workspace-task-pilot/Native Orca chat-pane agent support
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts, README.md
Depends on: 4

- [x] 5.1 Restore the lock symbol with a readable explanation and add the Git branch marker. Test the unlocked switch, locked Start, bound and sealed states. Check long names, ticket, Spend and right-aligned controls at 320 px.
- [x] 5.2 Fit progress labels without splitting words. Verify all five stages at 320, 375 and 450 px with compact labels, at most two lines at 320 px and distinct current and completed states.
- [x] 5.3 Stretch wrapped actions to fill each row and distinguish selection and the primary send action. Check stacked and two-plus-one layouts with long labels, Cancel, Free chat, disabled and pending states in both themes.
- [x] 5.4 Make the single chat title row operable by keyboard and pointer and pair agent status with a visual marker. Test expansion, rename, busy and waiting states without changing the recipient or inventing missing title text.
- [x] 5.5 Document the header and chat controls in README.md. Check synthetic panel renders in both themes at the three narrow widths and a wide baseline for lock legibility, complete labels and accessible controls.

## 6. Submission outcomes and draft recovery
Covers: workspace-task-pilot/Guided message review, workspace-task-pilot/Native Orca chat-pane agent support, workspace-task-pilot/Pre-start OpenSpec workflow toggle and one-way session lock
Files: src/orca-chat.ts, src/handlers.ts, src/message.ts, src/protocol.ts, src/panel.tsx, src/worker.test.ts, src/panel.test.tsx, src/panel.check.ts, README.md
Depends on: 5

- [x] 6.1 Trace the native send and panel reply using synthetic CLI envelopes. Test accepted, queued, newly opened, refused, missing, mismatched and timed-out receipts. Record which boundary loses evidence or what could not be reproduced. Never send a live test message.
- [x] 6.2 Represent confirmed, refused and uncertain outcomes explicitly across the private request boundary. Correct any reproduced loss of valid confirmation. Verify target matching, terminal acceptance, lock persistence failure and single dispatch under concurrent submission.
- [x] 6.3 Keep delivery feedback in the action area and workspace notices separate. Test that confirmation clears the submitted draft, uncertainty prompts a chat check, and a disabled send shows no queue promise or duplicate result.
- [x] 6.4 Preserve the note when the action becomes stale and require fresh review. Test binding during a send, a changed stage, a closed chat, late responses after a workspace switch and no automatic retry or redirection.
- [x] 6.5 Update the README delivery and recovery guidance. Check it against the worker and panel tests, including retrying lock storage without sending again.

## 7. Integrated acceptance
Covers: workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Adaptive stage and action layout, workspace-task-pilot/Guided message review, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Task package metadata and parallel worker readiness
Files: src/**, README.md, AGENTS.md, orca-plugin.json, scripts/screenshots.sh, openspec/changes/*/specs/**, openspec/changes/*/design.md
Depends on: 6

- [x] 7.1 Check a complete synthetic workflow from locked Start to verification. Verify first-document progression, appearance and removal of Review, a blocked action, a recovered draft, flat task completion and a PR/MR opened before the last task.
- [x] 7.2 Run `orca plugin types .`, the TypeScript 5 check against `.orca/types/tsconfig.json`, `orca plugin validate .`, `orca plugin test .`, `orca plugin check .`, strict OpenSpec change validation and `scripts/check-no-private-refs.sh`. Record results and any rendering limits on the integrated revision.
- [x] 7.3 Coordinator review of the integrated diff. Check README.md, AGENTS.md, manifest, private message contract, scenario names in scripts/screenshots.sh and both deltas. Verify local links and examples, correct stale guidance and repeat affected checks or document why no edits are required.

## 8. Visual review follow-up
Covers: workspace-task-pilot/Adaptive stage and action layout, spec-task-inspector/Structured specification and design card display, spec-task-inspector/Task package metadata and parallel worker readiness
Files: src/panel.tsx, src/panel.test.tsx, src/panel.check.ts, src/changes.ts, src/changes.test.ts, src/worker.test.ts, README.md, scripts/screenshots.sh
Depends on: 7

- [x] 8.1 Keep procedure icons stable and name the selection in the composer. Test switching between Verify and Finish, cancellation and stale drafts.
- [x] 8.2 Render distinct read-only task markers in both themes. Test long text, mixed states, order, archived tasks and row actions.
- [x] 8.3 Group the summary, tabs and active content in one surface. Check section dividers, conditional Review and narrow navigation with Runs.
- [x] 8.4 Show readiness under progress only for active verification with every task complete. Test empty, partial, waiting, merged, archived and sealed cases.
- [x] 8.5 Review README.md and both deltas against the integrated changes. Run type, plugin, privacy and strict specification checks and review the rendered panel.

## 9. Localized panel integration
Covers: workspace-task-pilot/Five-stage workflow progression, workspace-task-pilot/Adaptive stage and action layout, workspace-task-pilot/Guided message review, spec-task-inspector/Calm pre-code review checkpoints, spec-task-inspector/Structured specification and design card display, spec-task-inspector/Inputless chat targeting from artifact cards
Files: src/**, README.md, scripts/screenshots.sh, openspec/changes/*/specs/**, openspec/changes/*/design.md
Depends on: 8

- [x] 9.1 Integrate the localized worker and stage selection. Verify localized findings and delivery results, raw diagnostics and English commands.
- [x] 9.2 Keep centered stage labels, the green current-stage bar and localized controls across the new layout. Verify both languages, navigation, stale drafts and task states.
- [x] 9.3 Review README.md and both deltas against the integrated revision. Run type, test, render, privacy and strict specification checks, then check the local preview.

## Workflow follow-up

- Release checks for 1.4.0 passed on the integrated code. All 173 plugin tests and 16 panel scenarios passed, along with TypeScript, manifest validation and the private reference scan. The two synchronized specifications cover nine requirements and 54 scenarios. Delivery tests used simulated responses.
- After implementation approval, completed work and acceptance, the local coordinator archives the change before opening a merge request and verifies the synchronized specs and archive.
- Merge requires separate approval.
