# Design

## Context

See the [proposal](proposal.md), [workflow delta](specs/workspace-task-pilot/spec.md) and [inspector delta](specs/spec-task-inspector/spec.md). The worker already reads the artifact graph, task totals, validation result and request state. Today it passes just the planning-complete flag from the graph into stage selection. The component panel also renders every checkpoint before the tabs and mixes delivery feedback with workspace notices.

The repository uses Orca components and a private typed worker protocol. The worker reads files and revalidates requests. The editor and the user retain control over document changes. The existing README stage table and tests in `src/changes.test.ts` and `src/worker.test.ts` encode the earlier progression rules and need to change together.

## Goals / Non-Goals

**Goals**

- Derive the visible stage, available actions and dispatch checks from the same snapshot across initial load, refresh and asynchronous PR/MR lookup.
- Keep the navigation cost independent of the number of findings. Render the task file faithfully while preserving the package data needed for coverage and scheduling.
- Make uncertain sends safe to review without weakening session identity, lock persistence, file checks or explicit submission.

**Non-Goals**

- No changes to the five stage names, manual stage navigation, workspace ownership, request discovery, existing merge and archive rules, skill discovery or conflict policy.
- No new runtime libraries, custom browser UI, terminal behavior, persisted drafts, automatic resends or writes to the task file. The native theme remains responsible for fonts, badge shape, shadows and progress colors.

## Decisions

### Derive progress from the worker's existing artifact graph

Pass the relevant fields of the resolved change status to `pilotStepOf` in `src/changes.ts`. Use the same decision for both snapshot paths in `src/handlers.ts` and for the fresh snapshot used before dispatch. Binding and the first accepted guided message set the one-way lock independently. Looking for a commit or a literal proposal path would miss uncommitted work and custom artifact graphs.

Evaluate the following cases in order for a resolved change. An unbound workspace keeps its existing initialization and change selection flow.

| Evidence | Stage and actions |
| --- | --- |
| Archived or already sealed by delivery | Completed Verify & MR. Preserve the second-change guard. |
| No artifact has status `done` | Start on the existing change. Offer discussion and the first available planning action. Never offer another creation or binding. |
| A document is done and planning is incomplete | Build plan using the next ready artifact from the graph. |
| Plan complete and a matching request has merged | Retain the existing Verify & MR behavior. A merge alone does not seal the workspace. |
| Plan complete, total greater than zero, done equals total and request state is known or tracking is off | Verify & MR, with or without an open request. |
| Other complete plans | Review plan with zero checked tasks, otherwise Implement. Preserve the existing wait or retry state for an unresolved configured search. |

Use the same predicate with CLI and file-derived statuses. A skipped artifact can satisfy a dependency but cannot start planning. Keep `activeTaskProcedures` for both bound Start and Build plan, including core profiles. Only an unbound workspace uses `emptyStartProcedures`. Continue showing the current PR/MR status, link and title on discovery. The asynchronous response must never promote partial work just because a request is open.

### Classify findings once, including their effects and source

Keep strict validation in `resolveCliChecks`. At the CLI boundary identify the known no-deltas diagnostic as a typed category. The current response has a level, path and message, with no dedicated code. Require positive identification from the CLI diagnostic and independent evidence that the change has only metadata, no completed artifact and no delta files. A generic `file` path or an error level alone is insufficient. Unknown or additional issues stay visible. For the expected empty case, present first-document guidance outside the findings count. Once planning material exists, process the diagnostic normally. Never change the raw validity result or allow implementation on a validation error.

Use a typed finding kind and explicit effects in the existing checkpoint model. Derive grouping, per-action counts and disabled reasons from the same findings used by the worker. Validation errors hold implementation, individual tasks and parallel dispatch. File overlaps and a dirty parallel plan affect parallel dispatch alone. An open question or stale task list is advisory. Keep unrelated destination and preflight restrictions separate. Deriving restrictions from a combined total or a display heading would turn advice into a launch veto.

Resolve a reference to an exact worker-listed file for the current change or leave it unavailable. Remove the generic `specs` substitution that currently picks the first file. Pass the validated change-relative target through the existing request contract, re-list at use time in `fileOf` and refuse stale or ambiguous paths. Keep pointer sanitization in `src/apply.ts`, no Enter in a terminal, copy-ready native pointers, and independent eligibility for Reconcile.

### Keep review navigation independent of the workflow stage

Put the task count beside the change name in a wrapping summary. Keep artifact states, task progress, request status and optional spend data. Follow it directly with Specs, Tasks, Review when findings exist, and Agent runs when available. Keep the count in the summary so the task label can stay short. The review badge counts individual findings, including when grouped. Render details and eligible actions only inside Review. A blocked action retains a short reason, an affected count and a route to that tab.

Derive the available tabs once per snapshot. Preserve manual choice for the same workspace and change, including on background refresh. If a selected tab vanishes, use the stage default and clear the stale preference. The default is Specs during Start and planning, Tasks during implementation and verification. Adding a finding never selects Review automatically. A permanently visible tab would take space even at zero findings.

