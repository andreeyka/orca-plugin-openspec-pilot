import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  CodeView,
  Collapsible,
  EmptyState,
  env,
  Grid,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  on,
  plugin,
  Progress,
  read,
  Row,
  Select,
  Separator,
  set,
  shell,
  Spinner,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  Textarea,
  type IconName,
  type OrcaNode,
  type PanelContext,
  type Tone
} from 'orca'
import { composeMessage, MAX_NOTE_LENGTH } from '../shared/apply'
import { createTranslator, en, resolveLocale, type Locale, type MessageKey, type Translate } from '../shared/i18n/index'
import { agentBlocker, instructionFor, needsConfirmation, procedureInstruction, type GuidedIntent } from '../shared/message'
import { PLUGIN_ABOUT } from '../worker/plugin-update'
import { allTasksComplete } from '../openspec/changes'
import { SPECS_OUTPUT } from '../openspec/cli'
import { reviewBlockers } from '../openspec/spec-parser'
import { sameTarget } from '../shared/protocol'
import { formatDuration, formatEstimate } from './time-format'
import type {
  ActiveTaskView,
  AgentModel,
  ArtifactView,
  ChangeRef,
  Checkpoint,
  ChildWorkerStatus,
  DeltaKind,
  AgentState,
  ChatSnapshot,
  ChatTarget,
  OpenSession,
  MessageIntent,
  MessageTarget,
  SendMessage,
  SendResult,
  PilotStep,
  PluginUpdateOutcome,
  PluginVersionView,
  ProcedureAction,
  ProcedureId,
  PullRequest,
  SpecRequirement,
  TaskPackage,
  TaskPackageItem,
  WorkTime,
  WorkspaceSnapshot
} from '../shared/protocol'

const REQUEST = { timeoutMs: 60_000 }

// Reserve each locale's longest word and completion mark. The bar insets leave the full 296 px for captions at 320 px.
export const PILOT_STEPS: { step: PilotStep; index: number; label: string; minWidth: Record<Locale, number> }[] = [
  { step: 'start', index: 1, label: en['steps.start'], minWidth: { en: 52, ru: 85 } },
  { step: 'build-plan', index: 2, label: en['steps.build-plan'], minWidth: { en: 43, ru: 48 } },
  { step: 'review-plan', index: 3, label: en['steps.review-plan'], minWidth: { en: 53, ru: 50 } },
  { step: 'apply', index: 4, label: en['steps.apply'], minWidth: { en: 75, ru: 40 } },
  { step: 'verify-finish', index: 5, label: en['steps.verify-finish'], minWidth: { en: 50, ru: 68 } }
]

const PROCEDURE_ICON: Record<ProcedureId, IconName> = {
  init: 'rocket',
  explore: 'lightbulb',
  new: 'add',
  continue: 'next',
  propose: 'file-text',
  ff: 'zap',
  update: 'refresh',
  apply: 'play',
  parallel: 'layers',
  verify: 'check',
  finish: 'flag'
}

const ARTIFACT_ICON = new Map<string, IconName>([
  ['proposal', 'file-text'],
  ['specs', 'book'],
  ['design', 'lightbulb'],
  ['tasks', 'check']
])
// How OpenSpec's pattern for delta specs reads to a person.
const SPECS_OUTPUT_SHOWN = 'specs/…/spec.md'

const DELTAS: readonly DeltaKind[] = ['ADDED', 'MODIFIED', 'REMOVED', 'RENAMED']

// Amber is kept for findings, so a removal reads as in a diff.
const DELTA_TONE: Record<DeltaKind, Tone> = {
  ADDED: 'success',
  MODIFIED: 'accent',
  REMOVED: 'danger',
  RENAMED: 'neutral'
}

const DELTA_MARK: Record<DeltaKind, string> = {
  ADDED: '+',
  MODIFIED: '~',
  REMOVED: '−',
  RENAMED: '→'
}

// The tint a delta mark stands on.
const DELTA_FILL: Record<DeltaKind, 'success' | 'accent' | 'danger' | 'muted'> = {
  ADDED: 'success',
  MODIFIED: 'accent',
  REMOVED: 'danger',
  RENAMED: 'muted'
}

// A request's state as its mark at the left of its row. A draft is open too, so it stands on the card with the others.
type RequestState = PullRequest['state'] | 'draft'
const REQUEST_ORDER: RequestState[] = ['open', 'draft', 'merged', 'closed']
const REQUEST_MARK: Record<RequestState, { mark: string; tone?: Tone; muted?: boolean }> = {
  open: { mark: '●' },
  draft: { mark: '◌', muted: true },
  merged: { mark: '✓', tone: 'success' },
  closed: { mark: '✕', muted: true }
}

// A worker's state as its mark at the left of the row; one that works has a spinner instead.
const WORKER_MARK: Record<Exclude<ChildWorkerStatus['state'], 'working'>, { mark: string; tone?: Tone }> = {
  permission: { mark: '●', tone: 'warning' },
  done: { mark: '✓', tone: 'success' },
  active: { mark: '○' },
  inactive: { mark: '◌' }
}

export const AGENT_STATE_LABEL: Record<AgentState, string> = {
  working: en['agentState.working'],
  blocked: en['agentState.blocked'],
  waiting: en['agentState.waiting'],
  done: en['agentState.done']
}

const currentLocale = (): Locale => resolveLocale(env.locale)
const currentTranslator = (): Translate => createTranslator(currentLocale())

const AGENT_TONE: Record<AgentState, Tone> = {
  working: 'warning', blocked: 'warning', waiting: 'success', done: 'success'
}

interface AgentOption {
  value: string
  label: string
  target: MessageTarget
  chatTitle: string | null
  state: AgentState | null
  blocker: MessageKey | null
  running?: MessageIntent
}

const TABS = ['specs', 'tasks', 'workers', 'requests', 'review'] as const
type TabId = (typeof TABS)[number]

const snapshot = atom<WorkspaceSnapshot | null>(null)
const failure = atom<string | null>(null)
const notice = atom<string | null>(null)
const preparedSnippet = atom<string | null>(null)
const agents = atom<AgentOption[]>([])
const destinationProblem = atom<string | null>(null)
const destinationsWorkspace = atom<string | null>(null)
const agentChoice = atom('destination', '', { persist: 'workspace' })
const previewAgent = atom<string | null>(null)
type DraftAction = MessageIntent | { kind: 'stale'; reason: string }
// `subject` names an action sent on the first press; a composer submission has none.
type Submission =
  | { kind: 'pending'; request: SendMessage; subject: string | null }
  | {
      kind: 'finished'
      target: MessageTarget
      result: SendResult
      intent: MessageIntent
      subject: string | null
      // An accepted message invalidates the previous agent listing.
      checking: boolean
    }
// `models` is undefined while the listing loads, null when the agent offers no choice.
type ModelCatalog = { key: string; models?: AgentModel[] | null }

const DEFAULT_OPTION = ':default'
const MODELS_REQUEST = { timeoutMs: 90_000 }

const intent = atom<DraftAction | null>(null)
const note = atom('')
const submission = atom<Submission | null>(null)
const modelCatalog = atom<ModelCatalog | null>(null)
const modelChoice = atom('newChatModel', '', { persist: 'plugin' })
const effortChoice = atom('newChatEffort', '', { persist: 'plugin' })
const isSending = () => read(submission)?.kind === 'pending'
const expandedChat = atom<string | null>(null)
const expandedWorkspace = atom<string | null>(null)
let revision = 0
let lastLocale: Locale | null = null
const openspecToggle = atom('openspecEnabled', '', { persist: 'workspace' })
const rebinding = atom(false)
const resetAsked = atom(false)
const manualTab = atom<(ChangeRef & { tab: TabId }) | null>(null)
const versionView = atom<PluginVersionView | null>(null)
const versionShown = atom('versionCard', false, { persist: 'plugin' })
const versionChecking = atom(false)
const versionNotice = atom<string | null>(null)
const versionOutcome = atom<PluginUpdateOutcome | null>(null)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function isOpenspecEnabled(snap: WorkspaceSnapshot | null): boolean {
  if (snap?.sessionLocked) {
    return true
  }
  const persisted = read(openspecToggle)
  if (persisted === 'on') {
    return true
  }
  if (persisted === 'off') {
    return false
  }
  return snap?.openspecByDefault ?? true
}

function defaultTabForStep(step: PilotStep): TabId {
  return step === 'apply' || step === 'verify-finish' ? 'tasks' : 'specs'
}

const chosenAgent = (): AgentOption | undefined => read(agents).find((agent) => agent.value === read(agentChoice))

const catalogKey = (agent: string): string => `${read(destinationsWorkspace)}:${agent}`

function launchModels(agent: string): AgentModel[] {
  const catalog = read(modelCatalog)
  return catalog?.key === catalogKey(agent) ? catalog.models ?? [] : []
}

// A remembered choice counts only while the open listing still offers it.
function launchOptions(agent: string): { model: AgentModel | null; effort: string | null } {
  const model = launchModels(agent).find((entry) => entry.id === read(modelChoice)) ?? null
  const effort = model?.efforts.find((entry) => entry.id === read(effortChoice))?.id ?? null
  return { model, effort }
}

function currentTarget(): MessageTarget | undefined {
  const target = chosenAgent()?.target
  if (target?.kind !== 'new') return target
  const { model, effort } = launchOptions(target.agent)
  return model ? { ...target, model: model.id, ...(effort ? { effort } : {}) } : target
}

async function loadModels(): Promise<void> {
  const workspaceId = read(destinationsWorkspace)
  const target = chosenAgent()?.target
  if (!workspaceId || target?.kind !== 'new') return
  const key = catalogKey(target.agent)
  if (read(modelCatalog)?.key === key) return
  set(modelCatalog, { key })
  let models: AgentModel[] | null = null
  try {
    models = (await plugin.request('chat.models', { workspaceId, agent: target.agent }, MODELS_REQUEST)).models
  } catch {
    models = null
  }
  if (read(modelCatalog)?.key === key) set(modelCatalog, { key, models })
}

function queryInput(fresh = false) {
  return {
    agent: chosenAgent()?.target.agent ?? null,
    fresh,
    locale: currentLocale()
  }
}

// Workers, requests and Review are there only while they have something to list.
function tabAvailable(tab: TabId, task: ActiveTaskView): boolean {
  if (tab === 'workers') return task.childWorkers.length > 0
  if (tab === 'requests') return (task.pullRequests?.length ?? 0) > 0
  if (tab === 'review') return task.checkpoints.length > 0
  return true
}

function syncTaskTab(next: WorkspaceSnapshot): void {
  const task = next.task
  const choice = read(manualTab)
  if (choice && (!task || next.workspaceId !== choice.workspaceId || task.change !== choice.change ||
      !tabAvailable(choice.tab, task))) {
    set(manualTab, null)
  }
}

export function singleFlight(task: (fresh: boolean) => Promise<void>): (fresh?: boolean) => Promise<void> {
  let running: Promise<void> | null = null
  let queuedFresh: boolean | null = null
  const run = (fresh = false): Promise<void> => {
    if (running) {
      queuedFresh = (queuedFresh ?? false) || fresh
      return running
    }
    const current = task(fresh).finally(() => {
      running = null
      if (queuedFresh !== null) {
        const next = queuedFresh
        queuedFresh = null
        void run(next)
      }
    })
    running = current
    return current
  }
  return run
}

const loadPullRequests = singleFlight(async (fresh) => {
  const request = revision
  try {
    const next = await plugin.request('workspace.pullRequests', queryInput(fresh), REQUEST)
    if (request !== revision || next.workspaceId !== read(snapshot)?.workspaceId) return
    acceptSnapshot(next)
    syncTaskTab(next)
  } catch {
    const current = read(snapshot)
    if (request === revision && current?.pullRequestsPending) {
      set(snapshot, { ...current, pullRequestsPending: false })
    }
  }
})

