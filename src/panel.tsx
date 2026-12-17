import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Checkbox,
  Code,
  CodeView,
  Collapsible,
  EmptyState,
  env,
  Heading,
  IconButton,
  Link,
  on,
  plugin,
  Progress,
  read,
  Row,
  Select,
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
  type PanelContext,
  type TableRow,
  type Tone
} from 'orca'
import { composeMessage, MAX_NOTE_LENGTH } from './apply'
import { createTranslator, en, resolveLocale, type Locale, type Translate } from './i18n/index'
import { instructionFor, procedureInstruction } from './message'
import { PLUGIN_ABOUT } from './plugin-update'
import type {
  ActiveTaskView,
  ArtifactNode,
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

// Keep columns equal when possible and leave room for two-line captions in narrow panels.
export const PILOT_STEPS: { step: PilotStep; index: number; label: string; minWidth?: number }[] = [
  { step: 'start', index: 1, label: en['steps.start'] },
  { step: 'build-plan', index: 2, label: en['steps.build-plan'] },
  { step: 'review-plan', index: 3, label: en['steps.review-plan'], minWidth: 58 },
  { step: 'apply', index: 4, label: en['steps.apply'], minWidth: 75 },
  { step: 'verify-finish', index: 5, label: en['steps.verify-finish'], minWidth: 50 }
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

const ARTIFACT_TONE: Record<ArtifactNode['status'], Tone> = {
  done: 'success',
  skipped: 'neutral',
  ready: 'accent',
  blocked: 'neutral'
}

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

const READY_AGENT_STATES = new Set<AgentState>(['waiting', 'done'])

interface AgentOption {
  value: string
  label: string
  target: MessageTarget
  chatTitle: string | null
  state: AgentState | null
}

const TABS = ['specs', 'tasks', 'runs'] as const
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
const intent = atom<MessageIntent | null>(null)
const note = atom('')
const sending = atom(false)
const expandedChat = atom<string | null>(null)
let revision = 0
let lastLocale: Locale | null = null
const openspecToggle = atom('openspecEnabled', '', { persist: 'workspace' })
const selectedChange = atom('selectedChange', '', { persist: 'workspace' })
const activeTab = atom<TabId>('specs')
const manualTabChange = atom<string | null>(null)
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

function queryInput(fresh = false) {
  return {
    agent: chosenAgent()?.target.agent ?? null,
    selectedChange: read(selectedChange) || null,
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

function syncTaskTabAndResources(next: WorkspaceSnapshot, forceReload = false): void {
  const task = next.task
  if (!task || !next.workspaceId) {
    return
  }
  if (read(manualTabChange) !== task.change) {
    set(activeTab, defaultTabForStep(task.step))
  } else if (read(activeTab) === 'runs' && task.spend === null) {
    set(activeTab, defaultTabForStep(task.step))
  }
  const ref: ChangeRef = { workspaceId: next.workspaceId, change: task.change }
  const key = `${ref.workspaceId}:${ref.change}`
  if (read(spendChangeKey) && read(spendChangeKey) !== key) {
    set(spendChangeKey, null)
    set(spendDetail, null)
  }
  if (read(activeTab) === 'runs' && task.spend !== null) {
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
    set(snapshot, next)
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
    if (read(snapshot)?.workspaceId && next.workspaceId !== read(snapshot)?.workspaceId) clearDraft()
    set(previewAgent, query.agent)
    set(snapshot, next)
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
  if (read(sending) || read(versionView)?.updating) return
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
      const chatTitle = target.kind === 'chat' ? tabTitle(title, tr) : null
      return {
        value: destinationKey(target), target, state,
        chatTitle,
        label: target.kind === 'chat' ? chatLabel(target, chatTitle!, context.sessions, tr)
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

function selectAgent(choice: string): void {
  if (read(sending)) return
  set(agentChoice, choice)
  set(expandedChat, null)
  set(destinationProblem, null)
  set(preparedSnippet, null)
  set(notice, null)
  revision++
  void load()
}

function chooseWorkspaceChange(change: string): void {
  clearDraft()
  revision++
  set(selectedChange, change)
  set(manualTabChange, null)
  void load()
}

function switchTab(nextValue: string): void {
  const next = TABS.find((known) => known === nextValue) ?? 'specs'
  set(activeTab, next)
  const snap = read(snapshot)
  if (snap?.task && snap.workspaceId) {
    set(manualTabChange, snap.task.change)
    if (next === 'runs' && snap.task.spend !== null) {
      void loadSpendDetail({ workspaceId: snap.workspaceId, change: snap.task.change })
    }
  }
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
}

function toggleWorkflow(enabled: boolean): void {
  if (read(sending) || read(snapshot)?.sessionLocked) return
  clearDraft()
  set(notice, null)
  set(openspecToggle, enabled ? 'on' : 'off')
}

function prepare(action: MessageIntent): void {
  if (read(sending)) return
  set(intent, action)
  set(notice, null)
  set(preparedSnippet, null)
}

async function submit(action: MessageIntent, value: string): Promise<void> {
  const locale = currentLocale()
  const tr = createTranslator(locale)
  const snap = read(snapshot)
  const target = chosenAgent()?.target
  if (!snap?.workspaceId || !target || read(sending) || destinationBlocker(tr)) return
  if (action.kind !== 'free' && read(previewAgent) !== target.agent) return
  const built = instructionFor(snap, action, target.agent, locale)
  if ('refused' in built) return
  const composed = composeMessage(built.text, value, target.kind === 'terminal', locale)
  if ('refused' in composed) return
  set(note, value)
  set(sending, true)
  set(notice, null)
  try {
    const result = await plugin.request('message.send', {
      workspaceId: snap.workspaceId, target, intent: action, command: built.text, note: value, locale
    }, { timeoutMs: 120_000 })
    if (read(snapshot)?.workspaceId !== snap.workspaceId) return
    if (result.opened) set(agentChoice, destinationKey(result.opened))
    if (result.sent) {
      clearDraft()
      if (result.locked) {
        revision++
        set(snapshot, { ...(read(snapshot) ?? snap), sessionLocked: true })
      }
    }
    recordDispatchResult(result)
  } catch {
    set(notice, tr('composer.deliveryNotConfirmed'))
  } finally {
    set(sending, false)
    void bootstrap(true)
  }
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
        set(manualTabChange, null)
        set(spendChangeKey, null)
        set(spendDetail, null)
        set(notice, null)
        set(preparedSnippet, null)
      }
      void bootstrap()
    }),
    on('agent.status.changed', () => { void bootstrap() })
  )
}

function destinationBlocker(tr: Translate): string | null {
  if (read(sending)) return tr('blockers.sending')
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
  if (read(sending)) return tr('blockers.sending')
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
              disabled={read(sending) || updating || checking}
              tooltip={read(sending) ? tr('blockers.sending') : tr('version.updateTooltip', { latest })}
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
    return <Text muted size="xs">{`${agentKindLabel(choice.target.agent, tr)} · ${tr(`agentState.${choice.state}`)}`}</Text>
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
      disabled={read(sending)}
      onChange={selectAgent}
    />
  )
}

function ChatTitle({ tr }: { tr: Translate }) {
  const choice = chosenAgent()
  if (read(agents).length !== 1 || !choice?.chatTitle) return null
  const expanded = read(expandedChat) === choice.value
  return (
    <Row align="center" gap="xs">
      <IconButton
        icon={expanded ? 'collapse' : 'info'}
        variant="ghost"
        size="xs"
        label={expanded ? tr('destinations.collapseChatTitle') : tr('destinations.expandChatTitle')}
        tooltip={choice.chatTitle}
        onPress={() => set(expandedChat, expanded ? null : choice.value)}
      />
      <Text muted size="xs" truncate={!expanded}>{choice.chatTitle}</Text>
    </Row>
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
                disabled={read(sending)}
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

function StepStepper({ current, completed, tr }: { current: PilotStep; completed: boolean; tr: Translate }) {
  const activeIndex = PILOT_STEPS.find((entry) => entry.step === current)?.index ?? 1
  return (
    <Box direction="row" align="start" gap="xs">
      {PILOT_STEPS.map((entry) => {
        const label = tr(`steps.${entry.step}`)
        const done = completed || entry.index < activeIndex
        const here = !completed && entry.index === activeIndex
        // Row centers each wrapped line. Keep the check mark attached to the last word.
        const caption = `${entry.index}. ${label}${done ? '\u00a0✓' : ''}`
        return (
          <Box key={entry.step} width={0} minWidth={entry.minWidth} grow gap="xs">
            <Box height={20} justify="center" align="stretch">
              {here ? (
                // Same thickness as the Progress bars beside it; only the colour marks the current stage.
                <Box height={8} radius="full" background="success" border="success" />
              ) : (
                <Progress label={tr('steps.completion', { label })} labelHidden value={done ? 100 : 0} />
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

function ProcedureDeck(props: {
  change: string | null
  procedures: ProcedureAction[]
  blocker: string | null
  superpowersBlocked: boolean
  tr: Translate
}) {
  if (props.procedures.length === 0) {
    return null
  }
  const { tr } = props
  const selected = read(intent)
  const heldReason = props.procedures.find((action) => action.primary && action.disabledReason)?.disabledReason ?? null
  return (
    <Stack gap="xs">
      <Row gap="xs" wrap>
        {props.procedures.map((action) => {
          const reason = action.disabledReason ?? props.blocker
          return (
            <Button
              key={action.id}
              size="sm"
              icon={PROCEDURE_ICON[action.id]}
              variant={(selected ? selected.kind === 'procedure' && selected.procedure === action.id : action.primary) ? 'solid' : 'outline'}
              disabled={reason !== null}
              tooltip={reason ?? action.tooltip ?? tr(`procedure.defaultTooltip.${action.id}`)}
              onPress={() => prepare({ kind: 'procedure', change: props.change, procedure: action.id })}
            >
              {action.label}
            </Button>
          )
        })}
      </Row>
      {heldReason && !props.superpowersBlocked ? (
        <Text muted size="xs">{heldReason}</Text>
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

function Composer({ snap, action, locale, tr }: { snap: WorkspaceSnapshot; action: MessageIntent; locale: Locale; tr: Translate }) {
  const destination = chosenAgent()
  const target = destination?.target
  const free = action.kind === 'free'
  const pending = read(sending)
  const built = instructionFor(snap, action, target?.agent ?? null, locale)
  const preview = 'refused' in built ? built : composeMessage(built.text, read(note), target?.kind === 'terminal', locale)
  const problem = destinationBlocker(tr) ?? (free ? null : procedureBlocker(snap, tr))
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
        onChange={(value) => set(note, value)}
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
          disabled={problem !== null || 'refused' in preview}
          tooltip={problem ?? destination?.label ?? hint}
          onPress={() => submit(action, read(note))}
        >
          {pending ? tr('composer.sending') : label}
        </Button>
      </Row>
      {hint && !problem ? (
        <Text size="xs" muted truncate>{hint}</Text>
      ) : null}
      {!free && !snap.sessionLocked ? (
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
  const step: PilotStep = task?.step ?? 'start'
  const problem = destinationBlocker(tr)
  return (
    <Card>
      <Stack gap="sm">
        <Row align="center" justify="between" gap="xs" wrap>
          <Heading level={3}>{free ? tr('composer.freeChatHeading') : tr(`stageHeading.${step}`)}</Heading>
          <DestinationPicker header={false} tr={tr} />
        </Row>
        <ChatTitle tr={tr} />
        {problem && !read(sending) ? <Text tone="warning" size="xs">{problem}</Text> : null}
        {!free ? (
          <ProcedureDeck
            change={task?.change ?? null}
            procedures={procedures}
            blocker={procedureBlocker(snap, tr)}
            superpowersBlocked={Boolean(snap.preflight?.superpowers)}
            tr={tr}
          />
        ) : null}
        {action ? <Composer snap={snap} action={action} locale={locale} tr={tr} /> : null}
        {free ? (
          <Button
            size="sm"
            variant="outline"
            icon="layers"
            disabled={read(sending)}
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
            {!snap.sessionLocked && snap.availableChanges.length > 0 ? (
              <Select
                label={tr('composer.bindExistingLabel')}
                placeholder={tr('composer.bindExistingPlaceholder')}
                value={read(selectedChange)}
                options={snap.availableChanges.map((name) => ({ value: name, label: name }))}
                disabled={read(sending)}
                onChange={chooseWorkspaceChange}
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
  if (props.checkpoints.length === 0) {
    return null
  }
  const { tr } = props
  return (
    <Card
      title={tr('review.cardTitle', { count: props.checkpoints.length })}
      description={tr('review.cardDescription')}
    >
      <Stack gap="xs">
        {props.checkpoints.map((checkpoint) => (
          <Callout key={checkpoint.id} tone={checkpoint.tone} title={checkpoint.title}>
            <Stack gap="xs">
              <Text size="xs">{checkpoint.detail}</Text>
              {checkpoint.targetFile || checkpoint.fixAction ? (
                <Row gap="xs" wrap>
                  {checkpoint.targetFile ? (
                    <Button
                      size="xs"
                      variant="outline"
                      icon="terminal"
                      disabled={props.chatBlocker !== null}
                      tooltip={props.chatBlocker ?? tr('review.toChatCheckpointTooltip')}
                      onPress={() =>
                        targetChat(props.ref, checkpoint.targetFile!, checkpoint.targetItem ?? checkpoint.title)
                      }
                    >
                      {tr('review.toChat')}
                    </Button>
                  ) : null}
                  {checkpoint.targetFile ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="edit"
                      tooltip={tr('review.openInEditorTooltip')}
                      onPress={() => editFile(props.ref, checkpoint.targetFile!)}
                    >
                      {tr('review.openInEditor')}
                    </Button>
                  ) : null}
                  {checkpoint.fixAction === 'update' ? (
                    <Button
                      size="xs"
                      variant="outline"
                      icon="refresh"
                      disabled={props.procBlocker !== null}
                      tooltip={props.procBlocker ?? tr('review.reconcileTooltip')}
                      onPress={() => prepare({ kind: 'procedure', change: props.ref.change, procedure: 'update' })}
                    >
                      {tr('review.reconcile')}
                    </Button>
                  ) : null}
                </Row>
              ) : null}
            </Stack>
          </Callout>
        ))}
      </Stack>
    </Card>
  )
}

function RequirementCard(props: { ref: ChangeRef; req: SpecRequirement; chatBlocker: string | null; tr: Translate }) {
  const { req, tr } = props
  return (
    <Card title={req.name} description={req.capability}>
      <Stack gap="xs">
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
          <Button
            size="xs"
            variant="ghost"
            icon="edit"
            tooltip={tr('review.openInEditorTooltip')}
            onPress={() => editFile(props.ref, req.file)}
          >
            {tr('review.openInEditor')}
          </Button>
        </Row>
      </Stack>
    </Card>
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
        <Card title={tr('specsTab.proposalTitle')}>
          <Stack gap="xs">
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
              <Button
                size="xs"
                variant="ghost"
                icon="edit"
                tooltip={tr('review.openInEditorTooltip')}
                onPress={() => editFile(props.ref, 'proposal.md')}
              >
                {tr('review.openInEditor')}
              </Button>
            </Row>
          </Stack>
        </Card>
      ) : null}

      {hasReqs
        ? parsed.requirements.map((req) => (
            <RequirementCard
              key={`${req.file}:${req.name}`}
              ref={props.ref}
              req={req}
              chatBlocker={props.chatBlocker}
              tr={tr}
            />
          ))
        : null}

      {hasDesign ? (
        <Card title={tr('specsTab.designTitle')}>
          <Stack gap="sm">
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
              <Button
                size="xs"
                variant="ghost"
                icon="edit"
                tooltip={tr('review.openInEditorTooltip')}
                onPress={() => editFile(props.ref, 'design.md')}
              >
                {tr('review.openInEditor')}
              </Button>
            </Row>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  )
}

export const MAX_LABEL = 1024
const TASK_NUMBER = /^\d+(\.\d+)*/
const SHORT_NAME = 80

export const taskName = (text: string): string => TASK_NUMBER.exec(text)?.[0] ?? text.slice(0, SHORT_NAME)

export function splitLabel(text: string): { label: string; rest: string } {
  if (text.length <= MAX_LABEL) {
    return { label: text, rest: '' }
  }
  const cut = text.lastIndexOf(' ', MAX_LABEL - 1)
  const at = cut > MAX_LABEL / 2 ? cut : MAX_LABEL - 1
  return { label: `${text.slice(0, at)}…`, rest: `…${text.slice(at).trimStart()}` }
}

function ChildWorkersCard({ workers, tr }: { workers: ChildWorkerStatus[]; tr: Translate }) {
  if (workers.length === 0) {
    return null
  }
  return (
    <Card title={tr('tasksTab.childWorkersTitle', { count: workers.length })}>
      <Stack gap="xs">
        {workers.map((worker) => (
          <Row key={worker.id} justify="between" align="center" gap="xs" wrap>
            <Row gap="xs" align="center" wrap>
              <Text size="xs" weight="medium">{worker.name}</Text>
              {worker.branch ? <Code>{worker.branch}</Code> : null}
            </Row>
            <Badge tone={WORKER_STATE_TONE[worker.state]}>{tr(`workerState.${worker.state}`)}</Badge>
          </Row>
        ))}
      </Stack>
    </Card>
  )
}

function PackageBlock(props: {
  ref: ChangeRef
  pkg: TaskPackage
  runnable: boolean
  procBlocker: string | null
  chatBlocker: string | null
  tr: Translate
}) {
  const { pkg, tr } = props
  const done = pkg.tasks.filter((item) => item.done).length
  const title = pkg.title || tr('tasksTab.defaultPackageTitle')
  return (
    <Collapsible
      title={title}
      description={tr('tasksTab.packageProgress', { done, total: pkg.tasks.length })}
      defaultOpen={done < pkg.tasks.length}
    >
      <Stack gap="xs">
        {pkg.covers.length > 0 ? (
          <Text size="xs" muted>{tr('tasksTab.covers', { items: pkg.covers.join(', ') })}</Text>
        ) : null}
        {pkg.files.length > 0 ? (
          <Text size="xs" muted>{tr('tasksTab.files', { items: pkg.files.join(', ') })}</Text>
        ) : null}
        {pkg.dependsOn.length > 0 ? (
          <Text size="xs" muted>{tr('tasksTab.dependsOn', { items: pkg.dependsOn.join(', ') })}</Text>
        ) : null}
        {pkg.tasks.map((item, idx) => {
          const { label, rest } = splitLabel(item.text)
          const shortId = item.id ?? taskName(item.text)
          return (
            <Row key={idx} gap="xs" align="start" justify="between">
              <Stack gap="xs">
                <Checkbox label={label} checked={item.done} disabled={item.done} />
                {rest ? (
                  <Text size="sm" muted>
                    {rest}
                  </Text>
                ) : null}
              </Stack>
              <Row gap="xs" align="center">
                {props.runnable && !item.done ? (
                  <IconButton
                    icon="play"
                    size="sm"
                    variant="ghost"
                    label={tr('tasksTab.runTaskLabel', { id: shortId })}
                    tooltip={props.procBlocker ?? tr('tasksTab.runTaskTooltip')}
                    disabled={props.procBlocker !== null}
                    onPress={() => prepare({ kind: 'task', change: props.ref.change, task: item.text })}
                  />
                ) : null}
                <IconButton
                  icon="terminal"
                  size="sm"
                  variant="ghost"
                  label={tr('tasksTab.targetTaskLabel', { id: shortId })}
                  tooltip={props.chatBlocker ?? tr('tasksTab.targetTaskTooltip')}
                  disabled={props.chatBlocker !== null}
                  onPress={() => targetChat(props.ref, 'tasks.md', item.id ? `task ${item.id}` : shortId)}
                />
              </Row>
            </Row>
          )
        })}
      </Stack>
    </Collapsible>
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
  const packages = props.task.parsed.packages
  return (
    <Stack gap="sm">
      <ChildWorkersCard workers={props.task.childWorkers} tr={tr} />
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
          {packages.map((pkg) => (
            <PackageBlock
              key={`${pkg.index}-${pkg.title}`}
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
  const showing = read(activeTab)
  const tasksTabLabel = task.tasks.total > 0
    ? tr('taskCard.tasksTabWithCount', { done: task.tasks.done, total: task.tasks.total })
    : tr('taskCard.tasksTab')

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

      <Card title={task.change}>
        <Stack gap="xs">
          <Row gap="xs" wrap>
            {task.archived ? <Badge tone="success">{tr('taskCard.archivedBadge')}</Badge> : null}
            {task.artifacts.map((artifact) => (
              <Badge key={artifact.id} tone={ARTIFACT_TONE[artifact.status]}>
                {artifact.status === 'done'
                  ? `${artifact.id} ✓`
                  : artifact.status === 'ready'
                    ? `${artifact.id} •`
                    : artifact.id}
              </Badge>
            ))}
            {task.childWorkers.length > 0 ? (
              <Badge tone="accent">{tr('taskCard.workersBadge', { count: task.childWorkers.length })}</Badge>
            ) : null}
            {task.tasks.total > 0 ? (
              <Text muted size="xs">
                {tr('taskCard.tasksProgress', { done: task.tasks.done, total: task.tasks.total, count: task.tasks.total })}
              </Text>
            ) : !task.archived ? (
              <Text muted size="xs">{tr('taskCard.noTasksYet')}</Text>
            ) : null}
          </Row>
          {task.tasks.total > 0 ? (
            <Progress label={tr('taskCard.tasksProgressLabel', { change: task.change })} labelHidden value={progress} />
          ) : null}
          {task.resume ? <Text size="sm">{tr('taskCard.resumePrefix', { resume: task.resume })}</Text> : null}
          <PullRequestsBlock task={task} pending={snap.pullRequestsPending} tr={tr} />
          {task.spend ? <Text muted size="xs">{spendLine(task.spend, locale)}</Text> : null}
        </Stack>
      </Card>

      <PointsToReview
        ref={ref}
        checkpoints={task.checkpoints}
        chatBlocker={chatBlocker}
        procBlocker={inspectorBlocker('update')}
        tr={tr}
      />

      <Tabs label={tr('taskCard.inspectorLabel')} value={showing} onChange={switchTab}>
        <Tab value="specs" label={tr('taskCard.specsTab')} icon="book">
          <SpecsTab ref={ref} task={task} chatBlocker={chatBlocker} tr={tr} />
        </Tab>
        <Tab value="tasks" label={tasksTabLabel} icon="check">
          <TasksTab ref={ref} task={task} procBlocker={inspectorBlocker('apply')} chatBlocker={chatBlocker} tr={tr} />
        </Tab>
        {task.spend !== null ? (
          <Tab value="runs" label={tr('taskCard.runsTab')} icon="bar-chart-3">
            <ChangeRuns locale={locale} tr={tr} />
          </Tab>
        ) : null}
      </Tabs>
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
  const shown = read(spendShown)

  return (
    <Stack gap="md">
      {snap?.workspaceId ? <DestinationPicker header tr={tr} /> : null}
      <Row justify="between" align="center" gap="xs" wrap>
        <Stack gap="none">
          <Heading level={1}>{heading}</Heading>
          <Row gap="xs" align="center" wrap>
            {snap?.branch ? <Text muted size="xs" truncate>{snap.branch}</Text> : null}
            {ticket && ticket.key !== heading ? (
              ticket.url ? <Link href={ticket.url}>{ticket.key}</Link> : <Badge tone="accent">{ticket.key}</Badge>
            ) : null}
          </Row>
        </Stack>
        <Row gap="xs" align="center" wrap>
          {snap?.workspaceId ? (
            snap.sessionLocked ? (
              <Badge tone={snap.workspaceSealed ? 'success' : 'accent'}>OpenSpec</Badge>
            ) : (
              <Switch
                label="OpenSpec"
                checked={enabled}
                disabled={read(sending)}
                onChange={toggleWorkflow}
              />
            )
          ) : null}
          {snap?.spendEnabled ? (
            <Button
              size="sm"
              variant={shown ? 'solid' : 'outline'}
              icon="bar-chart-3"
              tooltip={tr('header.spendTooltip')}
              onPress={toggleSpend}
            >
              {tr('header.spendButton')}
            </Button>
          ) : null}
          <VersionButton tr={tr} />
          <IconButton
            icon="refresh"
            size="sm"
            variant="ghost"
            label={tr('header.refreshLabel')}
            tooltip={tr('header.refreshTooltip')}
            onPress={refresh}
          />
        </Row>
      </Row>

      {read(failure) ? <Text tone="danger">{read(failure)}</Text> : null}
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
        snap.problems.length > 0 ? null : (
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
          <StepStepper current={snap.task?.step ?? 'start'} completed={snap.workspaceSealed} tr={tr} />
          {snap.preflight?.superpowers ? <PreflightBanners snap={snap} tr={tr} /> : null}
          {!snap.workspaceSealed ? <ActionCard snap={snap} locale={locale} tr={tr} /> : null}
          {!snap.preflight?.superpowers ? <PreflightBanners snap={snap} tr={tr} /> : null}
          {snap.task ? <ActiveTaskCockpit snap={snap} task={snap.task} locale={locale} tr={tr} /> : null}
        </Stack>
      )}
    </Stack>
  )
}
