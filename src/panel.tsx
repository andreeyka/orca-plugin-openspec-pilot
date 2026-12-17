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
import { instructionFor, procedureInstruction } from './message'
import { SUPERPOWERS_BLOCK_REASON } from './changes'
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
  ProcedureAction,
  ProcedureId,
  PullRequest,
  SpecRequirement,
  Spend,
  SpendHistory,
  TaskPackage,
  WorkspaceSnapshot
} from './protocol'
import { formatMinutes, formatMoney, formatTokens, MODELS_ON_CARD, modelLabel, spendLine } from './spend-format'

const REQUEST = { timeoutMs: 60_000 }

// Keep columns equal when possible and leave room for two-line captions in narrow panels.
export const PILOT_STEPS: { step: PilotStep; index: number; label: string; minWidth?: number }[] = [
  { step: 'start', index: 1, label: 'Start' },
  { step: 'build-plan', index: 2, label: 'Build plan' },
  { step: 'review-plan', index: 3, label: 'Review plan', minWidth: 58 },
  { step: 'apply', index: 4, label: 'Implement', minWidth: 75 },
  { step: 'verify-finish', index: 5, label: 'Verify & MR', minWidth: 50 }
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
  working: 'busy',
  blocked: 'needs your approval',
  waiting: 'waiting for you',
  done: 'finished'
}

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
const openspecToggle = atom('openspecEnabled', '', { persist: 'workspace' })
const selectedChange = atom('selectedChange', '', { persist: 'workspace' })
const activeTab = atom<TabId>('specs')
const manualTabChange = atom<string | null>(null)
const spendChangeKey = atom<string | null>(null)
const spendDetail = atom<ChangeSpendDetail | null>(null)
const spendShown = atom(false)
const spendHistoryData = atom<SpendHistory | null>(null)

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
    fresh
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

const agentKindLabel = (agent: string | null): string =>
  agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : 'Agent'

function destinationKey(target: MessageTarget): string {
  switch (target.kind) {
    case 'new': return `new:${target.agent}`
    case 'chat': return `chat:${target.sessionId}`
    case 'terminal': return `terminal:${target.terminalId}`
  }
}

const tabTitle = (title: string) => title.trim() || 'Untitled chat'

function chatLabel(target: ChatTarget, title: string, sessions: OpenSession[]): string {
  const others = sessions.flatMap((entry) => {
    const other = entry.target
    return other.kind === 'chat' && other.agent === target.agent && other.sessionId !== target.sessionId &&
      tabTitle(entry.title) === title ? [other.sessionId] : []
  })
  const provider = agentKindLabel(target.agent)
  if (!others.length) return `${provider} · ${title}`
  let length = 6
  while (length < target.sessionId.length && others.some((id) => id.endsWith(target.sessionId.slice(-length)))) {
    length++
  }
  return `${provider} · ${target.sessionId.slice(-length)} · ${title}`
}