const loadWorkspace = singleFlight(async (fresh) => {
  let next: WorkspaceSnapshot
  const request = ++revision
  const query = queryInput(fresh)
  try {
    next = await plugin.request('workspace.get', query, REQUEST)
    if (request !== revision) return
    acceptSnapshot(next, query.agent)
    set(previewAgent, query.agent)
    set(failure, null)
  } catch (error) {
    set(failure, messageOf(error))
    return
  }
  syncTaskTab(next)
  if (next.pullRequestsPending) {
    void loadPullRequests(fresh)
  }
})

const load = (fresh = false): Promise<void> => loadWorkspace(fresh)

async function loadVersion(fresh = false): Promise<void> {
  if (fresh) {
    set(versionChecking, true)
    set(versionNotice, null)
  }
  try {
    const view = await plugin.request('plugin.version', { fresh, locale: currentLocale() }, REQUEST)
    set(versionView, view)
    if (view.outcome) {
      set(versionOutcome, view.outcome)
      set(versionShown, true)
    }
  } catch (error) {
    if (fresh) set(versionNotice, messageOf(error))
  } finally {
    if (fresh) set(versionChecking, false)
  }
}

function toggleVersion(): void {
  const shown = !read(versionShown)
  set(versionShown, shown)
  if (shown && !read(versionView)) void loadVersion()
}

async function updatePlugin(): Promise<void> {
  if (isSending() || read(versionView)?.updating) return
  set(versionOutcome, null)
  set(versionNotice, null)
  try {
    const result = await plugin.request('plugin.update', { locale: currentLocale() }, REQUEST)
    set(versionNotice, result.message)
  } catch (error) {
    set(versionNotice, messageOf(error))
  }
  await loadVersion()
}

function refresh(): void {
  // A listing that failed or went stale is asked for again.
  set(modelCatalog, null)
  void bootstrap(true)
}

const LEADING_STATUS_GLYPHS = /^[^\p{L}\p{N}]+/u
const TRAILING_STATE = /:\s*(working|done|waiting|blocked|idle|needs\s+\w+)\b.*$/i

export const cleanTitle = (title: string | null | undefined): string =>
  (title ?? '').replace(LEADING_STATUS_GLYPHS, '').replace(TRAILING_STATE, '').trim()

const agentKindLabel = (agent: string | null, tr: Translate): string =>
  agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : tr('destinations.defaultAgent')

function destinationKey(target: MessageTarget): string {
  switch (target.kind) {
    case 'new': return `new:${target.agent}`
    case 'chat': return `chat:${target.sessionId}`
    case 'terminal': return `terminal:${target.terminalId}`
  }
}

const tabTitle = (title: string, tr: Translate) => title.trim() || tr('destinations.untitledChat')

function chatLabel(target: ChatTarget, title: string, sessions: OpenSession[], tr: Translate): string {
  const others = sessions.flatMap((entry) => {
    const other = entry.target
    return other.kind === 'chat' && other.agent === target.agent && other.sessionId !== target.sessionId &&
      tabTitle(entry.title, tr) === title ? [other.sessionId] : []
  })
  const provider = agentKindLabel(target.agent, tr)
  if (!others.length) return `${provider} · ${title}`
  let length = 6
  while (length < target.sessionId.length && others.some((id) => id.endsWith(target.sessionId.slice(-length)))) {
    length++
  }
  return `${provider} · ${target.sessionId.slice(-length)} · ${title}`
}

function updateDestinations({ workspaceId, context }: ChatSnapshot): void {
  const tr = currentTranslator()
  const previous = read(destinationsWorkspace) === workspaceId ? read(agents) : []
  const last = read(submission)
  set(destinationsWorkspace, workspaceId)
  set(destinationProblem, context.kind === 'unavailable' ? context.problem : null)
  let options: AgentOption[] = []
  if (context.kind === 'current') {
    options = context.sessions.map(({ target, title, state }) => {
      // The highlight belongs to the recipient, even when the user switches chats.
      const submitted = last?.kind === 'finished' && last.checking && last.result.kind === 'confirmed' &&
        sameTarget(last.result.target, target)
      const running = submitted ? last.intent : previous.find(option => sameTarget(option.target, target))?.running
      const status = Object.hasOwn(AGENT_STATE_LABEL, state) ? ` · ${tr(`agentState.${state}`)}` : ''
      const blocker = agentBlocker(target.kind, state)
      return {
        value: destinationKey(target), target, state,
        blocker, running: blocker ? running : undefined,
        chatTitle: target.kind === 'chat' ? title.trim() || null : null,
        label: target.kind === 'chat' ? chatLabel(target, tabTitle(title, tr), context.sessions, tr)
          : `${agentKindLabel(target.agent, tr)} · ${cleanTitle(title) || tr('destinations.defaultTerminal')}${status}`
      }
    })
  } else if (context.kind === 'start') {
    options = context.agents.map(({ id, name }) => {
      const target: MessageTarget = { kind: 'new', agent: id }
      return { value: destinationKey(target), target, label: tr('destinations.newChatOption', { name }), state: null, blocker: null, chatTitle: null }
    })
  }
  set(agents, options)
  if (last?.kind === 'finished' && last.checking) set(submission, { ...last, checking: false })
  const selected = chosenAgent()
  if (selected?.target.kind === 'terminal' && selected.blocker) {
    // Once the live status shows the same warning, don't let an old refusal resurface on done.
    const warning = tr(selected.blocker)
    if (last?.kind === 'finished' && last.result.kind === 'refused' && last.result.reason === warning) {
      dismissSettledResult()
    }
    if (read(notice) === warning) set(notice, null)
  }
  if (context.kind === 'unavailable' || selected) return
  const lostDraftTarget = read(agentChoice) && (read(intent) || read(note))
  const preferred = context.kind === 'start' ? context.agents.find((agent) => agent.preferred) : null
  const initial = preferred ? `new:${preferred.id}` : options.length === 1 ? options[0].value : ''
  if (lostDraftTarget) {
    set(destinationProblem, tr('destinations.previousClosed'))
  } else {
    set(agentChoice, initial)
  }
}

function chooseModel(value: string): void {
  if (isSending()) return
  dismissSettledResult()
  set(modelChoice, value === DEFAULT_OPTION ? '' : value)
}

function chooseEffort(value: string): void {
  if (isSending()) return
  dismissSettledResult()
  set(effortChoice, value === DEFAULT_OPTION ? '' : value)
}

function dismissSettledResult(): void {
  const last = read(submission)
  if (last?.kind === 'finished' && !last.checking && last.result.kind !== 'uncertain') set(submission, null)
}

function selectAgent(choice: string): void {
  if (isSending()) return
  dismissSettledResult()
  set(agentChoice, choice)
  set(expandedChat, null)
  set(destinationProblem, null)
  set(preparedSnippet, null)
  set(notice, null)
  revision++
  void loadModels()
  void load()
}

const bindingBusy = (): boolean => isSending() || read(rebinding)

// The worker owns the binding. The panel asks for a change and reloads.
async function changeBinding(
  ask: (workspaceId: string, locale: Locale) => Promise<{ done: boolean; message: string }>
): Promise<void> {
  const snap = read(snapshot)
  if (!snap?.workspaceId || bindingBusy()) return
  set(rebinding, true)
  set(notice, null)
  try {
    const result = await ask(snap.workspaceId, currentLocale())
    if (read(snapshot)?.workspaceId !== snap.workspaceId) return
    if (result.done) {
      set(manualTab, null)
      set(resetAsked, false)
    }
    set(notice, result.message)
  } catch (error) {
    set(notice, messageOf(error))
  } finally {
    set(rebinding, false)
    revision++
    void load(true)
  }
}

function bindChange(change: string): Promise<void> {
  return changeBinding(async (workspaceId, locale) => {
    const { bound, message } = await plugin.request('workspace.bind', { workspaceId, change, locale }, REQUEST)
    return { done: bound, message }
  })
}

function resetBinding(): Promise<void> {
  return changeBinding(async (workspaceId, locale) => {
    const { reset, message } = await plugin.request('workspace.reset', { workspaceId, locale }, REQUEST)
    return { done: reset, message }
  })
}

function switchTab(nextValue: string): void {
  const tab = TABS.find(known => known === nextValue)
  const snap = read(snapshot)
  if (!tab || !snap?.task || !snap.workspaceId || !tabAvailable(tab, snap.task)) return
  set(manualTab, { workspaceId: snap.workspaceId, change: snap.task.change, tab })
}

function recordDispatchResult(result: { message: string; preparedText?: string | null }): void {
  set(notice, result.message)
  set(preparedSnippet, result.preparedText ?? null)
}

const isMergeRequest = (pr: PullRequest): boolean => pr.url.includes('/-/merge_requests/')
// A request as its host writes it: `!29` for a GitLab merge request, `#14` for a GitHub pull request.
const requestRef = (pr: PullRequest): string => `${isMergeRequest(pr) ? '!' : '#'}${pr.number}`
const requestState = (pr: PullRequest): RequestState => (pr.state === 'open' && pr.draft ? 'draft' : pr.state)

// A request opens in the default browser. Orca asks the person first about a host it has not allowed the plugin.
async function openRequest(pr: PullRequest, tr: Translate): Promise<void> {
  try {
    const { opened, reason } = await shell.openExternal(pr.url)
    if (!opened && reason !== 'cancelled') {
      set(notice, tr('pullRequests.openFailed', { ref: requestRef(pr) }))
    }
  } catch (error) {
    set(notice, messageOf(error))
  }
}

