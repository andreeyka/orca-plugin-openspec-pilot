# Design

## Context

See `proposal.md` for motivation. `OpenSpec Pilot` runs as an Orca `trusted-worker` (`src/worker.ts` + `src/handlers.ts`) paired with a declarative components panel (`src/panel.tsx`). By project rule (`AGENTS.md`), the worker is strictly read-only on the repository disk and already possesses the `storage:own` and `settings:own` capabilities in `orca-plugin.json`.

Currently:
1. `readGitChangesState` runs `git show --name-only HEAD -- openspec/changes`, which forgets a branch-archived change as soon as one follow-up commit lands or if the archive folder is deleted from the working tree.
2. `orca-plugin.json` exposes a `defaultMode` string enum (`pilot` / `free`) and `src/panel.tsx` renders an always-available mode `<Select>` plus an active-change switcher `<Select>`, allowing a workspace session to abandon OpenSpec mid-plan or switch to a second change after finishing the first.
3. `src/panel.tsx` still mounts a legacy `Files` tab (`change.files` / `change.read`) and ignores `agents.list` rows where `terminalId === null` (Orca's native chat pane).

## Goals / Non-Goals

**Goals:**
- Enforce a strict one-way lifecycle ratchet per Orca workspace: **Pre-start** (`OpenSpec` switch active, initialized from boolean `openspecByDefault = true`) → **Locked active task** (switch hidden, bound to at most one change) → **Sealed completed workspace** (stays in `5. Verify & MR`, refuses starting or binding a second OpenSpec task).
- Retain completed/archived branch tasks across any number of follow-up commits and even when `openspec/changes/archive/<entry>` is later deleted from disk.
- Remove `FilesTab`, free-mode file browsing, `change.files`, and `change.read` completely.
- Support native Orca chat-pane agents (`terminalId: null`) across preflight checks, command translation, and copy-ready `CodeView` command/pointer output.

**Non-Goals:**
- Adding an in-panel repository-wide `openspec/specs/` browser (explicitly deferred; artifact viewing/editing belongs in Orca's editor via `Open in editor`).
- Writing lock files into the user's Git repository (all workspace lock state lives in Orca's plugin-private `orca.storage`).

## Decisions

### 1. Boolean `openspecByDefault` setting and pre-start `Switch`
- **Choice**: Replace `contributes.settings[0]` (`defaultMode` string enum) in `orca-plugin.json` with:
  - `key`: `"openspecByDefault"`, `type`: `"boolean"`, `default`: `true`, `title`: `"Make OpenSpec the default workflow"`.
  - In `src/panel.tsx`, render `<Switch label="OpenSpec" checked={enabled} onChange={...} />` in the top-right header row alongside a compact `<IconButton icon="refresh" label="Refresh" />` **only** when `!snap.sessionLocked`.
  - Once `snap.sessionLocked` is `true`, replace the `<Switch>` with a non-interactive `<Badge tone={snap.workspaceSealed ? 'success' : 'accent'}>OpenSpec</Badge>` (and ignore any stale persisted `openspecEnabled = false` atom for that workspace).
- **Alternatives considered**: Keeping the `OpenSpec Pilot | Free chat` `<Select>` and disabling options after start. Rejected because an enum dropdown looks heavy in both Orca's plugin settings and the panel header, and "Free chat" is not a separate workflow—only the unlocked state before OpenSpec starts.

### 2. Two-source single-task lock: `orca.storage` + full-branch Git history (`<base>..HEAD`)
- **Choice**:
  - **Plugin-private workspace lock (`orca.storage`)**: Store a compact JSON record under `workspace-lock:${workspaceId}`:
    ```ts
    export interface WorkspaceLockRecord {
      lockedAt: number
      boundChange: string | null
      completedChange: string | null
    }
    ```
    - Triggering `procedure.run` on `1. Start` (`init`, `explore`, `new`, `propose`) or explicitly binding an unclaimed active change records `lockedAt` immediately (`boundChange` is set for `new`/`propose`/explicit bind, and remains `null` during `init`/`explore` until the workspace's first change folder appears, at which point `snapshot()` binds `boundChange` to it).
    - Resolving an `active` change on a non-base workspace sets `lockedAt` and `boundChange` automatically.
    - Resolving an `archived` / branch-completed change (or seeing a previously `boundChange` move out of `openspec/changes/` into `openspec/changes/archive/` or `<base>..HEAD` archive/spec history, or reach a `merged` PR/MR) sets `completedChange` and marks `workspaceSealed: true`.
  - **Full-branch Git history (`readGitChangesState`)**:
    - On non-default branches (`!isDefaultBaseBranch(branch)`), resolve the first existing base ref from `refs/remotes/origin/HEAD`, `refs/remotes/origin/main`, `refs/remotes/origin/master`, `refs/remotes/origin/develop`, `refs/heads/main`, `refs/heads/master`, `refs/heads/develop` via `git for-each-ref`, then run `git log --pretty=format: --name-only <baseRef>..HEAD -- openspec/changes openspec/specs` (falling back to `git show --pretty=format: --name-only HEAD -- openspec/changes openspec/specs` when no base ref exists), unioned with `git status --porcelain --untracked-files=all -- openspec/changes openspec/specs`.
    - Extract both active/on-disk archived changes and **history-archived changes** (`openspec/changes/archive/<date>-<slug>/...` touched anywhere in `<baseRef>..HEAD`, even if the archive folder was later deleted from disk, or `openspec/specs/<cap>/spec.md` delivered on `<baseRef>..HEAD` when no active change remains).
  - **Sealed guard enforcement**:
    - Once `completedChange` is established (from `orca.storage` or branch archive/spec history), `resolveWorkspaceTask` always resolves to that completed change (`archived: true`, `sealed: true`, `step: 'verify-finish'`, `procedures: []`).
    - If a developer creates an unrelated second folder under `openspec/changes/<second>` in a sealed workspace, the workspace stays sealed on `completedChange`, surfaces a warning in `problems` / callout instructing them to open a new Orca workspace, and `procedure.run` / `task.run` in `src/handlers.ts` hard-refuse all execution requests.
    - On default base branches (`main`, `master`, `develop`), historical archives are never auto-bound unless a lock record was explicitly created for that workspace.
- **Alternatives considered**: Relying solely on `orca.storage` without `<base>..HEAD` Git inspection. Rejected because workspaces that already completed an OpenSpec change before installing or reloading the plugin (such as a branch with post-archive commits or deleted archive files) must also resolve accurately to `5. Verify & MR` without reverting to `1. Start`.

### 3. Native Orca chat-pane agents (`terminalId: null`)
- **Choice**:
  - In `src/panel.tsx` `loadAgents()`, include agents from `agents.list` with `terminalId: null` using synthetic selector values (`chat:${agent.sessionId ?? index}`), labeled `<Kind> (chat), <state>` so single native-chat workspaces auto-select their running agent instead of reporting `"No agent runs"`.
  - Extend `procedure.run`, `task.run`, and `chat.target` inputs to accept `terminalId: string | null` and `agent?: string | null`, and extend their outputs with optional `preparedText?: string | null`.
  - When `terminalId === null`, the worker executes the exact same validations (Superpowers preflight block, stage/seal verification, allowlisted file check, control-character refusal via `buildCommand` / `buildTargetPrefix`) and persists the one-way session lock in `orca.storage`, returning `{ sent: false, preparedText, message }` so the panel displays a dismissible `CodeView` card ready to copy into the Orca chat pane.
- **Alternatives considered**: Synthesizing a shell terminal via `terminal.create` when `terminalId === null`. Rejected because opening an unexpected background CLI agent when the user is already conversing in Orca's native chat pane would duplicate sessions and break context.

### 4. Removing the legacy `Files` tab
- **Choice**: Delete `FilesTab`, `freeFilesOpen`, `change.files`, and `change.read`, and rename the `Overview & Specs` tab label to `Specs` alongside `Tasks` (and `Agent runs` when `task.spend !== null`). All raw markdown viewing and editing uses the existing allowlisted `change.edit` (`Open in editor`) action on `Proposal`, `RequirementCard`, `Design`, `Points to review`, and `Tasks`.

## Risks / Trade-offs

- **[Risk] Developer runs `Explore` by accident and wants to disable OpenSpec in that workspace** → Mitigation: That is the explicit product invariant ("once dialogue/planning starts in this session, it locks"). Creating a fresh Orca worktree takes one click if they want an untracked scratch workspace.
- **[Risk] Repository has a non-standard base branch name (e.g., `release/2026`)** → Mitigation: `git for-each-ref` checks `refs/remotes/origin/HEAD` first (which points to whatever default branch the remote uses), then common base names, and gracefully falls back to `HEAD` + `orca.storage` lock state.
- **[Risk] Archived directory was deleted on disk after `openspec archive` commit** → Mitigation: When `archiveDir` no longer exists on disk, `handlers.ts` constructs the sealed `ActiveTaskView` (`archived: true`, `sealed: true`, `step: 'verify-finish'`, `procedures: []`) without failing on missing markdown files, keeping the workspace sealed at step 5.