### Render tasks in source order while retaining package semantics

Iterate parsed packages and their tasks in file order and render one row per task. Use stable source positions to distinguish repeated labels. Replace the collapsible package presentation in `TasksTab` with the flat list, including checked items and unnumbered entries. Keep package metadata accessible from its rows without requiring users to expand anything to see tasks. Preserve long labels, worker status, the editor action, pointers and guarded single-task preparation. Sorting by completion would reorder the file. Discarding packages would break coverage and dependency checks.

### Keep the inspector together and make state readable

Use one themed surface for the summary, tab strip and selected content, with separators between sections. Keep the full tab width available on narrow panels. Give open tasks a hollow square and completed tasks a check mark in the normal success tone. Disabled checkboxes dim the open outline. A static marker and separate wrapping text preserve the read-only contract and the entire task title.

Keep procedure icons stable, including the check on Verify and flag on Finish. Name the selected procedure in the composer using the same live selection that controls emphasis. Dropping or detaching a draft also removes that name.

Share the nonempty task completion predicate with stage selection and procedure priority. Show readiness below the task progress bar only for an active, unsealed change at Verify & MR with all tasks checked. A merged request can put unfinished work in that stage, and sealing has a separate completion message.

### Separate delivery outcomes from workspace notices

Use one discriminated result for `message.send` across `src/protocol.ts`, `src/orca-chat.ts`, `src/handlers.ts` and `src/panel.tsx`. Distinguish a refused submission, an uncertain send and a confirmed send. For a confirmed send carry its destination, queue disposition, opened chat if applicable and lock persistence outcome. Render labels at the panel boundary. A single boolean with a human-readable message loses the difference between refusal and missing evidence. Keep file and workspace notices independent.

Require a matching session receipt for native acceptance. A successful launch only proves that a chat exists. Trace the CLI envelope, receipt identity, timeouts and panel request completion with synthetic inputs before changing receipt handling. The observed message reached a chat while the panel lacked confirmation. Its cause remains unproven. Never infer delivery from a bound change, visible chat activity or a new artifact. Preserve the separate terminal acceptance rule.

Keep the submitted action, target, note and result scoped to the active workspace and attempt. Ignore late responses for a different context. Clear the submitted draft on confirmation, including when saving the lock needs a retry. Preserve uncertain text and its warning across a refresh. If the change or instruction becomes stale, detach the old selection and let the user review the note before choosing and submitting a valid action. Display the result next to the composer or stage actions. Show a queue hint only for an eligible busy chat before submission. One result and one recovery instruction replace contradictory notices.

### Fit the controls to the host component layout

Keep the centered stage labels and active stage highlight from the localized panel. Use the existing typed English and Russian catalogs for the new controls, notices and hints. Resolve display text using the active locale, preserve external diagnostics and file content, and use stable identifiers for behavior. Commands and reference text stay in English.

Use the existing component catalog. Reserve a non-shrinking right area for the mode and Refresh in a row with a shrinking identity area. Show a Git branch marker and make the full identity accessible when shortened. Allow secondary ticket and Spend content to wrap. Keep the unlocked switch. For the locked state use a text lock glyph beside OpenSpec and an accessible explanation that does not depend on hover. The installed icon catalog has no lock entry and the badge has no tooltip. Avoid a disabled imitation switch or an unsupported icon name.

Use flexible stage cells with enough intrinsic width for each complete word, compact visible labels and ordinal information in accessible progress labels. Retain completion marks and current emphasis. Five equal cells with visible numbers split Implement at 320 px. Use flexible wrapping boxes and stretchable button containers so the last button on a row can grow. Prefer native sizing over guessed viewport breakpoints. Keep the title row keyboard operable, combine the agent marker with readable status and distinguish selection and submission by more than fill color. Check light and dark themes at 320, 375 and 450 px plus a wide control case. Aim for a single label line at 375 px and allow two at 320 px.

## Risks / Trade-offs

- [Validation output varies] → Test known empty output alongside unrelated and malformed diagnostics. Preserve unfamiliar failures and re-evaluate on file changes.
- [Delivery evidence is incomplete] → Test each boundary with simulated responses and timeouts. Record what reproduces, without logging message bodies, using live recipients or relaxing the receipt check.
- [Small panels and font differences] → Verify actual rendering of the lock, full words, focus and wrapped controls with synthetic data. Component tree tests alone cannot establish pixel fit.
- [Long plans produce longer lists] → Retain compact task rows and per-row access to details. Check that a long mixed list has no missing or duplicated entries.

## Migration Plan

Ship the worker, private request types and panel together after integrated checks. Refreshing recomputes stages from existing data. A workspace with a draft request can return to Implement and a metadata-only change to Start without losing its lock. Rollback restores the previous plugin version as a unit. No repository or persisted workspace data conversion is necessary.
