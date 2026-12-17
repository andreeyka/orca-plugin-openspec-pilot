# Proposal

## Why

Orca reports `waiting` while a terminal agent is asking the user a question. Pilot currently treats that state as idle, so a stage command with Enter or a review reference can land in the open prompt.

## What Changes

- Allow input to the selected terminal only when Orca reports `done`. Apply the same rule to stage actions, Reconcile, Free chat and review references.
- Explain in the user's language when the agent needs an answer. Recheck the destination in the worker so a change of state after the panel rendered can stop delivery.
- Keep any existing draft and workspace binding intact on refusal. Returning to `done` enables a fresh user action without replaying pending text.
- Preserve native chat delivery, including queueing and copyable references. Keep model selection and the minimum Orca version unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-task-pilot`: Define terminal readiness for all sends, including the first press and explicit submission.
- `spec-task-inspector`: Require a ready terminal before inserting a review reference or focusing its destination.

## Impact

The panel and worker will use one rule for the existing `AgentState` values. The change affects localized refusal messages, simulated host tests and the [sending instructions](../../../../README.md#sending-messages). It needs no new host methods, grants, dependencies or stored data.
