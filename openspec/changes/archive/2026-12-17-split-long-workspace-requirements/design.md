# Design

## Context

Strict validation limits a requirement description to 500 characters. The OpenSpec schema says how to split an existing long requirement: keep its header and every scenario under MODIFIED, cut its description down to one behavior without changing its meaning, and add each removed behavior as its own ADDED requirement with its own scenarios.

## Decisions

### Where each sentence goes

| Original requirement | Kept under MODIFIED | Moved to ADDED |
| --- | --- | --- |
| Single-workspace task resolution | Resolution to at most one change, its inputs, and no switcher once a change is shown | `Explicit change binding`: only a bind or an accepted guided action binds a change. `Unconfirmed change match`: a name match, or the only change the branch touched, waits for confirmation, and reading stores nothing |
| Workspace binding reset | Who may reset, when confirmation is asked, and what a reset clears and shows | `Inference stops after a reset`: only a bind or an accepted guided action binds a change again, and only a new archive completes it. `Bind and reset refusals`: refusal for a workspace that is not focused or while a message is being sent |

Sentences are moved as written, so their meaning stays the same. Only two edits are needed where a sentence loses the one before it or is cut in two:

- "Until then" at the start of the match sentence becomes "Until a change is bound".
- The reset sentence is cut before "and stop inference for that workspace". Its second half starts "After a reset the system SHALL stop inference for that workspace", and "afterwards" is dropped because that opening already says it.

### Scenarios for the new requirements

The kept scenarios stay where they are, even when they also cover a moved behavior. Each new requirement gets scenarios that the kept ones do not already state. Each new scenario describes behavior that an existing test already checks:

- Choosing one of several unclaimed changes on `1. Start`, and a refused bind: `src/panel.test.tsx`.
- The only active change a branch touched, and a branch that touched several: `src/workspace-task.test.ts` and `src/panel.test.tsx`.
- Binding or starting a change after a reset: `src/worker.test.ts`. Archiving a change bound after a reset: `src/workspace-task.test.ts`.
- Refusing a bind or reset for another workspace or during a send: `src/worker.test.ts`.

### Type-check fix

`orca.storage.set` takes a `JsonValue`. An interface has no index signature, so `WorkspaceLockRecord` cannot be passed directly, although the object it describes is valid JSON. The worker already passes other stored records as a spread copy. It now does the same for the lock, and the record type stays an interface like the rest of `src/protocol.ts`. The test helper types its seeded storage as a mapped copy of the record (`Pick<WorkspaceLockRecord, keyof WorkspaceLockRecord>`), which TypeScript accepts as JSON.

## Risks

- A reader who knew the old long requirement now finds its behaviors in neighboring requirements. The new names say what each one is about.
- New scenarios could claim behavior that no test checks. Each one is traced to an existing test above.
