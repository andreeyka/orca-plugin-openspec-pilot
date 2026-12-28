import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildTargetPrefix, composeMessage } from '../shared/apply'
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
  ticketOf,
  type Files
} from '../openspec/changes'
import { CONFIG_FILE, parseConfig, type BoardConfig, type RunsRule } from '../openspec/config'
import { createTranslator, resolveLocale, t, type Locale, type MessageKey, type Translate } from '../shared/i18n/index'
import {
  artifactViews,
  fallbackChangeStatus,
  readCliStatus,
  readCliValidation,
  type ArtifactNode,
  type CliChangeStatus,
  type ValidationIssue
} from '../openspec/cli'
import { checkPreflight } from '../openspec/preflight'
import { agentBlocker, instructionFor } from '../shared/message'
import { agentModels, chatContext, editorLine, isSessionId, openFileAtLine, ORCA_CLI, orcaWorkspaceKey, sendToChat } from './orca-chat'
import { isRecord } from '../shared/json'
import { registerPluginUpdate, type PluginAbout } from './plugin-update'
import { CONFIRM_MODES, requestsPlan, sameFocus, sameTarget, targetInFocus } from '../shared/protocol'
import type {
  ActiveTaskView,
  ChatContext,
  ChatFocus,
  AgentModel,
  ChangeRef,
  ChatContextInput,
  ChildWorkerStatus,
  ConfirmMode,
  EmptyStartView,
  PullRequest,
  ChatSnapshot,
  MessageTarget,
  PilotTarget,
  ProcedureId,
  SendMessage,
  SendResult,
  Ticket,
  WorkspaceLockRecord,
  WorkspaceMissing,
  WorkspaceQueryInput,
  WorkspaceSnapshot
} from '../shared/protocol'
import { branchPullRequestFinder, type Runner } from '../shared/pull-requests'
import { collectCheckpoints, parseChangeArtifacts } from '../openspec/spec-parser'
import { parseRuns, taskDurations, wantsHistory, workTime } from '../shared/work-time'
import {
  archivesOfChange,
  belongsToChange,
  isDefaultBaseBranch,
  resolveWorkspaceTask,
  type ResolvedTask
} from '../openspec/workspace-task'

export interface Io extends Files {
  readFocus(workspace: string): Promise<ChatFocus>
  run: Runner
  watch(path: string, onChange: () => void): () => void
  homeDir?: string
  /** The running plugin's own version and repository; tests replace it. */
  plugin?: PluginAbout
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
  openspecByDefault: boolean
  confirmBeforeSend: ConfirmMode
}

/** Why no workspace was located: `missing` names a normal state the panel shows as a placeholder;
 *  null is a problem it shows as a warning. */
interface Unlocated {
  message: string
  missing: WorkspaceMissing | null
}

const isUnlocated = <T extends object>(value: T | Unlocated): value is Unlocated => 'missing' in value

interface CachedTarget {
  change: string
  directory: string | null
  archived: boolean
  ticket: Ticket | null
}

interface GitChanges {
  dirtyPaths: string[]
  committedPaths: string[]
}

interface TaskState {
  lock: WorkspaceLockRecord | null
  archivedDirs: string[]
  git: GitChanges
  resolved: ResolvedTask
}

const OPENSPEC = 'openspec'
const RUNS_EXTENSION = '.jsonl'
// Other changes' run logs change rarely, so their task durations are read at most this often.
const HISTORY_TTL_MS = 5 * 60_000
// Only the most recent archived changes say how long a task takes now.
const HISTORY_CHANGES = 30
const LOCK_PREFIX = 'workspace-lock:'
const DRIFT_THRESHOLD_MS = 2_000
const GIT_TIMEOUT_MS = 5_000
const MODELS_TTL_MS = 5 * 60_000
// A missing listing is often a provider that is still answering, so ask again soon.
const MODELS_RETRY_MS = 30_000

const BASE_REF_CANDIDATES = [
  'refs/remotes/origin/HEAD',
  'refs/remotes/origin/main',
  'refs/remotes/origin/master',
  'refs/remotes/origin/develop',
  'refs/heads/main',
  'refs/heads/master',
  'refs/heads/develop'
]

const SEALED_FALLBACK_ARTIFACTS: ArtifactNode[] = [
  { id: 'proposal', status: 'done', requires: [] },
  { id: 'specs', status: 'done', requires: ['proposal'] },
  { id: 'design', status: 'done', requires: ['proposal'] },
  { id: 'tasks', status: 'done', requires: ['specs', 'design'] }
]

const isLocal = (workspace: WorkspaceRow): boolean => workspace.hostId === null || workspace.hostId === 'local'

type PlanInputs = Pick<WorkspaceSnapshot, 'branch' | 'sessionLocked'> & (
  | Pick<EmptyStartView, 'suggestedSlug' | 'hasOpenspecRoot'>
  | (Pick<ActiveTaskView, 'change' | 'step' | 'strictValidation'> & { documents: string })
)

export function planRevision(inputs: PlanInputs): string {
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
}

function pickFocused(
  workspaces: WorkspaceRow[],
  truncated: boolean,
  workspaceId: string | undefined,
  branch: string,
  displayName: string,
  locale?: Locale
): WorkspaceRow | Unlocated {
  const tr = createTranslator(locale)
  const problem = (key: MessageKey): Unlocated => ({ message: tr(key), missing: null })
  if (workspaceId) {
    const listed = workspaces.find((w) => w.id === workspaceId)
    if (listed) {
      return listed
    }
    // `workspace.list` reads this computer's Orca, so a workspace focused on a paired Orca server
    // has an id but no row. Only a complete list shows that the workspace is not here.
    return truncated ? problem('worker.workspaceNotListed') : notLocal(tr)
  }
  const named = workspaces.filter((w) => w.name === displayName)
  const exact = named.filter((w) => (w.branch ?? '') === branch)
  const candidates =
    exact.length > 0 ? exact : named.length > 0 ? named : workspaces.filter((w) => (w.branch ?? '') === branch)
  const paths = new Set(candidates.map((w) => w.path))
  if (paths.size === 1) {
    return candidates[0]
  }
  return problem(paths.size === 0 ? 'worker.workspaceNotListed' : 'worker.multipleWorkspacesMatch')
}

