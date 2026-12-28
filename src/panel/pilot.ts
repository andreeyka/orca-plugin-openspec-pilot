import type { IconName, Tone } from 'orca'
import type { Controls, Content, PanelHost, PanelPosition, UserSettings, WorkspaceSettings } from './surface'
import { composeMessage, MAX_NOTE_LENGTH } from '../shared/apply'
import { createTranslator, resolveLocale, type Locale, type MessageKey, type Translate } from '../shared/i18n/index'
import { agentBlocker, instructionFor, needsConfirmation, procedureInstruction, type GuidedIntent } from '../shared/message'
import { PLUGIN_ABOUT } from '../shared/plugin-about'
import { allTasksComplete } from '../openspec/changes'
import { SPECS_OUTPUT } from '../openspec/cli'
import { reviewBlockers, scenarioCount } from '../openspec/spec-parser'
import { requestsPlan, sameFocus, sameTarget, targetInFocus } from '../shared/protocol'
import { formatDuration, formatEstimate } from './time-format'
import {
  controlActions,
  controlViews,
  controlLabel,
  materialRows,
  PILOT_STEPS,
  PROCEDURE_ICON,
  type Material
} from './control'
import type {
  ActiveTaskView,
  AgentModel,
  ArtifactView,
  ChangeRef,
  Checkpoint,
  ChildWorkerStatus,
  DeltaKind,
  AgentState,
  ChatAttention,
  ChatFocus,
  ChatSnapshot,
  ChatTarget,
  OpenSession,
  MessageIntent,
  MessageTarget,
  PilotTarget,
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

export { PILOT_STEPS }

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

const AGENT_STATES = new Set<AgentState>(['working', 'blocked', 'waiting', 'done'])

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

const LEADING_STATUS_GLYPHS = /^[^\p{L}\p{N}]+/u
const TRAILING_STATE = /:\s*(working|done|waiting|blocked|idle|needs\s+\w+)\b.*$/i

export const cleanTitle = (title: string | null | undefined): string =>
  (title ?? '').replace(LEADING_STATUS_GLYPHS, '').replace(TRAILING_STATE, '').trim()

const MD_LINK = /\[([^\]]+)\]\([^)]*\)/g
const MD_MARK = /\*\*|`/g

// A line of Markdown as the words alone: a link reads as its text, and bold and code marks go.
export const plain = (text: string): string => text.replace(MD_LINK, '$1').replace(MD_MARK, '')

export const RECHECK_MS = 30_000
export function createPilot<N>(ui: Controls<N>, host: PanelHost) {
  const {
    Badge,
    Box,
    Button,
    Callout,
    Card,
    Code,
    CodeView,
    Collapsible,
    EmptyState,
    Grid,
    Heading,
    IconButton,
    Link,
    List,
    ListItem,
    Progress,
    Row,
    Select,
    Separator,
    Skeleton,
    Spinner,
    Stack,
    Switch,
    Tab,
    Tabs,
    Text,
    Textarea
  } = ui
  const { Stage, agentActivity, NextAction, Materials } = controlViews(ui)
  const { plugin } = host
  const subscriptions: { dispose(): void }[] = []
  let workspace: string | null | undefined
  const currentLocale = (): Locale => resolveLocale(host.locale())
  const currentTranslator = (): Translate => createTranslator(currentLocale())

  const AGENT_TONE: Record<AgentState, Tone> = {
    working: 'warning',
    blocked: 'warning',
    waiting: 'success',
    done: 'success'
  }

  interface AgentOption {
    value: string
    label: string
    caption: string
    target: MessageTarget
    paneKey?: string
    chatTitle: string | null
    state: AgentState | null
    attention?: ChatAttention
    blocker: MessageKey | null
    running?: MessageIntent
  }

  const TABS = ['specs', 'tasks', 'workers', 'requests', 'review'] as const
  type TabId = (typeof TABS)[number]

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
  type AgentLoad =
    | { phase: 'context'; focus: ChatFocus | null; retries: number }
    | { phase: 'retry'; focus: ChatFocus | null; retries: number; fresh: boolean }
    | { phase: 'actions'; retries: number }

  const DEFAULT_OPTION = ':default'
  const MODELS_REQUEST = { timeoutMs: 90_000 }

  type ReviewOrigin = 'verdict-review' | 'review-blockers'
  interface ControlVisit {
    page: Material | 'menu'
    from: PanelPosition
  }

  interface ConditionDraft {
    key: string
    text: string
  }
  interface Assignment {
    key: string
    label: string
    recipient: string
    editing: boolean
  }

  const isSending = () => state.submission?.kind === 'pending'

  let revision = 0
  let lastLocale: Locale | null = null

  interface PilotState extends UserSettings, WorkspaceSettings {
    snapshot: WorkspaceSnapshot | null
    failure: string | null
    notice: string | null
    preparedSnippet: string | null
    agents: AgentOption[]
    destinationProblem: string | null
    destinationsWorkspace: string | null
    activeTab: ChatFocus | null
    agentLoad: AgentLoad | null
    previewAgent: string | null
    intent: DraftAction | null
    note: string
    controlPath: ControlVisit[]
    conditions: ConditionDraft[]
    assignment: Assignment | null
    submission: Submission | null
    modelCatalog: ModelCatalog | null
    rebinding: boolean
    resetAsked: boolean
    attachAsked: { previous: PilotTarget | null; target: ChatTarget } | null
    manualTab: (ChangeRef & { tab: TabId }) | null
    versionView: PluginVersionView | null
    versionChecking: boolean
    versionNotice: string | null
    versionOutcome: PluginUpdateOutcome | null
    wholeGroups: string[]
    chosenSections: Record<string, boolean>
    listedArtifact: string | null
  }
  const state: PilotState = {
    ...host.preferences,
    agentChoice: '',
    openspecToggle: '',
    snapshot: null,
    failure: null,
    notice: null,
    preparedSnippet: null,
    agents: [],
    destinationProblem: null,
    destinationsWorkspace: null,
    activeTab: null,
    agentLoad: null,
    previewAgent: null,
    intent: null,
    note: '',
    controlPath: [],
    conditions: [],
    assignment: null,
    submission: null,
    modelCatalog: null,
    rebinding: false,
    resetAsked: false,
    attachAsked: null,
    manualTab: null,
    versionView: null,
    versionChecking: false,
    versionNotice: null,
    versionOutcome: null,
    wholeGroups: [],
    chosenSections: {},
    listedArtifact: null
  }
  function changeState<K extends keyof PilotState>(key: K, value: PilotState[K], position?: PanelPosition) {
    if (Object.is(state[key], value)) return
    state[key] = value
    persist(key)
    host.redraw(position)
  }
  function persist(key: keyof PilotState) {
    switch (key) {
      case 'agentChoice':
      case 'openspecToggle':
        if (workspace) host.saveWorkspace(workspace, key, state[key])
        break
      case 'modelChoice':
      case 'effortChoice':
      case 'fullView':
      case 'versionShown':
        host.savePlugin(key, state[key])
    }
  }
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

  function isOpenspecEnabled(snap: WorkspaceSnapshot | null): boolean {
    if (snap?.sessionLocked) {
      return true
    }
    const persisted = state.openspecToggle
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

  function chosenAgent(): AgentOption | undefined {
    const focus = state.activeTab
    if (focus) {
      return state.agents.find(({ target, paneKey }) => target.kind !== 'new' && targetInFocus(target, focus, paneKey))
    }
    const pinned = state.snapshot?.pilotTarget
    if (pinned) return state.agents.find(agent => sameTarget(agent.target, pinned))
    return state.agents.find(agent => agent.value === state.agentChoice)
  }

  function followsTab(): boolean {
    return !state.fullView || !!state.snapshot?.pilotTarget
  }

  function canUsePilot(owner: PilotTarget): boolean {
    const current = chosenAgent()
    if (!current || !sameTarget(owner, current.target) || !targetInFocus(owner, state.activeTab, current.paneKey))
      return false
    const loading = state.agentLoad
    return !loading || loading.phase === 'actions' || targetInFocus(owner, loading.focus, current.paneKey)
  }

  const catalogKey = (agent: string): string => `${state.destinationsWorkspace}:${agent}`

  function launchModels(agent: string): AgentModel[] {
    const catalog = state.modelCatalog
    return catalog?.key === catalogKey(agent) ? (catalog.models ?? []) : []
  }

  // A remembered choice counts only while the open listing still offers it.
  function launchOptions(agent: string): { model: AgentModel | null; effort: string | null } {
    const model = launchModels(agent).find(entry => entry.id === state.modelChoice) ?? null
    const effort = model?.efforts.find(entry => entry.id === state.effortChoice)?.id ?? null
    return { model, effort }
  }

  function currentTarget(): MessageTarget | undefined {
    const target = chosenAgent()?.target
    if (target?.kind !== 'new') return target
    const { model, effort } = launchOptions(target.agent)
    return model ? { ...target, model: model.id, ...(effort ? { effort } : {}) } : target
  }

  async function loadModels(): Promise<void> {
    const workspaceId = state.destinationsWorkspace
    const target = chosenAgent()?.target
    if (!workspaceId || target?.kind !== 'new') return
    const key = catalogKey(target.agent)
    if (state.modelCatalog?.key === key) return
    const catalog: ModelCatalog = { key }
    changeState('modelCatalog', catalog)
    let models: AgentModel[] | null = null
    try {
      models = (await plugin.request('chat.models', { workspaceId, agent: target.agent }, MODELS_REQUEST)).models
    } catch {
      models = null
    }
    if (state.modelCatalog === catalog) changeState('modelCatalog', { key, models })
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

  function syncNavigation(next: WorkspaceSnapshot): void {
    const task = next.task
    const choice = state.manualTab
    if (
      choice &&
      (!task || next.workspaceId !== choice.workspaceId || task.change !== choice.change || !tabAvailable(choice.tab, task))
    ) {
      changeState('manualTab', null)
    }
    // A refresh can remove the page itself, for example when the last finding is resolved.
    if (!state.controlPath.some(visit => visit.page !== 'menu')) return
    const rows = task && state.snapshot?.task?.change === task.change ? materialsFor(task, currentTranslator()) : []
    const missing = state.controlPath.findIndex(visit => visit.page !== 'menu' && !rows.some(row => row.id === visit.page))
    if (missing >= 0) changeState('controlPath', state.controlPath.slice(0, missing))
  }

  const loadPullRequests = singleFlight(async fresh => {
    const request = revision
    try {
      const next = await plugin.request('workspace.pullRequests', queryInput(fresh), REQUEST)
      if (request !== revision || next.workspaceId !== state.snapshot?.workspaceId) return
      acceptSnapshot(next)
    } catch {
      const current = state.snapshot
      if (request === revision && current?.pullRequestsPending) {
        changeState('snapshot', { ...current, pullRequestsPending: false })
      }
    }
  })

  const loadWorkspace = singleFlight(async fresh => {
    // A board event may arrive while the new recipient is still unknown.
    if (state.agentLoad && state.agentLoad.phase !== 'actions') return
    let next: WorkspaceSnapshot
    const request = ++revision
    const query = queryInput(fresh)
    try {
      next = await plugin.request('workspace.get', query, REQUEST)
      if (request !== revision) return
      if (state.agentLoad && state.activeTab && state.destinationsWorkspace && followsTab()) {
        const focus = await readTab(state.destinationsWorkspace)
        if (request !== revision) return
        if (!sameFocus(state.activeTab, focus)) {
          if (focus.kind !== 'unavailable') {
            followTab(focus, fresh)
            return
          }
          if (retryAgent(state.activeTab, fresh)) return
          updateDestinations({
            workspaceId: state.destinationsWorkspace,
            focus,
            context: { kind: 'unavailable', problem: currentTranslator()('control.focusUnknown') }
          })
        }
      }
      acceptSnapshot(next, query.agent)
      changeState('previewAgent', query.agent)
      changeState('failure', null)
    } catch (error) {
      if (request !== revision) return
      changeState('failure', messageOf(error))
      return
    } finally {
      if (request === revision) changeState('agentLoad', null)
    }
    if (next.pullRequestsPending) {
      void loadPullRequests(fresh)
    }
  })

  const load = (fresh = false): Promise<void> => loadWorkspace(fresh)

  async function loadVersion(fresh = false): Promise<void> {
    if (fresh) {
      changeState('versionChecking', true)
      changeState('versionNotice', null)
    }
    try {
      const view = await plugin.request('plugin.version', { fresh, locale: currentLocale() }, REQUEST)
      changeState('versionView', view)
      if (view.outcome) {
        changeState('versionOutcome', view.outcome)
        changeState('versionShown', true)
      }
    } catch (error) {
      if (fresh) changeState('versionNotice', messageOf(error))
    } finally {
      if (fresh) changeState('versionChecking', false)
    }
  }

  function toggleVersion(): void {
    const shown = !state.versionShown
    changeState('versionShown', shown)
    if (shown && !state.versionView) void loadVersion()
  }

  async function updatePlugin(): Promise<void> {
    if (isSending() || state.versionView?.updating) return
    changeState('versionOutcome', null)
    changeState('versionNotice', null)
    try {
      const result = await plugin.request('plugin.update', { locale: currentLocale() }, REQUEST)
      changeState('versionNotice', result.message)
    } catch (error) {
      changeState('versionNotice', messageOf(error))
    }
    await loadVersion()
  }

  function refresh(): void {
    // A listing that failed or went stale is asked for again.
    changeState('modelCatalog', null)
    void bootstrap(true)
  }

  const agentKindLabel = (agent: string | null, tr: Translate): string =>
    agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : tr('destinations.defaultAgent')

  function destinationKey(target: MessageTarget): string {
    switch (target.kind) {
      case 'new':
        return `new:${target.agent}`
      case 'chat':
        return `chat:${target.sessionId}`
      case 'terminal':
        return `terminal:${target.terminalId}`
    }
  }

  const tabTitle = (title: string, tr: Translate) => title.trim() || tr('destinations.untitledChat')

  function chatCaption(target: ChatTarget, title: string, sessions: OpenSession[], tr: Translate): string {
    const others = sessions.flatMap(entry => {
      const other = entry.target
      return other.kind === 'chat' &&
        other.agent === target.agent &&
        other.sessionId !== target.sessionId &&
        tabTitle(entry.title, tr) === title
        ? [other.sessionId]
        : []
    })
    if (!others.length) return title
    let length = 6
    while (length < target.sessionId.length && others.some(id => id.endsWith(target.sessionId.slice(-length)))) {
      length++
    }
    return `${target.sessionId.slice(-length)} · ${title}`
  }

  function updateDestinations({ workspaceId, context, focus }: ChatSnapshot): void {
    const tr = currentTranslator()
    const previous = state.destinationsWorkspace === workspaceId ? state.agents : []
    const prior = chosenAgent()
    const wasFollowing = !!state.activeTab
    const last = state.submission
    changeState('destinationsWorkspace', workspaceId)
    changeState('activeTab', focus ?? null)
    changeState('destinationProblem', context.kind === 'unavailable' ? context.problem : null)
    let options: AgentOption[] = []
    if (context.kind === 'current') {
      options = context.sessions.map(({ target, title, state, attention, paneKey }) => {
        // The highlight belongs to the recipient, even when the user switches chats.
        const submitted =
          last?.kind === 'finished' &&
          last.checking &&
          last.result.kind === 'confirmed' &&
          sameTarget(last.result.target, target)
        const running = submitted ? last.intent : previous.find(option => sameTarget(option.target, target))?.running
        const status = AGENT_STATES.has(state) ? ` · ${tr(`agentState.${state}`)}` : ''
        const blocker = agentBlocker(target.kind, state, !!focus)
        const caption =
          target.kind === 'chat'
            ? chatCaption(target, tabTitle(title, tr), context.sessions, tr)
            : cleanTitle(title) || tr('destinations.defaultTerminal')
        return {
          value: destinationKey(target),
          caption,
          paneKey,
          target,
          state,
          attention,
          blocker,
          running: blocker ? running : undefined,
          chatTitle: target.kind === 'chat' ? title.trim() || null : null,
          label: `${agentKindLabel(target.agent, tr)} · ${caption}${target.kind === 'chat' ? '' : status}`
        }
      })
    } else if (context.kind === 'start') {
      options = context.agents.map(({ id, name }) => {
        const target: MessageTarget = { kind: 'new', agent: id }
        return {
          value: destinationKey(target),
          target,
          label: tr('destinations.newChatOption', { name }),
          caption: name,
          state: null,
          blocker: null,
          chatTitle: null
        }
      })
    }
    changeState('agents', options)
    if (last?.kind === 'finished' && last.checking) changeState('submission', { ...last, checking: false })
    const selected = chosenAgent()
    const confirmation = state.attachAsked
    if (
      confirmation &&
      (!selected ||
        !sameTarget(confirmation.target, selected.target) ||
        options.some(option => confirmation.previous && sameTarget(confirmation.previous, option.target)))
    ) {
      changeState('attachAsked', null)
    }
    if (focus || (wasFollowing && followsTab())) {
      if (focus && !selected && context.kind !== 'unavailable') {
        changeState(
          'destinationProblem',
          tr(focus.kind === 'outside' || focus.kind === 'terminal' ? 'control.outside' : 'control.focusUnknown')
        )
      }
      const switched = prior && (!selected || !sameTarget(prior.target, selected.target))
      if (switched) {
        changeState('preparedSnippet', null)
        changeState('notice', null)
        dismissSettledResult()
      }
      if (
        state.assignment &&
        !isSending() &&
        !uncertainDelivery() &&
        (switched || selected?.attention?.kind === 'question' || selected?.attention?.kind === 'approval')
      ) {
        cancelAssignment()
        if (switched) changeState('notice', tr('control.switched'))
      }
      if (focus) return
    }
    if (selected?.target.kind === 'terminal' && selected.blocker) {
      // Once the live status shows the same warning, don't let an old refusal resurface on done.
      const warning = tr(selected.blocker)
      if (last?.kind === 'finished' && last.result.kind === 'refused' && last.result.reason === warning) {
        dismissSettledResult()
      }
      if (state.notice === warning) changeState('notice', null)
    }
    if (context.kind === 'unavailable' || selected) return
    const lostDraftTarget = state.agentChoice && (state.intent || state.note)
    const preferred = context.kind === 'start' ? context.agents.find(agent => agent.preferred) : null
    const initial = preferred ? `new:${preferred.id}` : options.length === 1 ? options[0].value : ''
    if (lostDraftTarget) {
      changeState('destinationProblem', tr('destinations.previousClosed'))
    } else {
      changeState('agentChoice', initial)
    }
  }

  function chooseModel(value: string): void {
    if (isSending()) return
    dismissSettledResult()
    changeState('modelChoice', value === DEFAULT_OPTION ? '' : value)
  }

  function chooseEffort(value: string): void {
    if (isSending()) return
    dismissSettledResult()
    changeState('effortChoice', value === DEFAULT_OPTION ? '' : value)
  }

  function dismissSettledResult(): void {
    const last = state.submission
    if (last?.kind === 'finished' && !last.checking && last.result.kind !== 'uncertain') changeState('submission', null)
  }

  function selectAgent(choice: string): void {
    if (isSending() || state.snapshot?.pilotTarget || state.agentChoice === choice) return
    dismissSettledResult()
    changeState('agentChoice', choice)
    changeState('destinationProblem', null)
    changeState('preparedSnippet', null)
    changeState('notice', null)
    loadAgentActions()
    void loadModels()
    void load()
  }

  const bindingBusy = (): boolean => isSending() || state.rebinding

  // The worker owns the binding. The panel asks for a change and reloads.
  async function changeBinding(
    ask: (workspaceId: string, locale: Locale) => Promise<{ done: boolean; message: string }>
  ): Promise<void> {
    const snap = state.snapshot
    if (!snap?.workspaceId || bindingBusy()) return
    changeState('rebinding', true)
    changeState('notice', null)
    try {
      const result = await ask(snap.workspaceId, currentLocale())
      if (state.snapshot?.workspaceId !== snap.workspaceId) return
      if (result.done) {
        changeState('manualTab', null)
        changeState('resetAsked', false)
      }
      changeState('notice', result.message)
    } catch (error) {
      changeState('notice', messageOf(error))
    } finally {
      changeState('rebinding', false)
      revision++
      void bootstrap(true)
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

  function attachChat(): Promise<void> | undefined {
    const request = state.attachAsked
    if (!request || state.agentLoad) return
    changeState('attachAsked', null)
    return changeBinding(async (workspaceId, locale) => {
      const { attached, message } = await plugin.request('workspace.attach', { workspaceId, ...request, locale }, REQUEST)
      if (attached && state.snapshot?.workspaceId === workspaceId) {
        changeState('controlPath', [])
        changeState('preparedSnippet', null)
        if (state.intent)
          changeState('intent', { kind: 'stale', reason: createTranslator(locale)('control.targetChanged') })
      }
      return { done: attached, message }
    })
  }

  function switchTab(nextValue: string): void {
    const tab = TABS.find(known => known === nextValue)
    const snap = state.snapshot
    if (!tab || !snap?.task || !snap.workspaceId || !tabAvailable(tab, snap.task)) return
    changeState('manualTab', { workspaceId: snap.workspaceId, change: snap.task.change, tab })
  }

  function openPage(page: ControlVisit['page'], origin: Material | ReviewOrigin | 'menu-open'): void {
    const visit = { page, from: { key: origin, top: host.scrollTop() } }
    changeState('controlPath', [...state.controlPath, visit], {
      key: page === 'menu' ? 'menu-close' : 'material-back',
      top: 0
    })
  }

  function goBack(): void {
    const current = state.controlPath.at(-1)
    if (current) changeState('controlPath', state.controlPath.slice(0, -1), current.from)
  }

  function reviewNavigation(key: ReviewOrigin) {
    return { key, onPress: () => (state.controlPath.length ? openPage('review', key) : switchTab('review')) }
  }

  function recordDispatchResult(result: { message: string; preparedText?: string | null }): void {
    changeState('notice', result.message)
    changeState('preparedSnippet', result.preparedText ?? null)
  }

  const isMergeRequest = (pr: PullRequest): boolean => pr.url.includes('/-/merge_requests/')
  // A request as its host writes it: `!29` for a GitLab merge request, `#14` for a GitHub pull request.
  const requestRef = (pr: PullRequest): string => `${isMergeRequest(pr) ? '!' : '#'}${pr.number}`
  const requestState = (pr: PullRequest): RequestState => (pr.state === 'open' && pr.draft ? 'draft' : pr.state)

  // A request opens in the default browser. Orca asks the person first about a host it has not allowed the plugin.
  async function openRequest(pr: PullRequest, tr: Translate): Promise<void> {
    try {
      const { opened, reason } = await host.openExternal(pr.url)
      if (!opened && reason !== 'cancelled') {
        changeState('notice', tr('pullRequests.openFailed', { ref: requestRef(pr) }))
      }
    } catch (error) {
      changeState('notice', messageOf(error))
    }
  }

  // With a line, the file opens at that place.
  async function editFile(ref: ChangeRef, path: string, line?: number): Promise<void> {
    try {
      const place = line === undefined ? { path } : { path, line }
      changeState(
        'notice',
        (await plugin.request('change.edit', { ...ref, ...place, locale: currentLocale() }, REQUEST)).message
      )
    } catch (error) {
      changeState('notice', messageOf(error))
    }
  }

  function clearDraft(): void {
    changeState('assignment', null)
    changeState('intent', null)
    changeState('note', '')
    changeState('submission', null)
  }

  function clearWorkspaceState(): void {
    clearDraft()
    changeState('attachAsked', null)
    changeState('agentLoad', null)
    changeState('controlPath', [])
    changeState('conditions', [])
    changeState('manualTab', null)
    changeState('notice', null)
    changeState('preparedSnippet', null)
    changeState('resetAsked', false)
  }

  function acceptSnapshot(next: WorkspaceSnapshot, agent = state.previewAgent): void {
    const previous = state.snapshot
    const action = state.intent
    const confirmation = state.attachAsked
    if (
      confirmation &&
      (!next.sessionLocked ||
        (next.pilotTarget
          ? !confirmation.previous || !sameTarget(next.pilotTarget, confirmation.previous)
          : confirmation.previous))
    )
      changeState('attachAsked', null)
    if (previous?.workspaceId && next.workspaceId !== previous.workspaceId) {
      clearWorkspaceState()
    } else if (previous && action && action.kind !== 'stale') {
      // Detach once. A later refresh must not silently reselect a recovered action.
      const locale = currentLocale()
      const tr = createTranslator(locale)
      const before = instructionFor(previous, action, locale)
      const after = instructionFor(next, action, locale)
      const changed =
        previous.planRevision !== next.planRevision ||
        (previous.task?.step ?? 'start') !== (next.task?.step ?? 'start') ||
        (agent === state.previewAgent && 'text' in before && 'text' in after && before.text !== after.text)
      if ('refused' in after || changed) {
        const reason =
          'refused' in after
            ? after.refused
            : previous.planRevision !== next.planRevision
              ? tr('control.planChanged')
              : tr('composer.stageChanged')
        changeState('intent', { kind: 'stale', reason })
      }
    } else if (previous && !isOpenspecEnabled(previous) && isOpenspecEnabled(next) && state.note) {
      changeState('intent', { kind: 'stale', reason: currentTranslator()('composer.locked') })
    }
    syncNavigation(next)
    changeState('snapshot', next)
  }

  function toggleWorkflow(enabled: boolean): void {
    if (isSending() || state.snapshot?.sessionLocked) return
    clearDraft()
    changeState('notice', null)
    changeState('openspecToggle', enabled ? 'on' : 'off')
  }

  function prepare(action: MessageIntent): void {
    if (isSending()) return
    changeState('intent', action)
    dismissSettledResult()
    changeState('notice', null)
    changeState('preparedSnippet', null)
  }

  // Review policy determines which controls to show. Readiness only disables them.
  function usesFirstPress(snap: WorkspaceSnapshot, action: GuidedIntent): boolean {
    const target = chosenAgent()?.target
    return !state.intent && !!target && target.kind !== 'new' && !needsConfirmation(snap, action)
  }

  function act(action: GuidedIntent, subject: string): void {
    if (isSending()) return
    const locale = currentLocale()
    const tr = createTranslator(locale)
    const snap = state.snapshot
    if (
      !snap ||
      !usesFirstPress(snap, action) ||
      procedureBlocker(snap, tr) ||
      'refused' in instructionFor(snap, action, locale)
    ) {
      prepare(action)
      return
    }
    void submit(action, '', subject)
  }

  async function submit(action: DraftAction, value: string, subject: string | null = null): Promise<void> {
    const locale = currentLocale()
    const tr = createTranslator(locale)
    const snap = state.snapshot
    const target = currentTarget()
    const direct = subject !== null
    if (!snap?.workspaceId || !target || destinationBlocker(tr) || action.kind === 'stale') return
    const order = state.assignment
    if (
      order &&
      (uncertainDelivery() ||
        controlBlocker(snap, tr) ||
        action.kind !== 'procedure' ||
        !isOpenspecEnabled(snap) ||
        order.key !== conditionKey(snap, action, target))
    )
      return
    if (action.kind === 'free') {
      if (isOpenspecEnabled(snap)) return
    } else if ((!direct && state.intent !== action) || procedureBlocker(snap, tr)) return
    const built = instructionFor(snap, action, locale)
    if ('refused' in built) return
    const composed = composeMessage(built.text, value, target.kind === 'terminal', locale)
    if ('refused' in composed) return
    const attempt: Submission = {
      kind: 'pending',
      subject,
      request: {
        workspaceId: snap.workspaceId,
        planRevision: action.kind === 'free' ? null : snap.planRevision,
        ...(state.activeTab ? { follow: true } : {}),
        target,
        intent: action,
        command: built.text,
        note: value,
        locale
      }
    }
    if (direct) {
      changeState('notice', null)
      changeState('preparedSnippet', null)
    } else {
      changeState('note', value)
    }
    changeState('submission', attempt)
    let result: SendResult
    try {
      result = await plugin.request('message.send', attempt.request, { timeoutMs: 120_000 })
    } catch {
      result = { kind: 'uncertain' }
    }
    // A workspace can be left and revisited before the old request resolves.
    const current = state.snapshot
    if (state.submission !== attempt || current?.workspaceId !== snap.workspaceId) return
    if (result.kind === 'confirmed') {
      const matches =
        target.kind === 'new'
          ? result.target.kind === 'chat' && result.target.agent === target.agent
          : sameTarget(target, result.target)
      if (!matches) result = { kind: 'uncertain' }
    }
    if (result.kind === 'confirmed') {
      if (!direct) clearDraft()
      if (target.kind === 'new') changeState('agentChoice', destinationKey(result.target))
      if (result.lock !== 'none') {
        revision++
        const requested =
          action.kind === 'procedure' && requestsPlan(action.procedure) && (!current.task || current.task.step === 'start')
        const name = current.task?.change ?? current.emptyStart?.suggestedSlug
        changeState('snapshot', {
          ...current,
          sessionLocked: true,
          lockPending: result.lock === 'pending',
          pilotTarget: result.target,
          ...(requested && name ? { pendingPlan: name } : {}),
          matchedBy: null
        })
      }
    } else if (target.kind === 'new' && result.opened?.agent === target.agent) {
      changeState('agentChoice', destinationKey(result.opened))
    }
    changeState('submission', {
      kind: 'finished',
      target,
      result,
      intent: action,
      subject: subject ?? order?.label ?? null,
      checking: result.kind === 'confirmed'
    })
    if (
      result.kind === 'confirmed' &&
      result.lock !== 'none' &&
      (state.snapshot?.pendingPlan || !targetInFocus(result.target, state.activeTab, chosenAgent()?.paneKey))
    )
      followTab(state.activeTab, true)
    else void bootstrap(true)
  }

  async function targetChat(ref: ChangeRef, file: string, item?: string | null): Promise<void> {
    const locale = currentLocale()
    const tr = createTranslator(locale)
    const target = chosenAgent()?.target
    if (!target || destinationBlocker(tr)) return
    try {
      const result = await plugin.request('chat.target', { ...ref, file, item: item ?? null, target, locale }, REQUEST)
      if (state.snapshot?.workspaceId !== ref.workspaceId || chosenAgent()?.value !== destinationKey(target)) return
      recordDispatchResult(result)
    } catch (error) {
      changeState('notice', messageOf(error))
    }
  }

  const FOCUS_MS = 500
  const FOCUS_RETRIES = 2
  // After initial switch retries expire, recheck an unresolved focused chat quietly every 3s
  // instead of waiting for the 30s background refresh or spamming the CLI on every focus tick.
  const RECOVERY_TICKS = 6
  let tabEpoch = 0
  let recoveryTicks = 0

  function followTab(focus: ChatFocus | null, fresh = false, retries = 0): void {
    tabEpoch++
    revision++
    recoveryTicks = 0
    changeState('agentLoad', { phase: 'context', focus, retries })
    void bootstrap(fresh)
  }

  // Layout and agent listings can settle on different ticks. Keep the last confirmed
  // destination untouched and dispatch blocked until the next visible focus check.
  function retryAgent(focus: ChatFocus | null, fresh: boolean): boolean {
    const retries = state.agentLoad?.retries ?? 0
    if (!followsTab() || isSending() || retries >= FOCUS_RETRIES) return false
    tabEpoch++
    revision++
    recoveryTicks = 0
    changeState('agentLoad', { phase: 'retry', focus, fresh, retries: retries + 1 })
    return true
  }

  function loadAgentActions(): void {
    revision++
    changeState('agentLoad', { phase: 'actions', retries: state.agentLoad?.retries ?? 0 })
  }

  const bootstrap = singleFlight(async fresh => {
    if (state.agentLoad?.phase === 'retry') return
    const epoch = tabEpoch
    recoveryTicks = 0
    const last = state.submission
    let next: ChatSnapshot
    let requestFailed = false
    try {
      next = await plugin.request('chat.context', { locale: currentLocale(), follow: followsTab() }, REQUEST)
    } catch (error) {
      requestFailed = true
      next = { workspaceId: null, context: { kind: 'unavailable', problem: messageOf(error) } }
    }
    if (epoch !== tabEpoch) return
    if (next.context.kind === 'switching') {
      followTab(next.focus ?? null, fresh)
      return
    }
    if (requestFailed || (next.workspaceId && (next.focus?.kind === 'unavailable' || next.context.kind === 'unavailable'))) {
      const changed =
        state.snapshot && next.focus?.kind === 'chat' && (!state.activeTab || !sameFocus(state.activeTab, next.focus))
      const following = state.agentLoad || changed || (state.activeTab && chosenAgent())
      if (following && retryAgent(next.focus ?? observedTab(), fresh)) return
    }
    if (workspace !== next.workspaceId) {
      const preferences = await host.loadWorkspace(next.workspaceId)
      if (epoch !== tabEpoch) return
      workspace = next.workspaceId
      Object.assign(state, preferences)
    }
    // The refresh queued by submit owns the first agent listing after delivery.
    const current = state.submission
    if (last !== current && current?.kind === 'finished' && current.checking) return
    const previous = chosenAgent()?.value
    updateDestinations(next)
    if (state.agentLoad || (state.snapshot && previous !== chosenAgent()?.value)) loadAgentActions()
    void loadModels()
    await load(fresh)
  })

  function changeView(full: boolean): void {
    if (bindingBusy() || state.intent || state.note) return
    const selected = chosenAgent()
    if (selected && state.activeTab) changeState('agentChoice', selected.value)
    changeState('controlPath', [])
    changeState('attachAsked', null)
    changeState('fullView', full)
    changeState('destinationsWorkspace', null)
    followTab(null)
  }

  // Orca emits agent status changes but no native tab-selection event. This inexpensive
  // check does not run the CLI or inspect the project while the same tab remains open.
  function observedTab(): ChatFocus | null {
    return state.agentLoad?.phase === 'context' ? state.agentLoad.focus : state.activeTab
  }

  function readTab(workspaceId: string): Promise<ChatFocus> {
    return plugin.request('chat.focus', { workspaceId }, REQUEST).catch((): ChatFocus => ({ kind: 'unavailable' }))
  }

  const checkTab = singleFlight(async () => {
    const waiting = state.agentLoad
    if (waiting?.phase === 'retry') {
      followTab(waiting.focus, waiting.fresh, waiting.retries)
      return
    }
    const before = observedTab()
    const workspaceId = state.destinationsWorkspace
    if (!workspaceId || workspaceId !== state.snapshot?.workspaceId || !followsTab() || isSending()) return
    const epoch = tabEpoch
    const next = await readTab(workspaceId)
    if (epoch !== tabEpoch || before !== observedTab() || isSending()) return
    if (before ? sameFocus(before, next) : next.kind !== 'chat') {
      if (
        state.destinationProblem &&
        !state.agentLoad &&
        (before?.kind === 'chat' || before?.kind === 'unavailable')
      ) {
        recoveryTicks++
        if (recoveryTicks >= RECOVERY_TICKS) {
          recoveryTicks = 0
          void bootstrap()
        }
      } else {
        recoveryTicks = 0
      }
      return
    }
    recoveryTicks = 0
    followTab(next)
  })

  function start(): void {
    lastLocale = currentLocale()
    void bootstrap()
    void loadVersion()
    const focusCheck = setInterval(() => {
      if (host.visible()) void checkTab()
    }, FOCUS_MS)
    const recheck = setInterval(() => {
      if (host.visible()) void bootstrap()
      // A worker restart can end an update without the event reaching this panel.
      if (state.versionView?.updating) void loadVersion()
    }, RECHECK_MS)
    subscriptions.push(
      { dispose: () => clearInterval(focusCheck) },
      { dispose: () => clearInterval(recheck) },
      plugin.on('plugin.version.changed', () => {
        void loadVersion()
      }),
      plugin.on('board.changed', () => {
        void load(true)
      }),
      host.on('workspace.changed', ({ context }) => {
        if (!context || context.workspaceId !== state.snapshot?.workspaceId) {
          const switching = Boolean(context && !state.fullView)
          tabEpoch++
          revision++
          recoveryTicks = 0
          clearWorkspaceState()
          changeState('failure', null)
          changeState('activeTab', null)
          changeState('destinationsWorkspace', null)
          changeState('snapshot', null)
          changeState('agents', [])
          if (switching) {
            followTab(null)
            return
          }
        }
        void bootstrap()
      }),
      host.on('agent.status.changed', () => {
        void bootstrap()
      })
    )
  }

  function agentLoading(): MessageKey | null {
    if (state.agentLoad) return state.activeTab && followsTab() ? 'control.switching' : 'blockers.checkingAgent'
    const target = chosenAgent()?.target
    if (target?.kind === 'new' && state.modelCatalog?.models === undefined) return 'newChat.loadingModels'
    return null
  }

  function sendBlocker(tr: Translate): string | null {
    if (isSending()) return tr('blockers.sending')
    if (state.rebinding) return tr('blockers.checkingWorkspace')
    const loading = agentLoading()
    if (loading) return tr(loading)
    if (state.snapshot?.pilotTarget && !canUsePilot(state.snapshot.pilotTarget)) return tr('binding.otherAgent')
    if (state.failure) return state.failure
    if (state.versionView?.updating) return tr('blockers.pluginUpdating')
    const last = state.submission
    if (last?.kind === 'finished' && last.checking) return tr('blockers.checkingAgent')
    return null
  }

  function destinationBlocker(tr: Translate): string | null {
    const held = sendBlocker(tr)
    if (held) return held
    if (state.destinationsWorkspace !== state.snapshot?.workspaceId) {
      return state.destinationProblem ?? tr('blockers.checkingWorkspace')
    }
    const agent = chosenAgent()
    if (!agent) return state.destinationProblem ?? tr('blockers.chooseDestination')
    return agent.blocker ? tr(agent.blocker) : null
  }

  function procedureBlocker(snap: WorkspaceSnapshot, tr: Translate): string | null {
    if (snap.workspaceSealed) return tr('blockers.workspaceSealed')
    if (snap.preflight?.superpowers) return tr('blockers.superpowers')
    const destination = chosenAgent()
    if (!destination) return sendBlocker(tr)
    if (state.previewAgent !== destination.target.agent) return tr('blockers.checkingAgent')
    return destinationBlocker(tr)
  }

  function VersionButton({ tr }: { tr: Translate }) {
    const view = state.versionView
    const installed = view?.installed ?? PLUGIN_ABOUT.version
    const newer = view?.comparison === 'newer' && view.latest ? view.latest : null
    return Button(
      {
        size: 'sm',
        variant: state.versionShown ? 'solid' : newer ? 'outline' : 'ghost',
        tone: newer ? 'accent' : 'neutral',
        icon: 'package',
        tooltip: newer ? tr('version.buttonTooltipNewer', { latest: newer }) : tr('version.buttonTooltip'),
        onPress: toggleVersion
      },
      newer ? `v${installed} → ${newer}` : `v${installed}`
    )
  }

  function gitVersionLabel(view: PluginVersionView | null, tr: Translate): string {
    if (!view) return tr('version.unknown')
    if (view.check === 'never') return tr('version.notChecked')
    if (view.check !== 'ok') return tr('version.unavailable')
    return view.latest ?? tr('version.noTags')
  }

  function VersionCard({ locale, tr }: { locale: Locale; tr: Translate }) {
    const view = state.versionView
    const installed = view?.installed ?? PLUGIN_ABOUT.version
    const checking = state.versionChecking
    const updating = view?.updating === true
    const outcome = state.versionOutcome
    const notice = state.versionNotice
    const latest = view?.latest ?? null
    const status =
      !view || view.check !== 'ok'
        ? null
        : view.comparison === 'newer'
          ? tr('version.status.newer')
          : view.comparison === 'same'
            ? tr('version.status.same')
            : view.comparison === 'behind'
              ? tr('version.status.behind')
              : null
    const checkedAt = view?.checkedAt
      ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(view.checkedAt))
      : null
    return Card(
      { title: tr('version.title') },
      Stack(
        { gap: 'sm' },
        Row(
          { gap: 'lg', wrap: true },
          Stack(
            { gap: 'none' },
            Text({ muted: true, size: 'xs' }, tr('version.installed')),
            Text({ weight: 'semibold' }, installed)
          ),
          Stack(
            { gap: 'none' },
            Text({ muted: true, size: 'xs' }, tr('version.onGit')),
            Text(
              { weight: 'semibold', tone: view?.comparison === 'newer' ? 'accent' : undefined },
              gitVersionLabel(view, tr)
            )
          )
        ),
        status ? Text({ size: 'sm' }, status) : null,
        view?.checkProblem ? Text({ size: 'sm', tone: 'warning' }, view.checkProblem) : null,
        checkedAt ? Text({ muted: true, size: 'xs' }, tr('version.checkedAt', { time: checkedAt })) : null,
        view && !view.autoCheck ? Text({ muted: true, size: 'xs' }, tr('version.autoCheckOff')) : null,
        view?.updateBlocker ? Callout({ tone: 'neutral', icon: 'info' }, view.updateBlocker) : null,
        updating ? Spinner({ label: tr('version.updating', { latest: latest ?? '' }) }) : null,
        outcome
          ? Callout(
              { tone: outcome.tone, title: tr('version.outcomeTitle') },
              Stack(
                { gap: 'xs' },
                Text({}, outcome.message),
                outcome.detail ? Text({ muted: true, size: 'xs' }, outcome.detail) : null,
                outcome.command ? CodeView({ code: outcome.command, language: 'shell', wrap: true }) : null
              )
            )
          : null,
        notice ? Text({ muted: true, size: 'xs' }, notice) : null,
        Row(
          { gap: 'xs', align: 'center', wrap: true },
          Button(
            {
              size: 'sm',
              variant: 'outline',
              icon: 'refresh',
              disabled: checking || updating,
              tooltip: tr('version.checkTooltip'),
              onPress: () => void loadVersion(true)
            },
            checking ? tr('version.checking') : tr('version.checkNow')
          ),
          view?.canUpdate && latest
            ? Button(
                {
                  size: 'sm',
                  variant: 'solid',
                  tone: 'accent',
                  icon: 'download',
                  disabled: isSending() || updating || checking,
                  tooltip: isSending() ? tr('blockers.sending') : tr('version.updateTooltip', { latest }),
                  onPress: updatePlugin
                },
                tr('version.update', { latest })
              )
            : null,
          view?.releaseUrl && latest ? Link({ href: view.releaseUrl }, tr('version.openTag', { latest })) : null
        )
      )
    )
  }

  function DestinationPicker({ header, tr }: { header: boolean; tr: Translate }) {
    const options = state.agents
    const choice = chosenAgent()
    const multiple = options.length > 1 && options[0].target.kind !== 'new'
    if (!header && choice?.target.kind === 'chat' && choice.state) {
      return Row(
        { gap: 'xs', align: 'center' },
        Text({ tone: AGENT_TONE[choice.state], size: 'xs' }, '●'),
        Text(
          { muted: true, size: 'xs' },
          `${agentKindLabel(choice.target.agent, tr)} · ${tr(`agentState.${choice.state}`)}`
        )
      )
    }
    if (state.snapshot?.pilotTarget || header !== multiple || options.length === 0) return null
    if (choice && options.length === 1) return Text({ muted: true, size: 'xs', truncate: true }, choice.label)
    const targetKind = options[0].target.kind
    const label =
      targetKind === 'new'
        ? tr('destinations.selectLabelNew')
        : targetKind === 'terminal'
          ? tr('destinations.selectLabelTerminal')
          : tr('destinations.selectLabelChat')
    const placeholder =
      targetKind === 'new'
        ? tr('destinations.selectPlaceholderNew')
        : targetKind === 'terminal'
          ? tr('destinations.selectPlaceholderTerminal')
          : tr('destinations.selectPlaceholderChat')
    return Select({
      label,
      labelHidden: true,
      value: choice?.value ?? '',
      placeholder,
      options: options.map(option => ({
        value: option.value,
        label: !state.fullView && option === choice && option.target.kind === 'terminal' ? option.caption : option.label
      })),
      disabled: isSending(),
      onChange: selectAgent
    })
  }

  function ChatTitle() {
    const choice = chosenAgent()
    if ((!state.activeTab && state.agents.length !== 1) || !choice?.chatTitle) return null
    return Text({ key: 'chat-title', size: 'sm', muted: true, truncate: true }, choice.chatTitle)
  }

  function NewChatOptions({ tr }: { tr: Translate }) {
    const target = chosenAgent()?.target
    if (target?.kind !== 'new') return null
    const catalog = state.modelCatalog
    if (catalog?.key !== catalogKey(target.agent)) return null
    if (catalog.models === undefined) return Skeleton({ shape: 'block' })
    const models = launchModels(target.agent)
    if (!models.length) return null
    const { model, effort } = launchOptions(target.agent)
    const preferred = models.find(entry => entry.preferred)
    return Stack(
      { gap: 'xs' },
      Select({
        label: tr('newChat.modelLabel'),
        value: model?.id ?? DEFAULT_OPTION,
        options: [
          {
            value: DEFAULT_OPTION,
            label: preferred ? tr('newChat.defaultModelNamed', { name: preferred.label }) : tr('newChat.defaultModel')
          },
          ...models.map(({ id, label }) => ({ value: id, label }))
        ],
        disabled: isSending(),
        onChange: chooseModel
      }),
      model?.efforts.length
        ? Select({
            label: tr('newChat.effortLabel'),
            value: effort ?? DEFAULT_OPTION,
            options: [
              { value: DEFAULT_OPTION, label: tr('newChat.defaultEffort') },
              ...model.efforts.map(({ id, label }) => ({ value: id, label }))
            ],
            disabled: isSending(),
            onChange: chooseEffort
          })
        : null
    )
  }

  function PreparedChatSnippet({ tr }: { tr: Translate }) {
    const snippet = state.preparedSnippet
    if (!snippet) {
      return null
    }
    return Callout(
      { tone: 'accent', icon: 'copy', title: tr('preparedSnippet.title') },
      Stack(
        { gap: 'xs' },
        CodeView({ code: snippet, wrap: true }),
        Row(
          { gap: 'xs' },
          Button(
            {
              size: 'xs',
              variant: 'ghost',
              icon: 'close',
              tooltip: tr('preparedSnippet.dismissTooltip'),
              onPress: () => changeState('preparedSnippet', null)
            },
            tr('preparedSnippet.dismiss')
          )
        )
      )
    )
  }

  function PreflightBanners({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
    const preflight = snap.preflight
    if (!preflight || agentLoading()) {
      return null
    }
    if (preflight.superpowers) {
      const canTurnOff = !snap.sessionLocked
      return Callout(
        { tone: 'warning', icon: 'warning', title: tr('preflight.superpowersTitle') },
        Stack(
          { gap: 'xs' },
          Text(
            { size: 'xs' },
            canTurnOff
              ? tr('preflight.superpowersCanTurnOff', { source: preflight.superpowers.source })
              : tr('preflight.superpowersLocked', { source: preflight.superpowers.source })
          ),
          CodeView({ code: preflight.superpowers.remediation, language: 'sh', wrap: true }),
          Row(
            { gap: 'xs', wrap: true },
            canTurnOff
              ? Button(
                  {
                    size: 'sm',
                    variant: 'outline',
                    disabled: isSending(),
                    tooltip: tr('preflight.turnOffOpenspecTooltip'),
                    onPress: () => toggleWorkflow(false)
                  },
                  tr('preflight.turnOffOpenspec')
                )
              : null,
            Button(
              { size: 'sm', variant: 'ghost', icon: 'refresh', tooltip: tr('preflight.recheckTooltip'), onPress: refresh },
              tr('preflight.recheck')
            )
          )
        )
      )
    }
    if (!preflight.openspecCli) {
      return Callout(
        { tone: 'warning', icon: 'info', title: tr('preflight.cliMissingTitle') },
        Text({ size: 'xs' }, tr('preflight.cliMissingBody'))
      )
    }
    if (preflight.profileHint) {
      return Callout(
        { tone: 'accent', icon: 'info', title: tr('preflight.extendedProfileTitle') },
        Stack(
          { gap: 'xs' },
          Text({ size: 'xs' }, tr('preflight.extendedProfileBody')),
          CodeView({ code: preflight.profileHint, language: 'sh', wrap: true })
        )
      )
    }
    return null
  }

  function MatchedBanner({
    snap,
    change,
    tr,
    compact
  }: {
    snap: WorkspaceSnapshot
    change: string
    tr: Translate
    compact?: boolean
  }) {
    if (!snap.matchedBy) {
      return null
    }
    const busy = bindingBusy()
    return Callout(
      { key: 'matching-change', tone: 'accent', icon: 'info', title: tr('binding.matchedTitle', { change }) },
      Stack(
        { gap: 'xs' },
        !compact ? Text({ size: 'xs' }, tr(`binding.matchedBy.${snap.matchedBy}`)) : null,
        Row(
          { gap: 'xs', wrap: true },
          Button(
            {
              size: 'sm',
              variant: 'outline',
              icon: 'check',
              disabled: busy,
              tooltip: compact ? tr(`binding.matchedBy.${snap.matchedBy}`) : tr('binding.bindTooltip'),
              onPress: () => bindChange(change)
            },
            tr('binding.bind')
          ),
          Button(
            {
              size: 'sm',
              variant: 'ghost',
              icon: 'close',
              disabled: busy,
              tooltip: tr('binding.notThisChangeTooltip'),
              onPress: () => (snap.sessionLocked ? changeState('resetAsked', true) : resetBinding())
            },
            tr('binding.notThisChange')
          )
        )
      )
    )
  }

  function ResetConfirmation({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
    if (!state.resetAsked || !(snap.sessionLocked || snap.matchedBy)) {
      return null
    }
    const busy = bindingBusy()
    const title = snap.task ? tr('binding.resetTitleChange', { change: snap.task.change }) : tr('binding.resetTitle')
    return Callout(
      { tone: 'warning', icon: 'warning', title },
      Stack(
        { gap: 'xs' },
        snap.sessionLocked ? Text({ size: 'xs' }, tr('header.lockDetails')) : null,
        Text({ size: 'xs' }, tr('binding.resetBody')),
        Row(
          { gap: 'xs', wrap: true },
          Button({ size: 'sm', variant: 'solid', disabled: busy, onPress: resetBinding }, tr('binding.resetConfirm')),
          Button(
            { size: 'sm', variant: 'ghost', disabled: busy, onPress: () => changeState('resetAsked', false) },
            tr('binding.resetCancel')
          )
        )
      )
    )
  }

  function StepStepper({
    current,
    completed,
    tr,
    locale
  }: {
    current: PilotStep
    completed: boolean
    tr: Translate
    locale: Locale
  }) {
    const activeIndex = PILOT_STEPS.find(entry => entry.step === current)?.index ?? 1
    return Box(
      { key: 'full-steps', direction: 'row', align: 'start', gap: 'none' },
      PILOT_STEPS.map(entry => {
        const label = tr(`steps.${entry.step}`)
        const done = completed || entry.index < activeIndex
        const here = !completed && entry.index === activeIndex
        // Row centers each wrapped line. Keep the check mark attached to the last word.
        const caption = `${label}${done ? '\u200a✓' : ''}`
        return Box(
          { key: entry.step, width: 0, minWidth: entry.minWidth[locale], grow: true, align: 'center', gap: 'xs' },
          Box(
            { width: '94%', height: 20, justify: 'center', align: 'stretch' },
            here
              ? // Same thickness as the Progress bars beside it; only the colour marks the current stage.
                Box({ height: 8, radius: 'full', background: 'success', border: 'success' })
              : Progress({
                  label: tr('steps.completion', { label: `${entry.index}. ${label}` }),
                  labelHidden: true,
                  value: done ? 100 : 0
                })
          ),
          Row(
            { justify: 'center', gap: 'xs', wrap: true },
            caption.split(' ').map((word, index) =>
              Text(
                {
                  key: index,
                  tone: here ? 'success' : 'neutral',
                  size: 'xs',
                  muted: !done && !here,
                  weight: here ? 'semibold' : 'regular'
                },
                word
              )
            )
          )
        )
      })
    )
  }

  function ReviewLink({ points, action, tr }: { tr: Translate; points: Checkpoint[]; action: 'apply' | 'parallel' }) {
    const blockers = reviewBlockers(points, action)
    if (!blockers.length) return null
    const subject = tr(action === 'apply' ? 'review.applyBlocked' : 'review.parallelBlocked')
    return Row(
      { gap: 'xs', align: 'center', wrap: true },
      Text({ size: 'xs', tone: 'warning' }, `${subject} · ${blockers[0].title}`),
      Button(
        { size: 'xs', variant: 'outline', tooltip: tr('review.blockersTooltip'), ...reviewNavigation('review-blockers') },
        tr('review.blockers', { count: blockers.length })
      )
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
    return Stack(
      { gap: 'xs' },
      Box(
        { direction: 'row', gap: 'sm', wrap: true },
        props.procedures.map(action => {
          const reason = action.disabledReason ?? props.blocker
          const emphasized = action.id === props.emphasized
          return Box(
            { key: action.id, minWidth: 164, grow: true, align: 'stretch' },
            Button(
              {
                size: 'sm',
                icon: PROCEDURE_ICON[action.id],
                variant: emphasized ? 'solid' : 'outline',
                tone: emphasized ? 'accent' : 'neutral',
                disabled: reason !== null,
                tooltip: reason ?? action.tooltip ?? tr(`procedure.defaultTooltip.${action.id}`),
                onPress: () => act({ kind: 'procedure', change: props.change, procedure: action.id }, action.label)
              },
              action.label
            )
          )
        })
      ),
      props.procedures.map(action =>
        action.disabledReason && (action.id === 'apply' || action.id === 'parallel')
          ? ui.keyed(action.id, ReviewLink({ action: action.id, points: props.checkpoints, tr }))
          : null
      ),
      held?.disabledReason &&
        !props.superpowersBlocked &&
        !((held.id === 'apply' || held.id === 'parallel') && reviewBlockers(props.checkpoints, held.id).length)
        ? Text({ muted: true, size: 'xs' }, held.disabledReason)
        : null
    )
  }

  // Until a configured search answers, the summary says so. The requests themselves are on a tab of their own.
  function RequestsStatus({ task, pending, tr }: { task: ActiveTaskView; pending: boolean; tr: Translate }) {
    if (!task.pullRequestsUnknown) {
      return null
    }
    return Text({ muted: true, size: 'xs' }, tr(pending ? 'pullRequests.checking' : 'pullRequests.unknown'))
  }

  function deliveryOutcome(
    last: Extract<Submission, { kind: 'finished' }>,
    tr: Translate
  ): { text: string; tone: Tone } | null {
    const { target, result } = last
    if (result.kind === 'refused') {
      return state.intent?.kind === 'stale' || result.reason === destinationBlocker(tr)
        ? null
        : { tone: 'warning', text: result.reason }
    }
    if (result.kind === 'uncertain') {
      return {
        tone: 'warning',
        text: tr(target.kind === 'terminal' ? 'composer.terminalNotConfirmed' : 'orcaChat.deliveryNotConfirmed')
      }
    }
    const message = tr(
      result.delivery === 'terminal'
        ? 'worker.sentToTerminal'
        : result.delivery === 'queued'
          ? 'orcaChat.queued'
          : 'orcaChat.sent'
    )
    return { tone: 'success', text: target.kind === 'new' ? `${tr('orcaChat.started')} ${message}` : message }
  }

  function DeliveryFeedback({ tr }: { tr: Translate }) {
    const last = state.submission
    if (last?.kind === 'pending') {
      return last.subject ? Spinner({ label: `${last.subject} · ${tr('composer.sending')}` }) : null
    }
    const outcome = last ? deliveryOutcome(last, tr) : null
    if (!last || !outcome) return null
    if (
      !state.fullView &&
      state.snapshot?.pendingPlan &&
      last.result.kind === 'confirmed' &&
      last.intent.kind === 'procedure' &&
      requestsPlan(last.intent.procedure)
    ) {
      return Text({ tone: outcome.tone, size: 'xs' }, outcome.text)
    }
    return Text({ tone: outcome.tone, size: 'xs' }, last.subject ? `${last.subject} · ${outcome.text}` : outcome.text)
  }

  const sameIntent = (first: DraftAction, second: GuidedIntent): boolean =>
    first.kind === 'procedure' && first.procedure === second.procedure && first.change === second.change

  // The outcome of an action sent on the first press, shown beside a control far from the actions card.
  function DirectStatus({ action, tr }: { action: GuidedIntent; tr: Translate }) {
    const last = state.submission
    if (!last?.subject || !sameIntent(last.kind === 'pending' ? last.request.intent : last.intent, action)) return null
    if (last.kind === 'pending') return Spinner({ label: tr('composer.sending') })
    const outcome = deliveryOutcome(last, tr)
    return outcome ? Text({ tone: outcome.tone, size: 'xs' }, outcome.text) : null
  }

  function Composer({
    snap,
    action,
    locale,
    tr
  }: {
    snap: WorkspaceSnapshot
    action: DraftAction
    locale: Locale
    tr: Translate
  }) {
    const destination = chosenAgent()
    const target = currentTarget()
    const free = action.kind === 'free'
    const pending = isSending()
    const built =
      action.kind === 'stale'
        ? { refused: tr('composer.staleNote', { reason: action.reason }) }
        : instructionFor(snap, action, locale)
    const preview = 'refused' in built ? built : composeMessage(built.text, state.note, target?.kind === 'terminal', locale)
    const problem = destinationBlocker(tr) ?? (free ? null : procedureBlocker(snap, tr))
    const disabled = problem !== null || 'refused' in preview
    const setup = action.kind === 'procedure' && action.procedure === 'init'
    const label =
      target?.kind === 'new' && setup
        ? tr('composer.startSetupChat')
        : target?.kind === 'new'
          ? tr('composer.startChatWith', { agentName: agentKindLabel(target.agent, tr) })
          : target?.kind === 'terminal'
            ? tr('composer.sendToTerminal')
            : tr('composer.sendToChat')
    const hint = target?.kind === 'new' ? tr('composer.firstMessageHint') : undefined
    return Stack(
      { gap: 'xs' },
      Textarea({
        label: tr(free ? 'composer.freeMessageLabel' : 'composer.guidedNoteLabel'),
        labelHidden: true,
        placeholder: tr(free ? 'composer.freePlaceholder' : 'composer.guidedPlaceholder'),
        value: state.note,
        onChange: value => {
          dismissSettledResult()
          changeState('note', value)
        },
        onSubmit: value => submit(action, value),
        rows: 3,
        maxLength: MAX_NOTE_LENGTH,
        disabled: pending
      }),
      agentLoading()
        ? !free
          ? Collapsible({ title: tr('composer.previewTitle') }, Skeleton({ lines: 2 }))
          : null
        : 'refused' in preview
          ? free && !state.note.trim()
            ? null
            : Text({ tone: 'warning', size: 'xs' }, preview.refused)
          : !free && !problem
            ? Collapsible({ title: tr('composer.previewTitle') }, CodeView({ code: preview.text, wrap: true }))
            : null,
      Row(
        { justify: 'between', gap: 'xs', align: 'center', wrap: true },
        Button(
          { size: 'sm', variant: 'ghost', disabled: pending, onPress: clearDraft },
          tr(free ? 'composer.clearFree' : 'composer.cancelAction')
        ),
        Button(
          {
            size: 'sm',
            variant: 'solid',
            tone: disabled ? 'neutral' : 'accent',
            icon: 'next',
            disabled,
            tooltip: problem ?? destination?.label ?? hint,
            onPress: () => submit(action, state.note)
          },
          pending ? tr('composer.sending') : label
        )
      ),
      hint && !disabled && !state.submission ? Text({ size: 'xs', muted: true, truncate: true }, hint) : null,
      !free && !snap.pilotTarget && !disabled ? Text({ size: 'xs', muted: true }, tr('composer.lockWarning')) : null
    )
  }

  function highlightedProcedure(procedures: ProcedureAction[], change: string | null): ProcedureId | undefined {
    const draft = state.intent
    if (draft && draft.kind !== 'stale') {
      return draft.kind === 'procedure' && draft.change === change ? draft.procedure : undefined
    }
    const last = state.submission
    const agent = chosenAgent()
    const active = last?.kind === 'pending' ? last.request.intent : last?.checking ? last.intent : agent?.running
    if (active?.kind === 'procedure' && active.change === change) return active.procedure
    if (active || agent?.blocker) return undefined
    return procedures.find(procedure => procedure.primary)?.id
  }

  function ActionCard({
    snap,
    free = false,
    locale,
    tr
  }: {
    snap: WorkspaceSnapshot
    free?: boolean
    locale: Locale
    tr: Translate
  }) {
    const start = snap.emptyStart
    const task = snap.task
    const loading = agentLoading()
    const procedures = (task?.procedures ?? start?.procedures ?? []).map(procedure =>
      snap.pendingPlan && requestsPlan(procedure.id)
        ? { ...procedure, label: tr('control.repeatPlan'), primary: false }
        : procedure
    )
    const action = free ? ({ kind: 'free' } as const) : state.intent
    const selected =
      action?.kind === 'procedure' && action.change === (task?.change ?? null)
        ? procedures.find(procedure => procedure.id === action.procedure)
        : undefined
    const step: PilotStep = task?.step ?? 'start'
    const problem = destinationBlocker(tr)
    const change = task?.change ?? null
    const ready = procedures.filter(procedure => !procedure.disabledReason)
    // The composer is one press away only where a stage action would otherwise leave at once.
    const annotated =
      !free &&
      !action &&
      ready.some(procedure => usesFirstPress(snap, { kind: 'procedure', change, procedure: procedure.id }))
        ? (ready.find(procedure => procedure.primary) ?? ready[0])
        : undefined
    const held = procedureBlocker(snap, tr)
    return Card(
      { key: 'actions' },
      Stack(
        { gap: 'sm' },
        Row(
          { align: 'center', justify: 'between', gap: 'xs', wrap: true },
          Heading({ level: 3 }, free ? tr('composer.freeChatHeading') : tr(`stageHeading.${step}`)),
          !loading || chosenAgent()?.target.kind === 'new' ? DestinationPicker({ header: false, tr }) : null
        ),
        !loading ? ChatTitle() : null,
        NewChatOptions({ tr }),
        !loading && !action && !chosenAgent()?.blocker && snap.pendingPlan ? PlanMissing(snap.pendingPlan, tr) : null,
        !free && start && !start.hasOpenspecRoot ? Text({ size: 'sm' }, tr('composer.notInitialized')) : null,
        loading
          ? Skeleton({ label: tr(loading), lines: 2 })
          : !free
            ? ProcedureDeck({
                checkpoints: task?.checkpoints ?? [],
                emphasized: highlightedProcedure(procedures, change),
                change,
                procedures,
                blocker: held,
                superpowersBlocked: Boolean(snap.preflight?.superpowers),
                tr
              })
            : null,
        annotated && !loading
          ? Row(
              { justify: 'end' },
              Button(
                {
                  size: 'xs',
                  variant: 'ghost',
                  icon: 'edit',
                  disabled: held !== null,
                  tooltip: held ?? tr('composer.addInstructionsTooltip'),
                  onPress: () => prepare({ kind: 'procedure', change, procedure: annotated.id })
                },
                tr('composer.addInstructions')
              )
            )
          : null,
        task?.step === 'start' && !free ? Text({ muted: true, size: 'xs' }, tr('composer.firstDocument')) : null,
        selected && !loading
          ? Text({ size: 'sm', weight: 'medium' }, tr('composer.selectedAction', { action: selected.label }))
          : null,
        action ? Composer({ snap, action, locale, tr }) : null,
        problem && !isSending() && !loading && !state.failure ? Text({ tone: 'warning', size: 'xs' }, problem) : null,
        DeliveryFeedback({ tr }),
        free
          ? Button(
              {
                size: 'sm',
                variant: 'outline',
                icon: 'layers',
                disabled: isSending(),
                tooltip: tr('composer.enableOpenspecTooltip'),
                onPress: () => toggleWorkflow(true)
              },
              tr('composer.enableOpenspec')
            )
          : start?.hasOpenspecRoot
            ? Stack(
                { gap: 'xs' },
                Row(
                  { gap: 'xs', align: 'center', wrap: true },
                  Text({ muted: true, size: 'xs' }, tr('composer.suggestedChange')),
                  Code({}, start.suggestedSlug)
                ),
                ExistingChanges({ snap, tr })
              )
            : null
      )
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
    const tone: Tone = count === 0 ? 'success' : points.some(point => point.tone === 'warning') ? 'warning' : 'accent'
    return Box(
      { gap: 'xs' },
      Box(
        { direction: 'row', align: 'center', gap: 'sm', minHeight: VERDICT_MARK },
        Box(
          {
            minWidth: VERDICT_MARK,
            minHeight: VERDICT_MARK,
            paddingX: 'xs',
            radius: 'lg',
            background: tone,
            align: 'center',
            justify: 'center',
            shrink: false
          },
          Heading({ level: 2 }, count === 0 ? '✓' : String(count))
        ),
        Box(
          { grow: true, minWidth: 0 },
          Text({ weight: 'semibold' }, count === 0 ? tr('verdict.clear') : tr('verdict.attention', { count }))
        ),
        count > 0
          ? Box(
              { shrink: false },
              Button(
                { size: 'sm', variant: 'solid', tooltip: tr('verdict.openTooltip'), ...reviewNavigation('verdict-review') },
                tr('verdict.open')
              )
            )
          : null
      ),
      Box(
        { direction: 'row', align: 'center', gap: 'xs', wrap: true, minHeight: VERDICT_KINDS },
        count === 0
          ? Text({ muted: true, size: 'xs' }, tr('verdict.none'))
          : byKind(points).map(([kind, entries]) =>
              Badge({ key: kind, tone: entries[0].tone }, `${tr(`verdict.kind.${kind}`)} ${entries.length}`)
            )
      )
    )
  }

  // One figure and what it counts.
  function Tile({ value, label, children }: { value: string; label: string; children?: Content<N> }) {
    return Box(
      { border: true, radius: 'md', padding: 'xs', gap: 'none', minWidth: 0 },
      Heading({ level: 3 }, value),
      Text({ size: 'xs', muted: true, truncate: true }, label),
      children
    )
  }

  const REVIEW_SHOWN = 5

  function toggled(list: string[], key: string): string[] {
    return list.includes(key) ? list.filter(entry => entry !== key) : [...list, key]
  }

  function PointsToReview(props: {
    ref: ChangeRef
    checkpoints: Checkpoint[]
    actions?: { chatBlocker: string | null; procBlocker: string | null }
    tr: Translate
  }) {
    const { tr } = props
    const reconcile: GuidedIntent = { kind: 'procedure', change: props.ref.change, procedure: 'update' }
    return Stack(
      { gap: 'sm' },
      byKind(props.checkpoints).map(([kind, entries], position) => {
        const key = `${props.ref.workspaceId}:${props.ref.change}:${kind}`
        const whole = state.wholeGroups.includes(key)
        const hidden = entries.length - REVIEW_SHOWN
        return Stack(
          { key: kind, gap: 'xs' },
          position > 0 ? Separator({}) : null,
          Row(
            { gap: 'xs', align: 'center' },
            Badge({ tone: entries[0].tone }, String(entries.length)),
            Text({ weight: 'semibold', size: 'sm' }, entries[0].title)
          ),
          (whole ? entries : entries.slice(0, REVIEW_SHOWN)).map(point => {
            const file = point.targetFile
            return Row(
              { key: point.id, gap: 'xs', align: 'start', justify: 'between' },
              Box({ grow: true, minWidth: 0 }, Text({ size: 'sm' }, point.detail)),
              file
                ? Box(
                    { direction: 'row', gap: 'xs', shrink: false },
                    props.actions
                      ? IconButton({
                          icon: 'terminal',
                          size: 'xs',
                          variant: 'ghost',
                          label: tr('review.toChat'),
                          disabled: props.actions.chatBlocker !== null,
                          tooltip: props.actions.chatBlocker ?? tr('review.toChatCheckpointTooltip'),
                          onPress: () => targetChat(props.ref, file, point.targetItem ?? point.title)
                        })
                      : null,
                    IconButton({
                      icon: 'edit',
                      size: 'xs',
                      variant: 'ghost',
                      label: tr('review.openInEditor'),
                      tooltip: tr('review.openInEditorTooltip'),
                      onPress: () => editFile(props.ref, file)
                    })
                  )
                : null
            )
          }),
          hidden > 0
            ? Row(
                {},
                Button(
                  {
                    size: 'xs',
                    variant: 'ghost',
                    onPress: () => changeState('wholeGroups', toggled(state.wholeGroups, key))
                  },
                  whole ? tr('review.showFewer') : tr('review.showMore', { count: hidden })
                )
              )
            : null
        )
      }),
      props.actions && props.checkpoints.some(point => point.fixAction === 'update')
        ? Stack(
            { gap: 'xs' },
            Button(
              {
                size: 'sm',
                variant: 'outline',
                icon: 'refresh',
                disabled: props.actions.procBlocker !== null,
                tooltip: props.actions.procBlocker ?? tr('review.reconcileTooltip'),
                onPress: () => act(reconcile, tr('review.reconcile'))
              },
              tr('review.reconcile')
            ),
            DirectStatus({ action: reconcile, tr })
          )
        : null
    )
  }

  // Sections of Specs and Tasks the person opened or closed themselves.

  // A section is a row that opens on a press. Until the person opens or closes it, it follows how
  // it starts, so the section in work opens as the work moves on.
  function section(ref: ChangeRef, id: string, startsOpen: boolean): { open: boolean; onChange: (open: boolean) => void } {
    const key = `${ref.workspaceId}:${ref.change}:${id}`
    return {
      open: state.chosenSections[key] ?? startsOpen,
      onChange: open => changeState('chosenSections', { ...state.chosenSections, [key]: open })
    }
  }

  type Shown = { open: boolean; onChange: (open: boolean) => void }

  // The height of a section's name, so what stands beside it lines up with the name and not with what opens under it.
  const SECTION_ROW = 36
  const CHIP = 18

  // The row of a section: its name opens it, and its count stands at the right edge.
  function SectionHead(props: { title: string; shown: Shown; disabled?: boolean; children: Content<N> }) {
    return Box(
      { direction: 'row', align: 'start', gap: 'sm' },
      Box({ grow: true, minWidth: 0 }, Collapsible({ title: props.title, disabled: props.disabled, ...props.shown })),
      Box({ shrink: false, minHeight: SECTION_ROW, justify: 'center' }, props.children)
    )
  }

  // One line that names a place in a document. A press anywhere on it shows that place in Orca's editor.
  function PlaceRow(props: { ref: ChangeRef; file: string; line: number; children: Content<N> }) {
    return ListItem(
      { onPress: () => editFile(props.ref, props.file, props.line) },
      Box({ direction: 'row', align: 'center', gap: 'sm' }, props.children)
    )
  }

  // The words of a row, cut to one line.
  function RowText(props: { text: string; muted?: boolean; strong?: boolean }) {
    return Box(
      { grow: true, minWidth: 0 },
      Text({ truncate: true, muted: props.muted, weight: props.strong ? 'medium' : 'regular' }, props.text)
    )
  }

  // A row that stands out from its neighbours: the task the work comes to next, or a requirement the change adds.
  type Standout = 'next' | 'added'
  type RowEntry = { key: string; row: Content<N>; standout?: Standout }

  // The rows of a section. A row that stands out lies on a surface of its own, and a List holds
  // nothing but rows, so such rows and the plain rows around them are lists of their own.
  function Rows({ label, entries }: { label: string; entries: RowEntry[] }) {
    const groups: { standout?: Standout; entries: RowEntry[] }[] = []
    for (const entry of entries) {
      const last = groups[groups.length - 1]
      if (last && last.standout === entry.standout) last.entries.push(entry)
      else groups.push({ standout: entry.standout, entries: [entry] })
    }
    return Box(
      {},
      groups.map(group => {
        const key = group.entries[0].key
        const list = List(
          { key, label },
          group.entries.map(entry => entry.row)
        )
        return group.standout === 'next'
          ? Box({ key, background: 'card', border: true, radius: 'md' }, list)
          : group.standout === 'added'
            ? Box({ key, background: 'success', radius: 'md' }, list)
            : list
      })
    )
  }

  // A delta kind as its mark on its tint, with a count where one is given.
  function DeltaChip({ delta, count }: { delta: DeltaKind; count?: number }) {
    return Box(
      {
        minWidth: CHIP,
        minHeight: CHIP,
        paddingX: 'xs',
        radius: 'sm',
        background: DELTA_FILL[delta],
        align: 'center',
        justify: 'center',
        shrink: false
      },
      Text({ size: 'xs', weight: 'medium', tone: DELTA_TONE[delta] }, `${DELTA_MARK[delta]}${count ?? ''}`)
    )
  }

  function RequirementRow({ ref, req }: { ref: ChangeRef; req: SpecRequirement }) {
    return PlaceRow({
      ref,
      file: req.file,
      line: req.line,
      children: [DeltaChip({ delta: req.delta }), RowText({ text: req.name })]
    })
  }

  // How much the plan holds: the requirements with what happens to them, then the scenarios and the decisions.
  function SpecSummary({ parsed, tr }: { parsed: ActiveTaskView['parsed']; tr: Translate }) {
    const requirements = parsed.requirements
    const scenarios = scenarioCount(parsed)
    const decisions = parsed.decisions.length
    const deltas = DELTAS.flatMap(delta => {
      const count = requirements.filter(req => req.delta === delta).length
      return count > 0 ? [{ delta, count }] : []
    })
    return Box(
      { background: 'muted', radius: 'lg', paddingX: 'sm', paddingY: 'sm', gap: 'none' },
      Box(
        { direction: 'row', align: 'center', gap: 'sm' },
        Heading({ level: 1 }, String(requirements.length)),
        Box(
          { grow: true, minWidth: 0 },
          Text({ muted: true, truncate: true }, tr('specsTab.requirements', { count: requirements.length }))
        ),
        deltas.length > 0
          ? Box(
              { direction: 'row', gap: 'xs', shrink: false },
              deltas.map(({ delta, count }) => ui.keyed(delta, DeltaChip({ delta, count })))
            )
          : null
      ),
      Text(
        { size: 'xs', muted: true, truncate: true },
        `${scenarios} ${tr('specsTab.scenarios', { count: scenarios })} · ${decisions} ${tr('specsTab.decisions', { count: decisions })}`
      )
    )
  }

  function SpecsTab(props: { ref: ChangeRef; task: ActiveTaskView; tr: Translate }) {
    const { parsed } = props.task
    const { tr } = props
    const capabilities = [...new Set([...parsed.declaredCapabilities, ...parsed.requirements.map(req => req.capability)])]

    if (parsed.decisions.length === 0 && capabilities.length === 0) {
      return props.task.archived
        ? EmptyState({
            icon: 'check',
            title: tr('specsTab.archivedTitle'),
            description: tr('specsTab.archivedDescription')
          })
        : EmptyState({ icon: 'book', title: tr('specsTab.emptyTitle'), description: tr('specsTab.emptyDescription') })
    }

    const decisions = section(props.ref, 'decisions', false)
    return Stack(
      { gap: 'sm' },
      ui.keyed('verdict', Verdict({ points: props.task.checkpoints.filter(point => SPEC_KINDS.includes(point.kind)), tr })),
      Separator({}),
      ui.keyed('spec-summary', SpecSummary({ parsed, tr })),
      Separator({}),
      Stack(
        { gap: 'none' },
        capabilities.map(capability => {
          const requirements = parsed.requirements.filter(req => req.capability === capability)
          // The only capability of a change starts open.
          const shown = section(props.ref, `capability:${capability}`, capabilities.length === 1)
          return Box(
            { key: capability },
            SectionHead({
              title: capability,
              shown,
              disabled: requirements.length === 0,
              children: Text({ size: 'xs', muted: true }, String(requirements.length))
            }),
            shown.open && requirements.length > 0
              ? // What the change adds stands out from what it only touches.
                Rows({
                  label: capability,
                  entries: requirements.map(req => {
                    const key = `${req.file}:${req.name}`
                    return {
                      key,
                      row: ui.keyed(key, RequirementRow({ ref: props.ref, req })),
                      standout: req.delta === 'ADDED' ? 'added' : undefined
                    }
                  })
                })
              : null
          )
        }),
        parsed.decisions.length > 0
          ? Box(
              { key: 'decisions' },
              SectionHead({
                title: tr('specsTab.decisionsTitle'),
                shown: decisions,
                children: Text({ size: 'xs', muted: true }, String(parsed.decisions.length))
              }),
              decisions.open
                ? List(
                    { label: tr('specsTab.decisionsTitle') },
                    parsed.decisions.map((decision, index) =>
                      ui.keyed(
                        index,
                        PlaceRow({
                          ref: props.ref,
                          file: 'design.md',
                          line: decision.line,
                          children: RowText({ text: plain(decision.text) })
                        })
                      )
                    )
                  )
                : null
            )
          : null
      )
    )
  }

  // One line for a worker: its mark, its name and, at the right edge, its state in words.
  // A finished or inactive worker recedes; one on the card stands in stronger type.
  function WorkerRow({ worker, lifted, tr }: { worker: ChildWorkerStatus; lifted: boolean; tr: Translate }) {
    const { state } = worker
    const word = tr(`workerState.${state}`)
    const mark = state === 'working' ? null : WORKER_MARK[state]
    return ListItem(
      {},
      Box(
        { direction: 'row', align: 'center', gap: 'sm' },
        Box(
          { width: 16, height: 20, shrink: false, align: 'center', justify: 'center' },
          mark
            ? Text(
                {
                  key: 'worker-state',
                  size: state === 'done' ? 'md' : 'xs',
                  weight: 'semibold',
                  tone: mark.tone,
                  muted: !mark.tone
                },
                mark.mark
              )
            : Spinner({ key: 'worker-state', label: word, labelHidden: true })
        ),
        RowText({ text: worker.name, muted: !lifted && (state === 'done' || state === 'inactive'), strong: lifted }),
        Box(
          { shrink: false },
          Text(
            {
              size: 'xs',
              tone: state === 'permission' ? 'warning' : state === 'done' ? 'success' : undefined,
              muted: state === 'active' || state === 'inactive',
              weight: state === 'working' || state === 'permission' ? 'semibold' : state === 'done' ? 'medium' : 'regular'
            },
            state === 'done' ? `✓ ${word}` : word
          )
        )
      )
    )
  }

  // Like the section in work on Tasks: whoever waits for the person stands on a yellow card, and
  // while nobody waits, whoever works stands on a green one. Every other worker is a line below.
  function WorkersTab({ workers, tr }: { workers: ChildWorkerStatus[]; tr: Translate }) {
    const label = tr('taskCard.workersTab', { count: workers.length })
    const waiting = workers.filter(worker => worker.state === 'permission')
    const working = workers.filter(worker => worker.state === 'working')
    const card =
      waiting.length > 0
        ? { tone: 'warning' as const, title: 'workersTab.waiting' as const, shown: waiting }
        : working.length > 0
          ? { tone: 'success' as const, title: 'workersTab.working' as const, shown: working }
          : null
    const rest = card ? workers.filter(worker => !card.shown.includes(worker)) : workers
    return Stack(
      { gap: 'sm' },
      card
        ? Box(
            {
              key: 'workers-card',
              background: card.tone,
              border: card.tone,
              radius: 'lg',
              paddingX: 'sm',
              paddingY: 'sm',
              gap: 'xs'
            },
            Box(
              { direction: 'row', justify: 'between', align: 'center', gap: 'sm' },
              Heading({ level: 3 }, tr(card.title, { count: card.shown.length })),
              Text(
                { size: 'xs', weight: 'semibold' },
                tr('workersTab.ofTotal', { count: card.shown.length, total: workers.length })
              )
            ),
            card.shown.map(worker =>
              Box(
                { key: worker.id, background: 'card', border: true, radius: 'md' },
                List({ label }, ui.keyed(worker.id, WorkerRow({ worker, lifted: true, tr })))
              )
            )
          )
        : null,
      rest.length > 0
        ? List(
            { label },
            rest.map(worker => ui.keyed(worker.id, WorkerRow({ worker, lifted: false, tr })))
          )
        : null
    )
  }

  // A request is one line like a task: a mark of its state, its title and, at the right edge, the number of an
  // open request or the state of any other in words. A press opens it in the browser.
  function RequestRow({ pr, lifted, tr }: { pr: PullRequest; lifted: boolean; tr: Translate }) {
    const state = requestState(pr)
    const { mark, tone, muted } = REQUEST_MARK[state]
    const right =
      state === 'open'
        ? requestRef(pr)
        : state === 'merged'
          ? `✓ ${tr('pullRequests.merged')}`
          : tr(state === 'draft' ? 'pullRequests.draft' : 'pullRequests.closed')
    return ListItem(
      { onPress: () => openRequest(pr, tr) },
      Box(
        { direction: 'row', align: 'center', gap: 'sm' },
        Box(
          { width: 16, height: 20, shrink: false, align: 'center', justify: 'center' },
          Text({ key: 'request-state', size: state === 'merged' ? 'md' : 'xs', weight: 'semibold', tone, muted }, mark)
        ),
        RowText({ text: pr.title, muted: !lifted && state !== 'open', strong: lifted }),
        Box(
          { shrink: false },
          Text(
            {
              key: 'request-end',
              size: 'xs',
              tone,
              muted: state !== 'merged',
              weight: state === 'merged' ? 'medium' : 'regular'
            },
            right
          )
        )
      )
    )
  }

  // Like the card that leads Workers: the requests still open, drafts included, stand on a card, each on a
  // surface of its own. The merged and closed ones are lines below.
  function RequestsTab({ requests, label, tr }: { requests: PullRequest[]; label: string; tr: Translate }) {
    const sorted = [...requests].sort(
      (a, b) => REQUEST_ORDER.indexOf(requestState(a)) - REQUEST_ORDER.indexOf(requestState(b))
    )
    const open = sorted.filter(pr => pr.state === 'open')
    const rest = sorted.filter(pr => pr.state !== 'open')
    return Stack(
      { gap: 'sm' },
      open.length > 0
        ? Box(
            {
              key: 'requests-card',
              background: 'muted',
              border: true,
              radius: 'lg',
              paddingX: 'sm',
              paddingY: 'sm',
              gap: 'xs'
            },
            Box(
              { direction: 'row', justify: 'between', align: 'center', gap: 'sm' },
              Heading({ level: 3 }, tr('requestsTab.open', { count: open.length })),
              Text(
                { size: 'xs', weight: 'semibold' },
                tr('requestsTab.ofTotal', { count: open.length, total: requests.length })
              )
            ),
            open.map(pr =>
              Box(
                { key: pr.url, background: 'card', border: true, radius: 'md' },
                List({ label }, ui.keyed(pr.url, RequestRow({ pr, lifted: true, tr })))
              )
            )
          )
        : null,
      rest.length > 0
        ? List(
            { label },
            rest.map(pr => ui.keyed(pr.url, RequestRow({ pr, lifted: false, tr })))
          )
        : null
    )
  }

  function TaskRow({ ref, item, next = false }: { ref: ChangeRef; item: TaskPackageItem; next?: boolean }) {
    return PlaceRow({
      ref,
      file: 'tasks.md',
      line: item.line,
      children: [
        Box(
          { width: 16, height: 20, shrink: false, align: 'center', justify: 'center' },
          Text(
            {
              key: 'task-state',
              size: 'md',
              weight: 'semibold',
              tone: item.done ? 'success' : 'neutral',
              muted: !item.done
            },
            item.done ? '✓' : '☐'
          )
        ),
        RowText({ text: plain(item.text), muted: item.done, strong: next })
      ]
    })
  }

  // Agent work time from the run log: what the open tasks may still take, and what the change has taken.
  function TimeTiles({ time, locale, tr }: { time: WorkTime; locale: Locale; tr: Translate }) {
    if (time.remainingTasks === 0 && time.spentMs === 0) {
      return null
    }
    const estimate = time.estimate ? formatEstimate(time.estimate, locale) : null
    const hint = estimate ? estimate.range : tr('time.noEstimate')
    return Grid(
      { columns: 2, gap: 'xs' },
      time.remainingTasks > 0
        ? Tile({
            value: estimate?.value ?? tr('time.none'),
            label: tr('time.remaining'),
            children: hint ? Text({ size: 'xs', muted: true }, hint) : null
          })
        : null,
      Tile({ value: time.spentMs > 0 ? formatDuration(time.spentMs, locale) : tr('time.none'), label: tr('time.spent') })
    )
  }

  function TasksTab(props: { ref: ChangeRef; task: ActiveTaskView; locale: Locale; tr: Translate }) {
    const { tr } = props
    const packages = props.task.parsed.packages.filter(pkg => pkg.tasks.length > 0)
    const points = props.task.checkpoints.filter(point => !SPEC_KINDS.includes(point.kind))
    const summarized = packages.length > 0 || points.length > 0
    // The section the work stands in starts open: the first one with an open task.
    const current = packages.findIndex(pkg => pkg.tasks.some(item => !item.done))
    // Nothing is in work on an archived change, and before implementation the section only comes first.
    const started = props.task.step === 'apply' || props.task.step === 'verify-finish'
    // In the section in work the task the work comes to next stands on a card of its own.
    const rowsOf = (pkg: TaskPackage, position: number, next = -1) =>
      Rows({
        label: plain(pkg.title) || tr('taskCard.tasksTab'),
        entries: pkg.tasks.map((item, index) => {
          const key = `${props.ref.workspaceId}:${props.ref.change}:${position}:${index}`
          return {
            key,
            row: ui.keyed(key, TaskRow({ ref: props.ref, item, next: index === next })),
            standout: index === next ? 'next' : undefined
          }
        })
      })
    return Stack(
      { gap: 'sm' },
      summarized ? ui.keyed('verdict', Verdict({ points, tr })) : null,
      props.task.time ? ui.keyed('work-time', TimeTiles({ time: props.task.time, locale: props.locale, tr })) : null,
      summarized ? Separator({}) : null,
      ReviewLink({ action: 'apply', points: props.task.checkpoints, tr }),
      packages.length === 0
        ? props.task.archived
          ? EmptyState({
              icon: 'check',
              title: tr('tasksTab.archivedTitle'),
              description: tr('tasksTab.archivedDescription')
            })
          : EmptyState({ icon: 'info', title: tr('tasksTab.emptyTitle'), description: tr('tasksTab.emptyDescription') })
        : Stack(
            { gap: 'sm' },
            packages.map((pkg, position) => {
              // Tasks written above the first heading have no section to sit in.
              if (pkg.title === '') {
                return Box({ key: position }, rowsOf(pkg, position))
              }
              const shown = section(props.ref, `tasks:${position}`, position === current || packages.length === 1)
              const total = pkg.tasks.length
              const done = pkg.tasks.filter(item => item.done).length
              const title = plain(pkg.title)
              if (position === current && !props.task.archived) {
                // The section in work is a card of its own: how far it has come, then its tasks.
                return Box(
                  { key: position, background: 'success', border: 'success', radius: 'lg', paddingX: 'sm', paddingY: 'sm' },
                  Box(
                    { direction: 'row', justify: 'between', align: 'center', gap: 'sm' },
                    Heading({ level: 3 }, tr(started ? 'tasksTab.now' : 'tasksTab.first')),
                    Text({ size: 'xs', weight: 'semibold' }, tr('tasksTab.sectionProgress', { done, total }))
                  ),
                  Collapsible(
                    { title, ...shown },
                    shown.open
                      ? Stack(
                          { gap: 'sm' },
                          Progress({
                            label: tr('tasksTab.sectionProgressLabel', { section: title }),
                            labelHidden: true,
                            value: Math.round((done / total) * 100)
                          }),
                          rowsOf(
                            pkg,
                            position,
                            pkg.tasks.findIndex(item => !item.done)
                          )
                        )
                      : null
                  )
                )
              }
              return Box(
                { key: position, paddingX: 'sm' },
                SectionHead({
                  title,
                  shown,
                  children:
                    done === total
                      ? Text({ size: 'xs', tone: 'success', weight: 'medium' }, `✓ ${done}/${total}`)
                      : Text({ size: 'xs', muted: true }, `${done}/${total}`)
                }),
                shown.open ? rowsOf(pkg, position) : null
              )
            })
          )
    )
  }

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
      return listed
        ? tr('artifact.hideFiles', { label })
        : tr('artifact.showFiles', { label, count: artifact.files.length })
    }
    if (artifact.status === 'done') {
      return tr('artifact.unavailable', { label })
    }
    const file = artifact.output === SPECS_OUTPUT ? SPECS_OUTPUT_SHOWN : artifact.output
    if (artifact.status === 'ready') {
      return tr('artifact.next', { label, file })
    }
    const awaited = all
      .filter(other => artifact.requires.includes(other.id) && other.status !== 'done' && other.status !== 'skipped')
      .map(other => artifactLabel(other.id, tr))
    return awaited.length > 0
      ? tr('artifact.after', { label, file, deps: awaited.join(', ') })
      : tr('artifact.later', { label, file })
  }

  // One icon per planning document: it opens the file, or says which file comes and when.
  // A finished document stands on a green tint, so the plan reads without hovering.
  function ArtifactButtons({ ref, artifacts, tr }: { ref: ChangeRef; artifacts: ArtifactView[]; tr: Translate }) {
    const listedKey = state.listedArtifact
    return Box(
      { direction: 'row', gap: 'xs', align: 'center', shrink: false },
      artifacts
        .filter(artifact => artifact.status !== 'skipped')
        .map(artifact => {
          const key = artifactKey(ref, artifact.id)
          const [first, ...more] = artifact.files
          const listed = listedKey === key && more.length > 0
          return Box(
            { key: artifact.id, radius: 'md', background: artifact.status === 'done' ? 'success' : 'none' },
            IconButton({
              icon: ARTIFACT_ICON.get(artifact.id) ?? 'file',
              size: 'sm',
              variant: listed ? 'outline' : 'ghost',
              label: artifactLabel(artifact.id, tr),
              tooltip: artifactHint(artifact, artifacts, listed, tr),
              disabled: first === undefined,
              onPress: () => {
                if (more.length > 0) {
                  changeState('listedArtifact', listed ? null : key)
                } else if (first !== undefined) {
                  void editFile(ref, first)
                }
              }
            })
          )
        })
    )
  }

  function ArtifactFiles({ ref, artifacts, tr }: { ref: ChangeRef; artifacts: ArtifactView[]; tr: Translate }) {
    const listedKey = state.listedArtifact
    const listed = artifacts.find(artifact => artifact.files.length > 1 && artifactKey(ref, artifact.id) === listedKey)
    if (!listed) {
      return null
    }
    return List(
      { label: tr('artifact.filesLabel', { label: artifactLabel(listed.id, tr) }) },
      listed.files.map(file =>
        ListItem({ key: file, icon: 'file', onPress: () => editFile(ref, file) }, Text({ size: 'sm' }, file))
      )
    )
  }

  function InspectorTab({ value, label, children }: { value: TabId; label: string; children: Content<N> }) {
    return Tab({ value, label }, Box({ paddingX: 'sm', gap: 'sm' }, Separator({}), children))
  }

  function requestsTitle(task: ActiveTaskView, tr: Translate): string {
    const requests = task.pullRequests ?? []
    return tr(requests.some(isMergeRequest) ? 'taskCard.mergeRequestsTab' : 'taskCard.pullRequestsTab', {
      count: requests.length
    })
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
    const readyForVerification =
      task.step === 'verify-finish' && !task.archived && !snap.workspaceSealed && allTasksComplete(task.tasks)
    const showing = state.manualTab?.tab ?? defaultTabForStep(task.step)
    const hasWorkers = tabAvailable('workers', task)
    const requests = task.pullRequests ?? []
    const hasRequests = tabAvailable('requests', task)
    const requestsLabel = requestsTitle(task, tr)
    const hasReview = tabAvailable('review', task)

    return Stack(
      { gap: 'md' },
      snap.sealedNotice
        ? Callout(
            { tone: 'warning', icon: 'warning', title: tr('taskCard.sealedSecondChangeTitle') },
            Text({ size: 'xs' }, snap.sealedNotice)
          )
        : null,
      snap.workspaceSealed
        ? Callout(
            { tone: 'success', icon: 'check', title: tr('taskCard.sealedCompletedTitle', { change: task.change }) },
            Text({ size: 'xs' }, tr('taskCard.sealedCompletedBody'))
          )
        : null,
      Box(
        { key: 'change-inspector', border: true, background: 'card', radius: 'lg', paddingY: 'md', gap: 'sm' },
        Box(
          { paddingX: 'md', gap: 'xs' },
          Box(
            { direction: 'row', justify: 'between', align: 'center', gap: 'xs' },
            Box({ grow: true, minWidth: 0 }, Text({ weight: 'semibold' }, task.change)),
            ArtifactButtons({ ref, artifacts: task.artifacts, tr })
          ),
          ArtifactFiles({ ref, artifacts: task.artifacts, tr }),
          task.archived ? Row({ gap: 'xs', wrap: true }, Badge({ tone: 'success' }, tr('taskCard.archivedBadge'))) : null,
          task.tasks.total > 0
            ? Box(
                { direction: 'row', align: 'center', gap: 'sm' },
                Box(
                  { grow: true, minWidth: 0, align: 'stretch' },
                  Progress({
                    label: tr('taskCard.tasksProgressLabel', { change: task.change }),
                    labelHidden: true,
                    value: progress
                  })
                ),
                Box(
                  { shrink: false },
                  Text(
                    { muted: true, size: 'xs' },
                    tr('taskCard.tasksProgress', {
                      done: task.tasks.done,
                      total: task.tasks.total,
                      count: task.tasks.total
                    })
                  )
                )
              )
            : null,
          readyForVerification ? Text({ muted: true, size: 'xs' }, tr('taskCard.readyForVerification')) : null,
          task.resume ? Text({ size: 'sm' }, tr('taskCard.resumePrefix', { resume: task.resume })) : null,
          RequestsStatus({ task, pending: snap.pullRequestsPending, tr })
        ),
        Box(
          { paddingX: 'xs', scroll: 'x' },
          Tabs(
            { label: tr('taskCard.inspectorLabel'), value: showing, onChange: switchTab },
            InspectorTab({ value: 'specs', label: tr('taskCard.specsTab'), children: SpecsTab({ ref, task, tr }) }),
            InspectorTab({ value: 'tasks', label: tr('taskCard.tasksTab'), children: TasksTab({ ref, task, locale, tr }) }),
            hasWorkers
              ? InspectorTab({
                  value: 'workers',
                  label: tr('taskCard.workersTab', { count: task.childWorkers.length }),
                  children: WorkersTab({ workers: task.childWorkers, tr })
                })
              : null,
            hasRequests
              ? InspectorTab({
                  value: 'requests',
                  label: requestsLabel,
                  children: RequestsTab({ requests, label: requestsLabel, tr })
                })
              : null,
            hasReview
              ? InspectorTab({
                  value: 'review',
                  label: tr('taskCard.reviewTab', { count: task.checkpoints.length }),
                  children: PointsToReview({
                    ref,
                    checkpoints: task.checkpoints,
                    tr,
                    actions: { chatBlocker, procBlocker: reconcileBlocker }
                  })
                })
              : null
          )
        )
      )
    )
  }

  function ExistingChanges({ snap, tr }: { snap: WorkspaceSnapshot; tr: Translate }) {
    return Stack(
      { gap: 'xs' },
      snap.availableChanges.length === 1
        ? Row(
            { gap: 'xs', align: 'center', wrap: true },
            Text({ muted: true, size: 'xs' }, tr('composer.unclaimedChange')),
            Code({}, snap.availableChanges[0]),
            Button(
              {
                size: 'xs',
                variant: 'outline',
                icon: 'check',
                disabled: bindingBusy(),
                tooltip: tr('binding.bindTooltip'),
                onPress: () => bindChange(snap.availableChanges[0])
              },
              tr('binding.bind')
            )
          )
        : snap.availableChanges.length > 1
          ? Select({
              label: tr('composer.bindExistingLabel'),
              placeholder: tr('composer.bindExistingPlaceholder'),
              value: '',
              options: snap.availableChanges.map(name => ({ value: name, label: name })),
              disabled: bindingBusy(),
              onChange: bindChange
            })
          : null
    )
  }

  function conditionKey(snap: WorkspaceSnapshot, action: GuidedIntent, target: MessageTarget): string {
    return JSON.stringify([
      snap.workspaceId,
      snap.branch,
      action.change ?? snap.emptyStart?.suggestedSlug,
      action.procedure,
      target.agent,
      destinationKey(target),
      target.kind === 'new' && target.model,
      target.kind === 'new' && target.effort
    ])
  }

  function uncertainDelivery(): boolean {
    const last = state.submission
    return last?.kind === 'finished' && last.result.kind === 'uncertain'
  }

  function controlBlocker(snap: WorkspaceSnapshot, tr: Translate): string | null {
    if (state.rebinding) return tr('blockers.checkingWorkspace')
    return procedureBlocker(snap, tr) ?? destinationBlocker(tr)
  }

  function prepareAssignment(snap: WorkspaceSnapshot, procedure: ProcedureAction, tr: Translate): void {
    const target = currentTarget()
    const choice = chosenAgent()
    if (
      !target ||
      !choice ||
      !isOpenspecEnabled(snap) ||
      state.snapshot !== snap ||
      state.intent ||
      controlBlocker(snap, tr) ||
      uncertainDelivery() ||
      procedure.disabledReason
    )
      return
    const action: GuidedIntent = { kind: 'procedure', procedure: procedure.id, change: snap.task?.change ?? null }
    const key = conditionKey(snap, action, target)
    const saved = state.conditions.find(draft => draft.key === key)
    const model = target.kind === 'new' ? [target.model, target.effort].filter(Boolean) : []
    prepare(action)
    changeState('note', saved?.text ?? '')
    changeState(
      'conditions',
      state.conditions.filter(draft => draft.key !== key)
    )
    changeState('controlPath', [])
    changeState('assignment', {
      key,
      label: controlLabel(procedure, snap, tr),
      recipient: [choice.label, ...model].join(' · '),
      editing: !!saved
    })
  }

  function cancelAssignment(): void {
    const order = state.assignment
    if (!order || isSending()) return
    const text = state.note
    if (text.trim()) changeState('conditions', [...state.conditions, { key: order.key, text }])
    changeState('assignment', null)
    changeState('intent', null)
    changeState('note', '')
    dismissSettledResult()
  }

  function AssignmentCard({
    snap,
    order,
    tr,
    locale
  }: {
    snap: WorkspaceSnapshot
    order: Assignment
    tr: Translate
    locale: Locale
  }) {
    const action = state.intent
    const target = currentTarget()
    const matches = action?.kind === 'procedure' && target && order.key === conditionKey(snap, action, target)
    const built =
      action?.kind === 'stale'
        ? { refused: action.reason }
        : !matches
          ? { refused: tr('control.targetChanged') }
          : instructionFor(snap, action, locale)
    const preview = 'refused' in built ? built : composeMessage(built.text, state.note, target?.kind === 'terminal', locale)
    const procedure =
      action?.kind === 'procedure'
        ? (snap.task ?? snap.emptyStart)?.procedures.find(item => item.id === action.procedure)
        : null
    const pending = isSending()
    const problem = 'refused' in preview ? preview.refused : controlBlocker(snap, tr)
    const uncertain = uncertainDelivery()
    const change = snap.task?.change ?? (procedure?.id === 'init' ? null : snap.emptyStart?.suggestedSlug)
    return Card(
      { key: 'assignment' },
      Stack(
        { gap: 'md', align: 'stretch' },
        Text({ size: 'xs', muted: true }, tr('control.reviewTitle')),
        Heading({ level: 2 }, order.label),
        procedure?.tooltip ? Text({ size: 'sm' }, procedure.tooltip) : null,
        Stack(
          { gap: 'xs' },
          Text({ size: 'sm', weight: 'medium' }, tr('control.assigned', { name: order.recipient })),
          change ? Text({ size: 'sm', muted: true }, tr('control.change', { change })) : null,
          target?.kind === 'new' ? Text({ size: 'xs', muted: true }, tr('composer.firstMessageHint')) : null,
          !snap.pilotTarget ? Text({ size: 'xs', muted: true }, tr('composer.lockWarning')) : null
        ),
        Separator({}),
        order.editing
          ? Textarea({
              label: tr('control.note'),
              value: state.note,
              rows: 3,
              disabled: pending || uncertain,
              maxLength: MAX_NOTE_LENGTH,
              onChange: text => {
                dismissSettledResult()
                changeState('note', text)
              }
            })
          : Button(
              {
                size: 'sm',
                icon: 'add',
                variant: 'ghost',
                disabled: pending || uncertain,
                onPress: () => changeState('assignment', { ...order, editing: true })
              },
              tr('control.addNote')
            ),
        'text' in preview
          ? Collapsible({ title: tr('control.preview') }, CodeView({ code: preview.text, wrap: true }))
          : null,
        DeliveryFeedback({ tr }),
        pending
          ? Spinner({ label: tr('composer.sending') })
          : uncertain
            ? null
            : problem
              ? Text({ tone: 'warning', size: 'sm' }, problem)
              : action?.kind === 'procedure'
                ? Button(
                    {
                      tone: procedure?.id === 'finish' ? 'warning' : 'accent',
                      variant: 'solid',
                      onPress: () => submit(action, state.note)
                    },
                    order.label
                  )
                : null,
        Button(
          { variant: 'outline', disabled: pending, onPress: cancelAssignment },
          tr(uncertain ? 'control.back' : 'control.cancel')
        )
      )
    )
  }

  function ControlAgent({ tr }: { tr: Translate }) {
    const choice = chosenAgent()
    const followed = state.activeTab
    if ((followed || !state.agents.length) && !choice && (!state.submission || uncertainDelivery())) return null
    const { status, detail, needsInput } = agentActivity(choice?.state, choice?.attention, tr)
    return Stack(
      { key: 'recipient', gap: 'xs' },
      !followed ? Text({ muted: true, weight: 'medium', size: 'sm' }, tr('control.agent')) : null,
      Box(
        {
          border: needsInput ? 'warning' : true,
          background: 'card',
          radius: 'lg',
          padding: 'md',
          gap: followed ? 'xs' : 'sm'
        },
        choice
          ? Row(
              { key: 'agent-summary', justify: 'between', align: 'center', gap: 'xs', wrap: true },
              Text({ weight: 'semibold', size: 'md' }, agentKindLabel(choice.target.agent, tr)),
              status
            )
          : null,
        !followed ? DestinationPicker({ header: true, tr }) : null,
        !followed && (choice?.target.kind === 'new' || !choice) ? DestinationPicker({ header: false, tr }) : null,
        ChatTitle(),
        choice?.target.kind === 'terminal' && (followed || state.agents.length === 1)
          ? Text({ size: 'sm', muted: true, truncate: true }, choice.caption)
          : null,
        NewChatOptions({ tr }),
        detail,
        uncertainDelivery() ? null : DeliveryFeedback({ tr })
      )
    )
  }

  // An uncertain delivery belongs to the previous attempt, even during a chat switch.
  function CheckDelivery(tr: Translate) {
    return Callout(
      { tone: 'warning' },
      DeliveryFeedback({ tr }),
      Button(
        {
          size: 'sm',
          variant: 'outline',
          icon: 'check',
          onPress: () => {
            changeState('submission', null)
            refresh()
          }
        },
        tr('control.checked')
      )
    )
  }

  function MaterialPage({
    material,
    ref,
    task,
    tr,
    locale,
    label
  }: {
    material: Material
    ref: ChangeRef
    task: ActiveTaskView
    tr: Translate
    locale: Locale
    label: string
  }) {
    switch (material) {
      case 'documents':
        return List(
          { key: 'documents-list', label },
          task.artifacts
            .filter(artifact => artifact.status !== 'skipped')
            .map(artifact =>
              artifact.files.length
                ? artifact.files.map(file =>
                    ListItem({
                      key: file,
                      icon: ARTIFACT_ICON.get(artifact.id) ?? 'file',
                      title: artifactLabel(artifact.id, tr),
                      description: file,
                      onPress: () => editFile(ref, file)
                    })
                  )
                : ListItem({
                    key: artifact.id,
                    icon: 'file',
                    title: artifactLabel(artifact.id, tr),
                    description: artifactHint(artifact, task.artifacts, false, tr)
                  })
            )
        )
      case 'specs':
        return SpecsTab({ ref, task, tr })
      case 'tasks':
        return TasksTab({ ref, task, tr, locale })
      case 'review':
        return Stack(
          { gap: 'sm' },
          Text(
            { size: 'sm', tone: task.strictValidation === 'passed' ? 'success' : 'warning' },
            tr(`control.validation.${task.strictValidation}`)
          ),
          PointsToReview({ ref, checkpoints: task.checkpoints, tr })
        )
      case 'workers':
        return WorkersTab({ workers: task.childWorkers, tr })
      case 'requests':
        return RequestsTab({ requests: task.pullRequests ?? [], label, tr })
    }
  }

  function WorkspaceHeading(snap: WorkspaceSnapshot | null, tr: Translate, detailed = false) {
    const name = snap?.workspaceName ?? 'OpenSpec'
    const branch = snap?.branch
    return List(
      { key: 'workspace-heading', label: tr('header.workspace') },
      ListItem(
        { icon: branch === name ? 'branch' : undefined },
        Text({ key: 'workspace-title', weight: 'semibold', size: 'md', truncate: !detailed }, name)
      ),
      branch && branch !== name
        ? ListItem(
            { key: 'workspace-branch', icon: 'branch' },
            Text({ muted: true, size: 'xs', truncate: !detailed }, branch)
          )
        : null
    )
  }

  function PlanMissing(change: string, tr: Translate) {
    return Box(
      { key: 'plan-missing', border: true, background: 'card', radius: 'lg', padding: 'md', gap: 'sm' },
      Text({ weight: 'semibold', size: 'md' }, tr('control.planMissing')),
      Text({ muted: true, size: 'sm' }, tr('control.planFolder', { change })),
      Row({}, Button({ icon: 'refresh', size: 'sm', variant: 'outline', onPress: refresh }, tr('control.checkPlanFiles')))
    )
  }

  function AttachChat(snap: WorkspaceSnapshot, tr: Translate) {
    const choice = chosenAgent()
    const target = choice?.target
    if (!choice || target?.kind !== 'chat' || !targetInFocus(target, state.activeTab)) return null
    const previous = snap.pilotTarget ?? null
    const disabled = bindingBusy() || !!state.agentLoad
    if (!state.attachAsked) {
      return Button(
        {
          icon: 'agent',
          size: 'sm',
          variant: 'outline',
          disabled,
          onPress: () => changeState('attachAsked', { previous, target })
        },
        tr(previous ? 'binding.move' : 'binding.attach')
      )
    }
    return Stack(
      { key: 'confirm-attach', gap: 'sm' },
      Heading({ level: 3 }, tr('binding.confirmMove')),
      Text({ weight: 'medium', size: 'sm' }, choice.label),
      Text({ muted: true, size: 'sm' }, tr('binding.keepPlan')),
      Row(
        { gap: 'xs', wrap: true },
        Button({ size: 'sm', variant: 'solid', disabled, onPress: attachChat }, tr('binding.confirmAttach')),
        Button(
          { size: 'sm', variant: 'ghost', disabled, onPress: () => changeState('attachAsked', null) },
          tr('control.cancel')
        )
      )
    )
  }

  function OtherAgent(snap: WorkspaceSnapshot, owner: PilotTarget, tr: Translate) {
    const pinned = state.agents.find(option => sameTarget(option.target, owner))
    const agent = agentKindLabel(owner.agent, tr)
    const current = chosenAgent()
    const available = current?.target.kind === 'chat' && targetInFocus(current.target, state.activeTab)
    return Stack(
      { key: 'control', gap: 'md' },
      Box(
        { key: 'workspace', direction: 'row', gap: 'xs', align: 'center' },
        WorkspaceHeading(snap, tr),
        IconButton({ icon: 'refresh', variant: 'ghost', size: 'sm', label: tr('header.refreshLabel'), onPress: refresh })
      ),
      state.agentLoad
        ? Card({}, Skeleton({ lines: 3, label: tr('control.switching') }))
        : Box(
            { key: 'other-agent', border: true, background: 'card', radius: 'lg', padding: 'lg', gap: 'sm' },
            pinned
              ? Stack(
                  { gap: 'sm' },
                  Heading(
                    { level: 2 },
                    tr(owner.kind === 'chat' ? 'binding.switchChat' : 'binding.switchTerminal', { agent })
                  ),
                  Text({ muted: true, size: 'md' }, pinned.caption)
                )
              : !state.agents.length || state.activeTab?.kind === 'unavailable'
                ? Text({ tone: 'warning', size: 'sm' }, tr('binding.unverified'))
                : Stack(
                    { gap: 'sm' },
                    !state.attachAsked ? Heading({ level: 2 }, tr('binding.closed', { agent })) : null,
                    !state.attachAsked
                      ? Text(
                          { muted: true, size: 'sm' },
                          available ? tr('binding.currentChat', { chat: current.label }) : tr('binding.openChat')
                        )
                      : null,
                    AttachChat(snap, tr)
                  ),
            state.notice ? Text({ muted: true, size: 'sm' }, state.notice) : null,
            state.failure ? Text({ tone: 'danger', size: 'sm' }, state.failure) : null
          )
    )
  }

  function materialsFor(task: WorkspaceSnapshot['task'], tr: Translate) {
    return task ? materialRows(task, requestsTitle(task, tr), tr) : []
  }

  function ControlPanel({ snap }: { snap: WorkspaceSnapshot }) {
    const locale = panelLocale()
    const tr = createTranslator(locale)
    if (snap.pilotTarget && !canUsePilot(snap.pilotTarget)) return OtherAgent(snap, snap.pilotTarget, tr)
    const { task, workspaceId } = snap
    const enabled = isOpenspecEnabled(snap)
    const choice = chosenAgent()
    const loading = agentLoading()
    const uncertain = uncertainDelivery()
    const order = loading && !uncertain ? null : state.assignment
    const { main, others } = controlActions(snap)
    const rows = materialsFor(task, tr)
    const page = state.controlPath.at(-1)?.page
    const parent = rows.find(row => row.id === state.controlPath.at(-2)?.page)
    const backLabel = parent ? tr('control.backToSection', { section: parent.label }) : tr('control.backToMaterials')
    const detail = rows.find(row => row.id === page)
    const menu = page === 'menu'
    const blocker = controlBlocker(snap, tr)
    const onPrepare = (action: ProcedureAction) => prepareAssignment(snap, action, tr)
    return Stack(
      { key: 'control', gap: 'md' },
      Box(
        { key: 'workspace', direction: 'row', gap: 'xs', align: 'center' },
        WorkspaceHeading(snap, tr, menu || !!order),
        IconButton({
          icon: 'refresh',
          variant: 'ghost',
          size: 'sm',
          label: tr('header.refreshLabel'),
          tooltip: tr('header.refreshTooltip'),
          disabled: isSending(),
          onPress: refresh
        }),
        !order
          ? IconButton({
              key: menu ? 'menu-close' : 'menu-open',
              icon: menu ? 'close' : 'more',
              size: 'sm',
              variant: 'ghost',
              label: tr(menu ? 'control.back' : 'control.more'),
              onPress: () => {
                changeState('attachAsked', null)
                if (menu) goBack()
                else openPage('menu', 'menu-open')
              }
            })
          : null
      ),
      state.failure ? Text({ tone: 'danger' }, state.failure) : null,
      snap.lockPending ? Callout({ tone: 'warning' }, tr('worker.lockSaveWarning')) : null,
      snap.problems.map(problem => Callout({ key: problem, tone: 'warning' }, problem)),
      !loading && state.notice ? Text({ muted: true, size: 'xs' }, state.notice) : null,
      order || (menu && state.attachAsked)
        ? order
          ? AssignmentCard({ snap, order, tr, locale })
          : Card({}, AttachChat(snap, tr))
        : menu
          ? Stack(
              { gap: 'md' },
              Card(
                {},
                Stack(
                  { gap: 'sm' },
                  Heading({ level: 3 }, tr('control.more')),
                  task ? Text({ size: 'sm', muted: true }, tr('control.change', { change: task.change })) : null,
                  snap.sessionLocked && !snap.workspaceSealed && !snap.pilotTarget && !loading
                    ? AttachChat(snap, tr)
                    : null,
                  loading
                    ? Skeleton({ label: tr(loading), lines: 2 })
                    : enabled && others.length
                      ? Stack(
                          { gap: 'xs', align: 'stretch' },
                          others.map(action =>
                            Button(
                              {
                                key: action.id,
                                size: 'sm',
                                icon: PROCEDURE_ICON[action.id],
                                variant: 'outline',
                                tooltip: action.disabledReason ?? blocker ?? action.tooltip,
                                disabled: !!action.disabledReason || !!blocker || uncertain,
                                onPress: () => onPrepare(action)
                              },
                              `${controlLabel(action, snap, tr)}…`
                            )
                          ),
                          blocker ? Text({ muted: true, size: 'xs' }, blocker) : null
                        )
                      : null,
                  Button(
                    {
                      variant: 'outline',
                      icon: 'gauge',
                      disabled: uncertain || bindingBusy(),
                      onPress: () => changeView(true)
                    },
                    tr('control.full')
                  ),
                  Text({ size: 'xs', muted: true }, tr('control.moreInfo'))
                )
              ),
              Card(
                {},
                Stack(
                  { gap: 'sm' },
                  Text({ weight: 'medium' }, tr('control.path')),
                  PILOT_STEPS.map(({ index, step }) =>
                    Text(
                      { key: step, tone: step === (task?.step ?? 'start') ? 'success' : 'neutral', size: 'sm' },
                      `${index}. ${tr(`steps.${step}`)}`
                    )
                  )
                )
              ),
              enabled ? PreflightBanners({ snap, tr }) : null
            )
          : detail && task && workspaceId
            ? Card(
                { key: 'material-page' },
                Row(
                  { key: 'material-heading', align: 'center' },
                  IconButton({
                    key: 'material-back',
                    icon: 'next',
                    variant: 'ghost',
                    label: backLabel,
                    tooltip: `${backLabel} · Esc`,
                    onPress: goBack
                  }),
                  Heading({ level: 1 }, detail.label)
                ),
                Box(
                  { key: detail.id, padding: detail.id === 'documents' ? 'none' : 'md' },
                  MaterialPage({
                    material: detail.id,
                    ref: { workspaceId, change: task.change },
                    task,
                    tr,
                    locale,
                    label: detail.label
                  })
                )
              )
            : !enabled
              ? Card(
                  {},
                  Button(
                    { icon: 'layers', tone: 'accent', variant: 'solid', onPress: () => toggleWorkflow(true) },
                    tr('composer.enableOpenspec')
                  )
                )
              : Stack(
                  { key: 'dashboard', gap: 'md' },
                  Stage({ snap, tr }),
                  task && snap.matchedBy ? MatchedBanner({ snap, change: task.change, tr, compact: true }) : null,
                  ResetConfirmation({ snap, tr }),
                  state.agentLoad
                    ? Skeleton({ key: 'agent-actions', shape: 'block', lines: 5, label: tr('control.switching') })
                    : Stack(
                        { key: 'agent-actions', gap: 'md' },
                        ControlAgent({ tr }),
                        snap.preflight?.superpowers
                          ? PreflightBanners({ snap, tr })
                          : !loading && !choice?.blocker && !state.failure
                            ? snap.pendingPlan
                              ? PlanMissing(snap.pendingPlan, tr)
                              : NextAction({
                                  snap,
                                  main: uncertain ? undefined : main,
                                  blocker:
                                    blocker ??
                                    (!main ? (others.find(action => action.primary)?.disabledReason ?? null) : null),
                                  tr,
                                  onPrepare
                                })
                            : null
                      ),
                  uncertain ? CheckDelivery(tr) : null,
                  snap.emptyStart?.hasOpenspecRoot ? ExistingChanges({ snap, tr }) : null,
                  snap.preflight && !snap.preflight.superpowers && !snap.preflight.openspecCli
                    ? PreflightBanners({ snap, tr })
                    : !loading && snap.preflight?.profileHint
                      ? Text({ size: 'xs', muted: true }, tr('control.partial'))
                      : null,
                  Materials({ rows, tr, onOpen: id => openPage(id, id) })
                )
    )
  }

  function render() {
    const snap = state.snapshot
    if (!snap && !state.failure && !state.fullView) {
      const tr = createTranslator(panelLocale())
      return Stack(
        { key: 'loading', gap: 'md' },
        Box({ width: '45%', maxWidth: 240 }, Skeleton({ lines: 2, label: tr('header.loading') })),
        Stack(
          { key: 'dashboard', gap: 'md' },
          Card({}, Skeleton({ lines: 3 })),
          Card({}, Skeleton({ lines: 2 })),
          Skeleton({ shape: 'block' }),
          Box({ key: 'materials' }, Card({}, Skeleton({ lines: 4 })))
        )
      )
    }
    return state.fullView || !snap?.workspaceId ? FullPanel() : ControlPanel({ snap })
  }

  function panelLocale(): Locale {
    const locale = currentLocale()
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
    return locale
  }

  function FullPanel() {
    const locale = panelLocale()
    const tr = createTranslator(locale)
    const snap = state.snapshot
    if (snap?.pilotTarget && !canUsePilot(snap.pilotTarget)) return OtherAgent(snap, snap.pilotTarget, tr)
    const enabled = isOpenspecEnabled(snap)
    const ticket = snap?.task?.ticket ?? snap?.emptyStart?.ticket ?? null
    const heading = snap?.workspaceName ?? 'OpenSpec'

    return Stack(
      { key: 'workbench', gap: 'md' },
      snap?.workspaceId ? DestinationPicker({ header: true, tr }) : null,
      Stack(
        { gap: 'xs' },
        Box(
          { direction: 'row', gap: 'xs', align: 'center', justify: 'between' },
          WorkspaceHeading(snap, tr),
          Box(
            { direction: 'row', gap: 'xs', align: 'center', shrink: false },
            snap?.workspaceId
              ? snap.sessionLocked
                ? Box(
                    { direction: 'row', gap: 'xs', align: 'center' },
                    Stack(
                      { gap: 'none' },
                      Text({ weight: 'semibold', size: 'sm' }, '🔒 OpenSpec'),
                      Text({ muted: true, size: 'xs' }, tr('header.locked'))
                    ),
                    IconButton({
                      icon: 'close',
                      size: 'sm',
                      variant: 'ghost',
                      label: tr('binding.resetLabel'),
                      tooltip: tr('binding.resetTooltip'),
                      disabled: bindingBusy(),
                      onPress: () => changeState('resetAsked', true)
                    })
                  )
                : Switch({ label: 'OpenSpec', checked: enabled, disabled: isSending(), onChange: toggleWorkflow })
              : null,
            IconButton({
              icon: 'refresh',
              size: 'sm',
              variant: 'ghost',
              label: tr('header.refreshLabel'),
              tooltip: tr('header.refreshTooltip'),
              onPress: refresh
            })
          )
        ),
        Row(
          { gap: 'xs', wrap: true, align: 'center', justify: 'between' },
          ticket && ticket.key !== heading
            ? ticket.url
              ? Link({ href: ticket.url }, ticket.key)
              : Badge({ tone: 'accent' }, ticket.key)
            : null,
          snap?.workspaceId
            ? Button(
                {
                  size: 'xs',
                  variant: 'ghost',
                  icon: 'gauge',
                  disabled: bindingBusy() || !!state.intent || !!state.note,
                  onPress: () => changeView(false)
                },
                tr('control.home')
              )
            : null,
          VersionButton({ tr })
        )
      ),
      snap?.workspaceId ? ResetConfirmation({ snap, tr }) : null,
      state.failure ? Text({ tone: 'danger' }, state.failure) : null,
      snap?.lockPending ? Callout({ tone: 'warning' }, tr('worker.lockSaveWarning')) : null,
      snap?.problems.map(problem => Callout({ key: problem, tone: 'warning' }, problem)),
      !state.agentLoad && state.notice ? Text({ muted: true, size: 'xs' }, state.notice) : null,
      !state.agentLoad ? PreparedChatSnippet({ tr }) : null,
      state.versionShown ? VersionCard({ locale, tr }) : null,
      !snap
        ? state.failure
          ? null
          : Skeleton({ label: tr('header.loading'), lines: 3 })
        : !snap.workspaceId
          ? snap.problems.length > 0
            ? null
            : snap.workspaceMissing === 'notLocal'
              ? // Orca draws `description` as one paragraph, so the hint goes on a line of its own as a child.
                EmptyState(
                  { icon: 'cloud', title: tr('header.notLocalTitle') },
                  Stack(
                    { gap: 'none', align: 'center' },
                    Text({ muted: true, size: 'xs' }, tr('header.notLocalDescription')),
                    Text({ muted: true, size: 'xs' }, tr('header.notLocalHint'))
                  )
                )
              : EmptyState({
                  icon: 'info',
                  title: tr('header.noWorkspaceTitle'),
                  description: tr('header.noWorkspaceDescription')
                })
          : !enabled
            ? ActionCard({ snap, free: true, locale, tr })
            : Stack(
                { gap: 'sm' },
                StepStepper({ locale, tr, current: snap.task?.step ?? 'start', completed: snap.workspaceSealed }),
                snap.task ? MatchedBanner({ snap, change: snap.task.change, tr }) : null,
                snap.preflight?.superpowers ? PreflightBanners({ tr, snap }) : null,
                !snap.workspaceSealed
                  ? ActionCard({ tr, locale, snap })
                  : Stack(
                      { gap: 'xs' },
                      state.note ? Textarea({ label: tr('composer.previousDraft'), value: state.note, rows: 3 }) : null,
                      DeliveryFeedback({ tr })
                    ),
                !snap.preflight?.superpowers ? PreflightBanners({ tr, snap }) : null,
                snap.task ? ActiveTaskCockpit({ locale, tr, snap, task: snap.task }) : null
              )
    )
  }

  return {
    start,
    render,
    renderFull: FullPanel,
    dispose() {
      tabEpoch++
      revision++
      for (const event of subscriptions.splice(0)) event.dispose()
    }
  }
}
