import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Code,
  CodeView,
  Collapsible,
  EmptyState,
  Heading,
  host,
  IconButton,
  Link,
  Markdown,
  on,
  plugin,
  Progress,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  type IconName,
  type PanelContext,
  type TableRow,
  type Tone
} from 'orca'
import { SUPERPOWERS_BLOCK_REASON } from './changes'
import type {
  ActiveTaskView,
  ArtifactNode,
  ChangeRef,
  ChangeSpendDetail,
  Checkpoint,
  ChildWorkerStatus,
  DeltaKind,
  EmptyStartView,
  PilotStep,
  ProcedureAction,
  ProcedureId,
  PullRequest,
  SpecRequirement,
  Spend,
  SpendHistory,
  TaskPackage,
  WorkspaceMode,
  WorkspaceSnapshot
} from './protocol'
import { formatMinutes, formatMoney, formatTokens, MODELS_ON_CARD, modelLabel, spendLine } from './spend-format'

const REQUEST = { timeoutMs: 60_000 }

export const PILOT_STEPS: { step: PilotStep; index: number; label: string }[] = [
  { step: 'start', index: 1, label: 'Start' },
  { step: 'build-plan', index: 2, label: 'Build plan' },
  { step: 'review-plan', index: 3, label: 'Review plan' },
  { step: 'apply', index: 4, label: 'Implement' },
  { step: 'verify-finish', index: 5, label: 'Verify & MR' }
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

type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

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
  state: AgentState
  kind: string | null
}

const TABS = ['specs', 'tasks', 'files', 'runs'] as const
type TabId = (typeof TABS)[number]

const snapshot = atom<WorkspaceSnapshot | null>(null)
const failure = atom<string | null>(null)
const notice = atom<string | null>(null)
const agents = atom<AgentOption[]>([])
const contextName = atom<string | null>(null)
const agentChoice = atom('agent', '', { persist: 'workspace' })
const workspaceMode = atom('mode', '', { persist: 'workspace' })
const selectedChange = atom('selectedChange', '', { persist: 'workspace' })
const activeTab = atom<TabId>('specs')
const manualTabChange = atom<string | null>(null)
const filesChangeKey = atom<string | null>(null)
const files = atom<{ files: string[]; truncated: boolean } | null>(null)
const fileChoice = atom('')
const fileText = atom<string | null>(null)
const spendChangeKey = atom<string | null>(null)
const spendDetail = atom<ChangeSpendDetail | null>(null)
const spendShown = atom(false)
const spendHistoryData = atom<SpendHistory | null>(null)
const freeFilesOpen = atom(false)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function effectiveMode(snap: WorkspaceSnapshot | null): WorkspaceMode {
  const persisted = read(workspaceMode)
  if (persisted === 'pilot' || persisted === 'free') {
    return persisted
  }
  return snap?.defaultMode ?? 'pilot'
}

function defaultTabForStep(step: PilotStep): TabId {
  return step === 'apply' || step === 'verify-finish' ? 'tasks' : 'specs'
}

const chosenAgent = (): AgentOption | undefined => read(agents).find((agent) => agent.value === read(agentChoice))

function queryInput(fresh = false) {
  return {
    agent: chosenAgent()?.kind ?? null,
    selectedChange: read(selectedChange) || null,
    fresh
  }
}

async function chooseFile(ref: ChangeRef, path: string): Promise<void> {
  const key = `${ref.workspaceId}:${ref.change}`
  set(filesChangeKey, key)
  set(fileChoice, path)
  set(fileText, null)
  try {
    const { text } = await plugin.request('change.read', { ...ref, path }, REQUEST)
    if (read(fileChoice) === path && read(filesChangeKey) === key) {
      set(fileText, text ?? '')
    }
  } catch (error) {
    set(notice, messageOf(error))
  }
}

