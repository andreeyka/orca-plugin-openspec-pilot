import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildCommand, buildTargetPrefix } from './apply'
import {
  activeTaskProcedures,
  ARCHIVE,
  countTasks,
  emptyStartProcedures,
  isSkipSpecs,
  listArchivedChanges,
  listChanges,
  listDirectoryMarkdownFiles,
  pilotStepOf,
  resumeLine,
  SUPERPOWERS_BLOCK_REASON,
  taskSections,
  ticketOf,
  type Files
} from './changes'
import { CONFIG_FILE, parseConfig, type BoardConfig } from './config'
import { fallbackChangeStatus, readCliStatus, readCliValidation, type CliChangeStatus, type ValidationIssue } from './openspec-cli'
import { checkPreflight, type PreflightReport } from './preflight'
import type {
  ActiveTaskView,
  ChangeRef,
  ChildWorkerStatus,
  EmptyStartView,
  ProcedureId,
  PullRequest,
  Ticket,
  WorkspaceMode,
  WorkspaceQueryInput,
  WorkspaceSnapshot
} from './protocol'
import { branchPullRequestFinder, mentionsKey, type Runner } from './pull-requests'
import { collectCheckpoints, parseChangeArtifacts } from './spec-parser'
import { changeSpend, changeSpendDetail, parseRuns, spendHistory, type RunRow } from './spend'
import { belongsToChange, isDefaultBaseBranch, resolveWorkspaceTask } from './workspace-task'

export interface Io extends Files {
  run: Runner
  watch(path: string, onChange: () => void): () => void
  homeDir?: string
}

interface WorkspaceStatusInfo {
  state: 'working' | 'permission' | 'done' | 'active' | 'inactive'
}

interface WorkspaceRow {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
  status?: WorkspaceStatusInfo
}

interface Located {
  workspace: WorkspaceRow
  others: WorkspaceRow[]
  root: string
  config: BoardConfig
  problems: string[]
  defaultMode: WorkspaceMode
}

interface CachedTarget {
  change: string
  directory: string
  archived: boolean
  ticket: Ticket | null
}

const OPENSPEC = 'openspec'
const RUNS_EXTENSION = '.jsonl'
const DRIFT_THRESHOLD_MS = 2_000
const GIT_TIMEOUT_MS = 5_000
const READY_AGENT_STATES = new Set(['waiting', 'done'])

const isLocal = (workspace: WorkspaceRow): boolean => workspace.hostId === null || workspace.hostId === 'local'

function pickFocused(
  workspaces: WorkspaceRow[],
  workspaceId: string | undefined,
  branch: string,
  displayName: string
): WorkspaceRow | string {
  if (workspaceId) {
    const byId = workspaces.find((w) => w.id === workspaceId)
    if (byId) {
      return byId
    }
  }
  const named = workspaces.filter((w) => w.name === displayName)
  const exact = named.filter((w) => (w.branch ?? '') === branch)
  const candidates =
    exact.length > 0 ? exact : named.length > 0 ? named : workspaces.filter((w) => (w.branch ?? '') === branch)
  const paths = new Set(candidates.map((w) => w.path))
  if (paths.size === 1) {
    return candidates[0]
  }
  return paths.size === 0
    ? 'Orca did not list the focused workspace'
    : 'Several workspaces match the focused one, so the panel cannot tell which folder to read'
}

function parsePorcelainPaths(output: string | null): string[] {
  if (!output) {
    return []
  }
  const paths: string[] = []
  for (const rawLine of output.split('\n')) {
    if (rawLine.length < 4) {
      continue
    }
    let pathPart = rawLine.slice(3).trim()
    const arrow = pathPart.indexOf(' -> ')
    if (arrow !== -1) {
      pathPart = pathPart.slice(arrow + 4).trim()
    }
    pathPart = pathPart.replace(/^"+|"+$/g, '')
    if (pathPart) {
      paths.push(pathPart)
    }
  }
  return paths
}

