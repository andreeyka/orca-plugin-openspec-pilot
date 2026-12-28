# orca-plugin-openspec-pilot

An Orca plugin for the focused workspace. The worker reads repository files and
runs `openspec`, `git`, `gh` and `glab`. It uses the local Orca CLI to discover
agents and their models, deliver messages to native chats, show a file at a line in Orca's
editor and update the plugin on request.
`src/worker/main.ts` starts the worker, `src/panel/index.html` loads the panel and
`src/shared/protocol.ts` defines their contract.

## Layout

- `src/panel/` contains the HTML entry, styles, DOM controls and shared Pilot logic.
  `start.ts` mounts the panel in Orca's frame. `pilot.ts` drives both views.
  `scripts/check-html.mjs` runs the real entry against `tests/panel/scenarios.ts`.
- `src/worker/`: the Node side: request handlers, disk and process access, the Orca CLI.
- `src/openspec/`: reading OpenSpec changes, specs, tasks and stages.
- `src/shared/`: what both sides use: the protocol, terminal text, messages and `i18n/`.
- `tests/`: one folder per `src/` folder, and `tests/support/` for test doubles.

Only `src/worker/` imports `node:*` and `orca/worker`, and only `src/panel/` imports
`orca`. The panel loads `src/openspec/` and `src/shared/` too, so they use neither.

## This is a public repository

Nothing here may identify the organisation this was developed in, or any person.
That applies to code, tests, fixtures, screenshots, commit messages, PR titles and
bodies alike. Never commit company, product or repository names, real change names,
tracker keys or URLs, internal hosts or paths, real e-mail addresses (including in a
co-author trailer), or a document copied from a real project as a "realistic" fixture.
Invent examples instead: `add-dark-mode`, `PROJ-7`, `example-org`,
`tracker.example.com`.

`scripts/check-no-private-refs.sh` enforces this over files and commit messages, in CI
and in the pre-commit hook (`git config core.hooksPath .githooks`). Names to screen
for go in the git-ignored `.private-refs-patterns`, one regex per line.

## Rules for the code

- The worker never writes a file. Editing belongs to the editor and the agent.
  Updating the plugin belongs to Orca: the worker runs `plugin update` through the
  local Orca CLI only after the user presses **Update**, and never passes `--approve`.
- Every value typed into a terminal goes through `src/shared/apply.ts` (`buildCommand`,
  `composeMessage`, `buildTargetPrefix`), which refuses control characters.
- A path the panel sends is used only after it matches a file the worker listed itself.
  A model or reasoning effort for a new chat is used only after it matches the worker's
  own listing for that agent.
- No runtime dependencies and no build step: Orca transpiles the TypeScript on load.

## Checks

```sh
orca plugin types .
orca plugin validate .
orca plugin test .
orca plugin check .
node scripts/check-html.mjs
openspec validate --all --strict
scripts/check-no-private-refs.sh
```

Run the HTML checks with Node 22.13+ and the test-only Playwright and Chromium
installation described in the README. Orca's component checks skip HTML panels.

Type-check with any TypeScript 5 and `@types/node` against `tsconfig.json` (`tsc -p .`,
which extends `.orca/types/tsconfig.json`). Without Orca, `scripts/orca-types.sh`
writes the same typings from a pinned Orca release (`1.4.312`). CI runs the
private-reference scan, type-check, HTML checks and strict OpenSpec validation (`2.4.1`) on
every pull request and every push to `main`.