function updateDestinations({ workspaceId, context }: ChatSnapshot): void {
  set(destinationsWorkspace, workspaceId)
  set(destinationProblem, context.kind === 'unavailable' ? context.problem : null)
  let options: AgentOption[] = []
  if (context.kind === 'current') {
    options = context.sessions.map(({ target, title, state }) => {
      return {
        value: destinationKey(target), target, state,
        chatTitle: target.kind === 'chat' ? tabTitle(title) : null,
        label: target.kind === 'chat' ? chatLabel(target, tabTitle(title), context.sessions)
          : `${agentKindLabel(target.agent)} · ${cleanTitle(title) || 'Terminal'} · ${AGENT_STATE_LABEL[state]}`
      }
    })
  } else if (context.kind === 'start') {
    options = context.agents.map(({ id, name }) => {
      const target: MessageTarget = { kind: 'new', agent: id }
      return { value: destinationKey(target), target, label: `New chat · ${name}`, state: null, chatTitle: null }
    })
  }
  set(agents, options)
  if (context.kind === 'unavailable' || chosenAgent()) return
  const lostDraftTarget = read(agentChoice) && (read(intent) || read(note))
  const preferred = context.kind === 'start' ? context.agents.find((agent) => agent.preferred) : null
  const initial = preferred ? `new:${preferred.id}` : options.length === 1 ? options[0].value : ''
  if (lostDraftTarget) {
    set(destinationProblem, 'The previous destination closed. Choose where to send your draft.')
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
    set(notice, (await plugin.request('change.edit', { ...ref, path }, REQUEST)).message)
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
  const snap = read(snapshot)
  const target = chosenAgent()?.target
  if (!snap?.workspaceId || !target || read(sending) || destinationBlocker()) return
  if (action.kind !== 'free' && read(previewAgent) !== target.agent) return
  const built = instructionFor(snap, action, target.agent)
  if ('refused' in built) return
  const composed = composeMessage(built.text, value, target.kind === 'terminal')
  if ('refused' in composed) return
  set(note, value)
  set(sending, true)
  set(notice, null)
  try {
    const result = await plugin.request('message.send', {
      workspaceId: snap.workspaceId, target, intent: action, command: built.text, note: value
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
    set(notice, 'Delivery was not confirmed. Check the chat before sending again.')
  } finally {
    set(sending, false)
    void bootstrap(true)
  }
}

async function targetChat(ref: ChangeRef, file: string, item?: string | null): Promise<void> {
  const target = chosenAgent()?.target
  if (!target || destinationBlocker()) return
  try {
    const result = await plugin.request(
      'chat.target',
      { ...ref, file, item: item ?? null, target },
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
    updateDestinations(await plugin.request('chat.context', undefined, REQUEST))
  } catch (error) {
    set(agents, [])
    set(destinationProblem, messageOf(error))
  }
  await load(fresh)
})

export function setup(ctx: PanelContext): void {
  void bootstrap()
  const recheck = setInterval(() => {
    if (read(ctx.visible)) void bootstrap()
  }, RECHECK_MS)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(recheck) },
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

function destinationBlocker(): string | null {
  if (read(sending)) return 'Sending…'
  if (read(destinationsWorkspace) !== read(snapshot)?.workspaceId) return read(destinationProblem) ?? 'Checking this workspace…'
  const agent = chosenAgent()
  if (!agent) return read(destinationProblem) ?? 'Choose a destination first.'
  if (agent.target.kind !== 'terminal' || !agent.state || READY_AGENT_STATES.has(agent.state)) return null
  return `The agent is ${AGENT_STATE_LABEL[agent.state]}. Please wait until it stops.`
}

function procedureBlocker(snap: WorkspaceSnapshot): string | null {
  if (snap.workspaceSealed) return 'This workspace task is completed. Open a new Orca workspace for new work.'
  if (snap.preflight?.superpowers) return SUPERPOWERS_BLOCK_REASON
  if (read(sending)) return 'Sending…'
  const destination = chosenAgent()
  if (!destination) return null
  if (read(previewAgent) !== destination.target.agent) return 'Checking this agent…'
  return destinationBlocker()
}

function DestinationPicker({ header }: { header: boolean }) {
  const options = read(agents)
  const choice = chosenAgent()
  const multiple = options.length > 1 && options[0].target.kind !== 'new'
  if (!header && choice?.target.kind === 'chat' && choice.state) {
    return <Text muted size="xs">{`${agentKindLabel(choice.target.agent)} · ${AGENT_STATE_LABEL[choice.state]}`}</Text>
  }
  if (header !== multiple || options.length === 0) return null
  if (choice && options.length === 1) return <Text muted size="xs" truncate>{choice.label}</Text>
  const label = options[0].target.kind === 'new' ? 'Agent for new chat'
    : options[0].target.kind === 'terminal' ? 'Workspace terminal' : 'Workspace chat'
  return (
    <Select
      label={label}
      labelHidden
      value={choice?.value ?? ''}
      placeholder={options[0].target.kind === 'new' ? 'Choose an agent' : `Choose a ${label.toLowerCase()}`}
      options={options.map(({ value, label }) => ({ value, label }))}
      disabled={read(sending)}
      onChange={selectAgent}
    />
  )
}

function ChatTitle() {
  const choice = chosenAgent()
  if (read(agents).length !== 1 || !choice?.chatTitle) return null
  const expanded = read(expandedChat) === choice.value
  return (
    <Row align="center" gap="xs">
      <IconButton
        icon={expanded ? 'collapse' : 'info'}
        variant="ghost"
        size="xs"
        label={expanded ? 'Collapse chat title' : 'Show full chat title'}
        tooltip={choice.chatTitle}
        onPress={() => set(expandedChat, expanded ? null : choice.value)}
      />
      <Text muted size="xs" truncate={!expanded}>{choice.chatTitle}</Text>
    </Row>
  )
}

function PreparedChatSnippet() {
  const snippet = read(preparedSnippet)
  if (!snippet) {
    return null
  }
  return (
    <Callout tone="accent" icon="copy" title="Ready for Orca chat">
      <Stack gap="xs">
        <CodeView code={snippet} wrap />
        <Row gap="xs">
          <Button size="xs" variant="ghost" icon="close" onPress={() => set(preparedSnippet, null)}>
            Dismiss
          </Button>
        </Row>
      </Stack>
    </Callout>
  )
}

function PreflightBanners({ snap }: { snap: WorkspaceSnapshot }) {
  const preflight = snap.preflight
  if (!preflight) {
    return null
  }
  if (preflight.superpowers) {
    const canTurnOff = !snap.sessionLocked
    return (
      <Callout tone="warning" icon="warning" title="Superpowers is active for this agent">
        <Stack gap="xs">
          <Text size="xs">
            {canTurnOff
              ? `Detected in ${preflight.superpowers.source}. Disable Superpowers before running OpenSpec Pilot procedures, or turn off OpenSpec for this workspace.`
              : `Detected in ${preflight.superpowers.source}. This workspace session is locked to OpenSpec; disable Superpowers and re-check to continue.`}
          </Text>
          <CodeView code={preflight.superpowers.remediation} language="sh" wrap />
          <Row gap="xs" wrap>
            {canTurnOff ? (
              <Button size="sm" variant="outline" disabled={read(sending)} onPress={() => toggleWorkflow(false)}>
                Turn off OpenSpec
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" icon="refresh" onPress={refresh}>
              Re-check
            </Button>
          </Row>
        </Stack>
      </Callout>
    )
  }
  if (!preflight.openspecCli) {
    return (
      <Callout tone="warning" icon="info" title="OpenSpec CLI not found on PATH">
        <Text size="xs">
          Artifact status uses built-in file inspection. Install @fission-ai/openspec for strict validation and CLI status.
        </Text>
      </Callout>
    )
  }
  if (preflight.profileHint) {
    return (
      <Callout tone="accent" icon="info" title="Extended OpenSpec workflows available">
        <Stack gap="xs">
          <Text size="xs">
            Core profile is active. Enable the extended workflow profile to unlock step-by-step continue, update, and verify skills:
          </Text>
          <CodeView code={preflight.profileHint} language="sh" wrap />
        </Stack>
      </Callout>
    )
  }
  return null
}

function StepStepper({ current, completed }: { current: PilotStep; completed: boolean }) {
  const activeIndex = PILOT_STEPS.find((entry) => entry.step === current)?.index ?? 1
  return (
    <Box direction="row" align="start" gap="xs">
      {PILOT_STEPS.map((entry) => {
        const done = completed || entry.index < activeIndex
        const here = !completed && entry.index === activeIndex
        // Row centers each wrapped line. Keep the check mark attached to the last word.
        const caption = `${entry.index}. ${entry.label}${done ? '\u00a0✓' : ''}`
        return (
          <Box key={entry.step} width={0} minWidth={entry.minWidth} grow gap="xs">
            <Box
              height={20}
              justify="center"
              align={here ? 'center' : 'stretch'}
              background={here ? 'success' : 'none'}
              radius="full"
            >
              {here ? (
                <Text tone="success" size="xs" weight="semibold">Now</Text>
              ) : (
                <Progress label={`${entry.label} completion`} labelHidden value={done ? 100 : 0} />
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
}) {
  if (props.procedures.length === 0) {
    return null
  }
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
              tooltip={reason ?? `Preview ${action.previewCommand}`}
              onPress={() => prepare({ kind: 'procedure', change: props.change, procedure: action.id })}
            >
              {action.label}
            </Button>
          )
        })}
      </Row>
      {heldReason && heldReason !== SUPERPOWERS_BLOCK_REASON ? (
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

function PullRequestsBlock({ task, pending }: { task: ActiveTaskView; pending: boolean }) {
  if (task.pullRequestsUnknown && pending) {
    return <Text muted size="xs">Checking branch pull / merge requests…</Text>
  }
  if (task.pullRequestsUnknown) {
    return <Text muted size="xs">Pull / merge requests could not be checked; Refresh to retry.</Text>
  }
  if (!task.pullRequests || task.pullRequests.length === 0) {
    return null
  }
  const open = task.pullRequests.filter((pr) => pr.state === 'open')
  const finished = (['merged', 'closed'] as const).flatMap((state) => {
    const count = task.pullRequests?.filter((pr) => pr.state === state).length ?? 0
    return count > 0 ? [`${count} ${state}`] : []
  })
  return (
    <Stack gap="xs">
      {open.map((pr) => (
        <Row key={pr.url} gap="xs" align="center">
          <Badge tone={PR_TONE.open}>{pr.draft ? 'draft' : 'open'}</Badge>
          <Link href={pr.url}>{formatPrRef(pr)}</Link>
          <Text muted size="xs" truncate>
            {pr.title}
          </Text>
        </Row>
      ))}
      {finished.length > 0 ? <Text muted size="xs">{`Pull / merge requests: ${finished.join(', ')}`}</Text> : null}
    </Stack>
  )
}

function Composer({ snap, action }: { snap: WorkspaceSnapshot; action: MessageIntent }) {
  const destination = chosenAgent()
  const target = destination?.target
  const free = action.kind === 'free'
  const pending = read(sending)
  const built = instructionFor(snap, action, target?.agent ?? null)
  const preview = 'refused' in built ? built : composeMessage(built.text, read(note), target?.kind === 'terminal')
  const problem = destinationBlocker() ?? (free ? null : procedureBlocker(snap))
  const label = target?.kind === 'new' ? `Start chat with ${agentKindLabel(target.agent)}`
    : target?.kind === 'terminal' ? 'Send to terminal' : 'Send to chat'
  const hint = target?.kind === 'new' ? 'This will be the first message in a new chat.'
    : destination?.state === 'working' && target?.kind === 'chat' ? 'Orca will queue this message.'
    : undefined
  return (
    <Stack gap="xs">
      {action.kind === 'task' ? <Text size="sm" weight="semibold">{action.task}</Text> : null}
      <Textarea
        label={free ? 'Message' : 'Additional instructions'}
        labelHidden
        placeholder={free ? 'Write or dictate a message…' : 'Add details by typing or dictating (optional)…'}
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
        <Collapsible title="What the agent will receive">
          <CodeView code={preview.text} wrap />
        </Collapsible>
      ) : null}
      <Row justify="between" gap="xs" align="center" wrap>
        <Button size="sm" variant="ghost" disabled={pending} onPress={clearDraft}>
          {free ? 'Clear' : 'Cancel action'}
        </Button>
        <Button
          size="sm"
          variant="solid"
          disabled={problem !== null || 'refused' in preview}
          tooltip={problem ?? destination?.label ?? hint}
          onPress={() => submit(action, read(note))}
        >
          {pending ? 'Sending…' : label}
        </Button>
      </Row>
      {hint && !problem ? (
        <Text size="xs" muted truncate>{hint}</Text>
      ) : null}
      {!free && !snap.sessionLocked ? (
        <Text size="xs" muted>Sending this action locks the workspace to OpenSpec.</Text>
      ) : null}
    </Stack>
  )
}

function ActionCard({ snap, free = false }: { snap: WorkspaceSnapshot; free?: boolean }) {
  const start = snap.emptyStart
  const task = snap.task
  const procedures = task?.procedures ?? start?.procedures ?? []
  const action = free ? { kind: 'free' } as const : read(intent)
  const stage = PILOT_STEPS.find((entry) => entry.step === task?.step)?.label ?? 'Start'
  const problem = destinationBlocker()
  return (
    <Card>
      <Stack gap="sm">
        <Row align="center" justify="between" gap="xs" wrap>
          <Heading level={3}>{free ? 'Free chat' : `${stage} actions`}</Heading>
          <DestinationPicker header={false} />
        </Row>
        <ChatTitle />
        {problem && !read(sending) ? <Text tone="warning" size="xs">{problem}</Text> : null}
        {!free ? (
          <ProcedureDeck change={task?.change ?? null} procedures={procedures} blocker={procedureBlocker(snap)} />
        ) : null}
        {action ? <Composer snap={snap} action={action} /> : null}
        {free ? (
          <Button size="sm" variant="outline" icon="layers" disabled={read(sending)} onPress={() => toggleWorkflow(true)}>
            Enable OpenSpec workflow
          </Button>
        ) : start ? (
          <Stack gap="xs">
            {!start.hasOpenspecRoot ? <Text muted size="xs">OpenSpec is not initialized yet.</Text> : null}
            <Row gap="xs" align="center" wrap>
              <Text muted size="xs">Suggested change</Text>
              <Code>{start.suggestedSlug}</Code>
            </Row>
            {!snap.sessionLocked && snap.availableChanges.length > 0 ? (
              <Select
                label="Bind an existing active change"
                placeholder="Pick an unclaimed active change from openspec/changes…"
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
}) {
  if (props.checkpoints.length === 0) {
    return null
  }
  return (
    <Card
      title={`Points to review (${props.checkpoints.length})`}
      description="Pre-code coherence across specifications, design decisions, and task packages."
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
                      tooltip={props.chatBlocker ?? 'Prepare pointer in agent chat without sending Enter'}
                      onPress={() =>
                        targetChat(props.ref, checkpoint.targetFile!, checkpoint.targetItem ?? checkpoint.title)
                      }
                    >
                      To chat ↗
                    </Button>
                  ) : null}
                  {checkpoint.targetFile ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="edit"
                      onPress={() => editFile(props.ref, checkpoint.targetFile!)}
                    >
                      Open in editor
                    </Button>
                  ) : null}
                  {checkpoint.fixAction === 'update' ? (
                    <Button
                      size="xs"
                      variant="outline"
                      icon="refresh"
                      disabled={props.procBlocker !== null}
                      tooltip={props.procBlocker ?? 'Reconcile artifacts via OpenSpec update'}
                      onPress={() => prepare({ kind: 'procedure', change: props.ref.change, procedure: 'update' })}
                    >
                      Reconcile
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

function RequirementCard(props: { ref: ChangeRef; req: SpecRequirement; chatBlocker: string | null }) {
  const { req } = props
  return (
    <Card title={req.name} description={req.capability}>
      <Stack gap="xs">
        <Row gap="xs" wrap>
          <Badge tone={DELTA_TONE[req.delta]}>{req.delta}</Badge>
          {req.coveringTasks.length > 0 ? (
            <Badge tone="success">{`Covered by ${req.coveringTasks.join(', ')}`}</Badge>
          ) : (
            <Badge tone="warning">No task yet</Badge>
          )}
        </Row>
        {req.summary ? <Text size="xs">{req.summary}</Text> : null}
        {req.scenarios.length > 0 ? (
          <Collapsible title={`Scenarios (${req.scenarios.length})`} defaultOpen={false}>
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
            tooltip={props.chatBlocker ?? 'Prepare requirement pointer in agent chat'}
            onPress={() => targetChat(props.ref, req.file, `Requirement: ${req.name}`)}
          >
            To chat ↗
          </Button>
          <Button size="xs" variant="ghost" icon="edit" onPress={() => editFile(props.ref, req.file)}>
            Open in editor
          </Button>
        </Row>
      </Stack>
    </Card>
  )
}

function SpecsTab(props: { ref: ChangeRef; task: ActiveTaskView; chatBlocker: string | null }) {
  const { parsed } = props.task
  const hasProposal = Boolean(parsed.why) || parsed.declaredCapabilities.length > 0
  const hasDesign = parsed.decisions.length > 0 || parsed.openQuestions.length > 0
  const hasReqs = parsed.requirements.length > 0

  if (!hasProposal && !hasDesign && !hasReqs) {
    return props.task.archived ? (
      <EmptyState
        icon="check"
        title="Specifications delivered on branch"
        description="This change has been archived and its specifications live in openspec/specs/."
      />
    ) : (
      <EmptyState
        icon="book"
        title="No specifications yet"
        description="Use the procedure controls above to build proposal, specs, and design."
      />
    )
  }

  return (
    <Stack gap="sm">
      {hasProposal ? (
        <Card title="Proposal">
          <Stack gap="xs">
            {parsed.why ? <Text size="xs">{parsed.why}</Text> : null}
            {parsed.declaredCapabilities.length > 0 ? (
              <Row gap="xs" wrap>
                <Text size="xs" muted>Capabilities:</Text>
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
                tooltip={props.chatBlocker ?? 'Prepare proposal.md pointer in agent chat'}
                onPress={() => targetChat(props.ref, 'proposal.md', 'Proposal')}
              >
                To chat ↗
              </Button>
              <Button size="xs" variant="ghost" icon="edit" onPress={() => editFile(props.ref, 'proposal.md')}>
                Open in editor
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
            />
          ))
        : null}

      {hasDesign ? (
        <Card title="Design decisions & questions">
          <Stack gap="sm">
            {parsed.openQuestions.map((question, index) => (
              <Stack key={`q-${index}`} gap="xs">
                <Row gap="xs" align="center" wrap>
                  <Badge tone="warning">Open question</Badge>
                  <Text size="xs">{question.text}</Text>
                </Row>
                <Row gap="xs">
                  <Button
                    size="xs"
                    variant="outline"
                    icon="terminal"
                    disabled={props.chatBlocker !== null}
                    tooltip={props.chatBlocker ?? 'Discuss this open question in agent chat'}
                    onPress={() => targetChat(props.ref, question.source, question.text)}
                  >
                    To chat ↗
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
                    tooltip={props.chatBlocker ?? 'Prepare design decision pointer in agent chat'}
                    onPress={() => targetChat(props.ref, 'design.md', decision)}
                  >
                    To chat ↗
                  </Button>
                </Row>
              </Stack>
            ))}
            <Row gap="xs">
              <Button size="xs" variant="ghost" icon="edit" onPress={() => editFile(props.ref, 'design.md')}>
                Open in editor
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

function ChildWorkersCard({ workers }: { workers: ChildWorkerStatus[] }) {
  if (workers.length === 0) {
    return null
  }
  return (
    <Card title={`Parallel Orca workers (${workers.length})`}>
      <Stack gap="xs">
        {workers.map((worker) => (
          <Row key={worker.id} justify="between" align="center" gap="xs" wrap>
            <Row gap="xs" align="center" wrap>
              <Text size="xs" weight="medium">{worker.name}</Text>
              {worker.branch ? <Code>{worker.branch}</Code> : null}
            </Row>
            <Badge tone={WORKER_STATE_TONE[worker.state]}>{worker.state}</Badge>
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
}) {
  const { pkg } = props
  const done = pkg.tasks.filter((item) => item.done).length
  const title = pkg.title || 'Tasks'
  return (
    <Collapsible
      title={title}
      description={`${done} of ${pkg.tasks.length} done`}
      defaultOpen={done < pkg.tasks.length}
    >
      <Stack gap="xs">
        {pkg.covers.length > 0 ? (
          <Text size="xs" muted>{`Covers: ${pkg.covers.join(', ')}`}</Text>
        ) : null}
        {pkg.files.length > 0 ? (
          <Text size="xs" muted>{`Files: ${pkg.files.join(', ')}`}</Text>
        ) : null}
        {pkg.dependsOn.length > 0 ? (
          <Text size="xs" muted>{`Depends on: ${pkg.dependsOn.join(', ')}`}</Text>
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
                    label={`Run task ${shortId}`}
                    tooltip={props.procBlocker ?? 'Prepare this task in the actions panel'}
                    disabled={props.procBlocker !== null}
                    onPress={() => prepare({ kind: 'task', change: props.ref.change, task: item.text })}
                  />
                ) : null}
                <IconButton
                  icon="terminal"
                  size="sm"
                  variant="ghost"
                  label={`Target task ${shortId} in chat`}
                  tooltip={props.chatBlocker ?? 'Prepare task pointer in agent chat'}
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
}) {
  const packages = props.task.parsed.packages
  return (
    <Stack gap="sm">
      <ChildWorkersCard workers={props.task.childWorkers} />
      {packages.length === 0 ? (
        props.task.archived ? (
          <EmptyState
            icon="check"
            title="All tasks completed"
            description="This workspace task was archived on the branch."
          />
        ) : (
          <EmptyState icon="info" title="No tasks" description="tasks.md holds no checkbox list yet." />
        )
      ) : (
        <Stack gap="sm">
          <Row justify="end">
            <Button size="xs" variant="outline" icon="edit" onPress={() => editFile(props.ref, 'tasks.md')}>
              Open in editor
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

const spendColumns = (nameLabel: string) =>
  [
    { key: 'name', label: nameLabel },
    { key: 'runs', label: 'Runs', align: 'end' },
    { key: 'cost', label: 'Cost', align: 'end' }
  ] as const

const TASK_COLUMNS = [
  { key: 'task', label: 'Task' },
  { key: 'runs', label: 'Runs', align: 'end' },
  { key: 'cost', label: 'Cost', align: 'end' },
  { key: 'cacheRead', label: 'Cache read', align: 'end', hideBelow: 'md' },
  { key: 'output', label: 'Output', align: 'end', hideBelow: 'md' },
  { key: 'minutes', label: 'Minutes', align: 'end', hideBelow: 'sm' },
  { key: 'failedChecks', label: 'Failed checks', align: 'end', hideBelow: 'sm' },
  { key: 'escalated', label: 'Escalated', align: 'end', hideBelow: 'sm' }
] as const

const taskRows = (spends: Spend[]): TableRow[] =>
  spends.map((spend) => ({
    key: spend.key,
    cells: {
      task: spend.key,
      runs: spend.runs,
      cost: formatMoney(spend.costUsd),
      cacheRead: formatTokens(spend.cacheReadTokens),
      output: formatTokens(spend.outputTokens),
      minutes: formatMinutes(spend.durationMs),
      failedChecks: spend.checkFailures,
      escalated: spend.escalated
    }
  }))

const MODEL_COLUMNS = spendColumns('Model')
const AGENT_COLUMNS = spendColumns('Agent')

const totalText = (total: Spend): string => `${formatMoney(total.costUsd)} in ${total.runs} runs`

function ChangeRuns() {
  const detail = read(spendDetail)
  if (detail === null) {
    return <Spinner label="Reading agent runs" />
  }
  return (
    <Stack gap="md">
      <Text>{`Agent runs: ${totalText(detail.total)}`}</Text>
      <Table label="Agent runs by task" columns={TASK_COLUMNS} rows={taskRows(detail.byTask)} />
      <Table label="Agent runs by model" columns={MODEL_COLUMNS} rows={spendRows(detail.byModel, modelLabel)} />
      <Table label="Agent runs by agent type" columns={AGENT_COLUMNS} rows={spendRows(detail.byAgent, (key) => key)} />
    </Stack>
  )
}

const HISTORY_COLUMNS = [
  { key: 'month', label: 'Month' },
  { key: 'runs', label: 'Runs', align: 'end' },
  { key: 'cost', label: 'Cost', align: 'end' },
  { key: 'cumulative', label: 'Cumulative', align: 'end' },
  { key: 'models', label: 'Top models', hideBelow: 'md' }
] as const

function monthRows(history: SpendHistory): TableRow[] {
  let running = 0
  return history.months.map((month) => {
    running += month.total.costUsd
    return {
      key: month.month,
      cells: {
        month: month.month,
        runs: month.total.runs,
        cost: formatMoney(month.total.costUsd),
        cumulative: formatMoney(running),
        models: month.byModel
          .slice(0, MODELS_ON_CARD)
          .map((model) => `${modelLabel(model.key)} ${formatMoney(model.costUsd)}`)
          .join(', ')
      }
    }
  })
}

function SpendHistoryBlock() {
  const history = read(spendHistoryData)
  if (history === null) {
    return <Spinner label="Adding up agent runs" />
  }
  if (history.total.runs === 0) {
    return <Text muted size="xs">No agent runs found.</Text>
  }
  return (
    <Stack gap="sm">
      <Text>{`Agent spend, all changes: ${totalText(history.total)}`}</Text>
      <Table label="Spend by model" columns={MODEL_COLUMNS} rows={spendRows(history.byModel, modelLabel)} />
      <Table label="Spend by month" columns={HISTORY_COLUMNS} rows={monthRows(history)} />
    </Stack>
  )
}

function ActiveTaskCockpit({ snap, task }: { snap: WorkspaceSnapshot; task: ActiveTaskView }) {
  const workspaceId = snap.workspaceId!
  const ref: ChangeRef = { workspaceId, change: task.change }
  function inspectorBlocker(procedure: 'apply' | 'update'): string | null {
    const instruction = procedureInstruction(snap, procedure)
    return 'refused' in instruction ? instruction.refused : procedureBlocker(snap)
  }
  const chatBlocker = destinationBlocker()
  const progress = task.tasks.total > 0 ? Math.round((task.tasks.done / task.tasks.total) * 100) : 0
  const showing = read(activeTab)
  const tasksTabLabel = task.tasks.total > 0 ? `Tasks (${task.tasks.done}/${task.tasks.total})` : 'Tasks'

  return (
    <Stack gap="md">
      {snap.sealedNotice ? (
        <Callout tone="warning" icon="warning" title="Second change blocked in completed workspace">
          <Text size="xs">{snap.sealedNotice}</Text>
        </Callout>
      ) : null}

      {snap.workspaceSealed ? (
        <Callout tone="success" icon="check" title={`Workspace task completed (${task.change})`}>
          <Text size="xs">
            This workspace has completed its OpenSpec specification lifecycle. Starting a second OpenSpec task here is disabled — create a new Orca workspace for new work.
          </Text>
        </Callout>
      ) : null}

      <Card title={task.change}>
        <Stack gap="xs">
          <Row gap="xs" wrap>
            {task.archived ? <Badge tone="success">Archived on branch</Badge> : null}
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
              <Badge tone="accent">{`Workers: ${task.childWorkers.length}`}</Badge>
            ) : null}
            {task.tasks.total > 0 ? (
              <Text muted size="xs">{`${task.tasks.done} of ${task.tasks.total} tasks`}</Text>
            ) : !task.archived ? (
              <Text muted size="xs">No tasks yet</Text>
            ) : null}
          </Row>
          {task.tasks.total > 0 ? <Progress label={`${task.change} tasks`} labelHidden value={progress} /> : null}
          {task.resume ? <Text size="sm">{`Next: ${task.resume}`}</Text> : null}
          <PullRequestsBlock task={task} pending={snap.pullRequestsPending} />
          {task.spend ? <Text muted size="xs">{spendLine(task.spend)}</Text> : null}
        </Stack>
      </Card>

      <PointsToReview
        ref={ref}
        checkpoints={task.checkpoints}
        chatBlocker={chatBlocker}
        procBlocker={inspectorBlocker('update')}
      />

      <Tabs label="Inspector" value={showing} onChange={switchTab}>
        <Tab value="specs" label="Specs" icon="book">
          <SpecsTab ref={ref} task={task} chatBlocker={chatBlocker} />
        </Tab>
        <Tab value="tasks" label={tasksTabLabel} icon="check">
          <TasksTab ref={ref} task={task} procBlocker={inspectorBlocker('apply')} chatBlocker={chatBlocker} />
        </Tab>
        {task.spend !== null ? (
          <Tab value="runs" label="Agent runs" icon="bar-chart-3">
            <ChangeRuns />
          </Tab>
        ) : null}
      </Tabs>
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshot)
  const enabled = isOpenspecEnabled(snap)
  const ticket = snap?.task?.ticket ?? snap?.emptyStart?.ticket ?? null
  const heading = snap?.workspaceName ?? 'OpenSpec'
  const shown = read(spendShown)

  return (
    <Stack gap="md">
      {snap?.workspaceId ? <DestinationPicker header /> : null}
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
            <Button size="sm" variant={shown ? 'solid' : 'outline'} icon="bar-chart-3" onPress={toggleSpend}>
              Spend
            </Button>
          ) : null}
          <IconButton
            icon="refresh"
            size="sm"
            variant="ghost"
            label="Refresh"
            tooltip="Refresh workspace state"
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
      <PreparedChatSnippet />
      {snap?.spendEnabled && shown ? <SpendHistoryBlock /> : null}

      {!snap ? (
        read(failure) ? null : <Spinner label="Reading OpenSpec workspace state" />
      ) : !snap.workspaceId ? (
        snap.problems.length > 0 ? null : (
          <EmptyState
            icon="info"
            title="No workspace focused"
            description="Focus a local Orca workspace to use OpenSpec Pilot."
          />
        )
      ) : !enabled ? (
        <ActionCard snap={snap} free />
      ) : (
        <Stack gap="sm">
          <StepStepper current={snap.task?.step ?? 'start'} completed={snap.workspaceSealed} />
          {snap.preflight?.superpowers ? <PreflightBanners snap={snap} /> : null}
          {!snap.workspaceSealed ? <ActionCard snap={snap} /> : null}
          {!snap.preflight?.superpowers ? <PreflightBanners snap={snap} /> : null}
          {snap.task ? <ActiveTaskCockpit snap={snap} task={snap.task} /> : null}
        </Stack>
      )}
    </Stack>
  )
}
