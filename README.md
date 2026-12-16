# OpenSpec Pilot for Orca

A single-workspace [OpenSpec](https://github.com/Fission-AI/OpenSpec) pilot and
instrument panel inside [Orca](https://orca.dev). Orca's sidebar switches between
workspaces; this panel dedicates itself to the focused workspace's task, guiding you
from discovery and specification review through parallel implementation, verification,
archive, and pull or merge request tracking.

## Design Principles

- **One Orca workspace, one task (one-way lock)**: binds the focused workspace to at most
  one OpenSpec change across its entire lifetime using plugin-private workspace storage
  and full `<base>..HEAD` feature-branch Git history. Once a change is archived or its
  specifications are delivered on the branch, the workspace seals in `5. Verify & MR`
  (even across follow-up commits or archive-folder cleanup) and refuses starting a second
  OpenSpec task in the same workspace.
- **OpenSpec by default, toggleable only before start**: new workspaces start with the
  OpenSpec workflow enabled (`openspecByDefault: true` in plugin settings). A compact
  header **OpenSpec** switch lets you turn OpenSpec off for untracked chat before a task
  begins; as soon as the first OpenSpec procedure runs or a change binds, the switch
  disappears and the session locks to OpenSpec.
- **Remote control, zero text inputs**: the panel renders no text fields. Procedure
  buttons dispatch OpenSpec 2.4 workflows (`enter: true`) and **To chat ↗** buttons
  insert a sanitized file/section pointer (`enter: false`) into PTY agent terminals, or
  prepare a copy-ready `CodeView` snippet when the workspace agent runs in Orca's native
  chat pane (`terminalId: null`).
- **Read-only on disk**: the worker never creates, edits, or deletes repository files.

## Features

- **Five-stage guided workflow**: `1. Start` → `2. Build plan` → `3. Review plan` →
  `4. Implement` → `5. Verify & MR`, computed from `openspec status --json` (with
  built-in file fallback), `tasks.md` progress, full-branch archive/spec history, and
  branch pull/merge requests.
- **Environment preflight & Superpowers guard**: checks read-only agent configuration
  (including the Claude settings cascade `~/.claude/settings.json` →
  `.claude/settings.json` → `.claude/settings.local.json`, Gemini/Antigravity plugin
  config, and `.agents/skills`). If `Superpowers` is enabled for the target agent, guided
  procedures and task runs are blocked with a remediation command (and a pre-lock option
  to turn off **OpenSpec**). Also detects `openspec` CLI readiness and core vs extended
  workflow profiles (`continue`, `update`, `verify`).
- **Cross-agent & native Orca chat support**: detects both PTY terminal agents and Orca
  native chat-pane agents (`terminalId: null`), translating canonical `/opsx:*` commands
  into the target agent's syntax — `/openspec-*` (Claude Code and default slash agents),
  `$openspec-*` (Codex), `/skill:openspec-*` (Kimi), or natural-language skill prompts
  (Antigravity, Gemini CLI).
- **Calm `Points to review` before code**: combines `openspec validate --strict --json`
  with static checks across `proposal.md`, `specs/**/*.md`, `design.md`, and `tasks.md`
  — surfacing open questions, capabilities missing delta specs, requirements without a
  covering task, overlapping `Files:` across parallel task packages, uncommitted
  parallel plans, and `tasks.md` timestamp drift. Validation `ERROR` issues hold the
  implementation button until reconciled.
- **Specification & Task Package Inspector**:
  - **Specs**: proposal `Why`, declared capabilities, delta requirement cards (`ADDED`,
    `MODIFIED`, `REMOVED`, `RENAMED`) with covering task badges and expandable
    `WHEN`/`THEN` scenarios, plus design decisions and open questions — each with
    **To chat ↗** and **Open in editor** actions.
  - **Tasks**: collapsible task packages showing `Covers:`, `Files:`, and `Depends on:`
    metadata, per-task run buttons, chat-target buttons, **Open in editor**, and live
    **Parallel Orca workers** status badges (`working`, `permission`, `done`, `active`,
    `inactive`) for child worktrees working on the same change or ticket.
- **Zero-config GitHub & GitLab PR/MR tracking**: inspects `git remote get-url origin`
  on non-base branches (`github.com` → `gh pr list --head <branch>`, GitLab remotes →
  `glab mr list --source-branch <branch>`), with optional ticket search or opt-out in
  `openspec/board.json`.
- **Agent spend (optional)**: per-change and monthly spend tables summed from JSON Lines
  logs when `runs` is enabled in `openspec/board.json`.

## Install

Requires Orca 1.4.248 or newer:

```sh
orca plugin install andreeyka/orca-plugin-openspec-pilot
```

Approve the requested capabilities: read and focus workspaces/files, read agent status,
send text to a terminal, and use plugin-owned settings and storage
(`openspecByDefault` and per-workspace one-way lock state).

## Workflow Stages

| Stage | When | Primary Procedures |
|---|---|---|
| `1. Start` | Fresh workspace with no bound or completed change (excludes changes claimed by sibling Orca workspaces) | `Initialize OpenSpec`, or `Explore decisions`, `Start step by step`, `Draft full plan` (running any procedure locks the session to OpenSpec) |
| `2. Build plan` | Change bound; required planning artifacts incomplete | `Next artifact`, `Draft remaining plan`, `Clarify decisions` |
| `3. Review plan` | Planning artifacts complete; `0` tasks ticked | `Start implementation` (held on validation `ERROR`), `Dispatch parallel workers`, `Check plan coherence` |
| `4. Implement` | Tasks in progress | `Continue implementation`, `Dispatch parallel workers`, `Reconcile plan` |
| `5. Verify & MR` | All tasks ticked (`done === total > 0`), open PR/MR, or archived/delivered on `<base>..HEAD` | `Verify against specs`, `Finish & archive`; once archived on the branch, the workspace seals in `5. Verify & MR ✓` and blocks starting a second task |

## Task Package Metadata

In `tasks.md`, numbered sections can declare optional metadata lines immediately under
the heading to power requirement coverage and parallel file-collision checks:

```markdown
## 1. Offline Queue Store

Covers: offline-queue/Local Edit Queue
Files: src/sync/queue.ts, src/sync/queue.test.ts
Depends on: none

- [ ] 1.1 Implement IndexedDB queue store in `src/sync/queue.ts` and verify unit tests pass
```

Plain markdown task lists without metadata lines continue to work normally.

## Config

`openspec/board.json`, every key optional:

```json
{
  "requiredArtifacts": ["proposal.md", "design.md", "tasks.md", "specs"],
  "resumeLine": "^Next:",
  "ticket": {
    "pattern": "^proj-(\\d+)",
    "key": "PROJ-$1",
    "url": "https://tracker.example.com/browse/{ticket}"
  },
  "pullRequests": true,
  "procedures": {
    "explore": "/opsx:explore {change}",
    "apply": "/opsx:apply {change}",
    "verify": "/opsx:verify {change}",
    "task": "/opsx:apply {change} only task {task}"
  },
  "files": { "exclude": ["research"] }
}
```

| Key | Default | Meaning |
|---|---|---|
| `requiredArtifacts` | `proposal.md`, `design.md`, `tasks.md`, `specs` | Fallback artifacts required before `Review plan` when `openspec status` is unavailable (`skip_specs: true` in `.openspec.yaml` skips `specs`) |
| `resumeLine` | none | Regular expression matching the `Next:` paragraph in `tasks.md` |
| `ticket` | none | `pattern` matched against change/branch slug, `key` replacement, optional `url` with `{ticket}` |
| `pullRequests` | `true` (`auto`) | `true` for zero-config branch lookup (`gh` on GitHub, `glab` on GitLab), `false` to disable, or `{ "provider": "github" \| "gitlab", "owner": "example-org", "search": "{ticket} in:title" }` |
| `procedures` | OpenSpec 2.4 `/opsx:*` templates | Custom command templates for `init`, `explore`, `new`, `continue`, `propose`, `ff`, `update`, `apply`, `parallel`, `verify`, `finish`, and `task` (`{change}`, `{ticket}`, `{branch}`, `{artifact}`, `{task}`); top-level `apply`, `finish`, and `task` remain supported |
| `files.exclude` | none | Subfolders inside a change skipped when scanning change markdown artifacts |
| `runs` | off | `true`, or `{ "file": "agent-runs.jsonl", "folders": ["tmp/agent-runs"] }` |

## Agent spend (optional)

Off unless `runs` is set in `openspec/board.json`:

```json
{ "runs": true }
```

```json
{ "runs": { "file": "agent-runs.jsonl", "folders": ["tmp/agent-runs"] } }
```

Reads up to the last 20,000 JSON Lines entries (`at`, `model`, `agentType`, `task`,
`costUsd`, `inputTokens`, `cacheWriteTokens`, `cacheReadTokens`, `outputTokens`,
`durationMs`, `checkFailures`, `isEscalated`) to display a quiet cost summary on the
task card, per-task/model/agent tables in the **Agent runs** tab, and monthly totals via
**Spend**.

## Develop

```sh
orca plugin types .
orca plugin validate .
orca plugin test .
orca plugin check .
scripts/check-no-private-refs.sh
```

Type-check with TypeScript 5 and `@types/node` against `.orca/types/tsconfig.json`.
`scripts/screenshots.sh` regenerates `docs/` images from `src/panel.check.ts` demo
states. See [AGENTS.md](AGENTS.md) for repository rules.

## Licence

MIT
