# Design

## Context

The [proposal](proposal.md) describes how a question can receive terminal input. Orca's `agents.list` describes both `waiting` and `blocked` as requiring a person. The existing `agentBlocker` treats `waiting` and `done` as ready for both native chats and terminals. The panel also lets a missing state pass. Both panel and worker tests default to `waiting` for successful sends.

The [pilot delta](specs/workspace-task-pilot/spec.md) covers messages. The [inspector delta](specs/spec-task-inspector/spec.md) covers insertion without Enter. Both paths already have a common check on each side of the panel boundary.

## Goals / Non-Goals

- **Goals** — Make one decision from the selected terminal's reported state, use it on both sides and give users the same localized reason when a request is refused.
- **Non-goals** — Leave native chat status, queueing, model selection, terminal targeting and the review preference intact. No new CLI calls, polling loops, persistent state or permissions.

## Decisions

- **Share one typed readiness rule.** Extend `agentBlocker` in `src/message.ts` with the recipient kind. Only an explicit `done` allows terminal input. Return a translation key for every other terminal state. Make the known states exhaustive at type-check time and handle unrecognized runtime data as unavailable.
- **Apply the rule only to terminals.** Use it in `destinationBlocker` for panel controls and in `confirmTarget` for worker requests. Retain the worker's fresh session lookup, identity match and focused workspace check for both `message.send` and `chat.target`. A panel-only check would trust an old snapshot. Keep native chats eligible in `waiting` and `done`, including queued receipts if the selected chat becomes busy after the check.
- **Keep refusals free of side effects.** Return through the existing refusal paths before terminal input, focus or binding. Keep validation of listed files and sanitized input. Preserve Enter for messages and omit it for references. Keep draft clearing tied to confirmed delivery and let status events refresh controls. An automatic retry could deliver a draft the user no longer intends to send.
- **Explain the next action.** Reuse the English and Russian catalogs. For `waiting` and `blocked`, direct the user to the terminal to answer or review the prompt. For `working`, ask them to wait for completion. Reuse the unavailable-destination message when readiness is unknown. A generic instruction to wait can leave a question unanswered indefinitely.

## Risks / Trade-offs

- [State changes during delivery] → Orca exposes status lookup and text entry as separate operations. Check the latest worker observation on every request and test a change between panel render and worker lookup. A change after that lookup remains possible.
- [A provider never reports completion] → Keep input disabled until Orca reports `done`. Retain status refresh and explicit destination selection. Elapsed time cannot prove readiness.
- [Tests accidentally rely on waiting] → Set successful terminal fixtures to `done`, keep explicit waiting cases and assert host calls, focus and binding as well as button states. Keep native chat fixtures independent.

## Migration Plan

Ship the panel, worker, translations and documentation together through the existing plugin release process. No settings or storage migration is needed. Reverting the change would restore the risk of typing into a pending question.
