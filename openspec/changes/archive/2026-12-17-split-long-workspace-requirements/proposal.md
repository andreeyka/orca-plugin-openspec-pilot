# Proposal

## Why

`openspec validate --all --strict` fails on main. Two requirements in `workspace-task-pilot` have descriptions longer than 500 characters: `Single-workspace task resolution` and `Workspace binding reset`. Each one states several behaviors in a single block. The same revision also fails the TypeScript check, because the stored workspace lock is typed as an interface that the host's JSON storage does not accept.

## What Changes

- Shorten `Single-workspace task resolution` to how the workspace is resolved to at most one change. Move explicit binding and unconfirmed matches into requirements of their own.
- Shorten `Workspace binding reset` to the reset itself. Move what happens after a reset and when the worker refuses a bind or reset into requirements of their own.
- Keep both headers and every existing scenario. Give each new requirement scenarios of its own, each backed by an existing test. Plugin behavior does not change.
- Pass the stored lock to plugin storage as a plain JSON object, and type the test storage the same way, so the TypeScript check passes again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `workspace-task-pilot`: two requirements are shortened and their removed behaviors become four new requirements, with no change in meaning.

## Impact

The change affects the [workspace-task-pilot specification](../../specs/workspace-task-pilot/spec.md), one storage call in `src/handlers.ts` and the storage option type in `src/worker.test.ts`. It changes no runtime behavior, stored data, private messages, settings or dependencies.
