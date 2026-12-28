# OpenSpec Pilot for Orca

A single-workspace [OpenSpec](https://github.com/Fission-AI/OpenSpec) pilot and
instrument panel inside [Orca](https://orca.dev). Orca's sidebar switches between
workspaces. The panel follows the focused workspace and guides you
from discovery and specification review through parallel implementation, verification,
archive, and pull or merge request tracking.

## Control panel

Pilot opens in **Control panel** by default. It follows the focused local
workspace. Select **More actions** (⋯) → **Full view** to see the detailed
workbench. Use **Control panel** in its header to return. Pilot remembers this
choice across workspaces. Both views run in a single HTML panel. Orca's own
chat holds the conversation.

When upgrading from the components panel, workspace bindings and plugin
settings stay with the same plugin. The first time you open the HTML panel,
you may need to reselect the view, per-workspace OpenSpec toggle, manual
recipient or new-chat model and reasoning effort. Pilot saves these choices
in plugin storage. Finish any unsent draft before reloading the plugin.

1. The header shows the workspace name and branch. **More actions** (⋯)
   shows their full names and the current change. The stage card
   shows progress through the five steps. At plan review it counts the
   requirements and their scenarios. If Pilot found a matching change, you can
   bind it or reject the match. Opening the panel does neither.
2. Before the first guided send, select a native chat in Orca. The agent card
   below the stage follows that tab, including the focused group in a split
   workspace. It shows the agent and a single status above the chat title.
   A small spinner beside **Working** marks an active turn. A question or
   approval request expands the same card. Respond in Orca. A question at
   the end of a finished reply leaves the next action available below the card.
   When you switch chats, placeholders replace the
   previous question, action and agent details until Pilot confirms the new
   recipient and loads its commands. If the tab and agent list are briefly
   out of sync, Pilot retries twice before showing a warning. The stage and
   **Materials** stay available in the same workspace, including while the
   agent works or waits.
3. The stage and actions use the full panel width until there are materials
   to inspect. The **Materials** card appears beside the stage in panels
   at least 720 px wide and below the actions in narrower panels.
   Open a section to inspect the current change. Its title and back arrow
   stay visible while you scroll. Use **View** in
   **Specs** or **Tasks** to open **Plan checks**. The arrow or **Esc**
   returns to where you were in the previous section. File links open in
   Orca's editor. Pilot distinguishes a missing validation result from a
   successful check.
4. Press the suggested action or choose another procedure under **More actions**.
   The ellipsis opens a review card. Check the recipient and change, use
   **Add a condition** for an optional note, and expand **Full message** to see
   the provider-specific instruction. Only the named confirmation button sends
   it. This applies even with **Review before sending** set to **Never**.
5. **Cancel** keeps a condition in panel memory for the same workspace, branch,
   change, action and destination. Switching chats closes the review and
   keeps the condition with its original chat. Leaving the workspace clears these drafts.
   If the plan changes, reopen the action and review it again. If delivery is
   uncertain, inspect the destination in Orca before acknowledging the warning.
   Pilot never retries automatically.

**The first confirmed guided send links Pilot to that exact session in this
workspace.** Both views then work only in the linked chat or terminal pane.
On another tab, Pilot shows where to return. Two conversations with the same
provider and title are distinguished by a short session ID. A cancelled
review, an unconfirmed send and a Free chat message leave the choice open.
If a workspace is already bound to OpenSpec without a saved recipient, use
**More actions → Link Pilot to this chat…** or send the next guided action.

If the linked session closes, open the new chat in the same workspace.
Select **Move Pilot here…**, check the title and confirm **Link chat**.
Pilot checks the active tab and the list of open sessions again. It keeps the
change and stage, sends no message and does not copy the conversation.
If the old session reappears or the list is incomplete, the move is refused.

The first completed OpenSpec document advances **Scope**. After a plan
request, Pilot shows any question from the agent and waits for the files.
If the agent finishes without creating a document, **Check files** refreshes
the workspace without sending anything. **More actions → Request the plan
again…** opens a new review. A repeat always needs confirmation in both views.
When the verification skill is available,
**Verify result** requests a check and **Verify and archive** is a separate
action under **More actions**. With the core profile, the combined finish
instruction explicitly includes archiving.

## Design Principles

- **One Orca workspace, one task**: the focused workspace works on at most one OpenSpec
  change at a time, remembered in plugin-private workspace storage. Once the bound change
  is archived, or the feature branch (`<base>..HEAD`) archived a change or delivered its
  specifications, the workspace seals in `5. Verify & MR` (even across follow-up commits
  or archive-folder cleanup) and refuses starting a second OpenSpec task.
- **You bind the change.** A change named like the branch or workspace, or the only one
  the branch touched, is shown as **Not bound yet** with **Bind** and **Not this change**.
  It stays with the workspace once you bind it or send a guided action for it. Opening
  the panel never binds anything. A change the branch has not touched is only offered
  on `1. Scope`.
- **Reset clears the session link.** In **Full view**, the ✕ next to the **OpenSpec** lock detaches the workspace
  from its change, or from a completion it was sealed with, after a confirmation. No
  file changes. A reset workspace is no longer guessed from names or branch history:
  you bind a change yourself, and only an archive made after that completes it.
- **OpenSpec starts enabled** in new workspaces unless you turn off
  `openspecByDefault`. In **Full view**, switch to **Free chat** to discuss an idea, then turn OpenSpec
  back on in the same conversation. The switch gives way to the **OpenSpec** lock when
  Orca accepts the first guided message sent from the panel, or when you bind a change.
  Drafting, cancelling and sending a Free chat message leave the switch available.
- **Full view follows the send setting.** With a ready chat or terminal, a stage
  action or **Reconcile** sends its instruction on the first press. The
  actions card names what went out and how it ended. A composer opens first for what
  is hard to take back: the first guided message of a workspace, which locks it, the
  start of implementation, **Dispatch parallel workers** and **Finish & archive**. It
  also opens when a new chat would start or you still need to choose a destination.
  **Add instructions…** opens the composer for the stage's main action. There you type
  or dictate a note and expand **What the agent will receive** to read the combined
  message. **Cancel action** discards the draft. **Review before sending**
  (`confirmBeforeSend`) in the plugin's settings changes this to **Always** or **Never**.
  When a plan error blocks implementation, use **Reconcile** if available, then
  refresh the plan.
- **To chat ↗** on a review finding in **Full view** prepares a copyable reference for a native chat.
  In a terminal marked **finished** (`done`), it inserts the reference without
  pressing Enter and requests focus if Orca supports it. **Open in editor** stays
  available for the same file even when terminal input is disabled.
- **Read-only on disk.** The worker never creates, edits, or deletes repository files.

## Sending messages in Full view

If the workspace has no `openspec/` folder, choose **Initialize OpenSpec** first.
With no chat open, **Start chat to set up OpenSpec** sends the setup request to
the selected agent. **Explore decisions** stays disabled until the panel detects
the folder. Use **Refresh** to check again after setup. To discuss an idea
without setup, switch to **Free chat** before sending a guided action.

While the selected agent is working or needs approval, the action buttons stay
in place and are disabled. The panel keeps the submitted action highlighted
while it remains on the current stage. You can edit a draft and read the files.
When Pilot follows the linked chat, answer pending questions in Orca. A
manually selected chat can receive messages in `waiting` or `done`. Terminals accept input
only in `done`. The worker checks the recipient's status again before sending.

The workspace name appears above the branch. Five segments show the stages
with the current stage emphasized. The actions card contains the buttons for
that stage. A single chat’s title appears under the action heading. In both
views the workspace name and chat title wrap to two lines. Hover over any
shortened name to read it in full. A dot and text identify the agent state. Each procedure keeps its
icon. **Selected action** above the note names the action being prepared.
Compact stage labels keep the words intact in a narrow panel.

After locking, the header shows a lock next to **OpenSpec**. The ✕ beside
it opens a confirmation that explains the lock and what a reset changes.
Refresh remains available separately. A locked workspace can still be on **Scope**.

1. With no agent open, choose an installed agent. Every action opens the composer,
   and **Start chat with \<agent\>** (or **Start chat to set up OpenSpec** when
   initializing) launches the chat with it. Before sending any text, the panel
   checks that the chat handle and session ID returned by Orca identify the same chat.
   If they disagree or the agent opens in a terminal, the draft stays in the panel.
2. **Model** appears above the actions when Orca lists models for that agent, and
   **Reasoning effort** appears when the chosen model exposes effort levels. They
   apply to the chat you are about to start and are remembered for the next one.
   **Agent default** (or **Agent default · \<name\>** when Orca marks a preferred
   model) and **Model default** leave the choice to the agent or model. The worker
   passes only a model and an effort from its own listing. Orca offers no way to
   change the model of a chat that is already open, so the panel offers none either.
3. Before linking, **Full view** lets you choose a recipient manually. With
   multiple chats the selector remembers your choice in this workspace.
   Once linked, the selector disappears. Return to the linked tab to work.
4. With terminal agents only, select a terminal marked **finished** (`done`).
   Stage actions, **Reconcile** and **Free chat** send one line with Enter.
   Native chats accept line breaks. Even with **Review before sending** set to
   **Never**, Pilot disables terminal input until Orca reports `done`.
   - For `waiting`, answer the question in the terminal. For `blocked`, review
     the approval request there. For `working`, wait for the agent to finish.
   - The worker rechecks the selected terminal before sending a message or inserting
     a reference. If it can't confirm `done`, it leaves your draft and workspace
     binding intact. It never redirects the text to another terminal. Once the
     terminal is ready, press the action or send button again.
5. If a native chat becomes busy between the status check and delivery, Orca may
   queue the message. The actions card reports acceptance, queuing or refusal and names the
   action after a first-press send. **Reconcile** repeats the outcome beside the
   button. A new chat needs its own matching session receipt. Opening it
   alone leaves the draft intact. Acceptance clears the draft. It does not mean that
   the agent finished the task.
6. If confirmation is missing, check the chat or terminal before trying again.
   The panel keeps the note through refresh and never retries delivery automatically.
   A closed destination requires an explicit choice. If the change, stage or
   instruction changes, review the saved text and select a current action before
   submitting. Drafts stay in memory only while this workspace is open in the panel.
7. A separate storage warning means the lock remains in memory. **Refresh** retries
   saving the lock without sending the message again. The panel does not monitor
   messages typed in Orca's own composer.

## Features

Both views share the workspace, session link and OpenSpec checks. The inspector tabs, version card and first-press
actions described below are available in **Full view**.

- **Five-stage guided workflow**: `1. Scope` → `2. Build plan` → `3. Review plan` →
  `4. Implement` → `5. Verify & MR`, computed from `openspec status --json` (with
  built-in file fallback), `tasks.md` progress, dispatched child workers, full-branch
  archive/spec history, and branch pull/merge requests.
- **Agent checks** run for the selected destination and repeat on guided sends.
  The panel checks shared and provider skill directories, Claude settings and local
  plugin overrides, Gemini and Antigravity plugin settings, explicit Codex
  `[plugins."superpowers@…"]` tables, Pi packages and OpenCode JSON plugin lists.
  Detected Superpowers conflicts block guided sends and display remediation.
  Free chat remains available before lock. The checks use local files, so remote
  marketplace settings and custom configuration paths may require manual verification.
  The panel also checks the OpenSpec CLI, available workflow skills, and the optional
  `orca-openspec` coordinator skill (which adapts the default `init`, `parallelDispatch`
  and `finish` prompts when installed).
- **Cross-agent & native Orca chat support**: detects both PTY terminal agents and Orca
  native chat-pane agents (`terminalId: null`), translating canonical `/opsx:*` commands
  into the target agent's syntax — `/openspec-*` (Claude Code and default slash agents),
  `$openspec-*` (Codex), `/skill:openspec-*` (Kimi and Pi), or natural-language skill prompts
  (Antigravity, Gemini CLI, Rovo Dev, GSD and CodeAssistant).
- **Review (N)** (**Замечания (N)** in Russian) appears after the other tabs when there are findings. The count
  includes individual findings grouped by kind. A kind lists its first five findings
  and offers to show the rest. Clearing the last one hides Review
  and restores the stage default if it was selected. Review plan is a workflow
  stage and can have zero findings. Selecting a tab does not change stages.
  An action blocked by findings shows the relevant count and a shortcut to Review.
  The panel combines `openspec validate --strict --json`
  with static checks across `proposal.md`, `specs/**/*.md`, `design.md`, and `tasks.md`
  — surfacing open questions, capabilities missing delta specs, requirements without a
  covering task, overlapping `Files:` across parallel task packages, uncommitted
  parallel plans, and `tasks.md` timestamp drift. Validation `ERROR` issues hold the
  implementation button until reconciled. When the change contains only `.openspec.yaml`, the expected
  missing-deltas message becomes first-document guidance. Other errors remain
  visible. File overlaps and an uncommitted parallel plan block parallel dispatch
  alone. A finding offers editor and chat actions only for an exact listed file.
  Reconcile depends on the available workflow action and can work without a pointer.
- **Specification & Task Package Inspector** groups the change name, planning
  document icons, task progress, tabs and active tab content in one panel. Specs
  opens by default while planning, Tasks during implementation and verification.
  Manual selection survives refresh for the same change while that tab remains
  available.
  - **Document icons** beside the change name stand for the proposal, specs, design
    and tasks (or the artifacts of a custom schema). A press opens the file in Orca's
    editor; several spec files are listed under the name first. A finished document
    stands on a green tint. One that does not exist yet has no tint and is dimmed, and
    its tooltip names the file to come and the documents it waits for. The task count
    sits beside the progress bar once there are tasks.
  - **A verdict** opens Specs and Tasks: the number of findings that concern the tab
    with a count for each kind, or a check mark when nothing needs attention. It keeps
    the same height either way, and **View** opens Review, where the findings are listed.
  - **Specs** sums the plan up in one block: the number of requirements with a mark
    for those added `+`, modified `~`, removed `−` and renamed `→`, then the scenarios and the
    decisions. Below it each capability is a one-line row with its count at the right
    edge that opens to the names of its requirements, one line each with the mark of its
    kind; a requirement the change adds stands on a green tint. The only capability of
    a change starts open. The design decisions are a row of the same kind, and the
    proposal is reached from its document icon. A decision is a `###` subheading of
    the `Decisions` section of `design.md`, and the lists beneath it are its text;
    before the first subheading, each item of a top-level list is a decision.
  - **Tasks** shows the agent’s time when a run log is configured (see
    [Agent time](#agent-time-optional)) and lists the sections of `tasks.md` in file
    order. The first section with an open task is a green card: a label (**Now** once
    implementation has begun, **First** before it), its count such as `1 of 3`, a
    progress bar and its tasks, with the task to take next lifted onto a surface of its
    own. Every other section is a one-line row with its count at the right edge, `0/2`
    or a green `✓ 3/3` when finished, that opens to its tasks. A task is one line with a
    read-only marker for open (☐) or completed (✓), and a completed one is dimmed. Edit
    the checkboxes in `tasks.md` to update them. A row holds no buttons: tasks are
    started from the stage actions.
  - **Workers (N)** (**Воркеры (N)** in Russian) appears after Tasks while child
    worktrees work on the same change or ticket, without taking the selection, and goes
    when the last of them does. A worktree is one line: a mark of its live status, its
    name and the status in words at the right edge (`working` with a spinner,
    `permission`, `done`, `active`, `inactive`); a finished or inactive one is dimmed.
    Like the section in work on Tasks, a card leads the tab: a yellow **Waiting for you**
    with the worktrees that ask for permission, or, while nobody waits, a green
    **Working now** with those at work, each with its count such as `1 of 3`. On a
    narrow panel the tab names do not all fit, so the tabs scroll sideways.
  - **PR (N)** or **MR (N)** appears before Review while pull or merge requests of the
    branch or ticket are known, without taking the selection, and goes when none are
    left. A request is one line: a mark of its state (`●` open, `◌` draft, `✓` merged,
    `✕` closed), its title and, at the right edge, the number of an open request as its
    host writes it (`#14`, `!111`) or the state in words; a merged or closed one is
    dimmed. A grey **Open** card leads the tab with the open requests, drafts included,
    and their count such as `2 of 4`. A press on a request opens it in the browser. The
    summary above the tabs names no request.
  - **A press on a requirement, a decision or a task** shows the line it stands on in
    Orca's editor; the whole row is the target. The panel does not repeat the text of a
    document: a long name is cut to one line with an ellipsis, and requirement text,
    scenarios and a section’s `Covers:`, `Files:` and `Depends on:` lines are read in
    the file. The file opens through `orca file open --line`; an Orca that cannot place
    the cursor opens the file at its top.
- **Zero-config GitHub & GitLab PR/MR tracking**: inspects `git remote get-url origin`
  on non-base branches (skipping `main`, `master`, `develop`, `trunk` and detached
  `HEAD`; `github.com` and GitHub Enterprise hosts → `gh pr list --head <branch>`,
  GitLab and self-hosted GitLab remotes → `glab mr list --source-branch <branch>`),
  with explicit GitLab branch mode, ticket search, or opt-out in `openspec/board.json`.
- **Agent time (optional)**: how long the agent has worked on the change and an estimate
  of how long the open tasks will take, from JSON Lines run logs when `runs` is enabled
  in `openspec/board.json`.
- **Automatic UI localization (English & Russian)**: follows Orca's UI language
  (`orca.locale` in the HTML frame, with Russian for `ru` / `ru-*` and English for other locales)
  across panel controls, explanatory tooltips, review checkpoints, preflight notices,
  and status messages using zero-dependency JSON catalogs (`src/shared/i18n/en.json`,
  `src/shared/i18n/ru.json`) with `Intl.PluralRules`. Guided commands, built-in prompts, and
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
Workspaces on a remote Orca server or an SSH host are out of reach: instead of an empty
board the panel shows a quiet **Workspace not found** placeholder that asks for a local workspace.

```sh
orca plugin install andreeyka/orca-plugin-openspec-pilot
```

The trusted worker requests workspace access, agent status, terminal
text delivery, and plugin-owned settings and storage. It runs the local Orca CLI
(`ORCA_CLI_COMMAND`, otherwise `orca-ide` on Linux or `orca` elsewhere) with
`agent list`, `agent read`, `agent installed`, `agent models`, `agent launch --surface chat`
and `agent send`. A press on a requirement, a decision or a task runs `file open --line`
with a file of the change and its line.
For the version card it also runs `plugin list` and, on request, `plugin update`, and
reads version tags with `git ls-remote`.

The plugin API exposes agent status but has no selected-chat event. While the
control panel or a linked full view is visible, Pilot checks the local tab layout every half
second. It resolves the active profile under `ORCA_USER_DATA_PATH` and uses
Node's built-in SQLite in read-only mode to query `workspaceSession` v1 in
`profile-state.db`. This internal format can change and saved focus can lag
behind a click. Pilot matches the selected session to the local workspace's
agent list, requests at most the latest entry of the eligible chat with
`agent read --limit 1` to find a question, and checks focus again before sending.
For a linked terminal it checks the selected tab and pane against the handle
reported by Orca. An uncertain selection blocks delivery to a linked session.
The link stores only the provider and session or terminal ID. Pilot never
approves requests or answers questions automatically.

Text travels as a command-line argument and may be visible to other processes
on the same machine. Avoid entering secrets. Draft text is held in panel memory.

## Version and updates

Open **More actions** → **Full view** to access the version card.

A button in the second header row displays the
installed version, such as `v1.13.2`. When the plugin's Git repository has a newer
`vX.Y.Z` tag, the button reads `v1.13.2 → v1.14.0`. Press it to open the version card.
The card shows the installed version, the newest version on Git and the time of the
last check, with **Check now**, **Open v1.14.0 on GitHub** (when the repository is
hosted on GitHub) and, when Orca can update this copy, **Update to v1.14.0**.

- **Check.** While **Check for plugin updates** (`checkForUpdates`) is on, which is
  the default, the worker reads the version tags at most once a day. It runs
  `git ls-remote` against the `https://` `repository` address in `orca-plugin.json`
  (GitHub for this plugin). That request reaches the repository host from your computer.
  Prompts and credential helpers are off, so a host that asks you to sign in counts as
  unavailable. If your Git configuration rewrites the address to SSH, the query uses
  SSH in batch mode with the keys your SSH agent already holds. After a failure the
  next automatic check waits an hour. Turn the setting off in the plugin's settings in
  Orca to stop automatic checks. **Check now** still checks when you press it.
- **Update.** **Update** runs `orca plugin update <plugin-key>` through the local
  Orca CLI. Orca installs the newest tag and reloads the panel, and the card reports
  the result once. The panel offers **Update** only when Orca lists exactly one
  installed copy of the plugin, not a development folder. It waits while a message
  is being sent, and messages wait while an update runs. If the worker restarts
  during an update, the card waits ten minutes for Orca before it offers **Update**
  again.
- **New access.** If the new version asks for more access, Orca keeps the running
  version. The plugin never approves access itself. The card shows the command to
  run in a terminal, where Orca lists the access and how to approve it.
- **Versions before 1.6.0** have no **Update** button. Update them once with
  `orca plugin update <plugin-key>`. `orca plugin list` shows the key.

## Workflow Stages

A green bar and a green caption mark the current stage.
Centered captions omit the step numbers to keep words intact at 320 px.
Completed stages show a full bar and a check mark (✓). Upcoming stages show
an empty bar. The Russian stage captions are
**Постановка**, **План**, **Ревью плана**, **Код** and **Приёмка**.

| Stage | When | Primary Procedures |
|---|---|---|
| `1. Scope` | Fresh workspace, or a bound or matched change with no `done` planning artifact. Unclaimed changes are offered to bind | `Initialize OpenSpec` first if the root is missing. Once ready, choose `Explore decisions`, `Start step by step` or `Draft full plan`. Once bound, continue that change with `Next artifact` or planning actions |
| `2. Build plan` | First document done, plan still incomplete. No commit needed | `Next artifact`, `Draft remaining plan`, `Clarify decisions` |
| `3. Review plan` | Planning artifacts complete with `0` tasks ticked and no worker dispatched | `Start implementation` (held on validation `ERROR`, which promotes `Fix plan issues`), `Dispatch parallel workers`, `Check plan coherence`, `Clarify decisions` |
| `4. Implement` | Tasks in progress, or child workers dispatched for the change before the first task is ticked. An open or draft PR/MR does not end it | `Continue implementation`, `Dispatch parallel workers`, `Reconcile plan` |
| `5. Verify & MR` | Complete plan with all tasks ticked in a nonempty list or a matching merged PR/MR. Archived or delivered changes stay complete | `Verify against specs` and `Finish & archive` (or `Verify & archive` on the core profile), plus `Continue implementation` if a PR/MR merged with open tasks remaining. Archiving seals the workspace and prevents starting a second task |

Binding and an accepted guided send lock the workspace independently of progress.
A matched change shows its stage before it is bound. A reset returns to `1. Scope`.
A ready or skipped artifact does not finish Scope. A PR/MR tab appears on discovery
without moving the stage. A configured ticket search with unknown status can still
hold verification pending a result. With tracking off or automatic discovery
unavailable, completion needs no request.

At **Verify & MR**, the panel shows “All tasks complete. Ready for verification.”
below the progress bar when the list contains at least one task and every task
is checked. The message disappears after archiving or sealing the workspace.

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
Sections that declare `Files:` are eligible for parallel overlap checks unless
they set `Depends on: serial` (omitting `Depends on:`, setting `Depends on: none`,
or sharing an upstream group such as `Depends on: 1` all remain eligible).
The task count and workflow stage use the same checkboxes as the Tasks tab.
Fenced examples, HTML comments and the Workflow follow-up section are excluded.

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
    "verify": "/opsx:verify {change}"
  },
  "files": { "exclude": ["research"] }
}
```

| Key | Default | Meaning |
|---|---|---|
| `requiredArtifacts` | `proposal.md`, `design.md`, `tasks.md`, `specs` | Fallback artifacts required before `Review plan` when `openspec status` is unavailable (`skip_specs: true` in `.openspec.yaml` skips `specs`) |
| `resumeLine` | none | Regular expression matching the `Next:` paragraph in `tasks.md` |
| `ticket` | none | `pattern` matched against change/branch slug, `key` replacement, optional `url` with `{ticket}` |
| `pullRequests` | `true` (`auto`) | `true` for zero-config branch lookup (`gh` on GitHub / GitHub Enterprise, `glab` on GitLab), `false` to disable, `{ "provider": "gitlab" }` for explicit GitLab branch lookup, or `{ "provider": "github" \| "gitlab", "owner": "example-org", "search": "{ticket} in:title" }` (`owner` is required for GitHub search; `search` defaults to `"{ticket}"`) |
| `procedures` | OpenSpec 2.4 `/opsx:*` commands and built-in prompts | Custom command templates for `init`, `explore`, `newChange`, `continueChange`, `propose`, `ff`, `update`, `apply`, `parallelDispatch`, `verify` and `finish` (`{change}`, `{ticket}`, `{branch}`, `{artifact}`). Defaults adapt `init`, `parallelDispatch` and `finish` when the `orca-openspec` skill is installed. Top-level `apply` and `finish` remain supported. A `task` template from an earlier version is accepted and not used |
| `files.exclude` | none | Subfolders inside a change skipped when scanning change markdown artifacts |
| `runs` | off (`false`) | `true`, `false`, or `{ "file": "agent-runs.jsonl", "folders": ["tmp/agent-runs"] }` |

## Agent time (optional)

Off unless `runs` is set in `openspec/board.json`:

```json
{ "runs": true }
```

```json
{ "runs": { "file": "agent-runs.jsonl", "folders": ["tmp/agent-runs"] } }
```

The worker reads up to the last 20,000 lines of the change's run log. A line is a JSON
object for one agent run; `durationMs` is how long the run took and `task` is the number
of the task it worked on, as written in `tasks.md` (`1.2`). Other fields are ignored, and
a line without a positive `durationMs` is skipped.

The **Tasks** tab then shows two figures:

- **spent so far** is the sum of every run in the log.
- **agent time left** is the number of open tasks at the mean time of a finished task,
  with a range. A task counts as finished once it is checked and the log has a run for
  it. Until the change has three such tasks, the estimate also counts the task times of
  the 30 most recently archived changes and of the `*.jsonl` logs in `folders`. With
  nothing to go by, a dash stands in place of the estimate.

The estimate is a guide: it assumes the open tasks are about as large as the finished
ones.

## Develop

```sh
orca plugin types .
orca plugin validate .
orca plugin test .
orca plugin check .
node scripts/check-html.mjs
openspec validate --all --strict
scripts/check-no-private-refs.sh
```

Type-check with TypeScript 5 and `@types/node` against `tsconfig.json` (`tsc -p .`,
which extends `.orca/types/tsconfig.json`). Without Orca, `scripts/orca-types.sh`
writes the same typings from a pinned Orca release (`1.4.312`). **CI** runs the
private-reference scan, type-check, HTML checks and strict OpenSpec validation (`2.4.1`)
on every pull request and every push to `main`.

The plugin runs directly from source. For browser tests only, use Node 22.13+
and install Playwright and its Chromium browser once.

```sh
npm install --no-save --package-lock=false playwright@1.66.0
npx playwright install chromium
```

`orca plugin test` exercises the presentation logic and worker. Orca's component
checker skips HTML panels. `node scripts/check-html.mjs` opens the manifest entry
in Chromium and tests the DOM, navigation, keyboard controls, form state and
confirmation flow with a simulated host. Requests stay local to the test.
Set `CHROMIUM_PATH` to use an existing browser. Set `PILOT_SHOTS` to an output
directory to capture fixtures in both themes.

On macOS with ImageMagick installed, run `scripts/screenshots.sh` to regenerate the
images in `docs/` from `tests/panel/scenarios.ts` without touching a live workspace.
See [AGENTS.md](AGENTS.md) for repository rules.

### Releasing

Orca installs and updates this plugin from its newest `vX.Y.Z` Git tag, so every
release needs a tag. Raise `version` in `orca-plugin.json` with the change. After
the merge, once **CI** passes on `main`, the **Release tag** workflow runs
`scripts/release-tag.sh` on that commit. The script tags it `v<version>` and pushes
the tag. It does nothing when the tag exists and fails when the version is lower
than the newest tag. Run `scripts/release-tag.sh --dry-run` to see what it would do.

## Licence

MIT
