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
  Spinner,
  Stack,
  Switch,
  Tab,
  Table,
  Tabs,
  Text,
  Textarea,
  type IconName,
  type OrcaNode,
  type PanelContext,
  type TableRow,
  type Tone
} from 'orca'
import { composeMessage, MAX_NOTE_LENGTH } from './apply'
import { createTranslator, en, resolveLocale, type Locale, type Translate } from './i18n/index'
import { instructionFor, needsConfirmation, procedureInstruction, type GuidedIntent } from './message'
import { PLUGIN_ABOUT } from './plugin-update'
import { allTasksComplete } from './changes'
import { SPECS_OUTPUT } from './openspec-cli'
import { reviewBlockers } from './spec-parser'
import { sameTarget } from './protocol'
import type {
  ActiveTaskView,
  AgentModel,
  ArtifactView,
  ChangeRef,
  ChangeSpendDetail,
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
  Spend,
  SpendHistory,
  TaskPackage,
  TaskPackageItem,
  WorkspaceSnapshot
} from './protocol'
import {
  formatMinutes,
  formatModelKey,
  formatMoney,
  formatSpendKey,
  formatTokens,
  MODELS_ON_CARD,
  spendLine
} from './spend-format'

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

const DELTA_TONE: Record<DeltaKind, Tone> = {
  ADDED: 'success',
  MODIFIED: 'accent',
  REMOVED: 'warning',
  RENAMED: 'neutral'
}

const PR_TONE: Record<PullRequest['state'], Tone> = {
  open: 'accent',
  merged: 'success',
  closed: 'neutral'
}