// With a line, the file opens at that place.
async function editFile(ref: ChangeRef, path: string, line?: number): Promise<void> {
  try {
    const place = line === undefined ? { path } : { path, line }
    set(notice, (await plugin.request('change.edit', { ...ref, ...place, locale: currentLocale() }, REQUEST)).message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

function clearDraft(): void {
  set(intent, null)
  set(note, '')
  set(submission, null)
}

function acceptSnapshot(next: WorkspaceSnapshot, agent = read(previewAgent)): void {
  const previous = read(snapshot)
  const action = read(intent)
  if (previous?.workspaceId && next.workspaceId !== previous.workspaceId) {
    clearDraft()
  } else if (previous && action && action.kind !== 'stale') {
    // Detach once. A later refresh must not silently reselect a recovered action.
    const locale = currentLocale()
    const tr = createTranslator(locale)
    const before = instructionFor(previous, action, locale)
    const after = instructionFor(next, action, locale)
    const changed = (previous.task?.step ?? 'start') !== (next.task?.step ?? 'start') ||
      (agent === read(previewAgent) && 'text' in before && 'text' in after && before.text !== after.text)
    if ('refused' in after || changed) {
      const reason = 'refused' in after ? after.refused : tr('composer.stageChanged')
      set(intent, { kind: 'stale', reason })
    }
  } else if (previous && !isOpenspecEnabled(previous) && isOpenspecEnabled(next) && read(note)) {
    set(intent, { kind: 'stale', reason: currentTranslator()('composer.locked') })
  }
  set(snapshot, next)
}

function toggleWorkflow(enabled: boolean): void {
  if (isSending() || read(snapshot)?.sessionLocked) return
  clearDraft()
  set(notice, null)
  set(openspecToggle, enabled ? 'on' : 'off')
}

function prepare(action: MessageIntent): void {
  if (isSending()) return
  set(intent, action)
  dismissSettledResult()
  set(notice, null)
  set(preparedSnippet, null)
}

// Review policy determines which controls to show. Readiness only disables them.
function usesFirstPress(snap: WorkspaceSnapshot, action: GuidedIntent): boolean {
  const target = chosenAgent()?.target
  return !read(intent) && !!target && target.kind !== 'new' && !needsConfirmation(snap, action)
}

function act(action: GuidedIntent, subject: string): void {
  if (isSending()) return
  const locale = currentLocale()
  const tr = createTranslator(locale)
  const snap = read(snapshot)
  if (!snap || !usesFirstPress(snap, action) || procedureBlocker(snap, tr) ||
      'refused' in instructionFor(snap, action, locale)) {
    prepare(action)
    return
  }
  void submit(action, '', subject)
}

async function submit(action: DraftAction, value: string, subject: string | null = null): Promise<void> {
  const locale = currentLocale()
  const tr = createTranslator(locale)
  const snap = read(snapshot)
  const target = currentTarget()
  const direct = subject !== null
  if (!snap?.workspaceId || !target || destinationBlocker(tr) || action.kind === 'stale') return
  if (action.kind === 'free') {
    if (isOpenspecEnabled(snap)) return
  } else if ((!direct && read(intent) !== action) || procedureBlocker(snap, tr)) return
  const built = instructionFor(snap, action, locale)
  if ('refused' in built) return
  const composed = composeMessage(built.text, value, target.kind === 'terminal', locale)
  if ('refused' in composed) return
  const attempt: Submission = {
    kind: 'pending',
    subject,
    request: { workspaceId: snap.workspaceId, target, intent: action, command: built.text, note: value, locale }
  }
  if (direct) {
    set(notice, null)
    set(preparedSnippet, null)
  } else {
    set(note, value)
  }
  set(submission, attempt)
  let result: SendResult
  try {
    result = await plugin.request('message.send', attempt.request, { timeoutMs: 120_000 })
  } catch {
    result = { kind: 'uncertain' }
  }
  // A workspace can be left and revisited before the old request resolves.
  const current = read(snapshot)
  if (read(submission) !== attempt || current?.workspaceId !== snap.workspaceId) return
  if (result.kind === 'confirmed') {
    const matches = target.kind === 'new'
      ? result.target.kind === 'chat' && result.target.agent === target.agent
      : sameTarget(target, result.target)
    if (!matches) result = { kind: 'uncertain' }
  }
  if (result.kind === 'confirmed') {
    if (!direct) clearDraft()
    if (target.kind === 'new') set(agentChoice, destinationKey(result.target))
    if (result.lock !== 'none') {
      revision++
      set(snapshot, { ...current, sessionLocked: true, lockPending: result.lock === 'pending', matchedBy: null })
    }
  } else if (target.kind === 'new' && result.opened?.agent === target.agent) {
    set(agentChoice, destinationKey(result.opened))
  }
  set(submission, {
    kind: 'finished', target, result, intent: action, subject,
    checking: result.kind === 'confirmed'
  })
  void bootstrap(true)
}

async function targetChat(ref: ChangeRef, file: string, item?: string | null): Promise<void> {
  const locale = currentLocale()
  const tr = createTranslator(locale)
  const target = chosenAgent()?.target
  if (!target || destinationBlocker(tr)) return
  try {
    const result = await plugin.request(
      'chat.target',
      { ...ref, file, item: item ?? null, target, locale },
      REQUEST
    )
    if (read(snapshot)?.workspaceId !== ref.workspaceId || chosenAgent()?.value !== destinationKey(target)) return
    recordDispatchResult(result)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

export const RECHECK_MS = 30_000

const bootstrap = singleFlight(async (fresh) => {
  const last = read(submission)
  let next: ChatSnapshot
  try {
    next = await plugin.request('chat.context', { locale: currentLocale() }, REQUEST)
  } catch (error) {
    next = { workspaceId: null, context: { kind: 'unavailable', problem: messageOf(error) } }
  }
  // The refresh queued by submit owns the first agent listing after delivery.
  const current = read(submission)
  if (last !== current && current?.kind === 'finished' && current.checking) return
  updateDestinations(next)
  void loadModels()
  await load(fresh)
})

export function setup(ctx: PanelContext): void {
  lastLocale = currentLocale()
  void bootstrap()
  void loadVersion()
  const recheck = setInterval(() => {
    if (read(ctx.visible)) void bootstrap()
    // A worker restart can end an update without the event reaching this panel.
    if (read(versionView)?.updating) void loadVersion()
  }, RECHECK_MS)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(recheck) },
    plugin.on('plugin.version.changed', () => { void loadVersion() }),
    plugin.on('board.changed', () => { void load(true) }),
    on('workspace.changed', ({ context }) => {
      if (!context || context.workspaceId !== read(snapshot)?.workspaceId) {
        revision++
        clearDraft()
        set(snapshot, null)
        set(agents, [])
        set(manualTab, null)
        set(notice, null)
        set(preparedSnippet, null)
        set(resetAsked, false)
      }
      void bootstrap()
    }),
    on('agent.status.changed', () => { void bootstrap() })
  )
}

function sendBlocker(tr: Translate): string | null {
  if (isSending()) return tr('blockers.sending')
  if (read(versionView)?.updating) return tr('blockers.pluginUpdating')
  const last = read(submission)
  if (last?.kind === 'finished' && last.checking) return tr('blockers.checkingAgent')
  return null
}

function destinationBlocker(tr: Translate): string | null {
  const held = sendBlocker(tr)
  if (held) return held
  if (read(destinationsWorkspace) !== read(snapshot)?.workspaceId) {
    return read(destinationProblem) ?? tr('blockers.checkingWorkspace')
  }
  const agent = chosenAgent()
  if (!agent) return read(destinationProblem) ?? tr('blockers.chooseDestination')
  return agent.blocker ? tr(agent.blocker) : null
}

function procedureBlocker(snap: WorkspaceSnapshot, tr: Translate): string | null {
  if (snap.workspaceSealed) return tr('blockers.workspaceSealed')
  if (snap.preflight?.superpowers) return tr('blockers.superpowers')
  const destination = chosenAgent()
  if (!destination) return sendBlocker(tr)
  if (read(previewAgent) !== destination.target.agent) return tr('blockers.checkingAgent')
  return destinationBlocker(tr)
}

function VersionButton({ tr }: { tr: Translate }) {
  const view = read(versionView)
  const installed = view?.installed ?? PLUGIN_ABOUT.version
  const newer = view?.comparison === 'newer' && view.latest ? view.latest : null
  return (
    <Button
      size="sm"
      variant={read(versionShown) ? 'solid' : newer ? 'outline' : 'ghost'}
      tone={newer ? 'accent' : 'neutral'}
      icon="package"
      tooltip={newer ? tr('version.buttonTooltipNewer', { latest: newer }) : tr('version.buttonTooltip')}
      onPress={toggleVersion}
    >
      {newer ? `v${installed} → ${newer}` : `v${installed}`}
    </Button>
  )
}

function gitVersionLabel(view: PluginVersionView | null, tr: Translate): string {
  if (!view) return tr('version.unknown')
  if (view.check === 'never') return tr('version.notChecked')
  if (view.check !== 'ok') return tr('version.unavailable')
  return view.latest ?? tr('version.noTags')
}

function VersionCard({ locale, tr }: { locale: Locale; tr: Translate }) {
  const view = read(versionView)
  const installed = view?.installed ?? PLUGIN_ABOUT.version
  const checking = read(versionChecking)
  const updating = view?.updating === true
  const outcome = read(versionOutcome)
  const notice = read(versionNotice)
  const latest = view?.latest ?? null
  const status = !view || view.check !== 'ok' ? null
    : view.comparison === 'newer' ? tr('version.status.newer')
      : view.comparison === 'same' ? tr('version.status.same')
        : view.comparison === 'behind' ? tr('version.status.behind') : null
  const checkedAt = view?.checkedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(view.checkedAt))
    : null
  return (
    <Card title={tr('version.title')}>
      <Stack gap="sm">
        <Row gap="lg" wrap>
          <Stack gap="none">
            <Text muted size="xs">{tr('version.installed')}</Text>
            <Text weight="semibold">{installed}</Text>
          </Stack>
          <Stack gap="none">
            <Text muted size="xs">{tr('version.onGit')}</Text>
            <Text weight="semibold" tone={view?.comparison === 'newer' ? 'accent' : undefined}>{gitVersionLabel(view, tr)}</Text>
          </Stack>
        </Row>
        {status ? <Text size="sm">{status}</Text> : null}
        {view?.checkProblem ? <Text size="sm" tone="warning">{view.checkProblem}</Text> : null}
        {checkedAt ? <Text muted size="xs">{tr('version.checkedAt', { time: checkedAt })}</Text> : null}
        {view && !view.autoCheck ? <Text muted size="xs">{tr('version.autoCheckOff')}</Text> : null}
        {view?.updateBlocker ? <Callout tone="neutral" icon="info">{view.updateBlocker}</Callout> : null}
        {updating ? <Spinner label={tr('version.updating', { latest: latest ?? '' })} /> : null}
        {outcome ? (
          <Callout tone={outcome.tone} title={tr('version.outcomeTitle')}>
            <Stack gap="xs">
              <Text>{outcome.message}</Text>
              {outcome.detail ? <Text muted size="xs">{outcome.detail}</Text> : null}
              {outcome.command ? <CodeView code={outcome.command} language="shell" wrap /> : null}
            </Stack>
          </Callout>
        ) : null}
        {notice ? <Text muted size="xs">{notice}</Text> : null}
        <Row gap="xs" align="center" wrap>
          <Button
            size="sm"
            variant="outline"
            icon="refresh"
            disabled={checking || updating}
            tooltip={tr('version.checkTooltip')}
            onPress={() => void loadVersion(true)}
          >
            {checking ? tr('version.checking') : tr('version.checkNow')}
          </Button>
          {view?.canUpdate && latest ? (
            <Button
              size="sm"
              variant="solid"
              tone="accent"
              icon="download"
              disabled={isSending() || updating || checking}
              tooltip={isSending() ? tr('blockers.sending') : tr('version.updateTooltip', { latest })}
              onPress={updatePlugin}
            >
              {tr('version.update', { latest })}
            </Button>
          ) : null}
          {view?.releaseUrl && latest ? <Link href={view.releaseUrl}>{tr('version.openTag', { latest })}</Link> : null}
        </Row>
      </Stack>
    </Card>
  )
}

function DestinationPicker({ header, tr }: { header: boolean; tr: Translate }) {
  const options = read(agents)
  const choice = chosenAgent()
  const multiple = options.length > 1 && options[0].target.kind !== 'new'
  if (!header && choice?.target.kind === 'chat' && choice.state) {
    return (
      <Row gap="xs" align="center">
        <Text tone={AGENT_TONE[choice.state]} size="xs">●</Text>
        <Text muted size="xs">{`${agentKindLabel(choice.target.agent, tr)} · ${tr(`agentState.${choice.state}`)}`}</Text>
      </Row>
    )
  }
  if (header !== multiple || options.length === 0) return null
  if (choice && options.length === 1) return <Text muted size="xs" truncate>{choice.label}</Text>
  const targetKind = options[0].target.kind
  const label = targetKind === 'new' ? tr('destinations.selectLabelNew')
    : targetKind === 'terminal' ? tr('destinations.selectLabelTerminal') : tr('destinations.selectLabelChat')
  const placeholder = targetKind === 'new' ? tr('destinations.selectPlaceholderNew')
    : targetKind === 'terminal' ? tr('destinations.selectPlaceholderTerminal') : tr('destinations.selectPlaceholderChat')
  return (
    <Select
      label={label}
      labelHidden
      value={choice?.value ?? ''}
      placeholder={placeholder}
      options={options.map(({ value, label }) => ({ value, label }))}
      disabled={isSending()}
      onChange={selectAgent}
    />
  )
}

function ChatTitle({ tr }: { tr: Translate }) {
  const choice = chosenAgent()
  if (read(agents).length !== 1 || !choice?.chatTitle) return null
  const expanded = read(expandedChat) === choice.value
  return (
    <List label={tr('destinations.chatTitle')}>
      <ListItem icon={expanded ? 'collapse' : 'expand'}
        onPress={() => set(expandedChat, expanded ? null : choice.value)}>
        <Text size="sm" truncate={!expanded}>{choice.chatTitle}</Text>
      </ListItem>
    </List>
  )
}

function NewChatOptions({ tr }: { tr: Translate }) {
  const target = chosenAgent()?.target
  if (target?.kind !== 'new') return null
  const catalog = read(modelCatalog)
  if (catalog?.key !== catalogKey(target.agent)) return null
  if (catalog.models === undefined) return <Spinner label={tr('newChat.loadingModels')} />
  const models = launchModels(target.agent)
  if (!models.length) return null
  const { model, effort } = launchOptions(target.agent)
  const preferred = models.find((entry) => entry.preferred)
  return (
    <Stack gap="xs">
      <Select
        label={tr('newChat.modelLabel')}
        value={model?.id ?? DEFAULT_OPTION}
        options={[
          {
            value: DEFAULT_OPTION,
            label: preferred ? tr('newChat.defaultModelNamed', { name: preferred.label }) : tr('newChat.defaultModel')
          },
          ...models.map(({ id, label }) => ({ value: id, label }))
        ]}
        disabled={isSending()}
        onChange={chooseModel}
      />
      {model?.efforts.length ? (
        <Select
          label={tr('newChat.effortLabel')}
          value={effort ?? DEFAULT_OPTION}
          options={[
            { value: DEFAULT_OPTION, label: tr('newChat.defaultEffort') },
            ...model.efforts.map(({ id, label }) => ({ value: id, label }))
          ]}
          disabled={isSending()}
          onChange={chooseEffort}
        />
      ) : null}
    </Stack>
  )
}

function PreparedChatSnippet({ tr }: { tr: Translate }) {
  const snippet = read(preparedSnippet)
  if (!snippet) {
    return null
  }
  return (
    <Callout tone="accent" icon="copy" title={tr('preparedSnippet.title')}>
      <Stack gap="xs">
        <CodeView code={snippet} wrap />
        <Row gap="xs">
          <Button
            size="xs"
            variant="ghost"
            icon="close"
            tooltip={tr('preparedSnippet.dismissTooltip')}
            onPress={() => set(preparedSnippet, null)}
          >
            {tr('preparedSnippet.dismiss')}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function PreflightBanners({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
  const preflight = snap.preflight
  if (!preflight) {
    return null
  }
  if (preflight.superpowers) {
    const canTurnOff = !snap.sessionLocked
    return (
      <Callout tone="warning" icon="warning" title={tr('preflight.superpowersTitle')}>
        <Stack gap="xs">
          <Text size="xs">
            {canTurnOff
              ? tr('preflight.superpowersCanTurnOff', { source: preflight.superpowers.source })
              : tr('preflight.superpowersLocked', { source: preflight.superpowers.source })}
          </Text>
          <CodeView code={preflight.superpowers.remediation} language="sh" wrap />
          <Row gap="xs" wrap>
            {canTurnOff ? (
              <Button
                size="sm"
                variant="outline"
                disabled={isSending()}
                tooltip={tr('preflight.turnOffOpenspecTooltip')}
                onPress={() => toggleWorkflow(false)}
              >
                {tr('preflight.turnOffOpenspec')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              icon="refresh"
              tooltip={tr('preflight.recheckTooltip')}
              onPress={refresh}
            >
              {tr('preflight.recheck')}
            </Button>
          </Row>
        </Stack>
      </Callout>
    )
  }
  if (!preflight.openspecCli) {
    return (
      <Callout tone="warning" icon="info" title={tr('preflight.cliMissingTitle')}>
        <Text size="xs">{tr('preflight.cliMissingBody')}</Text>
      </Callout>
    )
  }
  if (preflight.profileHint) {
    return (
      <Callout tone="accent" icon="info" title={tr('preflight.extendedProfileTitle')}>
        <Stack gap="xs">
          <Text size="xs">{tr('preflight.extendedProfileBody')}</Text>
          <CodeView code={preflight.profileHint} language="sh" wrap />
        </Stack>
      </Callout>
    )
  }
  return null
}

function MatchedBanner({ snap, change, tr }: { snap: WorkspaceSnapshot; change: string; tr: Translate }) {
  if (!snap.matchedBy) {
    return null
  }
  const busy = bindingBusy()
  return (
    <Callout tone="accent" icon="info" title={tr('binding.matchedTitle', { change })}>
      <Stack gap="xs">
        <Text size="xs">{tr(`binding.matchedBy.${snap.matchedBy}`)}</Text>
        <Row gap="xs" wrap>
          <Button
            size="sm"
            variant="outline"
            icon="check"
            disabled={busy}
            tooltip={tr('binding.bindTooltip')}
            onPress={() => bindChange(change)}
          >
            {tr('binding.bind')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon="close"
            disabled={busy}
            tooltip={tr('binding.notThisChangeTooltip')}
            onPress={() => (snap.sessionLocked ? set(resetAsked, true) : resetBinding())}
          >
            {tr('binding.notThisChange')}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function ResetConfirmation({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
  if (!read(resetAsked) || !(snap.sessionLocked || snap.matchedBy)) {
    return null
  }
  const busy = bindingBusy()
  const title = snap.task
    ? tr('binding.resetTitleChange', { change: snap.task.change })
    : tr('binding.resetTitle')
  return (
    <Callout tone="warning" icon="warning" title={title}>
      <Stack gap="xs">
        <Text size="xs">{tr('binding.resetBody')}</Text>
        <Row gap="xs" wrap>
          <Button size="sm" variant="solid" disabled={busy} onPress={resetBinding}>
            {tr('binding.resetConfirm')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onPress={() => set(resetAsked, false)}>
            {tr('binding.resetCancel')}
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function StepStepper({ current, completed, tr, locale }: {
  current: PilotStep; completed: boolean; tr: Translate; locale: Locale
}) {
  const activeIndex = PILOT_STEPS.find((entry) => entry.step === current)?.index ?? 1
  return (
    <Box direction="row" align="start" gap="none">
      {PILOT_STEPS.map((entry) => {
        const label = tr(`steps.${entry.step}`)
        const done = completed || entry.index < activeIndex
        const here = !completed && entry.index === activeIndex
        // Row centers each wrapped line. Keep the check mark attached to the last word.
        const caption = `${label}${done ? '\u200a✓' : ''}`
        return (
          <Box key={entry.step} width={0} minWidth={entry.minWidth[locale]} grow align="center" gap="xs">
            <Box width="94%" height={20} justify="center" align="stretch">
              {here ? (
                // Same thickness as the Progress bars beside it; only the colour marks the current stage.
                <Box height={8} radius="full" background="success" border="success" />
              ) : (
                <Progress label={tr('steps.completion', { label: `${entry.index}. ${label}` })} labelHidden value={done ? 100 : 0} />
              )}
            </Box>
            <Row justify="center" gap="xs" wrap>
              {caption.split(' ').map((word, index) => (
                <Text
                  key={index}
                  tone={here ? 'success' : 'neutral'}
                  size="xs"
                  muted={!done && !here}
                  weight={here ? 'semibold' : 'regular'}
                >
                  {word}
                </Text>
              ))}
            </Row>
          </Box>
        )
      })}
    </Box>
  )
}

function ReviewLink({ points, action, tr }: { tr: Translate; points: Checkpoint[]; action: 'apply' | 'parallel' }) {
  const blockers = reviewBlockers(points, action)
  if (!blockers.length) return null
  const subject = tr(action === 'apply' ? 'review.applyBlocked' : 'review.parallelBlocked')
  return (
    <Row gap="xs" align="center" wrap>
      <Text size="xs" tone="warning">{`${subject} · ${blockers[0].title}`}</Text>
      <Button size="xs" variant="outline" tooltip={tr('review.blockersTooltip')} onPress={() => switchTab('review')}>
        {tr('review.blockers', { count: blockers.length })}
      </Button>
    </Row>
  )
}

function ProcedureDeck(props: {
  checkpoints: Checkpoint[]
  change: string | null
  procedures: ProcedureAction[]
  emphasized: ProcedureId | undefined
  blocker: string | null
  superpowersBlocked: boolean
  tr: Translate
}) {
  if (props.procedures.length === 0) {
    return null
  }
  const { tr } = props
  const held = props.procedures.find(action => action.primary && action.disabledReason)
  return (
    <Stack gap="xs">
      <Box direction="row" gap="sm" wrap>
        {props.procedures.map(action => {
          const reason = action.disabledReason ?? props.blocker
          const emphasized = action.id === props.emphasized
          return (
            <Box key={action.id} minWidth={164} grow align="stretch">
              <Button size="sm" icon={PROCEDURE_ICON[action.id]}
                variant={emphasized ? 'solid' : 'outline'} tone={emphasized ? 'accent' : 'neutral'}
                disabled={reason !== null} tooltip={reason ?? action.tooltip ?? tr(`procedure.defaultTooltip.${action.id}`)}
                onPress={() => act({ kind: 'procedure', change: props.change, procedure: action.id }, action.label)}>
                {action.label}
              </Button>
            </Box>
          )
        })}
      </Box>
      {props.procedures.map(action =>
        action.disabledReason && (action.id === 'apply' || action.id === 'parallel') ?
          <ReviewLink key={action.id} action={action.id} points={props.checkpoints} tr={tr} /> : null
      )}
      {held?.disabledReason && !props.superpowersBlocked &&
       !((held.id === 'apply' || held.id === 'parallel') && reviewBlockers(props.checkpoints, held.id).length) ? (
        <Text muted size="xs">{held.disabledReason}</Text>
      ) : null}
    </Stack>
  )
}

// Until a configured search answers, the summary says so. The requests themselves are on a tab of their own.
function RequestsStatus({ task, pending, tr }: { task: ActiveTaskView; pending: boolean; tr: Translate }) {
  if (!task.pullRequestsUnknown) {
    return null
  }
  return <Text muted size="xs">{tr(pending ? 'pullRequests.checking' : 'pullRequests.unknown')}</Text>
}

function deliveryOutcome(
  last: Extract<Submission, { kind: 'finished' }>,
  tr: Translate
): { text: string; tone: Tone } | null {
  const { target, result } = last
  if (result.kind === 'refused') {
    return read(intent)?.kind === 'stale' || result.reason === destinationBlocker(tr)
      ? null : { tone: 'warning', text: result.reason }
  }
  if (result.kind === 'uncertain') {
    return {
      tone: 'warning',
      text: tr(target.kind === 'terminal' ? 'composer.terminalNotConfirmed' : 'orcaChat.deliveryNotConfirmed')
    }
  }
  const message = tr(result.delivery === 'terminal' ? 'worker.sentToTerminal'
    : result.delivery === 'queued' ? 'orcaChat.queued' : 'orcaChat.sent')
  return { tone: 'success', text: target.kind === 'new' ? `${tr('orcaChat.started')} ${message}` : message }
}

function DeliveryFeedback({ tr }: { tr: Translate }) {
  const last = read(submission)
  if (last?.kind === 'pending') {
    return last.subject ? <Spinner label={`${last.subject} · ${tr('composer.sending')}`} /> : null
  }
  const outcome = last ? deliveryOutcome(last, tr) : null
  if (!last || !outcome) return null
  return <Text tone={outcome.tone} size="xs">{last.subject ? `${last.subject} · ${outcome.text}` : outcome.text}</Text>
}

const sameIntent = (first: DraftAction, second: GuidedIntent): boolean =>
  first.kind === 'procedure' && first.procedure === second.procedure && first.change === second.change

// The outcome of an action sent on the first press, shown beside a control far from the actions card.
function DirectStatus({ action, tr }: { action: GuidedIntent; tr: Translate }) {
  const last = read(submission)
  if (!last?.subject || !sameIntent(last.kind === 'pending' ? last.request.intent : last.intent, action)) return null
  if (last.kind === 'pending') return <Spinner label={tr('composer.sending')} />
  const outcome = deliveryOutcome(last, tr)
  return outcome ? <Text tone={outcome.tone} size="xs">{outcome.text}</Text> : null
}

function Composer({ snap, action, locale, tr }: { snap: WorkspaceSnapshot; action: DraftAction; locale: Locale; tr: Translate }) {
  const destination = chosenAgent()
  const target = currentTarget()
  const free = action.kind === 'free'
  const pending = isSending()
  const built = action.kind === 'stale'
    ? { refused: tr('composer.staleNote', { reason: action.reason }) }
    : instructionFor(snap, action, locale)
  const preview = 'refused' in built ? built : composeMessage(built.text, read(note), target?.kind === 'terminal', locale)
  const problem = destinationBlocker(tr) ?? (free ? null : procedureBlocker(snap, tr))
  const disabled = problem !== null || 'refused' in preview
  const setup = action.kind === 'procedure' && action.procedure === 'init'
  const label = target?.kind === 'new' && setup ? tr('composer.startSetupChat')
    : target?.kind === 'new' ? tr('composer.startChatWith', { agentName: agentKindLabel(target.agent, tr) })
    : target?.kind === 'terminal' ? tr('composer.sendToTerminal') : tr('composer.sendToChat')
  const hint = target?.kind === 'new' ? tr('composer.firstMessageHint') : undefined
  return (
    <Stack gap="xs">
      <Textarea
        label={tr(free ? 'composer.freeMessageLabel' : 'composer.guidedNoteLabel')}
        labelHidden
        placeholder={tr(free ? 'composer.freePlaceholder' : 'composer.guidedPlaceholder')}
        value={read(note)}
        onChange={(value) => {
          dismissSettledResult()
          set(note, value)
        }}
        onSubmit={(value) => submit(action, value)}
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        disabled={pending}
      />
      {'refused' in preview ? (
        free && !read(note).trim() ? null : <Text tone="warning" size="xs">{preview.refused}</Text>
      ) : !free && !problem ? (
        <Collapsible title={tr('composer.previewTitle')}>
          <CodeView code={preview.text} wrap />
        </Collapsible>
      ) : null}
      <Row justify="between" gap="xs" align="center" wrap>
        <Button size="sm" variant="ghost" disabled={pending} onPress={clearDraft}>
          {tr(free ? 'composer.clearFree' : 'composer.cancelAction')}
        </Button>
        <Button
          size="sm"
          variant="solid"
          tone={disabled ? 'neutral' : 'accent'}
          icon="next"
          disabled={disabled}
          tooltip={problem ?? destination?.label ?? hint}
          onPress={() => submit(action, read(note))}
        >
          {pending ? tr('composer.sending') : label}
        </Button>
      </Row>
      {hint && !disabled && !read(submission) ? (
        <Text size="xs" muted truncate>{hint}</Text>
      ) : null}
      {!free && !snap.sessionLocked && !disabled ? (
        <Text size="xs" muted>{tr('composer.lockWarning')}</Text>
      ) : null}
    </Stack>
  )
}

function highlightedProcedure(procedures: ProcedureAction[], change: string | null): ProcedureId | undefined {
  const draft = read(intent)
  if (draft && draft.kind !== 'stale') {
    return draft.kind === 'procedure' && draft.change === change ? draft.procedure : undefined
  }
  const last = read(submission)
  const agent = chosenAgent()
  const active = last?.kind === 'pending' ? last.request.intent : last?.checking ? last.intent : agent?.running
  if (active?.kind === 'procedure' && active.change === change) return active.procedure
  if (active || agent?.blocker) return undefined
  return procedures.find(procedure => procedure.primary)?.id
}

function ActionCard({ snap, free = false, locale, tr }: { snap: WorkspaceSnapshot; free?: boolean; locale: Locale; tr: Translate }) {
  const start = snap.emptyStart
  const task = snap.task
  const procedures = task?.procedures ?? start?.procedures ?? []
  const action = free ? { kind: 'free' } as const : read(intent)
  const selected = action?.kind === 'procedure' && action.change === (task?.change ?? null)
    ? procedures.find(procedure => procedure.id === action.procedure) : undefined
  const step: PilotStep = task?.step ?? 'start'
  const problem = destinationBlocker(tr)
  const change = task?.change ?? null
  const ready = procedures.filter(procedure => !procedure.disabledReason)
  // The composer is one press away only where a stage action would otherwise leave at once.
  const annotated = !free && !action && ready.some(procedure =>
    usesFirstPress(snap, { kind: 'procedure', change, procedure: procedure.id })
  ) ? ready.find(procedure => procedure.primary) ?? ready[0] : undefined
  const held = procedureBlocker(snap, tr)
  return (
    <Card>
      <Stack gap="sm">
        <Row align="center" justify="between" gap="xs" wrap>
          <Heading level={3}>{free ? tr('composer.freeChatHeading') : tr(`stageHeading.${step}`)}</Heading>
          <DestinationPicker header={false} tr={tr} />
        </Row>
        <ChatTitle tr={tr} />
        <NewChatOptions tr={tr} />
        {!free && start && !start.hasOpenspecRoot ? (
          <Text size="sm">{tr('composer.notInitialized')}</Text>
        ) : null}
        {!free ? (
          <ProcedureDeck
            checkpoints={task?.checkpoints ?? []}
            emphasized={highlightedProcedure(procedures, change)}
            change={change}
            procedures={procedures}
            blocker={held}
            superpowersBlocked={Boolean(snap.preflight?.superpowers)}
            tr={tr}
          />
        ) : null}
        {annotated ? (
          <Row justify="end">
            <Button size="xs" variant="ghost" icon="edit" disabled={held !== null}
              tooltip={held ?? tr('composer.addInstructionsTooltip')}
              onPress={() => prepare({ kind: 'procedure', change, procedure: annotated.id })}>
              {tr('composer.addInstructions')}
            </Button>
          </Row>
        ) : null}
        {task?.step === 'start' && !free ? <Text muted size="xs">{tr('composer.firstDocument')}</Text> : null}
        {selected ? <Text size="sm" weight="medium">{tr('composer.selectedAction', { action: selected.label })}</Text> : null}
        {action ? <Composer snap={snap} action={action} locale={locale} tr={tr} /> : null}
        {problem && !isSending() ? <Text tone="warning" size="xs">{problem}</Text> : null}
        <DeliveryFeedback tr={tr} />
        {free ? (
          <Button
            size="sm"
            variant="outline"
            icon="layers"
            disabled={isSending()}
            tooltip={tr('composer.enableOpenspecTooltip')}
            onPress={() => toggleWorkflow(true)}
          >
            {tr('composer.enableOpenspec')}
          </Button>
        ) : start?.hasOpenspecRoot ? (
          <Stack gap="xs">
            <Row gap="xs" align="center" wrap>
              <Text muted size="xs">{tr('composer.suggestedChange')}</Text>
              <Code>{start.suggestedSlug}</Code>
            </Row>
            {snap.availableChanges.length === 1 ? (
              <Row gap="xs" align="center" wrap>
                <Text muted size="xs">{tr('composer.unclaimedChange')}</Text>
                <Code>{snap.availableChanges[0]}</Code>
                <Button
                  size="xs"
                  variant="outline"
                  icon="check"
                  disabled={bindingBusy()}
                  tooltip={tr('binding.bindTooltip')}
                  onPress={() => bindChange(snap.availableChanges[0])}
                >
                  {tr('binding.bind')}
                </Button>
              </Row>
            ) : snap.availableChanges.length > 1 ? (
              <Select
                label={tr('composer.bindExistingLabel')}
                placeholder={tr('composer.bindExistingPlaceholder')}
                value=""
                options={snap.availableChanges.map((name) => ({ value: name, label: name }))}
                disabled={bindingBusy()}
                onChange={bindChange}
              />
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Card>
  )
}

// Findings are counted on the tab they belong to: the plan itself on Specs, its split into work on Tasks.
const SPEC_KINDS: readonly Checkpoint['kind'][] = ['validation-error', 'validation-note', 'question', 'missing-spec']

const VERDICT_MARK = 40
const VERDICT_KINDS = 24

function byKind(points: Checkpoint[]): [Checkpoint['kind'], Checkpoint[]][] {
  const groups = new Map<Checkpoint['kind'], Checkpoint[]>()
  for (const point of points) {
    const group = groups.get(point.kind)
    if (group) group.push(point)
    else groups.set(point.kind, [point])
  }
  return [...groups]
}

// What needs attention on a tab. It keeps one height whatever the count, so a refresh that
// brings findings or clears them moves nothing below; the findings themselves are in Review.
function Verdict({ points, tr }: { points: Checkpoint[]; tr: Translate }) {
  const count = points.length
  const tone: Tone = count === 0 ? 'success' : points.some((point) => point.tone === 'warning') ? 'warning' : 'accent'
  return (
    <Box gap="xs">
      <Box direction="row" align="center" gap="sm" minHeight={VERDICT_MARK}>
        <Box minWidth={VERDICT_MARK} minHeight={VERDICT_MARK} paddingX="xs" radius="lg" background={tone}
          align="center" justify="center" shrink={false}>
          <Heading level={2}>{count === 0 ? '✓' : String(count)}</Heading>
        </Box>
        <Box grow minWidth={0}>
          <Text weight="semibold">{count === 0 ? tr('verdict.clear') : tr('verdict.attention', { count })}</Text>
        </Box>
        {count > 0 ? (
          <Box shrink={false}>
            <Button size="sm" variant="solid" tooltip={tr('verdict.openTooltip')} onPress={() => switchTab('review')}>
              {tr('verdict.open')}
            </Button>
          </Box>
        ) : null}
      </Box>
      <Box direction="row" align="center" gap="xs" wrap minHeight={VERDICT_KINDS}>
        {count === 0 ? <Text muted size="xs">{tr('verdict.none')}</Text> : byKind(points).map(([kind, entries]) => (
          <Badge key={kind} tone={entries[0].tone}>{`${tr(`verdict.kind.${kind}`)} ${entries.length}`}</Badge>
        ))}
      </Box>
    </Box>
  )
}

// One figure and what it counts.
function Tile({ value, label, children }: { value: string; label: string; children?: OrcaNode }) {
  return (
    <Box border radius="md" padding="xs" gap="none" minWidth={0}>
      <Heading level={3}>{value}</Heading>
      <Text size="xs" muted truncate>{label}</Text>
      {children}
    </Box>
  )
}

const MD_LINK = /\[([^\]]+)\]\([^)]*\)/g
const MD_MARK = /\*\*|`/g

// A line of Markdown as the words alone: a link reads as its text, and bold and code marks go.
export const plain = (text: string): string => text.replace(MD_LINK, '$1').replace(MD_MARK, '')

const REVIEW_SHOWN = 5
const wholeGroups = atom<string[]>([])

function toggled(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((entry) => entry !== key) : [...list, key]
}

function PointsToReview(props: {
  ref: ChangeRef
  checkpoints: Checkpoint[]
  chatBlocker: string | null
  procBlocker: string | null
  tr: Translate
}) {
  const { tr } = props
  const reconcile: GuidedIntent = { kind: 'procedure', change: props.ref.change, procedure: 'update' }
  return (
    <Stack gap="sm">
      {byKind(props.checkpoints).map(([kind, entries], position) => {
        const key = `${props.ref.workspaceId}:${props.ref.change}:${kind}`
        const whole = read(wholeGroups).includes(key)
        const hidden = entries.length - REVIEW_SHOWN
        return (
          <Stack key={kind} gap="xs">
            {position > 0 ? <Separator /> : null}
            <Row gap="xs" align="center">
              <Badge tone={entries[0].tone}>{String(entries.length)}</Badge>
              <Text weight="semibold" size="sm">{entries[0].title}</Text>
            </Row>
            {(whole ? entries : entries.slice(0, REVIEW_SHOWN)).map((point) => {
              const file = point.targetFile
              return (
                <Row key={point.id} gap="xs" align="start" justify="between">
                  <Box grow minWidth={0}>
                    <Text size="sm">{point.detail}</Text>
                  </Box>
                  {file ? (
                    <Box direction="row" gap="xs" shrink={false}>
                      <IconButton icon="terminal" size="xs" variant="ghost" label={tr('review.toChat')}
                        disabled={props.chatBlocker !== null}
                        tooltip={props.chatBlocker ?? tr('review.toChatCheckpointTooltip')}
                        onPress={() => targetChat(props.ref, file, point.targetItem ?? point.title)} />
                      <IconButton icon="edit" size="xs" variant="ghost" label={tr('review.openInEditor')}
                        tooltip={tr('review.openInEditorTooltip')} onPress={() => editFile(props.ref, file)} />
                    </Box>
                  ) : null}
                </Row>
              )
            })}
            {hidden > 0 ? (
              <Row>
                <Button size="xs" variant="ghost" onPress={() => set(wholeGroups, toggled(read(wholeGroups), key))}>
                  {whole ? tr('review.showFewer') : tr('review.showMore', { count: hidden })}
                </Button>
              </Row>
            ) : null}
          </Stack>
        )
      })}
      {props.checkpoints.some(point => point.fixAction === 'update') ? (
        <Stack gap="xs">
          <Button size="sm" variant="outline" icon="refresh" disabled={props.procBlocker !== null}
            tooltip={props.procBlocker ?? tr('review.reconcileTooltip')}
            onPress={() => act(reconcile, tr('review.reconcile'))}>
            {tr('review.reconcile')}
          </Button>
          <DirectStatus action={reconcile} tr={tr} />
        </Stack>
      ) : null}
    </Stack>
  )
}

// Sections of Specs and Tasks the person opened or closed themselves.
const chosenSections = atom<Record<string, boolean>>({})

// A section is a row that opens on a press. Until the person opens or closes it, it follows how
// it starts, so the section in work opens as the work moves on.
function section(ref: ChangeRef, id: string, startsOpen: boolean): { open: boolean; onChange: (open: boolean) => void } {
  const key = `${ref.workspaceId}:${ref.change}:${id}`
  return {
    open: read(chosenSections)[key] ?? startsOpen,
    onChange: (open) => set(chosenSections, { ...read(chosenSections), [key]: open })
  }
}

type Shown = { open: boolean; onChange: (open: boolean) => void }

// The height of a section's name, so what stands beside it lines up with the name and not with what opens under it.
const SECTION_ROW = 36
const CHIP = 18

// The row of a section: its name opens it, and its count stands at the right edge.
function SectionHead(props: { title: string; shown: Shown; disabled?: boolean; children: OrcaNode }) {
  return (
    <Box direction="row" align="start" gap="sm">
      <Box grow minWidth={0}>
        <Collapsible title={props.title} disabled={props.disabled} {...props.shown} />
      </Box>
      <Box shrink={false} minHeight={SECTION_ROW} justify="center">{props.children}</Box>
    </Box>
  )
}

// One line that names a place in a document. A press anywhere on it shows that place in Orca's editor.
function PlaceRow(props: { ref: ChangeRef; file: string; line: number; children: OrcaNode }) {
  return (
    <ListItem onPress={() => editFile(props.ref, props.file, props.line)}>
      <Box direction="row" align="center" gap="sm">{props.children}</Box>
    </ListItem>
  )
}

// The words of a row, cut to one line.
function RowText(props: { text: string; muted?: boolean; strong?: boolean }) {
  return (
    <Box grow minWidth={0}>
      <Text truncate muted={props.muted} weight={props.strong ? 'medium' : 'regular'}>{props.text}</Text>
    </Box>
  )
}

// A row that stands out from its neighbours: the task the work comes to next, or a requirement the change adds.
type Standout = 'next' | 'added'
type RowEntry = { key: string; row: OrcaNode; standout?: Standout }

// The rows of a section. A row that stands out lies on a surface of its own, and a List holds
// nothing but rows, so such rows and the plain rows around them are lists of their own.
function Rows({ label, entries }: { label: string; entries: RowEntry[] }) {
  const groups: { standout?: Standout; entries: RowEntry[] }[] = []
  for (const entry of entries) {
    const last = groups[groups.length - 1]
    if (last && last.standout === entry.standout) last.entries.push(entry)
    else groups.push({ standout: entry.standout, entries: [entry] })
  }
  return (
    <Box>
      {groups.map((group) => {
        const key = group.entries[0].key
        const list = <List key={key} label={label}>{group.entries.map((entry) => entry.row)}</List>
        return group.standout === 'next' ? <Box key={key} background="card" border radius="md">{list}</Box>
          : group.standout === 'added' ? <Box key={key} background="success" radius="md">{list}</Box>
          : list
      })}
    </Box>
  )
}

// A delta kind as its mark on its tint, with a count where one is given.
function DeltaChip({ delta, count }: { delta: DeltaKind; count?: number }) {
  return (
    <Box minWidth={CHIP} minHeight={CHIP} paddingX="xs" radius="sm" background={DELTA_FILL[delta]}
      align="center" justify="center" shrink={false}>
      <Text size="xs" weight="medium" tone={DELTA_TONE[delta]}>{`${DELTA_MARK[delta]}${count ?? ''}`}</Text>
    </Box>
  )
}

function RequirementRow({ ref, req }: { ref: ChangeRef; req: SpecRequirement }) {
  return (
    <PlaceRow ref={ref} file={req.file} line={req.line}>
      <DeltaChip delta={req.delta} />
      <RowText text={req.name} />
    </PlaceRow>
  )
}

// How much the plan holds: the requirements with what happens to them, then the scenarios and the decisions.
function SpecSummary({ parsed, tr }: { parsed: ActiveTaskView['parsed']; tr: Translate }) {
  const requirements = parsed.requirements
  const scenarios = requirements.reduce((sum, req) => sum + req.scenarios.length, 0)
  const decisions = parsed.decisions.length
  const deltas = DELTAS.flatMap((delta) => {
    const count = requirements.filter((req) => req.delta === delta).length
    return count > 0 ? [{ delta, count }] : []
  })
  return (
    <Box background="muted" radius="lg" paddingX="sm" paddingY="sm" gap="none">
      <Box direction="row" align="center" gap="sm">
        <Heading level={1}>{String(requirements.length)}</Heading>
        <Box grow minWidth={0}>
          <Text muted truncate>{tr('specsTab.requirements', { count: requirements.length })}</Text>
        </Box>
        {deltas.length > 0 ? (
          <Box direction="row" gap="xs" shrink={false}>
            {deltas.map(({ delta, count }) => <DeltaChip key={delta} delta={delta} count={count} />)}
          </Box>
        ) : null}
      </Box>
      <Text size="xs" muted truncate>
        {`${scenarios} ${tr('specsTab.scenarios', { count: scenarios })} · ${decisions} ${tr('specsTab.decisions', { count: decisions })}`}
      </Text>
    </Box>
  )
}

function SpecsTab(props: { ref: ChangeRef; task: ActiveTaskView; tr: Translate }) {
  const { parsed } = props.task
  const { tr } = props
  const capabilities = [...new Set([...parsed.declaredCapabilities, ...parsed.requirements.map((req) => req.capability)])]

  if (!parsed.why && parsed.decisions.length === 0 && capabilities.length === 0) {
    return props.task.archived ? (
      <EmptyState
        icon="check"
        title={tr('specsTab.archivedTitle')}
        description={tr('specsTab.archivedDescription')}
      />
    ) : (
      <EmptyState
        icon="book"
        title={tr('specsTab.emptyTitle')}
        description={tr('specsTab.emptyDescription')}
      />
    )
  }

  const decisions = section(props.ref, 'decisions', false)
  return (
    <Stack gap="sm">
      <Verdict key="verdict" points={props.task.checkpoints.filter((point) => SPEC_KINDS.includes(point.kind))} tr={tr} />
      <Separator />
      <SpecSummary key="spec-summary" parsed={parsed} tr={tr} />
      <Separator />
      <Stack gap="none">
        {capabilities.map((capability) => {
          const requirements = parsed.requirements.filter((req) => req.capability === capability)
          // The only capability of a change starts open.
          const shown = section(props.ref, `capability:${capability}`, capabilities.length === 1)
          return (
            <Box key={capability}>
              <SectionHead title={capability} shown={shown} disabled={requirements.length === 0}>
                <Text size="xs" muted>{String(requirements.length)}</Text>
              </SectionHead>
              {shown.open && requirements.length > 0 ? (
                // What the change adds stands out from what it only touches.
                <Rows label={capability} entries={requirements.map((req) => {
                  const key = `${req.file}:${req.name}`
                  return {
                    key,
                    row: <RequirementRow key={key} ref={props.ref} req={req} />,
                    standout: req.delta === 'ADDED' ? 'added' : undefined
                  }
                })} />
              ) : null}
            </Box>
          )
        })}

        {parsed.decisions.length > 0 ? (
          <Box key="decisions">
            <SectionHead title={tr('specsTab.decisionsTitle')} shown={decisions}>
              <Text size="xs" muted>{String(parsed.decisions.length)}</Text>
            </SectionHead>
            {decisions.open ? (
              <List label={tr('specsTab.decisionsTitle')}>
                {parsed.decisions.map((decision, index) => (
                  <PlaceRow key={index} ref={props.ref} file="design.md" line={decision.line}>
                    <RowText text={plain(decision.text)} />
                  </PlaceRow>
                ))}
              </List>
            ) : null}
          </Box>
        ) : null}
      </Stack>
    </Stack>
  )
}

// One line for a worker: its mark, its name and, at the right edge, its state in words.
// A finished or inactive worker recedes; one on the card stands in stronger type.
function WorkerRow({ worker, lifted, tr }: { worker: ChildWorkerStatus; lifted: boolean; tr: Translate }) {
  const { state } = worker
  const word = tr(`workerState.${state}`)
  const mark = state === 'working' ? null : WORKER_MARK[state]
  return (
    <ListItem>
      <Box direction="row" align="center" gap="sm">
        <Box width={16} height={20} shrink={false} align="center" justify="center">
          {mark ? (
            <Text key="worker-state" size={state === 'done' ? 'md' : 'xs'} weight="semibold" tone={mark.tone}
              muted={!mark.tone}>{mark.mark}</Text>
          ) : <Spinner key="worker-state" label={word} labelHidden />}
        </Box>
        <RowText text={worker.name} muted={!lifted && (state === 'done' || state === 'inactive')} strong={lifted} />
        <Box shrink={false}>
          <Text size="xs" tone={state === 'permission' ? 'warning' : state === 'done' ? 'success' : undefined}
            muted={state === 'active' || state === 'inactive'}
            weight={state === 'working' || state === 'permission' ? 'semibold' : state === 'done' ? 'medium' : 'regular'}>
            {state === 'done' ? `✓ ${word}` : word}
          </Text>
        </Box>
      </Box>
    </ListItem>
  )
}

// Like the section in work on Tasks: whoever waits for the person stands on a yellow card, and
// while nobody waits, whoever works stands on a green one. Every other worker is a line below.
function WorkersTab({ workers, tr }: { workers: ChildWorkerStatus[]; tr: Translate }) {
  const label = tr('taskCard.workersTab', { count: workers.length })
  const waiting = workers.filter((worker) => worker.state === 'permission')
  const working = workers.filter((worker) => worker.state === 'working')
  const card = waiting.length > 0 ? { tone: 'warning' as const, title: 'workersTab.waiting' as const, shown: waiting }
    : working.length > 0 ? { tone: 'success' as const, title: 'workersTab.working' as const, shown: working }
    : null
  const rest = card ? workers.filter((worker) => !card.shown.includes(worker)) : workers
  return (
    <Stack gap="sm">
      {card ? (
        <Box key="workers-card" background={card.tone} border={card.tone} radius="lg" paddingX="sm" paddingY="sm" gap="xs">
          <Box direction="row" justify="between" align="center" gap="sm">
            <Heading level={3}>{tr(card.title, { count: card.shown.length })}</Heading>
            <Text size="xs" weight="semibold">{tr('workersTab.ofTotal', { count: card.shown.length, total: workers.length })}</Text>
          </Box>
          {card.shown.map((worker) => (
            <Box key={worker.id} background="card" border radius="md">
              <List label={label}><WorkerRow key={worker.id} worker={worker} lifted tr={tr} /></List>
            </Box>
          ))}
        </Box>
      ) : null}
      {rest.length > 0 ? (
        <List label={label}>
          {rest.map((worker) => <WorkerRow key={worker.id} worker={worker} lifted={false} tr={tr} />)}
        </List>
      ) : null}
    </Stack>
  )
}

// A request is one line like a task: a mark of its state, its title and, at the right edge, the number of an
// open request or the state of any other in words. A press opens it in the browser.
function RequestRow({ pr, lifted, tr }: { pr: PullRequest; lifted: boolean; tr: Translate }) {
  const state = requestState(pr)
  const { mark, tone, muted } = REQUEST_MARK[state]
  const right = state === 'open' ? requestRef(pr)
    : state === 'merged' ? `✓ ${tr('pullRequests.merged')}`
    : tr(state === 'draft' ? 'pullRequests.draft' : 'pullRequests.closed')
  return (
    <ListItem onPress={() => openRequest(pr, tr)}>
      <Box direction="row" align="center" gap="sm">
        <Box width={16} height={20} shrink={false} align="center" justify="center">
          <Text key="request-state" size={state === 'merged' ? 'md' : 'xs'} weight="semibold" tone={tone} muted={muted}>
            {mark}
          </Text>
        </Box>
        <RowText text={pr.title} muted={!lifted && state !== 'open'} strong={lifted} />
        <Box shrink={false}>
          <Text key="request-end" size="xs" tone={tone} muted={state !== 'merged'}
            weight={state === 'merged' ? 'medium' : 'regular'}>{right}</Text>
        </Box>
      </Box>
    </ListItem>
  )
}

// Like the card that leads Workers: the requests still open, drafts included, stand on a card, each on a
// surface of its own. The merged and closed ones are lines below.
function RequestsTab({ requests, label, tr }: { requests: PullRequest[]; label: string; tr: Translate }) {
  const sorted = [...requests].sort((a, b) =>
    REQUEST_ORDER.indexOf(requestState(a)) - REQUEST_ORDER.indexOf(requestState(b)))
  const open = sorted.filter((pr) => pr.state === 'open')
  const rest = sorted.filter((pr) => pr.state !== 'open')
  return (
    <Stack gap="sm">
      {open.length > 0 ? (
        <Box key="requests-card" background="muted" border radius="lg" paddingX="sm" paddingY="sm" gap="xs">
          <Box direction="row" justify="between" align="center" gap="sm">
            <Heading level={3}>{tr('requestsTab.open', { count: open.length })}</Heading>
            <Text size="xs" weight="semibold">{tr('requestsTab.ofTotal', { count: open.length, total: requests.length })}</Text>
          </Box>
          {open.map((pr) => (
            <Box key={pr.url} background="card" border radius="md">
              <List label={label}><RequestRow key={pr.url} pr={pr} lifted tr={tr} /></List>
            </Box>
          ))}
        </Box>
      ) : null}
      {rest.length > 0 ? (
        <List label={label}>
          {rest.map((pr) => <RequestRow key={pr.url} pr={pr} lifted={false} tr={tr} />)}
        </List>
      ) : null}
    </Stack>
  )
}

function TaskRow({ ref, item, next = false }: { ref: ChangeRef; item: TaskPackageItem; next?: boolean }) {
  return (
    <PlaceRow ref={ref} file="tasks.md" line={item.line}>
      <Box width={16} height={20} shrink={false} align="center" justify="center">
        <Text key="task-state" size="md" weight="semibold" tone={item.done ? 'success' : 'neutral'} muted={!item.done}>
          {item.done ? '✓' : '☐'}
        </Text>
      </Box>
      <RowText text={plain(item.text)} muted={item.done} strong={next} />
    </PlaceRow>
  )
}

// Agent work time from the run log: what the open tasks may still take, and what the change has taken.
function TimeTiles({ time, locale, tr }: { time: WorkTime; locale: Locale; tr: Translate }) {
  if (time.remainingTasks === 0 && time.spentMs === 0) {
    return null
  }
  const estimate = time.estimate ? formatEstimate(time.estimate, locale) : null
  const hint = estimate ? estimate.range : tr('time.noEstimate')
  return (
    <Grid columns={2} gap="xs">
      {time.remainingTasks > 0 ? (
        <Tile value={estimate?.value ?? tr('time.none')} label={tr('time.remaining')}>
          {hint ? <Text size="xs" muted>{hint}</Text> : null}
        </Tile>
      ) : null}
      <Tile value={time.spentMs > 0 ? formatDuration(time.spentMs, locale) : tr('time.none')} label={tr('time.spent')} />
    </Grid>
  )
}

function TasksTab(props: { ref: ChangeRef; task: ActiveTaskView; locale: Locale; tr: Translate }) {
  const { tr } = props
  const packages = props.task.parsed.packages.filter((pkg) => pkg.tasks.length > 0)
  const points = props.task.checkpoints.filter((point) => !SPEC_KINDS.includes(point.kind))
  const summarized = packages.length > 0 || points.length > 0
  // The section the work stands in starts open: the first one with an open task.
  const current = packages.findIndex((pkg) => pkg.tasks.some((item) => !item.done))
  // Nothing is in work on an archived change, and before implementation the section only comes first.
  const started = props.task.step === 'apply' || props.task.step === 'verify-finish'
  // In the section in work the task the work comes to next stands on a card of its own.
  const rowsOf = (pkg: TaskPackage, position: number, next = -1) => (
    <Rows label={plain(pkg.title) || tr('taskCard.tasksTab')} entries={pkg.tasks.map((item, index) => {
      const key = `${props.ref.workspaceId}:${props.ref.change}:${position}:${index}`
      return {
        key,
        row: <TaskRow key={key} ref={props.ref} item={item} next={index === next} />,
        standout: index === next ? 'next' : undefined
      }
    })} />
  )
  return (
    <Stack gap="sm">
      {summarized ? <Verdict key="verdict" points={points} tr={tr} /> : null}
      {props.task.time ? <TimeTiles key="work-time" time={props.task.time} locale={props.locale} tr={tr} /> : null}
      {summarized ? <Separator /> : null}
      <ReviewLink action="apply" points={props.task.checkpoints} tr={tr} />
      {packages.length === 0 ? (
        props.task.archived ? (
          <EmptyState
            icon="check"
            title={tr('tasksTab.archivedTitle')}
            description={tr('tasksTab.archivedDescription')}
          />
        ) : (
          <EmptyState icon="info" title={tr('tasksTab.emptyTitle')} description={tr('tasksTab.emptyDescription')} />
        )
      ) : (
        <Stack gap="sm">
          {packages.map((pkg, position) => {
            // Tasks written above the first heading have no section to sit in.
            if (pkg.title === '') {
              return <Box key={position}>{rowsOf(pkg, position)}</Box>
            }
            const shown = section(props.ref, `tasks:${position}`, position === current || packages.length === 1)
            const total = pkg.tasks.length
            const done = pkg.tasks.filter((item) => item.done).length
            const title = plain(pkg.title)
            if (position === current && !props.task.archived) {
              // The section in work is a card of its own: how far it has come, then its tasks.
              return (
                <Box key={position} background="success" border="success" radius="lg" paddingX="sm" paddingY="sm">
                  <Box direction="row" justify="between" align="center" gap="sm">
                    <Heading level={3}>{tr(started ? 'tasksTab.now' : 'tasksTab.first')}</Heading>
                    <Text size="xs" weight="semibold">{tr('tasksTab.sectionProgress', { done, total })}</Text>
                  </Box>
                  <Collapsible title={title} {...shown}>
                    {shown.open ? (
                      <Stack gap="sm">
                        <Progress label={tr('tasksTab.sectionProgressLabel', { section: title })} labelHidden
                          value={Math.round((done / total) * 100)} />
                        {rowsOf(pkg, position, pkg.tasks.findIndex((item) => !item.done))}
                      </Stack>
                    ) : null}
                  </Collapsible>
                </Box>
              )
            }
            return (
              <Box key={position} paddingX="sm">
                <SectionHead title={title} shown={shown}>
                  {done === total ? (
                    <Text size="xs" tone="success" weight="medium">{`✓ ${done}/${total}`}</Text>
                  ) : (
                    <Text size="xs" muted>{`${done}/${total}`}</Text>
                  )}
                </SectionHead>
                {shown.open ? rowsOf(pkg, position) : null}
              </Box>
            )
          })}
        </Stack>
      )}
    </Stack>
  )
}

const listedArtifact = atom<string | null>(null)

const artifactKey = (ref: ChangeRef, id: string): string => `${ref.workspaceId}:${ref.change}:${id}`

function artifactLabel(id: string, tr: Translate): string {
  return id === 'proposal' || id === 'specs' || id === 'design' || id === 'tasks' ? tr(`artifact.label.${id}`) : id
}

function artifactHint(artifact: ArtifactView, all: ArtifactView[], listed: boolean, tr: Translate): string {
  const label = artifactLabel(artifact.id, tr)
  if (artifact.files.length === 1) {
    return tr('artifact.open', { label, file: artifact.files[0] })
  }
  if (artifact.files.length > 1) {
    return listed ? tr('artifact.hideFiles', { label }) : tr('artifact.showFiles', { label, count: artifact.files.length })
  }
  if (artifact.status === 'done') {
    return tr('artifact.unavailable', { label })
  }
  const file = artifact.output === SPECS_OUTPUT ? SPECS_OUTPUT_SHOWN : artifact.output
  if (artifact.status === 'ready') {
    return tr('artifact.next', { label, file })
  }
  const awaited = all
    .filter((other) => artifact.requires.includes(other.id) && other.status !== 'done' && other.status !== 'skipped')
    .map((other) => artifactLabel(other.id, tr))
  return awaited.length > 0
    ? tr('artifact.after', { label, file, deps: awaited.join(', ') })
    : tr('artifact.later', { label, file })
}

// One icon per planning document: it opens the file, or says which file comes and when.
// A finished document stands on a green tint, so the plan reads without hovering.
function ArtifactButtons({ ref, artifacts, tr }: { ref: ChangeRef; artifacts: ArtifactView[]; tr: Translate }) {
  const listedKey = read(listedArtifact)
  return (
    <Box direction="row" gap="xs" align="center" shrink={false}>
      {artifacts.filter((artifact) => artifact.status !== 'skipped').map((artifact) => {
        const key = artifactKey(ref, artifact.id)
        const [first, ...more] = artifact.files
        const listed = listedKey === key && more.length > 0
        return (
          <Box key={artifact.id} radius="md" background={artifact.status === 'done' ? 'success' : 'none'}>
            <IconButton
              icon={ARTIFACT_ICON.get(artifact.id) ?? 'file'}
              size="sm"
              variant={listed ? 'outline' : 'ghost'}
              label={artifactLabel(artifact.id, tr)}
              tooltip={artifactHint(artifact, artifacts, listed, tr)}
              disabled={first === undefined}
              onPress={() => {
                if (more.length > 0) {
                  set(listedArtifact, listed ? null : key)
                } else if (first !== undefined) {
                  void editFile(ref, first)
                }
              }}
            />
          </Box>
        )
      })}
    </Box>
  )
}

function ArtifactFiles({ ref, artifacts, tr }: { ref: ChangeRef; artifacts: ArtifactView[]; tr: Translate }) {
  const listedKey = read(listedArtifact)
  const listed = artifacts.find((artifact) => artifact.files.length > 1 && artifactKey(ref, artifact.id) === listedKey)
  if (!listed) {
    return null
  }
  return (
    <List label={tr('artifact.filesLabel', { label: artifactLabel(listed.id, tr) })}>
      {listed.files.map((file) => (
        <ListItem key={file} icon="file" onPress={() => editFile(ref, file)}>
          <Text size="sm">{file}</Text>
        </ListItem>
      ))}
    </List>
  )
}

function InspectorTab({ value, label, children }: { value: TabId; label: string; children: OrcaNode }) {
  return (
    <Tab value={value} label={label}>
      <Box paddingX="sm" gap="sm">
        <Separator />
        {children}
      </Box>
    </Tab>
  )
}

function ActiveTaskCockpit({
  snap,
  task,
  locale,
  tr
}: {
  snap: WorkspaceSnapshot
  task: ActiveTaskView
  locale: Locale
  tr: Translate
}) {
  const workspaceId = snap.workspaceId!
  const ref: ChangeRef = { workspaceId, change: task.change }
  const reconcile = procedureInstruction(snap, 'update', locale)
  const reconcileBlocker = 'refused' in reconcile ? reconcile.refused : procedureBlocker(snap, tr)
  const chatBlocker = destinationBlocker(tr)
  const progress = task.tasks.total > 0 ? Math.round((task.tasks.done / task.tasks.total) * 100) : 0
  const readyForVerification = task.step === 'verify-finish' && !task.archived &&
    !snap.workspaceSealed && allTasksComplete(task.tasks)
  const showing = read(manualTab)?.tab ?? defaultTabForStep(task.step)
  const hasWorkers = tabAvailable('workers', task)
  const requests = task.pullRequests ?? []
  const hasRequests = tabAvailable('requests', task)
  const requestsLabel = tr(requests.some(isMergeRequest) ? 'taskCard.mergeRequestsTab' : 'taskCard.pullRequestsTab',
    { count: requests.length })
  const hasReview = tabAvailable('review', task)

  return (
    <Stack gap="md">
      {snap.sealedNotice ? (
        <Callout tone="warning" icon="warning" title={tr('taskCard.sealedSecondChangeTitle')}>
          <Text size="xs">{snap.sealedNotice}</Text>
        </Callout>
      ) : null}

      {snap.workspaceSealed ? (
        <Callout tone="success" icon="check" title={tr('taskCard.sealedCompletedTitle', { change: task.change })}>
          <Text size="xs">{tr('taskCard.sealedCompletedBody')}</Text>
        </Callout>
      ) : null}

      <Box key="change-inspector" border background="card" radius="lg" paddingY="md" gap="sm">
        <Box paddingX="md" gap="xs">
          <Box direction="row" justify="between" align="center" gap="xs">
            <Box grow minWidth={0}>
              <Text weight="semibold">{task.change}</Text>
            </Box>
            <ArtifactButtons ref={ref} artifacts={task.artifacts} tr={tr} />
          </Box>
          <ArtifactFiles ref={ref} artifacts={task.artifacts} tr={tr} />
          {/* Workers and requests are counted in the names of their tabs, not here. */}
          {task.archived ? (
            <Row gap="xs" wrap>
              <Badge tone="success">{tr('taskCard.archivedBadge')}</Badge>
            </Row>
          ) : null}
          {task.tasks.total > 0 ? (
            <Box direction="row" align="center" gap="sm">
              <Box grow minWidth={0} align="stretch">
                <Progress label={tr('taskCard.tasksProgressLabel', { change: task.change })} labelHidden value={progress} />
              </Box>
              <Box shrink={false}>
                <Text muted size="xs">{tr('taskCard.tasksProgress', { done: task.tasks.done, total: task.tasks.total, count: task.tasks.total })}</Text>
              </Box>
            </Box>
          ) : null}
          {readyForVerification ? <Text muted size="xs">{tr('taskCard.readyForVerification')}</Text> : null}
          {task.resume ? <Text size="sm">{tr('taskCard.resumePrefix', { resume: task.resume })}</Text> : null}
          <RequestsStatus task={task} pending={snap.pullRequestsPending} tr={tr} />
        </Box>
        {/* The tab names stand 4 px in, and the content 8 px further: 12 px from the edge like the summary above.
            Several tab names are wider than a narrow panel, so the strip scrolls sideways there. */}
        <Box paddingX="xs" scroll="x">
          <Tabs label={tr('taskCard.inspectorLabel')} value={showing} onChange={switchTab}>
            <InspectorTab value="specs" label={tr('taskCard.specsTab')}>
              <SpecsTab ref={ref} task={task} tr={tr} />
            </InspectorTab>
            <InspectorTab value="tasks" label={tr('taskCard.tasksTab')}>
              <TasksTab ref={ref} task={task} locale={locale} tr={tr} />
            </InspectorTab>
            {hasWorkers ? (
              <InspectorTab value="workers" label={tr('taskCard.workersTab', { count: task.childWorkers.length })}>
                <WorkersTab workers={task.childWorkers} tr={tr} />
              </InspectorTab>
            ) : null}
            {hasRequests ? (
              <InspectorTab value="requests" label={requestsLabel}>
                <RequestsTab requests={requests} label={requestsLabel} tr={tr} />
              </InspectorTab>
            ) : null}
            {hasReview ? (
              <InspectorTab value="review" label={tr('taskCard.reviewTab', { count: task.checkpoints.length })}>
                <PointsToReview ref={ref} checkpoints={task.checkpoints} chatBlocker={chatBlocker} tr={tr}
                  procBlocker={reconcileBlocker} />
              </InspectorTab>
            ) : null}
          </Tabs>
        </Box>
      </Box>
    </Stack>
  )
}

export default function Panel() {
  const locale = currentLocale()
  const tr = createTranslator(locale)
  if (lastLocale !== null && lastLocale !== locale) {
    lastLocale = locale
    queueMicrotask(() => {
      if (currentLocale() === locale) {
        void bootstrap(true)
      }
    })
  } else {
    lastLocale = locale
  }
  const snap = read(snapshot)
  const enabled = isOpenspecEnabled(snap)
  const ticket = snap?.task?.ticket ?? snap?.emptyStart?.ticket ?? null
  const heading = snap?.workspaceName ?? 'OpenSpec'
  const expanded = !!snap?.workspaceId && read(expandedWorkspace) === snap.workspaceId

  return (
    <Stack gap="md">
      {snap?.workspaceId ? <DestinationPicker header tr={tr} /> : null}
      <Stack gap="xs">
        <Box direction="row" gap="xs" align="center" justify="between">
          <Box grow minWidth={0} gap="none">
            <Text weight="semibold" size="md" truncate={!expanded}>{heading}</Text>
            {snap?.workspaceId ? (
              <Box direction="row" gap="xs" align="center">
                <IconButton icon={snap.branch ? 'branch' : 'info'} size="xs" variant="ghost"
                  label={tr(expanded ? 'header.collapseDetails' : 'header.showDetails')}
                  tooltip={snap.branch ? `${heading} · ${snap.branch}` : heading}
                  onPress={() => set(expandedWorkspace, expanded ? null : snap.workspaceId)} />
                {snap.branch ? <Text muted size="xs" truncate={!expanded}>{snap.branch}</Text> : null}
              </Box>
            ) : null}
          </Box>
          <Box direction="row" gap="xs" align="center" shrink={false}>
            {snap?.workspaceId ? (
              snap.sessionLocked ? (
                <Box direction="row" gap="xs" align="center">
                  <Stack gap="none">
                    <Text weight="semibold" size="sm">🔒 OpenSpec</Text>
                    <Text muted size="xs">{tr('header.locked')}</Text>
                  </Stack>
                  <IconButton icon="close" size="sm" variant="ghost" label={tr('binding.resetLabel')}
                    tooltip={tr('binding.resetTooltip')} disabled={bindingBusy()}
                    onPress={() => set(resetAsked, true)} />
                </Box>
              ) : (
                <Switch label="OpenSpec" checked={enabled} disabled={isSending()} onChange={toggleWorkflow} />
              )
            ) : null}
            <IconButton icon="refresh" size="sm" variant="ghost" label={tr('header.refreshLabel')}
              tooltip={tr('header.refreshTooltip')} onPress={refresh} />
          </Box>
        </Box>
        {expanded && snap?.sessionLocked ? (
          <Text muted size="xs">{tr('header.lockDetails')}</Text>
        ) : null}
        <Row gap="xs" wrap align="center" justify="between">
          {ticket && ticket.key !== heading ? (
            ticket.url ? <Link href={ticket.url}>{ticket.key}</Link> : <Badge tone="accent">{ticket.key}</Badge>
          ) : null}
          <VersionButton tr={tr} />
        </Row>
      </Stack>

      {snap?.workspaceId ? <ResetConfirmation snap={snap} tr={tr} /> : null}
      {read(failure) ? <Text tone="danger">{read(failure)}</Text> : null}
      {snap?.lockPending ? (
        <Callout tone="warning">{tr('worker.lockSaveWarning')}</Callout>
      ) : null}
      {snap?.problems.map((problem) => (
        <Callout key={problem} tone="warning">
          {problem}
        </Callout>
      ))}
      {read(notice) ? <Text muted size="xs">{read(notice)}</Text> : null}
      <PreparedChatSnippet tr={tr} />
      {read(versionShown) ? <VersionCard locale={locale} tr={tr} /> : null}

      {!snap ? (
        read(failure) ? null : <Spinner label={tr('header.loading')} />
      ) : !snap.workspaceId ? (
        snap.problems.length > 0 ? null : snap.workspaceMissing === 'notLocal' ? (
          // Orca draws `description` as one paragraph, so the hint goes on a line of its own as a child.
          <EmptyState icon="cloud" title={tr('header.notLocalTitle')}>
            <Stack gap="none" align="center">
              <Text muted size="xs">{tr('header.notLocalDescription')}</Text>
              <Text muted size="xs">{tr('header.notLocalHint')}</Text>
            </Stack>
          </EmptyState>
        ) : (
          <EmptyState
            icon="info"
            title={tr('header.noWorkspaceTitle')}
            description={tr('header.noWorkspaceDescription')}
          />
        )
      ) : !enabled ? (
        <ActionCard snap={snap} free locale={locale} tr={tr} />
      ) : (
        <Stack gap="sm">
          <StepStepper locale={locale} tr={tr} current={snap.task?.step ?? 'start'} completed={snap.workspaceSealed} />
          {snap.task ? <MatchedBanner snap={snap} change={snap.task.change} tr={tr} /> : null}
          {snap.preflight?.superpowers ? <PreflightBanners tr={tr} snap={snap} /> : null}
          {!snap.workspaceSealed ? <ActionCard tr={tr} locale={locale} snap={snap} /> : (
            <Stack gap="xs">
              {read(note) ? <Textarea label={tr('composer.previousDraft')} value={read(note)} rows={3} /> : null}
              <DeliveryFeedback tr={tr} />
            </Stack>
          )}
          {!snap.preflight?.superpowers ? <PreflightBanners tr={tr} snap={snap} /> : null}
          {snap.task ? <ActiveTaskCockpit locale={locale} tr={tr} snap={snap} task={snap.task} /> : null}
        </Stack>
      )}
    </Stack>
  )
}