function notLocal(tr: Translate): Unlocated {
  return { message: tr('worker.remoteWorkspaceUnsupported'), missing: 'notLocal' }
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

function pickBaseRef(output: string | null, currentBranch: string | null): string | null {
  const found = new Set(parseLinePaths(output))
  if (found.size === 0) {
    return null
  }
  const currentClean = (currentBranch ?? '').trim().replace(/^refs\/heads\//, '')
  for (const candidate of BASE_REF_CANDIDATES) {
    if (!found.has(candidate)) {
      continue
    }
    const shortName = candidate.replace(/^refs\/(remotes\/origin|heads)\//, '')
    if (shortName !== currentClean) {
      return candidate
    }
  }
  return null
}

const nameOrNull = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null)

// Store just the address. Chat titles, notes and messages stay out of plugin storage.
function pilotTarget(value: unknown): PilotTarget {
  if (isRecord(value)) {
    const { kind, agent, sessionId, terminalId } = value
    if (kind === 'chat' && isSessionId(sessionId) && typeof agent === 'string' && agent) {
      return { kind, agent, sessionId }
    }
    if (kind === 'terminal' && typeof terminalId === 'string' && terminalId && (agent === null || typeof agent === 'string')) {
      return { kind, agent, terminalId }
    }
  }
  throw new Error(t('en', 'worker.targetClosedOrUnavailable'))
}

function parseLockRecord(raw: unknown): WorkspaceLockRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  const lockedAt = typeof obj.lockedAt === 'number' ? obj.lockedAt : null
  const resetAt = typeof obj.resetAt === 'number' ? obj.resetAt : null
  if (lockedAt === null && resetAt === null) {
    return null
  }
  return {
    lockedAt,
    boundChange: nameOrNull(obj.boundChange),
    completedChange: nameOrNull(obj.completedChange),
    ...(lockedAt !== null && obj.pilotTarget !== undefined ? { pilotTarget: pilotTarget(obj.pilotTarget) } : {}),
    ...(lockedAt !== null && obj.planRequested === true ? { planRequested: true } : {}),
    resetAt,
    ignoredArchives: Array.isArray(obj.ignoredArchives)
      ? obj.ignoredArchives.filter((dir): dir is string => typeof dir === 'string')
      : []
  }
}

// Keep optional fields out of storage until set.
function storedLock(lock: WorkspaceLockRecord): WorkspaceLockRecord {
  return {
    lockedAt: lock.lockedAt,
    boundChange: lock.boundChange,
    completedChange: lock.completedChange,
    ...(lock.pilotTarget ? { pilotTarget: pilotTarget(lock.pilotTarget) } : {}),
    ...(lock.planRequested ? { planRequested: true } : {}),
    ...(lock.resetAt ? { resetAt: lock.resetAt } : {}),
    ...(lock.ignoredArchives?.length ? { ignoredArchives: [...lock.ignoredArchives] } : {})
  }
}

const sameLock = (first: WorkspaceLockRecord, second: WorkspaceLockRecord): boolean =>
  JSON.stringify(storedLock(first)) === JSON.stringify(storedLock(second))

// The lock after a guided send or an explicit bind. The change acted upon wins
// over a name that was only expected, and archives that already carry its name
// stop counting as its completion.
function bindLock(
  lock: WorkspaceLockRecord | null,
  change: string | null,
  state: Pick<TaskState, 'archivedDirs' | 'git'> | null,
  sent?: { target: PilotTarget; procedure: ProcedureId }
): WorkspaceLockRecord {
  const rebound = change !== null && change !== lock?.boundChange
  const target = sent?.target ?? lock?.pilotTarget
  const requested = (sent && requestsPlan(sent.procedure)) || (!rebound && lock?.planRequested)
  return {
    lockedAt: lock?.lockedAt ?? Date.now(),
    boundChange: change ?? lock?.boundChange ?? null,
    completedChange: lock?.completedChange ?? null,
    ...(target ? { pilotTarget: pilotTarget(target) } : {}),
    ...(requested ? { planRequested: true } : {}),
    resetAt: lock?.resetAt ?? null,
    ignoredArchives: rebound
      ? state ? archivesOfChange(change, state.archivedDirs, state.git) : []
      : lock?.ignoredArchives ?? []
  }
}

function childWorkersOf(located: Located, change: string, ticket: Ticket | null): ChildWorkerStatus[] {
  return located.others
    .filter((other) =>
      other.path !== located.workspace.path &&
      belongsToChange({ name: other.name, branch: other.branch }, { name: change, ticket })
    )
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
  } | null = null
  let watched: { path: string; stop: () => void } | null = null

  function watchPath(path: string): void {
    if (watched?.path === path) {
      return
    }
    watched?.stop()
    watched = { path, stop: io.watch(path, () => orca.panels.post('board.changed', { at: Date.now() })) }
  }

  async function readOpenspecByDefault(): Promise<boolean> {
    try {
      const value = await orca.settings.get('openspecByDefault')
      return value !== false
    } catch {
      return true
    }
  }

  async function readConfirmMode(): Promise<ConfirmMode> {
    try {
      const value = await orca.settings.get('confirmBeforeSend')
      return CONFIRM_MODES.find((mode) => mode === value) ?? 'irreversible'
    } catch {
      return 'irreversible'
    }
  }

  // Claim the workspace before the first await. A delayed send, reset or handover
  // must never overwrite a binding accepted by another panel in the meantime.
  const changing = new Set<string>()
  async function changeLock<T>(workspaceId: string, busy: T, action: () => Promise<T>): Promise<T> {
    if (changing.has(workspaceId)) return busy
    changing.add(workspaceId)
    try {
      return await action()
    } finally {
      changing.delete(workspaceId)
    }
  }

  // An accepted message cannot be recalled if plugin storage goes away.
  // Keep the lock for this worker and retry only persistence on refresh.
  const unsavedLocks = new Map<string, WorkspaceLockRecord>()
  async function readWorkspaceLock(workspaceId: string): Promise<WorkspaceLockRecord | null> {
    const pending = unsavedLocks.get(workspaceId)
    if (pending) {
      await changeLock(workspaceId, false, () => saveWorkspaceLock(workspaceId, null, pending))
      return pending
    }
    return parseLockRecord(await orca.storage.get(`${LOCK_PREFIX}${workspaceId}`))
  }

  async function saveWorkspaceLock(
    workspaceId: string,
    previous: WorkspaceLockRecord | null,
    next: WorkspaceLockRecord
  ): Promise<boolean> {
    if (previous && sameLock(previous, next)) {
      return !unsavedLocks.has(workspaceId)
    }
    try {
      await orca.storage.set(`${LOCK_PREFIX}${workspaceId}`, { ...storedLock(next) })
      unsavedLocks.delete(workspaceId)
      return true
    } catch {
      unsavedLocks.set(workspaceId, next)
      return false
    }
  }

  async function locate(locale?: Locale): Promise<Located | string> {
    const found = await locateFocused(locale)
    return isUnlocated(found) ? found.message : found
  }

  async function locateFocused(locale?: Locale): Promise<Located | Unlocated> {
    const tr = createTranslator(locale)
    const context = await orca.host.call('workspace.readContext')
    if (!context) {
      return { message: tr('worker.noWorkspaceFocused'), missing: 'unfocused' }
    }
    const [{ workspaces, truncated }, openspecByDefault, confirmBeforeSend] = await Promise.all([
      orca.host.call('workspace.list', { includeStatus: true }),
      readOpenspecByDefault(),
      readConfirmMode()
    ])
    const focused = pickFocused(workspaces, truncated, context.workspaceId, context.branch, context.displayName, locale)
    if (isUnlocated(focused)) {
      return focused
    }
    if (!isLocal(focused)) {
      return notLocal(tr)
    }
    const effectiveBranch = focused.branch ?? (context.branch || null)
    const workspace: WorkspaceRow = { ...focused, branch: effectiveBranch }
    const root = `${workspace.path}/${OPENSPEC}`
    const { config, problems } = parseConfig(await io.text(`${root}/${CONFIG_FILE}`), locale)
    const others = workspaces.filter((w) => w.id !== workspace.id && isLocal(w))
    return { workspace, others, root, config, problems, openspecByDefault, confirmBeforeSend }
  }

  async function readGitChangesState(workspace: WorkspaceRow): Promise<GitChanges> {
    const porcelain = await io.run(
      'git',
      ['status', '--porcelain', '--untracked-files=all', '--', 'openspec/changes', 'openspec/specs'],
      { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
    )
    const dirtyPaths = parsePorcelainPaths(porcelain)
    if (isDefaultBaseBranch(workspace.branch)) {
      return { dirtyPaths, committedPaths: [] }
    }
    const refsOut = await io.run(
      'git',
      ['for-each-ref', '--format=%(refname)', ...BASE_REF_CANDIDATES],
      { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
    )
    const baseRef = pickBaseRef(refsOut, workspace.branch)
    let committed = baseRef
      ? await io.run(
          'git',
          ['log', '--pretty=format:', '--name-only', `${baseRef}..HEAD`, '--', 'openspec/changes', 'openspec/specs'],
          { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
        )
      : null
    if (committed === null) {
      committed = await io.run(
        'git',
        ['show', '--pretty=format:', '--name-only', 'HEAD', '--', 'openspec/changes', 'openspec/specs'],
        { cwd: workspace.path, timeoutMs: GIT_TIMEOUT_MS }
      )
    }
    return { dirtyPaths, committedPaths: parseLinePaths(committed) }
  }

  async function readChangeTimes(baseDir: string, mdFiles: string[]): Promise<{ signature: string; tasksOlderThanSpecs: boolean }> {
    if (!io.mtime) {
      return { signature: mdFiles.join('|'), tasksOlderThanSpecs: false }
    }
    const times = await Promise.all(mdFiles.map(async (file) => [file, await io.mtime!(`${baseDir}/${file}`)] as const))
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
    openspecCliAvailable: boolean,
    fresh: boolean
  ): Promise<{ status: CliChangeStatus; validation: { valid: boolean; issues: ValidationIssue[] } | null }> {
    const fallback = fallbackChangeStatus(mdFiles, located.config.requiredArtifacts, skipSpecs)
    if (archived || !openspecCliAvailable) {
      return { status: fallback, validation: null }
    }
    const cacheKey = `${located.workspace.path}\n${change}`
    const cached = cliCache.get(cacheKey)
    if (!fresh && cached && cached.signature === signature && cached.status) {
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

  async function activeAgentKind(workspaceId: string, preferred?: string | null): Promise<string | null> {
    if (preferred !== undefined) {
      return preferred
    }
    try {
      const { agents } = await orca.host.call('agents.list', { workspaceId })
      return agents.length === 1 ? agents[0].agent : null
    } catch {
      return null
    }
  }

  // What the workspace is bound to, read from disk, Git and the stored lock.
  async function readTaskState(located: Located, locale: Locale): Promise<TaskState> {
    const [rootEntries, activeList, archivedDirs, git, lock] = await Promise.all([
      io.list(located.root),
      listChanges(io, located.root),
      listArchivedChanges(io, located.root),
      readGitChangesState(located.workspace),
      readWorkspaceLock(located.workspace.id)
    ])
    const hasOpenspecRoot = rootEntries !== null || activeList !== null
    if (hasOpenspecRoot) {
      watchPath(activeList !== null ? `${located.root}/changes` : located.root)
    }
    const siblings = located.others
      .filter((other) => !located.workspace.projectId || other.projectId === located.workspace.projectId)
      .map((other) => ({ name: other.name, branch: other.branch }))
    const resolved = resolveWorkspaceTask({
      workspaceName: located.workspace.name,
      branch: located.workspace.branch,
      lock,
      siblings,
      hasOpenspecRoot,
      activeChanges: activeList ?? [],
      archivedDirs,
      git,
      config: located.config,
      locale
    })
    return { lock, archivedDirs, git, resolved }
  }

  async function inspect(
    query: WorkspaceQueryInput | undefined,
    searchPullRequests: { fresh: boolean } | null,
    location?: Located
  ): Promise<{ snapshot: WorkspaceSnapshot; state: TaskState | null }> {
    const locale = resolveLocale(query?.locale)
    const located = location ?? await locateFocused(locale)
    if (isUnlocated(located)) {
      current = null
      return {
        state: null,
        snapshot: {
          workspaceId: null,
          workspaceMissing: located.missing,
          workspaceName: null,
          branch: null,
          openspecByDefault: true,
          confirmBeforeSend: 'irreversible',
          sessionLocked: false,
          lockPending: false,
          matchedBy: null,
          workspaceSealed: false,
          sealedNotice: null,
          preflight: null,
          availableChanges: [],
          emptyStart: null,
          task: null,
          planRevision: null,
          problems: located.missing ? [] : [located.message],
          pullRequestsPending: false,
          checkedAt: Date.now()
        }
      }
    }

    const agent = await activeAgentKind(located.workspace.id, query?.agent)
    const [state, preflight] = await Promise.all([
      readTaskState(located, locale),
      checkPreflight({ io, workspacePath: located.workspace.path, homeDir, agent, locale })
    ])
    const { resolved, git: gitState } = state

    const targets = new Map<string, CachedTarget>()

    if (resolved.kind === 'empty') {
      const procedures = emptyStartProcedures({
        hasOpenspecRoot: resolved.hasOpenspecRoot,
        suggestedSlug: resolved.suggestedSlug,
        ticket: resolved.ticket,
        branch: located.workspace.branch,
        config: located.config,
        preflight,
        agent,
        locale
      })
      const emptyStart: EmptyStartView = {
        suggestedSlug: resolved.suggestedSlug,
        ticket: resolved.ticket,
        hasOpenspecRoot: resolved.hasOpenspecRoot,
        procedures
      }
      current = { located, targets }
      return {
        state,
        snapshot: {
          workspaceId: located.workspace.id,
          workspaceMissing: null,
          workspaceName: located.workspace.name,
          branch: located.workspace.branch,
          openspecByDefault: located.openspecByDefault,
          confirmBeforeSend: located.confirmBeforeSend,
          sessionLocked: resolved.sessionLocked,
          lockPending: unsavedLocks.has(located.workspace.id),
          ...(state.lock?.pilotTarget ? { pilotTarget: state.lock.pilotTarget } : {}),
          ...(resolved.hasOpenspecRoot && state.lock?.planRequested && state.lock.boundChange
            ? { pendingPlan: state.lock.boundChange } : {}),
          matchedBy: null,
          workspaceSealed: false,
          sealedNotice: null,
          preflight,
          availableChanges: resolved.inheritedChanges,
          planRevision: planRevision({
            branch: located.workspace.branch, sessionLocked: resolved.sessionLocked,
            suggestedSlug: resolved.suggestedSlug, hasOpenspecRoot: resolved.hasOpenspecRoot
          }),
          emptyStart,
          task: null,
          problems: located.problems,
          pullRequestsPending: false,
          checkedAt: Date.now()
        }
      }
    }

    const archived = resolved.kind === 'archived'
    const onDiskDirectory = archived
      ? resolved.archiveDir
        ? `changes/${resolved.archiveDir}`
        : null
      : `changes/${resolved.change}`
    const displayDirectory = onDiskDirectory ?? `changes/${ARCHIVE}/${resolved.change}`
    const ticket = ticketOf(resolved.change, located.config)
    targets.set(resolved.change, { change: resolved.change, directory: onDiskDirectory, archived, ticket })

    // Reading never binds a workspace. The one thing it records is that the
    // change the workspace was bound to has been archived.
    const { lock } = state
    if (archived && lock && lock.boundChange === resolved.change && lock.completedChange !== resolved.change) {
      const workspaceId = located.workspace.id
      await changeLock(workspaceId, false, async () => {
        const latest = await readWorkspaceLock(workspaceId)
        if (!latest || !sameLock(lock, latest)) return false
        return saveWorkspaceLock(workspaceId, latest, { ...latest, completedChange: resolved.change })
      })
    }

    const fullDir = onDiskDirectory ? `${located.root}/${onDiskDirectory}` : null
    const [listedFiles, metaText, proposalText, designText, tasksText, runsText] = fullDir
      ? await Promise.all([
          listDirectoryMarkdownFiles(io, fullDir, located.config.exclude),
          io.text(`${fullDir}/.openspec.yaml`),
          io.text(`${fullDir}/proposal.md`),
          io.text(`${fullDir}/design.md`),
          io.text(`${fullDir}/tasks.md`),
          located.config.runs ? io.text(`${fullDir}/${located.config.runs.file}`) : null
        ])
      : [{ files: [] as string[], truncated: false, metadataOnly: false }, null, null, null, null, null]

    const specPaths = fullDir
      ? listedFiles.files.filter((file) => file.startsWith('specs/') && file.endsWith('.md'))
      : []
    const specFiles = fullDir
      ? await Promise.all(
          specPaths.map(async (path) => ({ path, text: (await io.text(`${fullDir}/${path}`)) ?? '' }))
        )
      : []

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
    const { signature, tasksOlderThanSpecs } = fullDir
      ? await readChangeTimes(fullDir, listedFiles.files)
      : { signature: 'sealed-no-dir', tasksOlderThanSpecs: false }
    // A changed design can leave every command, task count and file name untouched.
    // Share the revision with the CLI cache, including the content already read for the inspector.
    const documents = createHash('sha256').update(JSON.stringify({
      signature, metaText, proposalText, designText, tasksText, specFiles
    })).digest('hex')
    const { status, validation } = fullDir
      ? await resolveCliChecks(
          located,
          resolved.change,
          archived,
          listedFiles.files,
          skipSpecs,
          documents,
          preflight.openspecCli,
          query?.fresh === true && searchPullRequests === null
        )
      : {
          status: {
            schemaName: 'spec-driven',
            isPlanningComplete: true,
            applyRequires: ['tasks'],
            artifacts: SEALED_FALLBACK_ARTIFACTS
          } satisfies CliChangeStatus,
          validation: null
        }

    const parsed = parseChangeArtifacts({
      proposal: proposalText,
      design: designText,
      tasks: tasksText,
      specs: specFiles
    })
    const planDirty =
      !archived &&
      onDiskDirectory !== null &&
      gitState.dirtyPaths.some((path) => path.startsWith(`${OPENSPEC}/${onDiskDirectory}/`))
    const checkpoints = archived
      ? []
      : collectCheckpoints({
          parsed,
          hasTasksFile: tasksText !== null,
          listedFiles: listedFiles.files,
          metadataOnly: listedFiles.metadataOnly && metaText !== null &&
            !status.artifacts.some(artifact => artifact.status === 'done') && !skipSpecs,
          skipSpecs,
          validation,
          planDirtyForParallel: planDirty,
          tasksOlderThanSpecs,
          locale
        })

    const tasks = countTasks(parsed.packages)
    const taskStates = parsed.packages.flatMap((pkg) => pkg.tasks)
    const runRows = parseRuns(runsText ?? '')
    const time = located.config.runs && fullDir
      ? workTime({
          rows: runRows,
          tasks: taskStates,
          history: wantsHistory(runRows, taskStates)
            ? await historyDurations(located, located.config.runs, query?.fresh === true)
            : []
        })
      : null
    const childWorkers = childWorkersOf(located, resolved.change, ticket)
    const step = pilotStepOf({
      archived,
      status,
      tasks,
      pullRequests,
      pullRequestsUnknown,
      childWorkers: childWorkers.length
    })
    const procedures = activeTaskProcedures({
      change: resolved.change,
      archived,
      step,
      status,
      tasks,
      checkpoints,
      parsed,
      ticket,
      branch: located.workspace.branch,
      config: located.config,
      preflight,
      agent,
      locale
    })

    const task: ActiveTaskView = {
      change: resolved.change,
      archived,
      directory: displayDirectory,
      step,
      schemaName: status.schemaName,
      artifacts: artifactViews(status.artifacts, listedFiles.files),
      tasks,
      resume: archived ? null : resumeLine(tasksText, located.config.resumeLine),
      ticket,
      pullRequests,
      pullRequestsUnknown,
      time,
      strictValidation: validation === null ? 'unavailable' : validation.valid ? 'passed' : 'failed',
      checkpoints,
      parsed,
      procedures,
      childWorkers
    }

    current = { located, targets }
    return {
      state,
      snapshot: {
        workspaceId: located.workspace.id,
        workspaceMissing: null,
        workspaceName: located.workspace.name,
        branch: located.workspace.branch,
        openspecByDefault: located.openspecByDefault,
        confirmBeforeSend: located.confirmBeforeSend,
        sessionLocked: resolved.sessionLocked,
        lockPending: unsavedLocks.has(located.workspace.id),
        ...(lock?.pilotTarget ? { pilotTarget: lock.pilotTarget } : {}),
        ...(step === 'start' && lock?.planRequested && lock.boundChange === resolved.change ? { pendingPlan: resolved.change } : {}),
        matchedBy: resolved.kind === 'active' ? resolved.matchedBy : null,
        workspaceSealed: resolved.workspaceSealed,
        sealedNotice: resolved.sealedNotice,
        preflight,
        availableChanges: resolved.available,
        planRevision: planRevision({
          branch: located.workspace.branch, sessionLocked: resolved.sessionLocked,
          change: resolved.change, step, strictValidation: task.strictValidation, documents
        }),
        emptyStart: null,
        task,
        problems: located.problems,
        pullRequestsPending,
        checkedAt: Date.now()
      }
    }
  }

  async function snapshot(
    query: WorkspaceQueryInput | undefined,
    searchPullRequests: { fresh: boolean } | null
  ): Promise<WorkspaceSnapshot> {
    return (await inspect(query, searchPullRequests)).snapshot
  }

  // What a task took in archived changes and in the configured folders, each log counted on its own.
  let taskHistory: { root: string; at: number; durations: number[] } | null = null

  async function historyDurations(located: Located, runs: RunsRule, fresh: boolean): Promise<number[]> {
    if (taskHistory && taskHistory.root === located.root && !fresh && Date.now() - taskHistory.at < HISTORY_TTL_MS) {
      return taskHistory.durations
    }
    const archived = (await listArchivedChanges(io, located.root)).sort().reverse().slice(0, HISTORY_CHANGES)
    const paths = archived.map((name) => `${located.root}/changes/${ARCHIVE}/${name}/${runs.file}`)
    for (const folder of runs.folders) {
      const entries = (await io.list(`${located.workspace.path}/${folder}`)) ?? []
      for (const entry of entries) {
        if (!entry.directory && entry.name.endsWith(RUNS_EXTENSION)) {
          paths.push(`${located.workspace.path}/${folder}/${entry.name}`)
        }
      }
    }
    const texts = await Promise.all(paths.map((path) => io.text(path)))
    const durations = texts.flatMap((text) => (text === null ? [] : [...taskDurations(parseRuns(text)).values()]))
    taskHistory = { root: located.root, at: Date.now(), durations }
    return durations
  }

  // Looking a change up never binds it: a file opens only for the change the
  // workspace already shows.
  async function ensureCurrent(workspaceId: string, change?: string): Promise<typeof current> {
    if (!current || current.located.workspace.id !== workspaceId || (change && !current.targets.has(change))) {
      await snapshot(undefined, null)
    }
    return current?.located.workspace.id === workspaceId ? current : null
  }

  async function targetOf(ref: ChangeRef): Promise<{ located: Located; target: CachedTarget } | null> {
    const state = await ensureCurrent(ref.workspaceId, ref.change)
    const target = state?.targets.get(ref.change)
    return state && target ? { located: state.located, target } : null
  }

  async function fileOf(
    ref: ChangeRef,
    path: string
  ): Promise<{ located: Located; directory: string; relativePath: string } | null> {
    const found = await targetOf(ref)
    if (!found || !found.target.directory) {
      return null
    }
    const directory = found.target.directory
    const fullDir = `${found.located.root}/${directory}`
    const { files } = await listDirectoryMarkdownFiles(io, fullDir, found.located.config.exclude)
    if (files.includes(path)) {
      return { located: found.located, directory, relativePath: `${directory}/${path}` }
    }
    return null
  }

  async function focusOf(workspace: WorkspaceRow): Promise<ChatFocus> {
    const key = orcaWorkspaceKey(workspace)
    return key ? io.readFocus(key) : { kind: 'unavailable' }
  }

  async function pilotAccess(
    workspace: WorkspaceRow, locale: Locale, requested?: MessageTarget, listing?: ChatContext
  ): Promise<string | null> {
    const owner = (await readWorkspaceLock(workspace.id))?.pilotTarget
    if (!owner) return null
    if (requested && !sameTarget(owner, requested)) return t(locale, 'binding.otherAgent')
    let paneKey: string | undefined
    if (owner.kind === 'terminal') {
      const context = listing ?? await chatContext(orca, io.run, workspace, locale, undefined, owner.terminalId)
      if (context.kind === 'current') paneKey = context.sessions.find(entry => sameTarget(entry.target, owner))?.paneKey
    }
    const focus = await focusOf(workspace)
    return targetInFocus(owner, focus, paneKey) ? null : t(locale, 'binding.otherAgent')
  }

  async function readChat(input?: ChatContextInput): Promise<ChatSnapshot> {
    const locale = resolveLocale(input?.locale)
    const located = await locate(locale)
    if (typeof located === 'string') {
      return { workspaceId: null, context: { kind: 'unavailable', problem: located } }
    }
    const workspaceId = located.workspace.id
    const owner = (await readWorkspaceLock(workspaceId))?.pilotTarget
    const focus = input?.follow || owner ? await focusOf(located.workspace) : undefined
    const readSession = focus?.kind === 'chat' ? focus.sessionId : undefined
    const context = await chatContext(orca, io.run, located.workspace, locale, readSession,
      owner?.kind === 'terminal' ? owner.terminalId : undefined, { owner })
    if (!focus) return { workspaceId, context }
    const after = await focusOf(located.workspace)
    if (!sameFocus(focus, after)) {
      // Focus settled or switched while reading agents. Request another sample without showing an error.
      return { workspaceId, focus: after, context: { kind: 'switching' } }
    }
    const chatIds = context.kind === 'current'
      ? context.sessions.flatMap(({ target }) => target.kind === 'chat' ? [target.sessionId] : []) : []
    if (!chatIds.length && focus.kind !== 'chat' && !owner) return { workspaceId, context }
    const ownerOpen = Boolean(owner && context.kind === 'current' &&
      context.sessions.some(({ target }) => sameTarget(target, owner)))
    if (focus.kind === 'chat' && context.kind !== 'unavailable' && !chatIds.includes(focus.sessionId) && !ownerOpen) {
      return { workspaceId, focus, context: { kind: 'unavailable', problem: t(locale, 'control.focusUnknown') } }
    }
    return { workspaceId, context, focus }
  }

  const modelCache = new Map<string, { until: number; models: AgentModel[] | null }>()

  async function launchModels(workspace: WorkspaceRow, agent: string): Promise<AgentModel[] | null> {
    const key = `${workspace.path}\n${agent}`
    const cached = modelCache.get(key)
    if (cached && cached.until > Date.now()) return cached.models
    const models = await agentModels(io.run, workspace, agent)
    modelCache.set(key, { until: Date.now() + (models ? MODELS_TTL_MS : MODELS_RETRY_MS), models })
    return models
  }

  // A model or effort the panel sends is used only after it matches the listing the worker read itself.
  async function launchOptionsProblem(workspace: WorkspaceRow, requested: MessageTarget, locale?: Locale): Promise<string | null> {
    if (requested.kind !== 'new' || (!requested.model && !requested.effort)) return null
    const model = requested.model
      ? (await launchModels(workspace, requested.agent))?.find((entry) => entry.id === requested.model)
      : undefined
    const known = model && (!requested.effort || model.efforts.some((entry) => entry.id === requested.effort))
    return known ? null : createTranslator(locale)('worker.modelUnavailable')
  }

  async function confirmTarget(workspace: WorkspaceRow, requested: MessageTarget, locale?: Locale, follow = false): Promise<string | null> {
    const tr = createTranslator(locale)
    const owner = (await readWorkspaceLock(workspace.id))?.pilotTarget
    if (owner && !sameTarget(owner, requested)) return tr('binding.otherAgent')
    const initialFocus = follow || owner ? await focusOf(workspace) : undefined
    const focusedChat = requested.kind === 'chat' && initialFocus && targetInFocus(requested, initialFocus)
      ? requested.sessionId : undefined
    const context = await chatContext(orca, io.run, workspace, locale, focusedChat,
      owner?.kind === 'terminal' ? owner.terminalId : undefined, { owner, readAttention: false })
    if (context.kind === 'unavailable') return context.problem
    if (context.kind === 'start') {
      if (requested.kind !== 'new' || !context.agents.some((agent) => agent.id === requested.agent)) {
        return tr('worker.targetClosedOrUnavailable')
      }
    } else {
      const session = context.sessions.find((entry) => sameTarget(entry.target, requested))
      if (!session) return tr('worker.targetChanged')
      const blocker = agentBlocker(session.target.kind, session.state, follow || owner?.kind === 'chat')
      if (blocker) return tr(blocker)
    }
    const focused = await locate(locale)
    if (typeof focused === 'string' || focused.workspace.id !== workspace.id ||
        focused.workspace.path !== workspace.path || focused.workspace.branch !== workspace.branch) {
      return tr('worker.focusedWorkspaceChangedRefresh')
    }
    if (owner) return pilotAccess(focused.workspace, resolveLocale(locale), requested, context)
    if (follow) {
      const focus = await focusOf(focused.workspace)
      if (requested.kind !== 'chat' || focus.kind !== 'chat' || focus.sessionId !== requested.sessionId) {
        return tr('control.targetChanged')
      }
    }
    return null
  }

  orca.panels.handle('chat.context', async (input) => readChat(input))
  orca.panels.handle('chat.focus', async ({ workspaceId }) => {
    const workspace = current?.located.workspace
    return workspace?.id === workspaceId ? focusOf(workspace) : { kind: 'unavailable' } as const
  })

  orca.panels.handle('chat.models', async ({ workspaceId, agent }) => {
    const located = await locate()
    if (typeof located === 'string' || located.workspace.id !== workspaceId) return { models: null }
    if ((await readWorkspaceLock(workspaceId))?.pilotTarget) return { models: null }
    const context = await chatContext(orca, io.run, located.workspace)
    if (context.kind !== 'start' || !context.agents.some((entry) => entry.id === agent)) return { models: null }
    return { models: await launchModels(located.workspace, agent) }
  })

  orca.panels.handle('workspace.get', async (input) => snapshot(input, null))

  orca.panels.handle('workspace.pullRequests', async (input) =>
    snapshot(input, { fresh: input?.fresh === true })
  )

  orca.panels.handle('change.edit', async (ref) => {
    const tr = createTranslator(ref.locale)
    const file = await fileOf(ref, ref.path)
    if (!file) {
      return { opened: false, message: tr('worker.fileNotInChange') }
    }
    const { workspace } = file.located
    const problem = await pilotAccess(workspace, resolveLocale(ref.locale))
    if (problem) return { opened: false, message: problem }
    const path = `${OPENSPEC}/${file.relativePath}`
    const line = editorLine(ref.line)
    if (line === null || !(await openFileAtLine(io.run, workspace, path, line))) {
      await orca.host.call('editor.open', { workspaceId: workspace.id, path })
    }
    return { opened: true, message: tr('worker.openedFile', { path: ref.path }) }
  })

  const updates = registerPluginUpdate({
    orca,
    run: io.run,
    homeDir,
    cli: ORCA_CLI,
    about: io.plugin,
    isSending: () => changing.size > 0
  })

  async function sendMessage(input: SendMessage): Promise<SendResult> {
    const { workspaceId, intent, target, note } = input
    const locale = resolveLocale(input.locale)
    const tr = createTranslator(locale)
    const located = await locate(locale)
    if (typeof located === 'string' || located.workspace.id !== workspaceId) {
      return { kind: 'refused', reason: tr('worker.focusedWorkspaceChangedRefresh') }
    }

    let boundChange: string | null = null
    let seen: TaskState | null = null
    let command = ''
    if (intent.kind === 'free' && (await readWorkspaceLock(workspaceId))?.pilotTarget) {
      return { kind: 'refused', reason: tr('composer.locked') }
    }
    if (intent.kind !== 'free') {
      const { snapshot: fresh, state } = await inspect({ agent: target.agent, fresh: true, locale }, null, located)
      seen = state
      if (fresh.workspaceId !== workspaceId) return { kind: 'refused', reason: tr('worker.focusedWorkspaceChanged') }
      if (fresh.pilotTarget && !sameTarget(fresh.pilotTarget, target)) {
        return { kind: 'refused', reason: tr('binding.otherAgent') }
      }
      const built = instructionFor(fresh, intent, locale)
      if ('refused' in built) return { kind: 'refused', reason: built.refused }
      if (!fresh.planRevision || input.planRevision !== fresh.planRevision) {
        return { kind: 'refused', reason: tr('control.planChanged') }
      }
      command = built.text
      boundChange = fresh.task?.change ?? null
      if (intent.kind === 'procedure' && (intent.procedure === 'new' || intent.procedure === 'propose')) {
        boundChange ??= fresh.emptyStart?.suggestedSlug ?? null
      }
    }
    if (command !== input.command) {
      return { kind: 'refused', reason: tr('worker.instructionChanged') }
    }
    const composed = composeMessage(command, note, target.kind === 'terminal', locale)
    if ('refused' in composed) return { kind: 'refused', reason: composed.refused }
    const problem = await launchOptionsProblem(located.workspace, target, locale) ??
      await confirmTarget(located.workspace, target, locale, input.follow)
    if (problem !== null) return { kind: 'refused', reason: problem }

    let result: SendResult
    if (target.kind === 'terminal') {
      try {
        const { accepted } = await orca.host.call('terminal.sendText', {
          terminalId: target.terminalId, text: composed.text, enter: true
        })
        if (!accepted) return { kind: 'refused', reason: tr('worker.textNotAcceptedPeriod') }
        result = { kind: 'confirmed', target, delivery: 'terminal', lock: 'none' }
      } catch {
        return { kind: 'uncertain' }
      }
    } else {
      result = await sendToChat(io.run, located.workspace, target, composed.text, locale)
    }
    if (result.kind !== 'confirmed' || intent.kind === 'free') return result

    const delivered = { target: result.target, procedure: intent.procedure }
    let lock: WorkspaceLockRecord | null
    try {
      lock = await readWorkspaceLock(workspaceId)
    } catch {
      unsavedLocks.set(workspaceId, bindLock(seen?.lock ?? null, boundChange, seen, delivered))
      return { ...result, lock: 'pending' }
    }
    const next = bindLock(lock, boundChange, seen, delivered)
    const saved = await saveWorkspaceLock(workspaceId, lock, next)
    if (!lock || !sameLock(lock, next)) orca.panels.post('board.changed', { at: Date.now() })
    return { ...result, lock: saved ? 'saved' : 'pending' }
  }

  orca.panels.handle('message.send', async (input): Promise<SendResult> => {
    if (updates.updating()) return { kind: 'refused', reason: t(input.locale, 'worker.pluginUpdating') }
    return changeLock<SendResult>(input.workspaceId,
      { kind: 'refused', reason: t(input.locale, 'worker.alreadySending') }, () => sendMessage(input))
  })

  // A handover preserves the change, completion, and pending planning request.
  // A closed tab must be absent from a fresh, unambiguous list before it can be replaced.
  orca.panels.handle('workspace.attach', async ({ workspaceId, previous, target, locale: requestedLocale }) => {
    const locale = resolveLocale(requestedLocale)
    const tr = createTranslator(locale)
    const refused = { attached: false, message: tr('control.targetChanged') }
    if (target.kind !== 'chat') return refused
    return changeLock(workspaceId, refused, async () => {
      const located = await locate(locale)
      if (typeof located === 'string' || located.workspace.id !== workspaceId) return refused
      const lock = await readWorkspaceLock(workspaceId)
      if (!lock?.lockedAt) return refused
      const owner = lock.pilotTarget
      if (owner ? !previous || !sameTarget(owner, previous) : previous !== null) return refused
      const initialFocus = await focusOf(located.workspace)
      const focusedChat = targetInFocus(target, initialFocus) ? target.sessionId : undefined
      const context = await chatContext(orca, io.run, located.workspace, locale, focusedChat,
        owner?.kind === 'terminal' ? owner.terminalId : undefined, { owner, readAttention: false })
      if (context.kind !== 'current' || !context.sessions.some(entry => sameTarget(entry.target, target))) return refused
      if (owner && context.sessions.some(entry => sameTarget(entry.target, owner))) {
        return { attached: false, message: tr('binding.otherAgent') }
      }
      const focused = await locate(locale)
      if (typeof focused === 'string' || focused.workspace.id !== workspaceId ||
          focused.workspace.path !== located.workspace.path || focused.workspace.branch !== located.workspace.branch ||
          !targetInFocus(target, await focusOf(focused.workspace))) return refused
      const saved = await saveWorkspaceLock(workspaceId, lock, { ...lock, pilotTarget: pilotTarget(target) })
      orca.panels.post('board.changed', { at: Date.now() })
      return { attached: true, message: tr(saved ? 'binding.attached' : 'worker.lockSaveWarning') }
    })
  })

  async function focusedFor(workspaceId: string, locale: Locale): Promise<Located | string> {
    const tr = createTranslator(locale)
    const located = await locate(locale)
    if (typeof located === 'string' || located.workspace.id !== workspaceId) return tr('worker.focusedWorkspaceChangedRefresh')
    return await pilotAccess(located.workspace, locale) ?? located
  }

  orca.panels.handle('workspace.bind', async ({ workspaceId, change, locale: requestedLocale }) => {
    const locale = resolveLocale(requestedLocale)
    const tr = createTranslator(locale)
    return changeLock(workspaceId, { bound: false, message: tr('worker.alreadySending') }, async () => {
      const located = await focusedFor(workspaceId, locale)
      if (typeof located === 'string') return { bound: false, message: located }
      const state = await readTaskState(located, locale)
      const { resolved } = state
      if (resolved.kind === 'archived') return { bound: false, message: tr('message.workspaceSealed') }
      const bound = resolved.kind === 'active' && resolved.matchedBy === null
      if (bound && resolved.change !== change) {
        return { bound: false, message: tr('worker.alreadyBound', { change: resolved.change }) }
      }
      // Only a change the worker offered itself can be bound.
      const offered = resolved.kind === 'active' ? resolved.available : resolved.inheritedChanges
      if (!offered.includes(change)) return { bound: false, message: tr('worker.changeNotOffered') }
      if (!bound) await saveWorkspaceLock(workspaceId, state.lock, bindLock(state.lock, change, state))
      return { bound: true, message: tr('worker.boundChange', { change }) }
    })
  })

  orca.panels.handle('workspace.reset', async ({ workspaceId, locale: requestedLocale }) => {
    const locale = resolveLocale(requestedLocale)
    return changeLock(workspaceId, { reset: false, message: t(locale, 'worker.alreadySending') }, async () => {
      const located = await focusedFor(workspaceId, locale)
      if (typeof located === 'string') return { reset: false, message: located }
      const lock = await readWorkspaceLock(workspaceId)
      await saveWorkspaceLock(workspaceId, lock, {
        lockedAt: null,
        boundChange: null,
        completedChange: null,
        resetAt: Date.now()
      })
      return { reset: true, message: t(locale, 'worker.bindingReset') }
    })
  })

  orca.panels.handle('chat.target', async ({ workspaceId, change, file, item, target, locale: requestedLocale }) => {
    const locale = resolveLocale(requestedLocale)
    const tr = createTranslator(locale)
    const resolvedFile = await fileOf({ workspaceId, change }, file)
    if (!resolvedFile) {
      return { sent: false, focused: false, message: tr('worker.fileNotInChange') }
    }
    const access = await pilotAccess(resolvedFile.located.workspace, locale, target)
    if (access) return { sent: false, focused: false, message: access }
    const fileWithinChange = resolvedFile.relativePath.slice(resolvedFile.directory.length + 1)
    const built = buildTargetPrefix(resolvedFile.directory, fileWithinChange, item ?? null, locale)
    if ('refused' in built) {
      return { sent: false, focused: false, message: built.refused }
    }
    if (target.kind !== 'terminal') {
      return {
        sent: false,
        focused: false,
        preparedText: built.text,
        message: tr('worker.preparedPointerBelow', { file: fileWithinChange })
      }
    }
    const problem = await confirmTarget(resolvedFile.located.workspace, target, locale)
    if (problem !== null) return { sent: false, focused: false, message: problem }
    const { terminalId } = target
    const { accepted } = await orca.host.call('terminal.sendText', {
      terminalId,
      text: built.text,
      enter: false
    })
    if (!accepted) {
      return { sent: false, focused: false, message: tr('worker.textNotAccepted') }
    }
    let focused = false
    if (orca.host.has('terminal.focus')) {
      try {
        focused = (await orca.host.call('terminal.focus', { terminalId })).focused
      } catch {
        focused = false
      }
    }
    return { sent: true, focused, message: tr('worker.preparedInChat', { file: fileWithinChange }) }
  })

  return () => {
    watched?.stop()
    watched = null
  }
}