const WORKER_STATE_TONE: Record<ChildWorkerStatus['state'], Tone> = {
  working: 'accent',
  permission: 'warning',
  done: 'success',
  active: 'neutral',
  inactive: 'neutral'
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

const READY_AGENT_STATES = new Set<AgentState>(['waiting', 'done'])

interface AgentOption {
  value: string
  label: string
  target: MessageTarget
  chatTitle: string | null
  state: AgentState | null
}

const TABS = ['specs', 'tasks', 'review', 'runs'] as const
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
  | { kind: 'finished'; target: MessageTarget; result: SendResult; intent: DraftAction; subject: string | null }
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
const spendChangeKey = atom<string | null>(null)
const spendDetail = atom<ChangeSpendDetail | null>(null)
const spendShown = atom(false)
const spendHistoryData = atom<SpendHistory | null>(null)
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

async function loadSpendDetail(ref: ChangeRef, force = false): Promise<void> {
  const key = `${ref.workspaceId}:${ref.change}`
  if (!force && read(spendChangeKey) === key && read(spendDetail) !== null) {
    return
  }
  set(spendChangeKey, key)
  if (force) {
    set(spendDetail, null)
  }
  try {
    const { spend } = await plugin.request('change.spend', ref, REQUEST)
    if (read(spendChangeKey) === key) {
      set(spendDetail, spend)
    }
  } catch (error) {
    set(notice, messageOf(error))
  }
}

async function loadSpendHistory(): Promise<void> {
  try {
    const { history } = await plugin.request('spend.history', undefined, REQUEST)
    set(spendHistoryData, history)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

function tabAvailable(tab: TabId, task: ActiveTaskView): boolean {
  if (tab === 'review') return task.checkpoints.length > 0
  if (tab === 'runs') return task.spend !== null
  return true
}

function syncTaskTabAndResources(next: WorkspaceSnapshot, forceReload = false): void {
  const task = next.task
  const choice = read(manualTab)
  if (choice && (!task || next.workspaceId !== choice.workspaceId || task.change !== choice.change ||
      !tabAvailable(choice.tab, task))) {
    set(manualTab, null)
  }
  if (!task || !next.workspaceId) return
  const ref: ChangeRef = { workspaceId: next.workspaceId, change: task.change }
  const key = `${ref.workspaceId}:${ref.change}`
  if (read(spendChangeKey) && read(spendChangeKey) !== key) {
    set(spendChangeKey, null)
    set(spendDetail, null)
  }
  if (read(manualTab)?.tab === 'runs' && task.spend !== null) {
    void loadSpendDetail(ref, forceReload)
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
    syncTaskTabAndResources(next)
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
  syncTaskTabAndResources(next, fresh)
  if (next.pullRequestsPending) {
    void loadPullRequests(fresh)
  }
})

const load = (fresh = false): Promise<void> => loadWorkspace(fresh)

function toggleSpend(): void {
  const shown = !read(spendShown)
  set(spendShown, shown)
  if (shown) {
    void loadSpendHistory()
  }
}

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
  if (read(spendShown)) {
    void loadSpendHistory()
  }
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
  set(destinationsWorkspace, workspaceId)
  set(destinationProblem, context.kind === 'unavailable' ? context.problem : null)
  let options: AgentOption[] = []
  if (context.kind === 'current') {
    options = context.sessions.map(({ target, title, state }) => {
      return {
        value: destinationKey(target), target, state,
        chatTitle: target.kind === 'chat' ? title.trim() || null : null,
        label: target.kind === 'chat' ? chatLabel(target, tabTitle(title, tr), context.sessions, tr)
          : `${agentKindLabel(target.agent, tr)} · ${cleanTitle(title) || tr('destinations.defaultTerminal')} · ${tr(`agentState.${state}`)}`
      }
    })
  } else if (context.kind === 'start') {
    options = context.agents.map(({ id, name }) => {
      const target: MessageTarget = { kind: 'new', agent: id }
      return { value: destinationKey(target), target, label: tr('destinations.newChatOption', { name }), state: null, chatTitle: null }
    })
  }
  set(agents, options)
  if (context.kind === 'unavailable' || chosenAgent()) return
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
  if (last?.kind === 'finished' && last.result.kind !== 'uncertain') set(submission, null)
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
  const ref = { workspaceId: snap.workspaceId, change: snap.task.change }
  set(manualTab, { ...ref, tab })
  if (tab === 'runs') void loadSpendDetail(ref)
}

function recordDispatchResult(result: { message: string; preparedText?: string | null }): void {
  set(notice, result.message)
  set(preparedSnippet, result.preparedText ?? null)
}

async function editFile(ref: ChangeRef, path: string): Promise<void> {
  try {
    set(notice, (await plugin.request('change.edit', { ...ref, path, locale: currentLocale() }, REQUEST)).message)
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
    const before = instructionFor(previous, action, read(previewAgent), locale)
    const after = instructionFor(next, action, agent, locale)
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

// An action goes to an open chat or terminal on the first press. It opens the composer
// instead while a draft is open, a new chat would start, or it needs review.
function sendsDirectly(snap: WorkspaceSnapshot, action: GuidedIntent, tr: Translate): boolean {
  const target = chosenAgent()?.target
  return !read(intent) && !!target && target.kind !== 'new' && !destinationBlocker(tr) &&
    !needsConfirmation(snap, action)
}

function act(action: GuidedIntent, subject: string): void {
  if (isSending()) return
  const locale = currentLocale()
  const tr = createTranslator(locale)
  const snap = read(snapshot)
  const agent = chosenAgent()?.target.agent ?? null
  if (!snap || !sendsDirectly(snap, action, tr) || procedureBlocker(snap, tr) ||
      'refused' in instructionFor(snap, action, agent, locale)) {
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
  const built = instructionFor(snap, action, target.agent, locale)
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
  set(submission, { kind: 'finished', target, result, intent: action, subject })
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
  try {
    updateDestinations(await plugin.request('chat.context', { locale: currentLocale() }, REQUEST))
  } catch (error) {
    set(agents, [])
    set(destinationProblem, messageOf(error))
  }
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
    plugin.on('board.changed', () => {
      void load(true)
      if (read(spendShown)) void loadSpendHistory()
    }),
    on('workspace.changed', ({ context }) => {
      if (!context || context.workspaceId !== read(snapshot)?.workspaceId) {
        revision++
        clearDraft()
        set(snapshot, null)
        set(agents, [])
        set(manualTab, null)
        set(spendChangeKey, null)
        set(spendDetail, null)
        set(notice, null)
        set(preparedSnippet, null)
        set(resetAsked, false)
      }
      void bootstrap()
    }),
    on('agent.status.changed', () => { void bootstrap() })
  )
}

function destinationBlocker(tr: Translate): string | null {
  if (isSending()) return tr('blockers.sending')
  if (read(versionView)?.updating) return tr('blockers.pluginUpdating')
  if (read(destinationsWorkspace) !== read(snapshot)?.workspaceId) {
    return read(destinationProblem) ?? tr('blockers.checkingWorkspace')
  }
  const agent = chosenAgent()
  if (!agent) return read(destinationProblem) ?? tr('blockers.chooseDestination')
  if (agent.target.kind !== 'terminal' || !agent.state || READY_AGENT_STATES.has(agent.state)) return null
  return tr('blockers.terminalBusy', { stateLabel: tr(`agentState.${agent.state}`) })
}

function procedureBlocker(snap: WorkspaceSnapshot, tr: Translate): string | null {
  if (snap.workspaceSealed) return tr('blockers.workspaceSealed')
  if (snap.preflight?.superpowers) return tr('blockers.superpowers')
  if (isSending()) return tr('blockers.sending')
  if (read(versionView)?.updating) return tr('blockers.pluginUpdating')
  const destination = chosenAgent()
  if (!destination) return null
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

function formatPrRef(pr: PullRequest): string {
  const shortRepo = pr.repository.split('/').pop() ?? pr.repository
  const sep = pr.url.includes('/-/merge_requests/') ? '!' : '#'
  return `${shortRepo}${sep}${pr.number}`
}

function PullRequestsBlock({ task, pending, tr }: { task: ActiveTaskView; pending: boolean; tr: Translate }) {
  if (task.pullRequestsUnknown && pending) {
    return <Text muted size="xs">{tr('pullRequests.checking')}</Text>
  }
  if (task.pullRequestsUnknown) {
    return <Text muted size="xs">{tr('pullRequests.unknown')}</Text>
  }
  if (!task.pullRequests || task.pullRequests.length === 0) {
    return null
  }
  const open = task.pullRequests.filter((pr) => pr.state === 'open')
  const finished = (['merged', 'closed'] as const).flatMap((state) => {
    const count = task.pullRequests?.filter((pr) => pr.state === state).length ?? 0
    return count > 0
      ? [tr(state === 'merged' ? 'pullRequests.mergedCount' : 'pullRequests.closedCount', { count })]
      : []
  })
  return (
    <Stack gap="xs">
      {open.map((pr) => (
        <Row key={pr.url} gap="xs" align="center">
          <Badge tone={PR_TONE.open}>{tr(pr.draft ? 'pullRequests.draft' : 'pullRequests.open')}</Badge>
          <Link href={pr.url}>{formatPrRef(pr)}</Link>
          <Text muted size="xs" truncate>
            {pr.title}
          </Text>
        </Row>
      ))}
      {finished.length > 0 ? <Text muted size="xs">{tr('pullRequests.summary', { parts: finished.join(', ') })}</Text> : null}
    </Stack>
  )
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

function sameIntent(first: DraftAction, second: GuidedIntent): boolean {
  if (first.kind === 'procedure') {
    return second.kind === 'procedure' && first.procedure === second.procedure && first.change === second.change
  }
  return first.kind === 'task' && second.kind === 'task' && first.task === second.task && first.change === second.change
}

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
    : instructionFor(snap, action, target?.agent ?? null, locale)
  const preview = 'refused' in built ? built : composeMessage(built.text, read(note), target?.kind === 'terminal', locale)
  const problem = destinationBlocker(tr) ?? (free ? null : procedureBlocker(snap, tr))
  const disabled = problem !== null || 'refused' in preview
  const label = target?.kind === 'new' ? tr('composer.startChatWith', { agentName: agentKindLabel(target.agent, tr) })
    : target?.kind === 'terminal' ? tr('composer.sendToTerminal') : tr('composer.sendToChat')
  const hint = target?.kind === 'new' ? tr('composer.firstMessageHint')
    : destination?.state === 'working' && target?.kind === 'chat' ? tr('composer.queuedHint')
    : undefined
  return (
    <Stack gap="xs">
      {action.kind === 'task' ? <Text size="sm" weight="semibold">{action.task}</Text> : null}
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
          tone="accent"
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

function ActionCard({ snap, free = false, locale, tr }: { snap: WorkspaceSnapshot; free?: boolean; locale: Locale; tr: Translate }) {
  const start = snap.emptyStart
  const task = snap.task
  const procedures = task?.procedures ?? start?.procedures ?? []
  const action = free ? { kind: 'free' } as const : read(intent)
  const selected = action?.kind === 'procedure' && action.change === (task?.change ?? null)
    ? procedures.find(procedure => procedure.id === action.procedure) : undefined
  const emphasized = !action || action.kind === 'stale' ? procedures.find(procedure => procedure.primary) : selected
  const step: PilotStep = task?.step ?? 'start'
  const problem = destinationBlocker(tr)
  const change = task?.change ?? null
  const ready = procedures.filter(procedure => !procedure.disabledReason)
  // The composer is one press away only where a stage action would otherwise leave at once.
  const annotated = !free && !action && ready.some(procedure =>
    sendsDirectly(snap, { kind: 'procedure', change, procedure: procedure.id }, tr)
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
        {problem && !isSending() ? <Text tone="warning" size="xs">{problem}</Text> : null}
        {!free ? (
          <ProcedureDeck
            checkpoints={task?.checkpoints ?? []}
            emphasized={emphasized?.id}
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
        ) : start ? (
          <Stack gap="xs">
            {!start.hasOpenspecRoot ? <Text muted size="xs">{tr('composer.notInitialized')}</Text> : null}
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

function PointsToReview(props: {
  ref: ChangeRef
  checkpoints: Checkpoint[]
  chatBlocker: string | null
  procBlocker: string | null
  tr: Translate
}) {
  const groups = new Map<Checkpoint['kind'], Checkpoint[]>()
  for (const point of props.checkpoints) {
    const group = groups.get(point.kind)
    if (group) group.push(point)
    else groups.set(point.kind, [point])
  }
  const { tr } = props
  const reconcile: GuidedIntent = { kind: 'procedure', change: props.ref.change, procedure: 'update' }
  return (
    <Stack gap="sm">
      {Array.from(groups, ([kind, entries]) => (
        <Callout key={kind} tone={entries[0].tone} title={`${entries[0].title} (${entries.length})`}>
          <Stack gap="sm">
            {entries.map(point => {
              const file = point.targetFile
              return (
                <Stack key={point.id} gap="xs">
                  <Text size="sm">{point.detail}</Text>
                  {file ? (
                    <Row gap="xs" wrap>
                      <Button size="xs" variant="outline" icon="terminal"
                        disabled={props.chatBlocker !== null}
                        tooltip={props.chatBlocker ?? tr('review.toChatCheckpointTooltip')}
                        onPress={() => targetChat(props.ref, file, point.targetItem ?? point.title)}>
                        {tr('review.toChat')}
                      </Button>
                      <Button size="xs" variant="ghost" icon="edit" tooltip={tr('review.openInEditorTooltip')} onPress={() => editFile(props.ref, file)}>
                        {tr('review.openInEditor')}
                      </Button>
                    </Row>
                  ) : null}
                </Stack>
              )
            })}
          </Stack>
        </Callout>
      ))}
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

function RequirementSection(props: { ref: ChangeRef; req: SpecRequirement; chatBlocker: string | null; tr: Translate }) {
  const { req, tr } = props
  return (
    <Stack gap="xs">
      <Text weight="semibold">{req.name}</Text>
      <Text size="xs" muted>{req.capability}</Text>
      <Row gap="xs" wrap>
        <Badge tone={DELTA_TONE[req.delta]}>{req.delta}</Badge>
        {req.coveringTasks.length > 0 ? (
          <Badge tone="success">{tr('specsTab.coveredBy', { tasks: req.coveringTasks.join(', ') })}</Badge>
        ) : (
          <Badge tone="warning">{tr('specsTab.noTaskYet')}</Badge>
        )}
      </Row>
      {req.summary ? <Text size="xs">{req.summary}</Text> : null}
      {req.scenarios.length > 0 ? (
        <Collapsible title={tr('specsTab.scenariosTitle', { count: req.scenarios.length })} defaultOpen={false}>
          <Stack gap="xs">
            {req.scenarios.map((scenario) => (
              <Stack key={scenario.name} gap="none">
                <Text size="xs" weight="medium">{scenario.name}</Text>
                {scenario.steps.map((step, index) => (
                  <Text key={index} size="xs" muted>{step}</Text>
                ))}
              </Stack>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      <Row gap="xs" wrap>
        <Button
          size="xs"
          variant="outline"
          icon="terminal"
          disabled={props.chatBlocker !== null}
          tooltip={props.chatBlocker ?? tr('specsTab.toChatRequirementTooltip')}
          onPress={() => targetChat(props.ref, req.file, `Requirement: ${req.name}`)}
        >
          {tr('review.toChat')}
        </Button>
        <Button size="xs" variant="ghost" icon="edit" tooltip={tr('review.openInEditorTooltip')} onPress={() => editFile(props.ref, req.file)}>
          {tr('review.openInEditor')}
        </Button>
      </Row>
    </Stack>
  )
}

function SpecsTab(props: { ref: ChangeRef; task: ActiveTaskView; chatBlocker: string | null; tr: Translate }) {
  const { parsed } = props.task
  const { tr } = props
  const hasProposal = Boolean(parsed.why) || parsed.declaredCapabilities.length > 0
  const hasDesign = parsed.decisions.length > 0 || parsed.openQuestions.length > 0
  const hasReqs = parsed.requirements.length > 0

  if (!hasProposal && !hasDesign && !hasReqs) {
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

  return (
    <Stack gap="sm">
      {hasProposal ? (
        <Stack gap="xs">
          <Text weight="semibold">{tr('specsTab.proposalTitle')}</Text>
          {parsed.why ? <Text size="xs">{parsed.why}</Text> : null}
          {parsed.declaredCapabilities.length > 0 ? (
            <Row gap="xs" wrap>
              <Text size="xs" muted>{tr('specsTab.capabilitiesLabel')}</Text>
              {parsed.declaredCapabilities.map((cap) => (
                <Badge key={cap} tone="accent">{cap}</Badge>
              ))}
            </Row>
          ) : null}
          <Row gap="xs" wrap>
            <Button
              size="xs"
              variant="outline"
              icon="terminal"
              disabled={props.chatBlocker !== null}
              tooltip={props.chatBlocker ?? tr('specsTab.toChatProposalTooltip')}
              onPress={() => targetChat(props.ref, 'proposal.md', 'Proposal')}
            >
              {tr('review.toChat')}
            </Button>
            <Button size="xs" variant="ghost" icon="edit" tooltip={tr('review.openInEditorTooltip')} onPress={() => editFile(props.ref, 'proposal.md')}>
              {tr('review.openInEditor')}
            </Button>
          </Row>
        </Stack>
      ) : null}

      {parsed.requirements.map((req, index) => (
        <Stack key={`${req.file}:${req.name}`} gap="sm">
          {hasProposal || index > 0 ? <Separator /> : null}
          <RequirementSection ref={props.ref} req={req} chatBlocker={props.chatBlocker} tr={tr} />
        </Stack>
      ))}

      {hasDesign ? (
        <Stack gap="sm">
          {hasProposal || hasReqs ? <Separator /> : null}
          <Text weight="semibold">{tr('specsTab.designTitle')}</Text>
          {parsed.openQuestions.map((question, index) => (
            <Stack key={`q-${index}`} gap="xs">
              <Row gap="xs" align="center" wrap>
                <Badge tone="warning">{tr('specsTab.openQuestionBadge')}</Badge>
                <Text size="xs">{question.text}</Text>
              </Row>
              <Row gap="xs">
                <Button
                  size="xs"
                  variant="outline"
                  icon="terminal"
                  disabled={props.chatBlocker !== null}
                  tooltip={props.chatBlocker ?? tr('specsTab.toChatQuestionTooltip')}
                  onPress={() => targetChat(props.ref, question.source, question.text)}
                >
                  {tr('review.toChat')}
                </Button>
              </Row>
            </Stack>
          ))}
          {parsed.decisions.map((decision, index) => (
            <Stack key={`d-${index}`} gap="xs">
              <Text size="xs">{decision}</Text>
              <Row gap="xs">
                <Button
                  size="xs"
                  variant="ghost"
                  icon="terminal"
                  disabled={props.chatBlocker !== null}
                  tooltip={props.chatBlocker ?? tr('specsTab.toChatDecisionTooltip')}
                  onPress={() => targetChat(props.ref, 'design.md', decision)}
                >
                  {tr('review.toChat')}
                </Button>
              </Row>
            </Stack>
          ))}
          <Row gap="xs">
            <Button size="xs" variant="ghost" icon="edit" tooltip={tr('review.openInEditorTooltip')} onPress={() => editFile(props.ref, 'design.md')}>
              {tr('review.openInEditor')}
            </Button>
          </Row>
        </Stack>
      ) : null}
    </Stack>
  )
}

const TASK_NUMBER = /^\d+(\.\d+)*/
const SHORT_NAME = 80

export const taskName = (text: string): string => TASK_NUMBER.exec(text)?.[0] ?? text.slice(0, SHORT_NAME)

function ChildWorkers({ workers, tr }: { workers: ChildWorkerStatus[]; tr: Translate }) {
  if (workers.length === 0) {
    return null
  }
  return (
    <Stack gap="xs">
      <Text weight="semibold">{tr('tasksTab.childWorkersTitle', { count: workers.length })}</Text>
      {workers.map((worker) => (
        <Row key={worker.id} justify="between" align="center" gap="xs" wrap>
          <Row gap="xs" align="center" wrap>
            <Text size="xs" weight="medium">{worker.name}</Text>
            {worker.branch ? <Code>{worker.branch}</Code> : null}
          </Row>
          <Badge tone={WORKER_STATE_TONE[worker.state]}>{tr(`workerState.${worker.state}`)}</Badge>
        </Row>
      ))}
      <Separator />
    </Stack>
  )
}

const visibleTaskDetails = atom<string | null>(null)

function TaskRow(props: {
  ref: ChangeRef
  position: string
  pkg: TaskPackage
  item: TaskPackageItem
  runnable: boolean
  procBlocker: string | null
  chatBlocker: string | null
  tr: Translate
}) {
  const { item, pkg, position, tr } = props
  const shortId = item.id ?? taskName(item.text)
  const metadata = pkg.covers.length + pkg.files.length + pkg.dependsOn.length > 0
  const expanded = read(visibleTaskDetails) === position
  const snap = read(snapshot)
  const run: GuidedIntent = { kind: 'task', change: props.ref.change, task: item.text }
  const direct = !!snap && sendsDirectly(snap, run, tr)
  return (
    <Stack gap="xs">
      <Row gap="xs" align="start" justify="between">
        <Box width={16} shrink={false} align="center">
          <Text key="task-state" tone="success" size="md" weight="semibold">{item.done ? '✓' : '☐'}</Text>
        </Box>
        <Box grow minWidth={0}>
          <Text size="sm">{item.text}</Text>
        </Box>
        <Box direction="row" gap="xs" shrink={false}>
          {metadata ? (
            <IconButton icon={expanded ? 'collapse' : 'info'} variant="ghost" size="xs"
              label={tr('tasksTab.detailsLabel', { id: shortId })} tooltip={tr('tasksTab.detailsTooltip')}
              onPress={() => set(visibleTaskDetails, expanded ? null : position)} />
          ) : null}
          {props.runnable && !item.done ? (
            <IconButton icon="play" size="xs" variant="ghost" label={tr('tasksTab.runTaskLabel', { id: shortId })}
              tooltip={props.procBlocker ?? tr(direct ? 'tasksTab.runTaskNowTooltip' : 'tasksTab.runTaskTooltip')}
              disabled={props.procBlocker !== null}
              onPress={() => act(run, tr('composer.taskSubject', { id: shortId }))} />
          ) : null}
          <IconButton icon="terminal" size="xs" variant="ghost" label={tr('tasksTab.targetTaskLabel', { id: shortId })}
            tooltip={props.chatBlocker ?? tr('tasksTab.targetTaskTooltip')}
            disabled={props.chatBlocker !== null}
            onPress={() => targetChat(props.ref, 'tasks.md', item.id ? `task ${item.id}` : shortId)} />
        </Box>
      </Row>
      <DirectStatus action={run} tr={tr} />
      {metadata && expanded ? (
        <Stack gap="xs">
          {pkg.covers.length ? <Text size="xs" muted>{tr('tasksTab.covers', { items: pkg.covers.join(', ') })}</Text> : null}
          {pkg.files.length ? <Text size="xs" muted>{tr('tasksTab.files', { items: pkg.files.join(', ') })}</Text> : null}
          {pkg.dependsOn.length ? <Text size="xs" muted>{tr('tasksTab.dependsOn', { items: pkg.dependsOn.join(', ') })}</Text> : null}
        </Stack>
      ) : null}
    </Stack>
  )
}

function TasksTab(props: {
  ref: ChangeRef
  task: ActiveTaskView
  procBlocker: string | null
  chatBlocker: string | null
  tr: Translate
}) {
  const { tr } = props
  const rows = props.task.parsed.packages.flatMap((pkg, section) =>
    pkg.tasks.map((item, index) => ({
      pkg, item, position: `${props.ref.workspaceId}:${props.ref.change}:${section}:${index}`
    }))
  )
  return (
    <Stack gap="sm">
      <ChildWorkers workers={props.task.childWorkers} tr={tr} />
      <ReviewLink action="apply" points={props.task.checkpoints} tr={tr} />
      {rows.length === 0 ? (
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
          <Row justify="end">
            <Button
              size="xs"
              variant="outline"
              icon="edit"
              tooltip={tr('review.openInEditorTooltip')}
              onPress={() => editFile(props.ref, 'tasks.md')}
            >
              {tr('review.openInEditor')}
            </Button>
          </Row>
          {rows.map(({ pkg, item, position }) => (
            <TaskRow
              key={position}
              item={item}
              position={position}
              ref={props.ref}
              pkg={pkg}
              runnable={!props.task.archived}
              procBlocker={props.procBlocker}
              chatBlocker={props.chatBlocker}
              tr={tr}
            />
          ))}
        </Stack>
      )}
    </Stack>
  )
}

const spendRows = (spends: Spend[], label: (key: string) => string): TableRow[] =>
  spends.map((spend) => ({
    key: spend.key,
    cells: { name: label(spend.key), runs: spend.runs, cost: formatMoney(spend.costUsd) }
  }))

const spendColumns = (nameLabel: string, tr: Translate) =>
  [
    { key: 'name', label: nameLabel },
    { key: 'runs', label: tr('spend.col.runs'), align: 'end' },
    { key: 'cost', label: tr('spend.col.cost'), align: 'end' }
  ] as const

const taskColumns = (tr: Translate) =>
  [
    { key: 'task', label: tr('spend.col.task') },
    { key: 'runs', label: tr('spend.col.runs'), align: 'end' },
    { key: 'cost', label: tr('spend.col.cost'), align: 'end' },
    { key: 'cacheRead', label: tr('spend.col.cacheRead'), align: 'end', hideBelow: 'md' },
    { key: 'output', label: tr('spend.col.output'), align: 'end', hideBelow: 'md' },
    { key: 'minutes', label: tr('spend.col.minutes'), align: 'end', hideBelow: 'sm' },
    { key: 'failedChecks', label: tr('spend.col.failedChecks'), align: 'end', hideBelow: 'sm' },
    { key: 'escalated', label: tr('spend.col.escalated'), align: 'end', hideBelow: 'sm' }
  ] as const

const taskRows = (spends: Spend[], locale: Locale): TableRow[] =>
  spends.map((spend) => ({
    key: spend.key,
    cells: {
      task: formatSpendKey(spend.key, locale),
      runs: spend.runs,
      cost: formatMoney(spend.costUsd),
      cacheRead: formatTokens(spend.cacheReadTokens),
      output: formatTokens(spend.outputTokens),
      minutes: formatMinutes(spend.durationMs),
      failedChecks: spend.checkFailures,
      escalated: spend.escalated
    }
  }))

const totalText = (total: Spend, tr: Translate): string =>
  tr('spend.totalCostInRuns', { cost: formatMoney(total.costUsd), count: total.runs })

function ChangeRuns({ locale, tr }: { locale: Locale; tr: Translate }) {
  const detail = read(spendDetail)
  if (detail === null) {
    return <Spinner label={tr('spend.readingRuns')} />
  }
  const modelCols = spendColumns(tr('spend.col.model'), tr)
  const agentCols = spendColumns(tr('spend.col.agent'), tr)
  return (
    <Stack gap="md">
      <Text>{tr('spend.runsSummary', { total: totalText(detail.total, tr) })}</Text>
      <Table label={tr('spend.byTaskTable')} columns={taskColumns(tr)} rows={taskRows(detail.byTask, locale)} />
      <Table
        label={tr('spend.byModelTable')}
        columns={modelCols}
        rows={spendRows(detail.byModel, (key) => formatModelKey(key, locale))}
      />
      <Table
        label={tr('spend.byAgentTable')}
        columns={agentCols}
        rows={spendRows(detail.byAgent, (key) => formatSpendKey(key, locale))}
      />
    </Stack>
  )
}

const historyColumns = (tr: Translate) =>
  [
    { key: 'month', label: tr('spend.col.month') },
    { key: 'runs', label: tr('spend.col.runs'), align: 'end' },
    { key: 'cost', label: tr('spend.col.cost'), align: 'end' },
    { key: 'cumulative', label: tr('spend.col.cumulative'), align: 'end' },
    { key: 'models', label: tr('spend.col.topModels'), hideBelow: 'md' }
  ] as const

function monthRows(history: SpendHistory, locale: Locale): TableRow[] {
  let running = 0
  return history.months.map((month) => {
    running += month.total.costUsd
    return {
      key: month.month,
      cells: {
        month: formatSpendKey(month.month, locale),
        runs: month.total.runs,
        cost: formatMoney(month.total.costUsd),
        cumulative: formatMoney(running),
        models: month.byModel
          .slice(0, MODELS_ON_CARD)
          .map((model) => `${formatModelKey(model.key, locale)} ${formatMoney(model.costUsd)}`)
          .join(', ')
      }
    }
  })
}

function SpendHistoryBlock({ locale, tr }: { locale: Locale; tr: Translate }) {
  const history = read(spendHistoryData)
  if (history === null) {
    return <Spinner label={tr('spend.addingUp')} />
  }
  if (history.total.runs === 0) {
    return <Text muted size="xs">{tr('spend.noRunsFound')}</Text>
  }
  const modelCols = spendColumns(tr('spend.col.model'), tr)
  return (
    <Stack gap="sm">
      <Text>{tr('spend.allChangesSummary', { total: totalText(history.total, tr) })}</Text>
      <Table
        label={tr('spend.spendByModelTable')}
        columns={modelCols}
        rows={spendRows(history.byModel, (key) => formatModelKey(key, locale))}
      />
      <Table label={tr('spend.spendByMonthTable')} columns={historyColumns(tr)} rows={monthRows(history, locale)} />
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
  function inspectorBlocker(procedure: 'apply' | 'update'): string | null {
    const instruction = procedureInstruction(snap, procedure, locale)
    return 'refused' in instruction ? instruction.refused : procedureBlocker(snap, tr)
  }
  const chatBlocker = destinationBlocker(tr)
  const progress = task.tasks.total > 0 ? Math.round((task.tasks.done / task.tasks.total) * 100) : 0
  const readyForVerification = task.step === 'verify-finish' && !task.archived &&
    !snap.workspaceSealed && allTasksComplete(task.tasks)
  const showing = read(manualTab)?.tab ?? defaultTabForStep(task.step)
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
        <Box paddingX="sm" gap="xs">
          <Box direction="row" justify="between" align="center" gap="xs">
            <Box grow minWidth={0}>
              <Text weight="semibold">{task.change}</Text>
            </Box>
            <ArtifactButtons ref={ref} artifacts={task.artifacts} tr={tr} />
          </Box>
          <ArtifactFiles ref={ref} artifacts={task.artifacts} tr={tr} />
          {task.archived || task.childWorkers.length > 0 ? (
            <Row gap="xs" wrap>
              {task.archived ? <Badge tone="success">{tr('taskCard.archivedBadge')}</Badge> : null}
              {task.childWorkers.length > 0 ? (
                <Badge tone="accent">{tr('taskCard.workersBadge', { count: task.childWorkers.length })}</Badge>
              ) : null}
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
          <PullRequestsBlock task={task} pending={snap.pullRequestsPending} tr={tr} />
          {task.spend ? <Text muted size="xs">{spendLine(task.spend, locale)}</Text> : null}
        </Box>
        <Tabs label={tr('taskCard.inspectorLabel')} value={showing} onChange={switchTab}>
          <InspectorTab value="specs" label={tr('taskCard.specsTab')}>
            <SpecsTab ref={ref} task={task} chatBlocker={chatBlocker} tr={tr} />
          </InspectorTab>
          <InspectorTab value="tasks" label={tr('taskCard.tasksTab')}>
            <TasksTab ref={ref} task={task} procBlocker={inspectorBlocker('apply')} chatBlocker={chatBlocker} tr={tr} />
          </InspectorTab>
          {hasReview ? (
            <InspectorTab value="review" label={tr('taskCard.reviewTab', { count: task.checkpoints.length })}>
              <PointsToReview ref={ref} checkpoints={task.checkpoints} chatBlocker={chatBlocker} tr={tr}
                procBlocker={inspectorBlocker('update')} />
            </InspectorTab>
          ) : null}
          {tabAvailable('runs', task) ? (
            <InspectorTab value="runs" label={tr(hasReview ? 'taskCard.shortRunsTab' : 'taskCard.runsTab')}>
              <ChangeRuns locale={locale} tr={tr} />
            </InspectorTab>
          ) : null}
        </Tabs>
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
  const shown = read(spendShown)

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
          <Row gap="xs" wrap align="center">
            {snap?.spendEnabled ? (
              <Button size="sm" variant={shown ? 'solid' : 'outline'} icon="bar-chart-3" tooltip={tr('header.spendTooltip')} onPress={toggleSpend}>
                {tr('header.spendButton')}
              </Button>
            ) : null}
            <VersionButton tr={tr} />
          </Row>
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
      {snap?.spendEnabled && shown ? <SpendHistoryBlock locale={locale} tr={tr} /> : null}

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