function parseLinePaths(output: string | null): string[] {
  if (!output) {
    return []
  }
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function childWorkersOf(located: Located, change: string, ticket: Ticket | null): ChildWorkerStatus[] {
  return located.others
    .filter((other) => {
      if (other.path === located.workspace.path) {
        return false
      }
      if (belongsToChange({ name: other.name, branch: other.branch }, { name: change, ticket })) {
        return true
      }
      if (
        located.workspace.projectId &&
        other.projectId === located.workspace.projectId &&
        !isDefaultBaseBranch(located.workspace.branch) &&
        other.branch &&
        !isDefaultBaseBranch(other.branch)
      ) {
        return mentionsKey(other.branch, change) || (ticket !== null && mentionsKey(other.branch, ticket.key))
      }
      return false
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((other) => ({
      id: other.id,
      name: other.name,
      branch: other.branch,
      state: other.status?.state ?? 'active'
    }))
}

export function register(orca: OrcaWorkerApi, io: Io): () => void {
  const homeDir = io.homeDir ?? homedir()
  const prFinder = branchPullRequestFinder(io.run)
  const cliCache = new Map<
    string,
    { signature: string; status: CliChangeStatus | null; validation: { valid: boolean; issues: ValidationIssue[] } | null }
  >()

  let current: {
    located: Located
    targets: Map<string, CachedTarget>
    emptyStart: EmptyStartView | null
    task: ActiveTaskView | null
    preflight: PreflightReport | null
  } | null = null
  let watched: { path: string; stop: () => void } | null = null

  function watchPath(path: string): void {
    if (watched?.path === path) {
      return
    }
    watched?.stop()
    watched = { path, stop: io.watch(path, () => orca.panels.post('board.changed', { at: Date.now() })) }
  }

  async function readDefaultMode(): Promise<WorkspaceMode> {
    try {
      const value = await orca.settings.get('defaultMode')
      return value === 'free' ? 'free' : 'pilot'
    } catch {
      return 'pilot'
    }
  }

  async function locate(): Promise<Located | string> {
    const context = await orca.host.call('workspace.readContext')
    if (!context) {
      return 'No workspace is focused'
    }
    const [{ workspaces }, defaultMode] = await Promise.all([
      orca.host.call('workspace.list', { includeStatus: true }),
      readDefaultMode()
    ])
    const focused = pickFocused(workspaces, context.workspaceId, context.branch, context.displayName)
    if (typeof focused === 'string') {
      return focused
    }
    if (!isLocal(focused)) {
      return 'Workspaces on another host are not supported yet'
    }
    const effectiveBranch = focused.branch ?? (context.branch || null)
    const workspace: WorkspaceRow = { ...focused, branch: effectiveBranch }
    const root = `${workspace.path}/${OPENSPEC}`
    const { config, problems } = parseConfig(await io.text(`${root}/${CONFIG_FILE}`))
    const others = workspaces.filter((w) => w.id !== workspace.id && isLocal(w))
    return { workspace, others, root, config, problems, defaultMode }
  }

  async function readGitChangesState(workspace: WorkspaceRow): Promise<{ dirtyPaths: string[]; touchedPaths: string[] }> {
    const porcelain = await io.run(
      'git',
      ['status', '--porcelain', '--untracked-files=all', '--', 'openspec/changes'],
      { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
    )
    const dirtyPaths = parsePorcelainPaths(porcelain)
    if (isDefaultBaseBranch(workspace.branch)) {
      return { dirtyPaths, touchedPaths: dirtyPaths }
    }
    const committed = await io.run(
      'git',
      ['show', '--pretty=format:', '--name-only', 'HEAD', '--', 'openspec/changes'],
      { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
    )
    const touched = [...new Set([...dirtyPaths, ...parseLinePaths(committed)])]
    return { dirtyPaths, touchedPaths: touched }
  }

  async function readChangeTimes(baseDir: string, mdFiles: string[]): Promise<{ signature: string; tasksOlderThanSpecs: boolean }> {
    if (!io.mtime) {
      return { signature: mdFiles.join('|'), tasksOlderThanSpecs: false }
    }
    const times = await Promise.all(mdFiles.map(async (file) => [file, await io.mtime!(  `${baseDir}/${file}`)] as const))
    const signature = times.map(([file, at]) => `${file}:${at ?? 0}`).join('|')
    const tasksAt = times.find(([file]) => file === 'tasks.md')?.[1] ?? null
    const specTimes = times
      .filter(([file]) => file === 'proposal.md' || file === 'design.md' || file.startsWith('specs/'))
      .map(([, at]) => at)
      .filter((at): at is number => typeof at === 'number')
    const maxSpecAt = specTimes.length > 0 ? Math.max(...specTimes) : null
    const tasksOlderThanSpecs =
      tasksAt !== null && maxSpecAt !== null && maxSpecAt - tasksAt > DRIFT_THRESHOLD_MS
    return { signature, tasksOlderThanSpecs }
  }

  async function resolveCliChecks(
    located: Located,
    change: string,
    archived: boolean,
    mdFiles: string[],
    skipSpecs: boolean,
    signature: string,
    openspecCliAvailable: boolean
  ): Promise<{ status: CliChangeStatus; validation: { valid: boolean; issues: ValidationIssue[] } | null }> {
    const fallback = fallbackChangeStatus(mdFiles, located.config.requiredArtifacts, skipSpecs)
    if (archived || !openspecCliAvailable) {
      return { status: fallback, validation: null }
    }
    const cacheKey = `${located.workspace.path}\n${change}`
    const cached = cliCache.get(cacheKey)
    if (cached && cached.signature === signature && cached.status) {
      return { status: cached.status, validation: cached.validation }
    }
    const [cliStatus, validation] = await Promise.all([
      readCliStatus(io.run, located.workspace.path, change),
      readCliValidation(io.run, located.workspace.path, change)
    ])
    const status = cliStatus ?? fallback
    cliCache.set(cacheKey, { signature, status, validation })
    return { status, validation }
  }

  async function activeAgentKind(preferred?: string | null): Promise<string | null> {
    if (preferred !== undefined) {
      return preferred
    }
    try {
      const { agents } = await orca.host.call('agents.list')
      return agents[0]?.agent ?? null
    } catch {
      return null
    }
  }

  async function snapshot(
    query: WorkspaceQueryInput | undefined,
    searchPullRequests: { fresh: boolean } | null
  ): Promise<WorkspaceSnapshot> {
    const located = await locate()
    if (typeof located === 'string') {
      current = null
      return {
        workspaceId: null,
        workspaceName: null,
        branch: null,
        defaultMode: 'pilot',
        preflight: null,
        availableChanges: [],
        emptyStart: null,
        task: null,
        problems: [located],
        spendEnabled: false,
        pullRequestsPending: false,
        checkedAt: Date.now()
      }
    }

    const agent = await activeAgentKind(query?.agent)
    const [rootEntries, activeList, archivedDirs, preflight, gitState] = await Promise.all([
      io.list(located.root),
      listChanges(io, located.root),
      listArchivedChanges(io, located.root),
      checkPreflight({ io, workspacePath: located.workspace.path, homeDir, agent }),
      readGitChangesState(located.workspace)
    ])

    const hasOpenspecRoot = rootEntries !== null || activeList !== null
    const activeChanges = activeList ?? []
    if (hasOpenspecRoot) {
      watchPath(activeList !== null ? `${located.root}/changes` : located.root)
    }

    const resolved = resolveWorkspaceTask({
      workspaceName: located.workspace.name,
      branch: located.workspace.branch,
      selectedChange: query?.selectedChange ?? null,
      hasOpenspecRoot,
      activeChanges,
      archivedDirs,
      branchTouchedPaths: gitState.touchedPaths,
      config: located.config
    })

    const targets = new Map<string, CachedTarget>()
    for (const name of activeChanges) {
      targets.set(name, {
        change: name,
        directory: `changes/${name}`,
        archived: false,
        ticket: ticketOf(name, located.config)
      })
    }

    if (resolved.kind === 'empty') {
      const procedures = emptyStartProcedures({
        hasOpenspecRoot: resolved.hasOpenspecRoot,
        suggestedSlug: resolved.suggestedSlug,
        ticket: resolved.ticket,
        branch: located.workspace.branch,
        config: located.config,
        preflight,
        agent
      })
      const emptyStart: EmptyStartView = {
        suggestedSlug: resolved.suggestedSlug,
        ticket: resolved.ticket,
        hasOpenspecRoot: resolved.hasOpenspecRoot,
        procedures
      }
      current = { located, targets, emptyStart, task: null, preflight }
      return {
        workspaceId: located.workspace.id,
        workspaceName: located.workspace.name,
        branch: located.workspace.branch,
        defaultMode: located.defaultMode,
        preflight,
        availableChanges: resolved.inheritedChanges,
        emptyStart,
        task: null,
        problems: located.problems,
        spendEnabled: located.config.runs !== null,
        pullRequestsPending: false,
        checkedAt: Date.now()
      }
    }

    const archived = resolved.kind === 'archived'
    const directory = archived ? `changes/${resolved.archiveDir}` : `changes/${resolved.change}`
    const fullDir = `${located.root}/${directory}`
    const ticket = ticketOf(resolved.change, located.config)
    targets.set(resolved.change, { change: resolved.change, directory, archived, ticket })

    const [listedFiles, metaText, proposalText, designText, tasksText, runsText] = await Promise.all([
      listDirectoryMarkdownFiles(io, fullDir, located.config.exclude),
      io.text(`${fullDir}/.openspec.yaml`),
      io.text(`${fullDir}/proposal.md`),
      io.text(`${fullDir}/design.md`),
      io.text(`${fullDir}/tasks.md`),
      located.config.runs ? io.text(`${fullDir}/${located.config.runs.file}`) : null
    ])

    const specPaths = listedFiles.files.filter((file) => file.startsWith('specs/') && file.endsWith('.md'))
    const specFiles = await Promise.all(
      specPaths.map(async (path) => ({ path, text: (await io.text(`${fullDir}/${path}`)) ?? '' }))
    )

    const prQuery = {
      workspacePath: located.workspace.path,
      branch: located.workspace.branch,
      ticket,
      config: located.config.pullRequestsConfig
    }
    let pullRequests: PullRequest[] | null = null
    let pullRequestsUnknown = false
    let pullRequestsPending = false
    if (searchPullRequests) {
      const found = await prFinder.find({ ...prQuery, fresh: searchPullRequests.fresh })
      pullRequests = found.pullRequests
      pullRequestsUnknown = found.unknown
    } else {
      const cachedPrs = prFinder.remembered(prQuery)
      pullRequests = cachedPrs.pullRequests
      pullRequestsUnknown = cachedPrs.unknown
      pullRequestsPending = cachedPrs.pending
    }

    const skipSpecs = isSkipSpecs(metaText)
    const { signature, tasksOlderThanSpecs } = await readChangeTimes(fullDir, listedFiles.files)
    const { status, validation } = await resolveCliChecks(
      located,
      resolved.change,
      archived,
      listedFiles.files,
      skipSpecs,
      signature,
      preflight.openspecCli
    )

    const parsed = parseChangeArtifacts({
      proposal: proposalText,
      design: designText,
      tasks: tasksText,
      specs: specFiles
    })
    const planDirty =
      !archived && gitState.dirtyPaths.some((path) => path.startsWith(`${OPENSPEC}/${directory}/`))
    const checkpoints = archived
      ? []
      : collectCheckpoints({
          parsed,
          hasTasksFile: tasksText !== null,
          skipSpecs,
          validation,
          planDirtyForParallel: planDirty,
          tasksOlderThanSpecs
        })

    const tasks = tasksText ? countTasks(tasksText) : { done: 0, total: 0 }
    const step = pilotStepOf({
      archived,
      isPlanningComplete: status.isPlanningComplete,
      tasks,
      pullRequests,
      pullRequestsUnknown
    })
    const procedures = activeTaskProcedures({
      change: resolved.change,
      archived,
      step,
      status,
      tasks,
      checkpoints,
      parsed,
      planDirty,
      ticket,
      branch: located.workspace.branch,
      config: located.config,
      preflight,
      agent
    })

    const task: ActiveTaskView = {
      change: resolved.change,
      archived,
      directory,
      step,
      schemaName: status.schemaName,
      artifacts: status.artifacts,
      tasks,
      resume: resumeLine(tasksText, located.config.resumeLine),
      ticket,
      pullRequests,
      pullRequestsUnknown,
      spend: runsText === null ? null : changeSpend(parseRuns(runsText)),
      checkpoints,
      parsed,
      procedures,
      childWorkers: childWorkersOf(located, resolved.change, ticket)
    }

    current = { located, targets, emptyStart: null, task, preflight }
    return {
      workspaceId: located.workspace.id,
      workspaceName: located.workspace.name,
      branch: located.workspace.branch,
      defaultMode: located.defaultMode,
      preflight,
      availableChanges: resolved.available,
      emptyStart: null,
      task,
      problems: located.problems,
      spendEnabled: located.config.runs !== null,
      pullRequestsPending,
      checkedAt: Date.now()
    }
  }

  async function historyRows(located: Located, file: string, folders: string[]): Promise<RunRow[]> {
    const changesPath = `${located.root}/changes`
    const active = (await listChanges(io, located.root)) ?? []
    const archived = (await listArchivedChanges(io, located.root)).map((name) => `${ARCHIVE}/${name}`)
    const paths = [...active, ...archived].map((name) => `${changesPath}/${name}/${file}`)
    for (const folder of folders) {
      const entries = (await io.list(`${located.workspace.path}/${folder}`)) ?? []
      for (const entry of entries) {
        if (!entry.directory && entry.name.endsWith(RUNS_EXTENSION)) {
          paths.push(`${located.workspace.path}/${folder}/${entry.name}`)
        }
      }
    }
    const texts = await Promise.all(paths.map((path) => io.text(path)))
    return texts.flatMap((text) => (text === null ? [] : parseRuns(text)))
  }

  async function ensureCurrent(workspaceId: string, preferredChange?: string): Promise<typeof current> {
    if (!current || current.located.workspace.id !== workspaceId) {
      await snapshot({ selectedChange: preferredChange ?? null }, null)
    }
    if (current && current.located.workspace.id === workspaceId) {
      if (preferredChange && !current.targets.has(preferredChange)) {
        await snapshot({ selectedChange: preferredChange }, null)
      }
      return current?.located.workspace.id === workspaceId ? current : null
    }
    return null
  }

  async function targetOf(ref: ChangeRef): Promise<{ located: Located; target: CachedTarget } | null> {
    const state = await ensureCurrent(ref.workspaceId, ref.change)
    const target = state?.targets.get(ref.change)
    return state && target ? { located: state.located, target } : null
  }

  async function fileOf(ref: ChangeRef, path: string): Promise<{ located: Located; relativePath: string } | null> {
    const found = await targetOf(ref)
    if (!found) {
      return null
    }
    const fullDir = `${found.located.root}/${found.target.directory}`
    const { files } = await listDirectoryMarkdownFiles(io, fullDir, found.located.config.exclude)
    if (files.includes(path)) {
      return { located: found.located, relativePath: `${found.target.directory}/${path}` }
    }
    if (path === 'specs') {
      const firstSpec = files.find((candidate) => candidate.startsWith('specs/'))
      if (firstSpec) {
        return { located: found.located, relativePath: `${found.target.directory}/${firstSpec}` }
      }
    }
    return null
  }

  async function resolveReadyTerminal(
    terminalId: string
  ): Promise<{ agent: string | null } | { error: string }> {
    const { agents } = await orca.host.call('agents.list')
    const chosen = agents.find((agent) => agent.terminalId === terminalId)
    if (!chosen) {
      return { error: 'That agent terminal is gone' }
    }
    if (!READY_AGENT_STATES.has(chosen.state)) {
      return { error: `The agent is ${chosen.state}; wait until it stops` }
    }
    return { agent: chosen.agent }
  }

  orca.panels.handle('workspace.get', async (input) => snapshot(input, null))

  orca.panels.handle('workspace.pullRequests', async (input) =>
    snapshot(input, { fresh: input?.fresh === true })
  )

  orca.panels.handle('change.files', async (ref) => {
    const found = await targetOf(ref)
    return found
      ? listDirectoryMarkdownFiles(io, `${found.located.root}/${found.target.directory}`, found.located.config.exclude)
      : { files: [], truncated: false }
  })

  orca.panels.handle('change.read', async (ref) => {
    const file = await fileOf(ref, ref.path)
    return { text: file ? await io.text(`${file.located.root}/${file.relativePath}`) : null }
  })

  orca.panels.handle('change.edit', async (ref) => {
    const file = await fileOf(ref, ref.path)
    if (!file) {
      return { opened: false, message: 'That file is not part of this workspace change' }
    }
    await orca.host.call('editor.open', {
      workspaceId: file.located.workspace.id,
      path: `${OPENSPEC}/${file.relativePath}`
    })
    return { opened: true, message: `Opened ${ref.path}` }
  })

  orca.panels.handle('procedure.run', async ({ workspaceId, change, procedure, terminalId }) => {
    const terminal = await resolveReadyTerminal(terminalId)
    if ('error' in terminal) {
      return { sent: false, message: terminal.error }
    }
    const freshSnap = await snapshot({ agent: terminal.agent, selectedChange: change }, null)
    if (freshSnap.workspaceId !== workspaceId || !current) {
      return { sent: false, message: 'The focused workspace changed; refresh the panel' }
    }
    if (freshSnap.preflight?.superpowers) {
      return { sent: false, message: SUPERPOWERS_BLOCK_REASON }
    }
    let actions: typeof freshSnap.emptyStart extends null ? never : NonNullable<typeof freshSnap.emptyStart>['procedures'] = []
    if (freshSnap.task) {
      if (change !== null && freshSnap.task.change !== change) {
        return { sent: false, message: 'That change is not the active task of this workspace' }
      }
      actions = freshSnap.task.procedures
    } else if (freshSnap.emptyStart) {
      if (change !== null && change !== freshSnap.emptyStart.suggestedSlug) {
        return { sent: false, message: 'That change is not active in this workspace' }
      }
      actions = freshSnap.emptyStart.procedures
    } else {
      return { sent: false, message: 'No active workspace task is ready for procedures' }
    }

    const chosen = actions.find((action) => action.id === procedure)
    if (!chosen) {
      return { sent: false, message: `Procedure "${procedure}" is not available at this stage` }
    }
    if (chosen.disabledReason) {
      return { sent: false, message: chosen.disabledReason }
    }
    const { accepted } = await orca.host.call('terminal.sendText', {
      terminalId,
      text: chosen.previewCommand,
      enter: true
    })
    return {
      sent: accepted,
      message: accepted ? `Sent ${chosen.previewCommand}` : 'Orca did not accept the text'
    }
  })

  orca.panels.handle('task.run', async ({ workspaceId, change, task, terminalId }) => {
    const terminal = await resolveReadyTerminal(terminalId)
    if ('error' in terminal) {
      return { sent: false, message: terminal.error }
    }
    const state = await ensureCurrent(workspaceId, change)
    if (!state || !state.task || state.task.change !== change || state.task.archived) {
      return { sent: false, message: 'That task does not belong to the active change of this workspace' }
    }
    const preflight = await checkPreflight({
      io,
      workspacePath: state.located.workspace.path,
      homeDir,
      agent: terminal.agent
    })
    if (preflight.superpowers) {
      return { sent: false, message: SUPERPOWERS_BLOCK_REASON }
    }
    const text = await io.text(`${state.located.root}/${state.task.directory}/tasks.md`)
    const open = taskSections(text ?? '').some((section) =>
      section.tasks.some((item) => !item.done && item.text === task)
    )
    if (!open) {
      return { sent: false, message: 'That task is not an open task of this change any more' }
    }
    const built = buildCommand(
      state.located.config.procedures.task,
      {
        change,
        ticket: state.task.ticket,
        task,
        branch: state.located.workspace.branch ?? 'HEAD'
      },
      terminal.agent
    )
    if ('refused' in built) {
      return { sent: false, message: built.refused }
    }
    const { accepted } = await orca.host.call('terminal.sendText', { terminalId, text: built.text, enter: true })
    return { sent: accepted, message: accepted ? `Sent ${built.text}` : 'Orca did not accept the text' }
  })

  orca.panels.handle('chat.target', async ({ workspaceId, change, file, item, terminalId }) => {
    const terminal = await resolveReadyTerminal(terminalId)
    if ('error' in terminal) {
      return { sent: false, focused: false, message: terminal.error }
    }
    const resolvedFile = await fileOf({ workspaceId, change }, file)
    if (!resolvedFile) {
      return { sent: false, focused: false, message: 'That file is not part of this workspace change' }
    }
    const target = current?.targets.get(change)
    if (!target) {
      return { sent: false, focused: false, message: 'That change is not active in this workspace' }
    }
    const fileWithinChange = resolvedFile.relativePath.slice(target.directory.length + 1)
    const built = buildTargetPrefix(target.directory, fileWithinChange, item ?? null)
    if ('refused' in built) {
      return { sent: false, focused: false, message: built.refused }
    }
    const { accepted } = await orca.host.call('terminal.sendText', {
      terminalId,
      text: built.text,
      enter: false
    })
    if (!accepted) {
      return { sent: false, focused: false, message: 'Orca did not accept the text' }
    }
    let focused = false
    if (orca.host.has('terminal.focus')) {
      try {
        focused = (await orca.host.call('terminal.focus', { terminalId })).focused
      } catch {
        focused = false
      }
    }
    return { sent: true, focused, message: `Prepared ${fileWithinChange} in chat` }
  })

  orca.panels.handle('change.spend', async (ref) => {
    const found = await targetOf(ref)
    const runs = found?.located.config.runs
    const text =
      found && runs ? await io.text(`${found.located.root}/${found.target.directory}/${runs.file}`) : null
    return { spend: text === null ? null : changeSpendDetail(parseRuns(text)) }
  })

  orca.panels.handle('spend.history', async () => {
    const located = await locate()
    const runs = typeof located === 'string' ? null : located.config.runs
    return {
      history:
        typeof located === 'string' || !runs
          ? null
          : spendHistory(await historyRows(located, runs.file, runs.folders))
    }
  })

  return () => {
    watched?.stop()
    watched = null
  }
}
