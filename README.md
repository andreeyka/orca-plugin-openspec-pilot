# OpenSpec Pilot for Orca

A single-workspace [OpenSpec](https://github.com/Fission-AI/OpenSpec) pilot and
instrument panel inside [Orca](https://orca.dev). Orca's sidebar switches between
workspaces. The panel follows the focused workspace and guides you
from discovery and specification review through parallel implementation, verification,
archive, and pull or merge request tracking.

## Design Principles

- **One Orca workspace, one task (one-way lock)**: binds the focused workspace to at most
  one OpenSpec change across its entire lifetime using plugin-private workspace storage
  and full `<base>..HEAD` feature-branch Git history. Once a change is archived or its
  specifications are delivered on the branch, the workspace seals in `5. Verify & MR`
  (even across follow-up commits or archive-folder cleanup) and refuses starting a second
  OpenSpec task in the same workspace.
- **OpenSpec starts enabled** in new workspaces unless you turn off
  `openspecByDefault`. Switch to **Free chat** to discuss an idea, then turn OpenSpec
  back on in the same conversation. The switch disappears when Orca accepts the first
  guided message sent from the panel, or when a change binds to the workspace.
  Drafting, cancelling and sending a Free chat message leave the switch available.
- **Review before sending.** Stage actions, **Reconcile** and individual task buttons
  open a composer. Type or dictate optional instructions and expand **What the agent
  will receive** to review the combined message. **Cancel action** discards the draft.
  When a plan error blocks implementation, individual task buttons are blocked too.
  Use **Reconcile** if available, then refresh the plan.
  **To chat ↗** keeps its separate behavior. It prepares a copyable reference for
  native chats or inserts a pointer in an idle terminal without pressing Enter.
- **Read-only on disk.** The worker never creates, edits, or deletes repository files.

## Sending messages

The workspace name appears above the branch. Five segments show the stages
with the current stage emphasized. The actions card contains the buttons for
that stage. A single chat’s tab title gets its own line under the action heading.
Hover over the info icon or press it to read a long title.

1. With no agent open, choose an installed agent and press **Start chat** after
   composing. Orca must return a native chat handle before the panel sends any text.
   If the agent opens in a terminal instead, the draft stays in the panel.
2. With one open native chat, **Send to chat** continues that conversation. If the
   agent is busy, Orca queues the message. With multiple chats, the selector above
   the header remembers the chosen session in that workspace. Orca 1.4.312 exposes
   the focused workspace but does not tell plugins which chat tab is selected.
   Check the selector when changing tabs. The panel never guesses from activity.
3. With terminal agents only, select an idle terminal and press **Send to terminal**.
   Terminal input must fit on one line. Native chats accept line breaks.
4. If delivery is uncertain, inspect the conversation before trying again. The panel
   keeps the draft and never retries automatically. A closed destination requires
   a fresh choice for a pending draft. The panel does not monitor messages typed
   in Orca's own composer.

## Features

- **Five-stage guided workflow**: `1. Start` → `2. Build plan` → `3. Review plan` →
  `4. Implement` → `5. Verify & MR`, computed from `openspec status --json` (with
  built-in file fallback), `tasks.md` progress, full-branch archive/spec history, and
  branch pull/merge requests.
- **Agent checks** run for the selected destination and repeat on guided sends.
  The panel checks shared and provider skill directories, Claude settings and local
  plugin overrides, Gemini and Antigravity plugin settings, explicit Codex
  `[plugins."superpowers@…"]` tables, Pi packages and OpenCode JSON plugin lists.
  Detected Superpowers conflicts block guided sends and display remediation.
  Free chat remains available before lock. The checks use local files, so remote
  marketplace settings and custom configuration paths may require manual verification.
  The panel also checks the OpenSpec CLI and available workflow skills.
- **Cross-agent & native Orca chat support**: detects both PTY terminal agents and Orca
  native chat-pane agents (`terminalId: null`), translating canonical `/opsx:*` commands
  into the target agent's syntax — `/openspec-*` (Claude Code and default slash agents),
  `$openspec-*` (Codex), `/skill:openspec-*` (Kimi and Pi), or natural-language skill prompts
  (Antigravity, Gemini CLI and Rovo Dev).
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
- **Automatic UI localization (English & Russian)**: follows Orca's UI language
  (`env.locale` — `ru` / `ru-*` renders Russian, all other locales fall back to English)
  across panel controls, explanatory tooltips, review checkpoints, preflight notices,
  and status messages using zero-dependency JSON catalogs (`src/i18n/en.json`,
  `src/i18n/ru.json`) with `Intl.PluralRules`. Guided commands, built-in prompts, and
  **To chat ↗** (`Regarding openspec/...: `) pointers remain in English while user notes
  are sent verbatim in any language. Panel and setting titles in `orca-plugin.json`
  remain English because Orca 1.4.312 does not localize plugin manifest strings.
- **Version and updates**: the header shows the installed version next to the newest
  version tag on the plugin's Git repository, and **Update** asks Orca to install it.
  See [Version and updates](#version-and-updates).

## Install

Requires Orca 1.4.312 or newer and its local CLI for native chat delivery.

Only local workspaces are supported. Orca runs plugin workers on the desktop computer,
and the worker reads `openspec/` and runs `git`, `openspec`, `gh` and `glab` there.
Workspaces on a remote Orca server or an SSH host are out of reach: the panel says so
instead of showing an empty board.

```sh
orca plugin install andreeyka/orca-plugin-openspec-pilot
```

The trusted worker requests workspace access, agent status and launch, terminal
text delivery, and plugin-owned settings and storage. It runs the local Orca CLI
(`ORCA_CLI_COMMAND`, otherwise `orca-ide` on Linux or `orca` elsewhere) with
`agent list`, `agent installed`, `agent launch --surface chat` and `agent send`.
For the version card it also runs `plugin list` and, on request, `plugin update`, and
reads version tags with `git ls-remote`.
Text travels as a command-line argument and may be visible to other processes
on the same machine. Avoid entering secrets. Draft text is held in panel memory.
If Orca cannot save the OpenSpec lock, it remains active until the worker restarts.
Use **Refresh** to retry saving it without resending the message.

## Version and updates

The button next to **Refresh** shows the installed version, such as `v1.5.0`. When
the plugin's Git repository has a newer `vX.Y.Z` tag, the button reads
`v1.5.0 → v1.6.0`. Press it to open the version card. The card shows the installed
version, the newest version on Git and the time of the last check, with
**Check now** and, when Orca can update this copy, **Update to v1.6.0**.

- **Check.** While **Check for plugin updates** (`checkForUpdates`) is on, which is
  the default, the worker reads the version tags at most once a day. It runs
  `git ls-remote` against the `repository` address in `orca-plugin.json`. That
  request reaches the repository host, GitHub, from your computer. Prompts and
  credential helpers are off, so a host that asks you to sign in counts as
  unavailable. If your Git configuration rewrites the address to SSH, the query
  uses SSH in batch mode with the keys your SSH agent already holds. After a failure the next automatic check waits an hour. Turn the
  setting off in the plugin's settings in Orca to stop automatic checks.
  **Check now** still checks when you press it.
- **Update.** **Update** runs `orca plugin update <plugin-key>` through the local
  Orca CLI. Orca installs the newest tag and reloads the panel, and the card reports
  the result once. The panel offers **Update** only when Orca lists exactly one
  installed copy of the plugin, not a development folder. It waits while a message
  is being sent, and messages wait while an update runs. If the worker restarts
  during an update, the card waits ten minutes for Orca before it offers
  **Update** again.
- **New access.** If the new version asks for more access, Orca keeps the running
  version. The plugin never approves access itself. The card shows the command to run
  in a terminal, where Orca lists the access and how to approve it.
- **Versions before 1.5.0** have no **Update** button. Update them once with
  `orca plugin update <plugin-key>`. `orca plugin list` shows the key.

## Workflow Stages

A green bar and a green caption mark the current stage. Completed stages show a
full bar and a check mark (✓). Upcoming stages show an empty bar.

| Stage | When | Primary Procedures |
|---|---|---|
| `1. Start` | Fresh workspace with no bound or completed change (excludes changes claimed by sibling Orca workspaces) | `Initialize OpenSpec`, or `Explore decisions`, `Start step by step`, `Draft full plan` (the first accepted guided send locks OpenSpec) |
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
On macOS with ImageMagick installed, create the `docs/` directory before running
`scripts/screenshots.sh` to regenerate images from `src/panel.check.ts` demo states.
The script temporarily hides the Orca window. See [AGENTS.md](AGENTS.md) for repository rules.

### Releasing

Orca installs and updates this plugin from its newest `vX.Y.Z` Git tag, so every
release needs a tag. Raise `version` in `orca-plugin.json` with the change. After the
merge, once **CI** passes on `main`, the **Release tag** workflow runs
`scripts/release-tag.sh` on that commit. The script tags it `v<version>` and pushes
the tag. It does nothing when the tag
exists and fails when the version is lower than the newest tag. Run
`scripts/release-tag.sh --dry-run` to see what it would do.

## Licence

MIT