async function ensureFilesLoaded(ref: ChangeRef, force = false): Promise<void> {
  const key = `${ref.workspaceId}:${ref.change}`
  if (!force && read(filesChangeKey) === key && read(files) !== null) {
    return
  }
  set(filesChangeKey, key)
  if (force || read(files) === null) {
    set(files, null)
  }
  try {
    const listed = await plugin.request('change.files', ref, REQUEST)
    if (read(filesChangeKey) !== key) {
      return
    }
    set(files, listed)
    const currentChoice = read(fileChoice)
    const nextFile = currentChoice && listed.files.includes(currentChoice) ? currentChoice : listed.files[0]
    if (nextFile) {
      await chooseFile(ref, nextFile)
    } else {
      set(fileChoice, '')
      set(fileText, null)
    }
  } catch (error) {
    set(notice, messageOf(error))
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
  if (read(filesChangeKey) && read(filesChangeKey) !== key) {
    set(filesChangeKey, null)
    set(files, null)
    set(fileChoice, '')
    set(fileText, null)
  }
  if (read(spendChangeKey) && read(spendChangeKey) !== key) {
    set(spendChangeKey, null)
    set(spendDetail, null)
  }
  const showing = read(activeTab)
  if (showing === 'files' || (effectiveMode(next) === 'free' && read(freeFilesOpen))) {
    void ensureFilesLoaded(ref, forceReload)
  }
  if (showing === 'runs' && task.spend !== null) {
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
  try {
    const next = await plugin.request('workspace.pullRequests', queryInput(fresh), REQUEST)
    set(snapshot, next)
    syncTaskTabAndResources(next)
  } catch {
    const current = read(snapshot)
    if (current?.pullRequestsPending) {
      set(snapshot, { ...current, pullRequestsPending: false })
    }
  }
})

const loadWorkspace = singleFlight(async (fresh) => {
  let next: WorkspaceSnapshot
  try {
    next = await plugin.request('workspace.get', queryInput(fresh), REQUEST)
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
  void load(true)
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

async function loadAgents(): Promise<void> {
  try {
    const [{ agents: listed }, context] = await Promise.all([
      host.call('agents.list'),
      host.call('workspace.readContext')
    ])
    set(contextName, context?.displayName ?? null)
    const terminalTitles = new Map((context?.terminals ?? []).map((terminal) => [terminal.id, terminal.title]))
    const options = listed.flatMap((agent): AgentOption[] => {
      if (!agent.terminalId) {
        return []
      }
      const title = cleanTitle(terminalTitles.get(agent.terminalId) ?? agent.title)
      const named = title ? ` — "${title}"` : ''
      return [
        {
          value: agent.terminalId,
          label: `${agentKindLabel(agent.agent)}, ${AGENT_STATE_LABEL[agent.state]}${named}`,
          state: agent.state,
          kind: agent.agent
        }
      ]
    })
    set(agents, options)
    if (!options.some((option) => option.value === read(agentChoice))) {
      set(agentChoice, options.length === 1 ? options[0].value : '')
    }
  } catch {
    set(agents, [])
  }
}

function selectAgent(terminalId: string): void {
  set(agentChoice, terminalId)
  void load()
}

function chooseWorkspaceChange(change: string): void {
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
    const ref: ChangeRef = { workspaceId: snap.workspaceId, change: snap.task.change }
    if (next === 'files') {
      void ensureFilesLoaded(ref)
    } else if (next === 'runs' && snap.task.spend !== null) {
      void loadSpendDetail(ref)
    }
  }
}

async function editFile(ref: ChangeRef, path: string): Promise<void> {
  try {
    set(notice, (await plugin.request('change.edit', { ...ref, path }, REQUEST)).message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

async function runProcedure(workspaceId: string, change: string | null, procedure: ProcedureId): Promise<void> {
  try {
    const result = await plugin.request(
      'procedure.run',
      { workspaceId, change, procedure, terminalId: read(agentChoice) },
      REQUEST
    )
    set(notice, result.message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

async function runSingleTask(ref: ChangeRef, task: string): Promise<void> {
  try {
    const result = await plugin.request('task.run', { ...ref, task, terminalId: read(agentChoice) }, REQUEST)
    set(notice, result.message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

async function targetChat(ref: ChangeRef, file: string, item?: string | null): Promise<void> {
  try {
    const result = await plugin.request(
      'chat.target',
      { ...ref, file, item: item ?? null, terminalId: read(agentChoice) },
      REQUEST
    )
    set(notice, result.message)
  } catch (error) {
    set(notice, messageOf(error))
  }
}

const SETTLED_AGENT_STATES = new Set(['waiting', 'done'])

export const RECHECK_MS = 30_000

async function bootstrap(): Promise<void> {
  await loadAgents()
  await load()
}

export function setup(ctx: PanelContext): void {
  void bootstrap()
  const recheck = setInterval(() => {
    if (read(ctx.visible)) {
      void load()
    }
  }, RECHECK_MS)
  ctx.subscriptions.push(
    { dispose: () => clearInterval(recheck) },
    plugin.on('board.changed', () => {
      void load(true)
      if (read(spendShown)) {
        void loadSpendHistory()
      }
    }),
    on('workspace.changed', () => {
      set(manualTabChange, null)
      set(filesChangeKey, null)
      set(files, null)
      set(fileChoice, '')
      set(fileText, null)
      set(spendChangeKey, null)
      set(spendDetail, null)
      set(notice, null)
      void bootstrap()
    }),
    on('agent.status.changed', ({ state }) => {
      void loadAgents().then(() => {
        if (SETTLED_AGENT_STATES.has(state)) {
          void load()
        }
      })
    })
  )
}

function terminalBlocker(): string | null {
  const agent = chosenAgent()
  if (!agent) {
    return 'Pick an agent first'
  }
  return READY_AGENT_STATES.has(agent.state)
    ? null
    : `The agent is ${AGENT_STATE_LABEL[agent.state]}; wait until it stops`
}

function procedureBlocker(snap: WorkspaceSnapshot): string | null {
  if (snap.preflight?.superpowers) {
    return SUPERPOWERS_BLOCK_REASON
  }
  return terminalBlocker()
}

function AgentPicker({ workspaceName }: { workspaceName: string | null }) {
  const options = read(agents)
  const name = workspaceName ?? read(contextName)
  const here = name ? `"${name}"` : 'this workspace'
  if (options.length === 0) {
    return <Text muted size="xs">{`No agent runs in ${here}; start one in Orca to dispatch procedures or chat pointers.`}</Text>
  }
  const blocker = read(agentChoice) ? terminalBlocker() : null
  return (
    <Stack gap="xs">
      <Select
        label={`Target agent in ${here}`}
        value={read(agentChoice)}
        placeholder="Pick an agent of this workspace"
        options={options.map(({ value, label }) => ({ value, label }))}
        onChange={selectAgent}
      />
      {blocker ? <Text muted size="xs">{blocker}</Text> : null}
    </Stack>
  )
}

function PreflightBanners({ snap }: { snap: WorkspaceSnapshot }) {
  const preflight = snap.preflight
  if (!preflight) {
    return null
  }
  if (preflight.superpowers) {
    return (
      <Callout tone="warning" icon="warning" title="Superpowers is active for this agent">
        <Stack gap="xs">
          <Text size="xs">
            {`Detected in ${preflight.superpowers.source}. Disable Superpowers before running OpenSpec Pilot procedures, or switch this workspace to Free chat.`}
          </Text>
          <CodeView code={preflight.superpowers.remediation} language="sh" wrap />
          <Row gap="xs" wrap>
            <Button size="sm" variant="outline" onPress={() => set(workspaceMode, 'free')}>
              Switch to Free chat
            </Button>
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

function StepStepper({ current }: { current: PilotStep }) {
  const activeIndex = PILOT_STEPS.find((entry) => entry.step === current)?.index ?? 1
  return (
    <Row gap="xs" wrap>
      {PILOT_STEPS.map((entry) => {
        const done = entry.index < activeIndex
        const here = entry.index === activeIndex
        const tone: Tone = done ? 'success' : here ? 'accent' : 'neutral'
        const suffix = done ? ' ✓' : ''
        return (
          <Badge key={entry.step} tone={tone}>
            {`${entry.index}. ${entry.label}${suffix}`}
          </Badge>
        )
      })}
    </Row>
  )
}

function ProcedureDeck(props: {
  workspaceId: string
  change: string | null
  procedures: ProcedureAction[]
  blocker: string | null
}) {
  if (props.procedures.length === 0) {
    return null
  }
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
              variant={action.primary ? 'solid' : 'outline'}
              disabled={reason !== null}
              tooltip={reason ?? `Sends ${action.previewCommand}`}
              onPress={() => runProcedure(props.workspaceId, props.change, action.id)}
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

function EmptyStartCard(props: {
  workspaceId: string
  start: EmptyStartView
  availableChanges: string[]
  blocker: string | null
}) {
  return (
    <Card
      title="Start workspace task"
      description={
        props.start.hasOpenspecRoot
          ? 'No OpenSpec change is bound to this workspace yet. Explore decisions or create the change below.'
          : 'OpenSpec is not initialized in this repository yet.'
      }
    >
      <Stack gap="sm">
        <Row gap="xs" align="center" wrap>
          <Text muted size="xs">Suggested change:</Text>
          <Code>{props.start.suggestedSlug}</Code>
        </Row>
        <ProcedureDeck
          workspaceId={props.workspaceId}
          change={null}
          procedures={props.start.procedures}
          blocker={props.blocker}
        />
        {props.availableChanges.length > 0 ? (
          <Select
            label="Bind an existing active change"
            placeholder="Pick an active change from openspec/changes…"
            value={read(selectedChange)}
            options={props.availableChanges.map((name) => ({ value: name, label: name }))}
            onChange={chooseWorkspaceChange}
          />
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
                      Open file
                    </Button>
                  ) : null}
                  {checkpoint.fixAction === 'update' ? (
                    <Button
                      size="xs"
                      variant="outline"
                      icon="refresh"
                      disabled={props.procBlocker !== null}
                      tooltip={props.procBlocker ?? 'Reconcile artifacts via OpenSpec update'}
                      onPress={() => runProcedure(props.ref.workspaceId, props.ref.change, 'update')}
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

function OverviewAndSpecsTab(props: { ref: ChangeRef; task: ActiveTaskView; chatBlocker: string | null }) {
  const { parsed } = props.task
  const hasProposal = Boolean(parsed.why) || parsed.declaredCapabilities.length > 0
  const hasDesign = parsed.decisions.length > 0 || parsed.openQuestions.length > 0
  const hasReqs = parsed.requirements.length > 0

  if (!hasProposal && !hasDesign && !hasReqs) {
    return (
      <EmptyState
        icon="book"
        title="No specifications yet"
        description="Run Explore, Start step by step, or Draft full plan to build proposal, specs, and design."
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
                Open design.md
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
                    tooltip={props.procBlocker ?? 'Send this task alone to the agent'}
                    disabled={props.procBlocker !== null}
                    onPress={() => runSingleTask(props.ref, item.text)}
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
        <EmptyState icon="info" title="No tasks" description="tasks.md holds no checkbox list yet." />
      ) : (
        <Stack gap="sm">
          <Row justify="end">
            <Button size="xs" variant="outline" icon="edit" onPress={() => editFile(props.ref, 'tasks.md')}>
              Open tasks.md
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

function FilesTab({ change }: { change: ChangeRef }) {
  const listed = read(files)
  const path = read(fileChoice)
  const text = read(fileText)
  return (
    <Stack gap="md">
      {listed === null ? (
        <Spinner label="Listing files" />
      ) : listed.files.length === 0 ? (
        <EmptyState icon="info" title="No markdown files" />
      ) : (
        <Row gap="xs" align="end" justify="between" wrap>
          <Select
            label="File"
            value={path}
            options={listed.files.map((file) => ({ value: file, label: file }))}
            onChange={(value) => chooseFile(change, value)}
          />
          {path ? (
            <Button size="sm" variant="outline" icon="edit" onPress={() => editFile(change, path)}>
              Open in editor
            </Button>
          ) : null}
        </Row>
      )}
      {listed?.truncated ? <Text muted size="xs">Only the first files are listed.</Text> : null}
      {path && text === null ? <Spinner label="Reading the file" /> : null}
      {text !== null ? <Markdown content={text} /> : null}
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
  const procBlocker = procedureBlocker(snap)
  const chatBlocker = terminalBlocker()
  const progress = task.tasks.total > 0 ? Math.round((task.tasks.done / task.tasks.total) * 100) : 0
  const showing = read(activeTab)

  return (
    <Stack gap="md">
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
            <Text muted size="xs">
              {task.tasks.total > 0 ? `${task.tasks.done} of ${task.tasks.total} tasks` : 'No tasks yet'}
            </Text>
          </Row>
          {task.tasks.total > 0 ? <Progress label={`${task.change} tasks`} labelHidden value={progress} /> : null}
          {task.resume ? <Text size="sm">{`Next: ${task.resume}`}</Text> : null}
          <PullRequestsBlock task={task} pending={snap.pullRequestsPending} />
          {task.spend ? <Text muted size="xs">{spendLine(task.spend)}</Text> : null}
          <ProcedureDeck
            workspaceId={workspaceId}
            change={task.change}
            procedures={task.procedures}
            blocker={procBlocker}
          />
        </Stack>
      </Card>

      <PointsToReview
        ref={ref}
        checkpoints={task.checkpoints}
        chatBlocker={chatBlocker}
        procBlocker={procBlocker}
      />

      <Tabs label="Inspector" value={showing} onChange={switchTab}>
        <Tab value="specs" label="Overview & Specs" icon="book">
          <OverviewAndSpecsTab ref={ref} task={task} chatBlocker={chatBlocker} />
        </Tab>
        <Tab value="tasks" label="Tasks" icon="check">
          <TasksTab ref={ref} task={task} procBlocker={procBlocker} chatBlocker={chatBlocker} />
        </Tab>
        <Tab value="files" label="Files" icon="file-text">
          <FilesTab change={ref} />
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

function FreeChatView({ snap }: { snap: WorkspaceSnapshot }) {
  const ref =
    snap.workspaceId && snap.task ? { workspaceId: snap.workspaceId, change: snap.task.change } : null
  return (
    <Stack gap="md">
      <Card
        title="Free chat"
        description="OpenSpec Pilot is off for this workspace. Use the terminal freely without Superpowers checks or procedure gates."
      >
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="layers" onPress={() => set(workspaceMode, 'pilot')}>
            Switch to OpenSpec Pilot
          </Button>
        </Row>
      </Card>
      {ref ? (
        <Collapsible
          title={`Change files (${ref.change})`}
          description="Read-only markdown viewer"
          open={read(freeFilesOpen)}
          onChange={(open) => {
            set(freeFilesOpen, open)
            if (open) {
              void ensureFilesLoaded(ref)
            }
          }}
        >
          <FilesTab change={ref} />
        </Collapsible>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshot)
  const mode = effectiveMode(snap)
  const ticket = snap?.task?.ticket ?? snap?.emptyStart?.ticket ?? null
  const heading = snap?.workspaceName ?? read(contextName) ?? 'OpenSpec'
  const shown = read(spendShown)

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs" wrap>
        <Row gap="xs" align="center" wrap>
          <Heading>{heading}</Heading>
          {snap?.branch ? <Badge tone="neutral">{snap.branch}</Badge> : null}
          {ticket ? (
            ticket.url ? <Link href={ticket.url}>{ticket.key}</Link> : <Badge tone="accent">{ticket.key}</Badge>
          ) : null}
        </Row>
        <Row gap="xs" align="center" wrap>
          <Select
            label="Workspace mode"
            labelHidden
            value={mode}
            options={[
              { value: 'pilot', label: 'OpenSpec Pilot' },
              { value: 'free', label: 'Free chat' }
            ]}
            onChange={(value) => set(workspaceMode, value === 'free' ? 'free' : 'pilot')}
          />
          {snap?.spendEnabled ? (
            <Button size="sm" variant={shown ? 'solid' : 'outline'} icon="bar-chart-3" onPress={toggleSpend}>
              Spend
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" icon="refresh" onPress={refresh}>
            Refresh
          </Button>
        </Row>
      </Row>

      {read(failure) ? <Text tone="danger">{read(failure)}</Text> : null}
      {snap?.problems.map((problem) => (
        <Callout key={problem} tone="warning">
          {problem}
        </Callout>
      ))}
      {read(notice) ? <Text muted size="xs">{read(notice)}</Text> : null}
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
      ) : mode === 'free' ? (
        <FreeChatView snap={snap} />
      ) : (
        <Stack gap="md">
          {snap.task && snap.availableChanges.length > 1 ? (
            <Select
              label="Active change in this workspace"
              value={snap.task.change}
              options={snap.availableChanges.map((name) => ({ value: name, label: name }))}
              onChange={chooseWorkspaceChange}
            />
          ) : null}
          <AgentPicker workspaceName={snap.workspaceName} />
          <PreflightBanners snap={snap} />
          <StepStepper current={snap.task?.step ?? 'start'} />
          {snap.task ? (
            <ActiveTaskCockpit snap={snap} task={snap.task} />
          ) : snap.emptyStart ? (
            <EmptyStartCard
              workspaceId={snap.workspaceId}
              start={snap.emptyStart}
              availableChanges={snap.availableChanges}
              blocker={procedureBlocker(snap)}
            />
          ) : null}
        </Stack>
      )}
    </Stack>
  )
}
