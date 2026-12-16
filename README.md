# OpenSpec Pilot for Orca

A single-workspace [OpenSpec](https://github.com/Fission-AI/OpenSpec) pilot and
instrument panel inside [Orca](https://orca.dev). Orca's sidebar switches between
workspaces; this panel dedicates itself to the focused workspace's task, guiding you
from discovery and specification review through parallel implementation, verification,
archive, and pull or merge request tracking.

## Design Principles

- **One Orca workspace, one task**: resolves the focused workspace's OpenSpec change
  from your selection, branch name or ticket key, sole feature-branch change, or a
  change already archived on the current feature branch while awaiting merge.
- **Remote control, zero text inputs**: the panel renders no text fields. Procedure
  buttons dispatch OpenSpec 2.4 workflows (`enter: true`), while **To chat ↗** buttons
  insert a clean file/section pointer into the agent terminal (`enter: false`) and focus
  the chat so all conversation stays in Orca's main window.
- **Two workspace modes**: switch any workspace between **OpenSpec Pilot** and quiet
  **Free chat** (persisted per workspace, with a plugin setting for the default mode).
- **Read-only on disk**: the worker never creates, edits, or deletes repository files.

## Features

- **Five-stage guided workflow**: `1. Start` → `2. Build plan` → `3. Review plan` →
  `4. Implement` → `5. Verify & MR`, computed from `openspec status --json` (with
  built-in file fallback), `tasks.md` progress, archive state, and branch pull/merge
  requests.
- **Environment preflight & Superpowers guard**: in **OpenSpec Pilot** mode, checks
  read-only agent configuration (including the Claude settings cascade
  `~/.claude/settings.json` → `.claude/settings.json` → `.claude/settings.local.json`,
  Gemini/Antigravity plugin config, and `.agents/skills`). If `Superpowers` is enabled
  for the target agent, guided procedures and task runs are blocked with a remediation
  command and a one-click switch to **Free chat**. Also detects `openspec` CLI readiness
  and core vs extended workflow profiles (`continue`, `update`, `verify`).
- **Cross-agent OpenSpec 2.4 translation**: canonical `/opsx:*` commands automatically
  translate to the target agent's syntax — `/openspec-*` (Claude Code and default slash
  agents), `$openspec-*` (Codex), `/skill:openspec-*` (Kimi), or natural-language skill
  prompts (Antigravity, Gemini CLI).
- **Calm `Points to review` before code**: combines `openspec validate --strict --json`
  with static checks across `proposal.md`, `specs/**/*.md`, `design.md`, and `tasks.md`
  — surfacing open questions, capabilities missing delta specs, requirements without a
  covering task, overlapping `Files:` across parallel task packages, uncommitted
  parallel plans, and `tasks.md` timestamp drift. Validation `ERROR` issues hold the
  implementation button until reconciled.
- **Specification & Task Package Inspector**:
  - **Overview & Specs**: proposal `Why`, declared capabilities, delta requirement cards
    (`ADDED`, `MODIFIED`, `REMOVED`, `RENAMED`) with covering task badges and expandable
    `WHEN`/`THEN` scenarios, plus design decisions and open questions.
  - **Tasks**: collapsible task packages showing `Covers:`, `Files:`, and `Depends on:`
    metadata, per-task run buttons, chat-target buttons, and live **Parallel Orca
    workers** status badges (`working`, `permission`, `done`, `active`, `inactive`) for
    child worktrees working on the same change or ticket.
  - **Files**: allowlisted markdown preview with one-click **Open in editor**.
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
send text to a terminal, and use plugin-owned settings and storage (`defaultMode` and
per-workspace mode/change selection).

## Workflow Stages

| Stage | When | Primary Procedures |
|---|---|---|
| `1. Start` | No change bound to this workspace yet | `Initialize OpenSpec`, or `Explore decisions`, `Start step by step`, `Draft full plan` |
| `2. Build plan` | Change exists; required planning artifacts incomplete | `Continue next artifact`, `Fast-forward remaining`, `Explore` |
| `3. Review plan` | Planning artifacts complete; `0` tasks ticked | `Start implementation` (held on validation `ERROR`), `Run parallel packages`, `Reconcile plan` |
| `4. Implement` | Tasks in progress (or tasks `0/0` without tasks artifact) | `Continue implementation`, `Run parallel packages`, `Reconcile plan`, `Verify change` |
| `5. Verify & MR` | All tasks ticked (`done === total > 0`), open PR/MR, or archived on current feature branch | `Verify change`, `Finish & archive` (archived changes stay visible until branch merge) |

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
| `files.exclude` | none | Subfolders inside a change skipped by the markdown file listing |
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
