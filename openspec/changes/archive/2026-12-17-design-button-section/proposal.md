# Proposal

## Why

A fresh workspace can show an entire row of unavailable actions until an agent starts. A user reviewing a plan also needs to know which conversation will receive it, what will be sent and when OpenSpec becomes permanent.

## What Changes

- Show the workspace name above its branch, show five stages as progress and put the current stage's actions in a separate card.
- Let the user prepare a guided message before opening a chat, optionally add details, inspect the final instruction and cancel or submit. Keep Free chat usable before committing to OpenSpec.
- Show the tab title for one conversation. When several native chats are open, let the user choose above the workspace header and remember that choice per workspace.
- Launch an installed agent when there is no session. Deliver to a confirmed chat ID or a selected ready terminal. Preserve the draft if delivery fails and keep artifact pointers unsent.
- Check the selected provider's command syntax and Superpowers settings again before dispatch. Lock on accepted guided delivery or independent change binding. Use committed history for specification delivery.
- **BREAKING** Require Orca 1.4.312 and the local Orca CLI for direct native chat delivery. Replace the plugin's private procedure and task dispatch requests with a shared message request.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-task-pilot` — Stage display, message review, workspace-scoped destinations, agent checks, delivery and lock semantics.
- `spec-task-inspector` — Keep artifact references separate from the editable message composer and use the composer for task and reconciliation actions.

## Impact

The change affects the component panel, worker protocol, local CLI calls, configuration discovery, tests, manifest and usage guide in `README.md`. It adds no runtime library or build step. The worker continues to read repository files without writing them. User text reaches the CLI as an argument only after submission.
