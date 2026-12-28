import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import type { HostMethods } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import * as pilot from '../support/pilot'
import { fakeFiles } from '../support/fake-files'
import { planRevision, register } from '../../src/worker/handlers'
import { en, t } from '../../src/shared/i18n/index'
import type { AgentState, ChatFocus, SendMessage, WorkspaceLockRecord, WorkspaceSnapshot } from '../../src/shared/protocol'

const panel = { setup: pilot.setup, default: pilot.FullPanel }

const PATH = '/work/app'
const HOME = '/home/dev'
const CHANGE = `${PATH}/openspec/changes/proj-7-dark-mode`

const BOARD_JSON = JSON.stringify({
  resumeLine: '^Next:',
  ticket: { pattern: '^proj-(\\d+)', key: 'PROJ-$1', url: 'https://tracker.example.com/browse/{ticket}' }
})

const PROPOSAL_MD = `# Proposal

## Why

Keep the editor readable at night.

## Capabilities

### New Capabilities
- \`dark-theme\`: Theme tokens and toggle persistence.
`

const SPEC_MD = `# Spec Delta

## Purpose

Controls dark theme switching and persistence across sessions.

## ADDED Requirements

### Requirement: Persist theme selection
The system SHALL persist the chosen theme across reloads.

#### Scenario: Reload keeps dark theme
- **WHEN** the user enables dark theme and reloads
- **THEN** the dark theme stays active
`

const DESIGN_MD = `# Design

## Decisions
- **CSS variables**: Swap theme tokens at root.

## Open Questions
- Should high-contrast follow OS settings automatically?
`

const TASKS_MD = `Next: wire the toggle

## 1. Theme Tokens
Covers: dark-theme/Persist theme selection
Files: src/theme.ts, src/theme.test.ts
Depends on: none

- [x] 1.1 Add token palette and verify unit tests pass
- [ ] 1.2 Wire persistence and verify reload test passes
`

const BASE_SKILLS: Record<string, string> = {
  [`${HOME}/.agents/skills/openspec-explore/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-new-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-continue-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-propose/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-ff-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-update-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-apply-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-verify-change/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-sync-specs/SKILL.md`]: '',
  [`${HOME}/.agents/skills/openspec-archive-change/SKILL.md`]: ''
}

const TREE: Record<string, string> = {
  ...BASE_SKILLS,
  [`${PATH}/openspec/board.json`]: BOARD_JSON,
  [`${CHANGE}/proposal.md`]: PROPOSAL_MD,
  [`${CHANGE}/specs/dark-theme/spec.md`]: SPEC_MD,
  [`${CHANGE}/design.md`]: DESIGN_MD,
  [`${CHANGE}/tasks.md`]: TASKS_MD,
  [`${PATH}/openspec/changes/proj-8-other/proposal.md`]: '# Other'
}

const BRANCH_PR_JSON = JSON.stringify([
  {
    number: 14,
    state: 'OPEN',
    isDraft: false,
    title: 'PROJ-7: dark mode toggle',
    url: 'https://github.com/example-org/app/pull/14',
    headRepository: { name: 'app' },
    headRepositoryOwner: { login: 'example-org' }
  }
])

interface SetupOptions {
  workspaceId?: string
  unfocused?: boolean
  listTruncated?: boolean
  hostId?: string
  focusedId?: () => string
  tab?: (workspace: string) => ChatFocus
  agent?: string
  noAgent?: boolean
  rejectStorage?: () => boolean
  rejectTerminal?: boolean
  agentState?: AgentState
  terminalId?: string | null
  branch?: string
  displayName?: string
  tree?: Record<string, string>
  // A mapped copy of the record type: storage takes JSON, which an interface is not.
  storage?: Record<string, Pick<WorkspaceLockRecord, keyof WorkspaceLockRecord>>
  settings?: Record<string, boolean | string>
  commandResponder?: (command: string, args: string[]) => string | null
  extraWorkspaces?: {
    id: string
    kind: 'worktree' | 'folder'
    name: string
    projectId?: string | null
    path: string
    branch: string | null
    hostId: string | null
    status?: {
      state: 'working' | 'permission' | 'done' | 'active' | 'inactive'
      unread: boolean
      terminalCount: number
      lastActivityAt: number | null
    }
  }[]
}

const response = (result: unknown) => JSON.stringify({ ok: true, result })
const chat = (agent: string, orcaSessionId: string, state: AgentState = 'waiting') => ({
  kind: 'chat', agent, title: 'Plan', state, hostId: 'local', worktreeId: `p1::${PATH}`, orcaSessionId
})
const accepted = (orcaSessionId: string) => response({
  status: 'accepted', receipt: { orcaSessionId, requestId: 'request-1', delivery: 'admitted_queued' }
})

function defaultResponder(command: string, args: string[]): string | null {
  if (args[0] === 'agent' && args[1] === 'list') return response({ agents: [] })
  if (command === 'openspec' && args[0] === '--version') {
    return '2.4.1\n'
  }
  if (command === 'openspec' && args[0] === 'status') {
    return null
  }
  if (command === 'openspec' && args[0] === 'validate') {
    return JSON.stringify({
      items: [{ id: args[1], type: 'change', valid: true, issues: [] }]
    })
  }
  if (command === 'git' && args[0] === 'remote') {
    return 'https://github.com/example-org/app.git\n'
  }
  if (command === 'git') {
    return ''
  }
  if (command === 'gh' && args[0] === 'pr' && args[1] === 'list') {
    return BRANCH_PR_JSON
  }
  return null
}

function setUp(options: SetupOptions = {}) {
  const runs: string[][] = []
  const watchers: { path: string; onChange: () => void; stopped: boolean }[] = []
  const branch = options.branch ?? 'feat/proj-7-dark-mode'
  const displayName = options.displayName ?? 'PROJ-7'
  const agent = options.agent ?? 'claude'
  const terminalId = options.noAgent ? null : options.terminalId === undefined ? 't1' : options.terminalId
  const agentState = options.agentState ?? (terminalId ? 'done' : 'waiting')
  const responder = options.commandResponder ?? defaultResponder

  const host = mockHost({
    storage: options.storage,
    settings: options.settings,
    results: {
      ...(options.rejectStorage ? { 'storage.set': () => {
        if (options.rejectStorage?.()) throw new Error('Storage unavailable')
        return { ok: true } as const
      } } : {}),
      'workspace.readContext': () => options.unfocused ? null : ({
        workspaceId: options.focusedId?.() ?? options.workspaceId ?? 'w1',
        branch,
        displayName,
        terminals: terminalId ? [{ id: terminalId, title: agent }] : []
      }),
      'workspace.list': {
        workspaces: [
          {
            id: options.workspaceId ?? 'w1',
            kind: 'worktree',
            name: displayName,
            projectId: 'p1',
            path: PATH,
            branch,
            hostId: options.hostId ?? 'local'
          },
          ...(options.extraWorkspaces ?? [])
        ],
        truncated: options.listTruncated ?? false
      },
      'agents.list': {
        agents: options.noAgent ? [] : [
          {
            terminalId,
            title: agent,
            agent,
            state: agentState,
            stateStartedAt: 0,
            sessionId: terminalId ? null : 'sess-chat-1'
          }
        ]
      },
      'terminal.sendText': { accepted: !options.rejectTerminal },
      'terminal.focus': { focused: true },
      'editor.open': { opened: true }
    }
  })

  const io = {
    readFocus: async (workspace: string): Promise<ChatFocus> => options.tab?.(workspace) ??
      (terminalId ? { kind: 'outside' } : { kind: 'chat', sessionId: 'orca-chat-1' }),
    ...fakeFiles(options.tree ?? TREE),
    homeDir: HOME,
    run: async (command: string, args: string[]) => {
      runs.push([command, ...args])
      if (args[0] === 'agent' && !options.commandResponder && !terminalId) {
        if (args[1] === 'list') return response({ agents: [chat(agent, 'orca-chat-1', agentState)] })
        if (args[1] === 'send') return accepted('orca-chat-1')
      }
      return responder(command, args)
    },
    watch: (path: string, onChange: () => void) => {
      const watcher = { path, onChange, stopped: false }
      watchers.push(watcher)
      return () => {
        watcher.stopped = true
      }
    }
  }
  const main = { default: (orca: OrcaWorkerApi) => register(orca, io) }
  return { host, runs, main, watchers }
}

test('resolves the focused workspace task by name without locking, parses specs/design/packages, and looks up branch PRs asynchronously', async () => {
  const { host, runs, main, watchers } = setUp({
    extraWorkspaces: [
      {
        id: 'w-child-1',
        kind: 'worktree',
        name: 'proj-7-pkg1',
        projectId: 'p1',
        path: '/work/app-pkg1',
        branch: 'feat/proj-7-dark-mode-pkg1',
        hostId: 'local',
        status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: null }
      }
    ]
  })
  const worker = await mountWorker(main, { host })
  const first = await worker.request('workspace.get', undefined)
  assert.equal(first.openspecByDefault, true)
  assert.equal(first.sessionLocked, false)
  assert.equal(first.matchedBy, 'name')
  assert.equal(first.workspaceSealed, false)
  assert.equal(first.task?.change, 'proj-7-dark-mode')
  assert.equal(first.task?.step, 'apply')
  assert.equal(first.task?.resume, 'wire the toggle')
  assert.equal(first.task?.ticket?.key, 'PROJ-7')
  assert.equal(first.pullRequestsPending, true)
  assert.equal(first.task?.parsed.requirements.length, 1)
  assert.deepEqual(first.task?.parsed.requirements[0].coveringTasks, ['1.1', '1.2'])
  assert.equal(first.task?.checkpoints.some((c) => c.title === 'Open question to settle'), true)
  assert.deepEqual(first.task?.childWorkers, [
    { id: 'w-child-1', name: 'proj-7-pkg1', branch: 'feat/proj-7-dark-mode-pkg1', state: 'working' }
  ])
  assert.equal(runs.some((cmd) => cmd[0] === 'gh'), false)
  assert.deepEqual(watchers.map((w) => w.path), [`${PATH}/openspec/changes`])
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)

  const withPrs = await worker.request('workspace.pullRequests', undefined)
  assert.equal(withPrs.pullRequestsPending, false)
  assert.equal(withPrs.task?.pullRequests?.[0]?.number, 14)
  assert.equal(withPrs.task?.step, 'apply')
  assert.equal(withPrs.task?.procedures[0].id, 'apply')
  assert.equal(withPrs.task?.pullRequests?.[0]?.url, 'https://github.com/example-org/app/pull/14')
  await worker.deactivate()
})

test('a reviewed plan with no checked task is in Implement once workers are dispatched for it', async () => {
  const tree = { ...TREE, [`${CHANGE}/tasks.md`]: TASKS_MD.replace('[x]', '[ ]') }
  const stageWith = async (extraWorkspaces: SetupOptions['extraWorkspaces']) => {
    const { host, main } = setUp({ tree, extraWorkspaces })
    const worker = await mountWorker(main, { host })
    const { task } = await worker.request('workspace.get', undefined)
    await worker.deactivate()
    return { tasks: task?.tasks, step: task?.step, actions: task?.procedures.map((action) => action.label) }
  }
  const worker = (name: string, projectId: string, state: 'working' | 'inactive') => ({
    id: `w-${name}`, kind: 'worktree' as const, name, projectId, path: `/work/${name}`,
    branch: name, hostId: 'local', status: { state, unread: false, terminalCount: 1, lastActivityAt: null }
  })
  assert.deepEqual(await stageWith([]), {
    tasks: { done: 0, total: 2 },
    step: 'review-plan',
    actions: ['Start implementation', 'Check plan coherence', 'Clarify decisions']
  })
  // Workers in other repositories count, and so does one whose agent has stopped: its branch is not merged yet.
  for (const state of ['working', 'inactive'] as const) {
    assert.deepEqual(await stageWith([worker('proj-7-dark-mode-1-tokens', 'p2', state)]), {
      tasks: { done: 0, total: 2 },
      step: 'apply',
      actions: ['Continue implementation', 'Reconcile plan']
    })
  }
  // A workspace of another change is nobody's worker here.
  assert.equal((await stageWith([worker('proj-8-other-1-tokens', 'p1', 'working')])).step, 'review-plan')
})

test('the Russian panel follows worker findings and names the active procedure through verification', async () => {
  const tree = { ...TREE }
  const { main, host, runs } = setUp({ tree })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { locale: 'ru-RU', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input)
  } }) })
  try {
    const inspector = { label: 'Инспектор' }
    const refresh = () => view.press({ label: 'Обновить' })
    const ready = { text: 'Все задачи выполнены. Можно переходить к приёмке.' }
    assert.equal(view.find(ready), null)
    assert.equal(view.find({ type: 'Text', text: 'Код' })?.props.tone, 'success')
    assert.ok(view.find({ type: 'Tab', label: 'Замечания (1)' }))
    await view.select(inspector, 'review')
    assert.ok(view.find({ text: /Открытый вопрос/ }))
    assert.ok(view.find({ text: /Should high-contrast follow OS settings/ }))
    tree[`${CHANGE}/design.md`] = '# Design'
    tree[`${CHANGE}/tasks.md`] = TASKS_MD.replace('[ ]', '[x]')
    await refresh()
    assert.equal(view.find({ type: 'Text', text: 'Приёмка' })?.props.tone, 'success')
    assert.equal(view.find({ type: 'Tab', label: /Замечания/ }), null)
    assert.equal(view.valueOf(inspector), 'tasks')
    assert.ok(view.find(ready))
    await view.press({ text: 'Завершить и архивировать' })
    assert.equal(view.find({ text: 'Завершить и архивировать' })?.props.icon, 'flag')
    assert.equal(view.find({ text: 'Проверить по спекам' })?.props.icon, 'check')
    assert.ok(view.find({ text: 'Выбрано · Завершить и архивировать' }))
    const field = { label: 'Дополнительные указания' }
    await view.type(field, 'Проверь тесты')
    tree[`${CHANGE}/tasks.md`] = TASKS_MD
    await refresh()
    assert.equal(view.find(ready), null)
    assert.equal(view.find({ text: /Выбрано ·/ }), null)
    assert.ok(view.find({ text: /Проверьте текст и выберите доступное действие/ }))
    assert.equal(view.valueOf(field), 'Проверь тесты')
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(runs.some(row => row[2] === 'send'), false)
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('a live panel follows a single change from locked Scope to the last task with an early PR', async () => {
  const tree: Record<string, string> = {
    ...BASE_SKILLS, [`${PATH}/openspec/board.json`]: BOARD_JSON, [`${CHANGE}/.openspec.yaml`]: 'schema: spec-driven'
  }
  let valid = false
  let focus: ChatFocus = { kind: 'terminal', paneKey: 'tab:first' }
  const tasksFile = `${CHANGE}/tasks.md`
  const { main, host, runs } = setUp({
    tree, tab: () => focus,
    storage: { 'workspace-lock:w1': { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: null } },
    commandResponder(cmd, args) {
      if (args[0] === 'agent' && args[1] === 'list') return response({ agents: [{
        kind: 'terminal', hostId: 'local', worktreeId: `p1::${PATH}`, terminalHandle: 't1', paneKey: 'tab:first'
      }] })
      if (cmd === 'openspec' && args[0] === 'validate' && !valid) {
        const message = tree[tasksFile] ? 'Scenario lacks THEN step' : 'Change must have at least one delta. No deltas found.'
        return JSON.stringify({ items: [{ valid: false, issues: [{ level: 'ERROR', path: 'file', message }] }] })
      }
      return defaultResponder(cmd, args)
    }
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { host: mockHost({ requests: {
    'chat.context': () => worker.request('chat.context', undefined),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  try {
    const refresh = () => view.press({ label: 'Refresh' })
    const inspector = { label: 'Inspector' }
    const field = { label: 'Additional instructions' }
    const tabs = () => view.findAll({ type: 'Tab' }).map(tab => tab.label)
    const taskMarks = () => view.findAll({ testId: 'task-state' }).map(mark => mark.text)
    const readiness = { text: 'All tasks complete. Ready for verification.' }
    assert.ok(view.find({ text: '🔒 OpenSpec' }))
    assert.ok(view.find({ text: 'Scope actions' }))
    assert.equal(view.find({ text: 'Scope ✓' }), null)
    // The early request stands on a tab of its own from the start.
    assert.deepEqual(tabs(), ['Specs', 'Tasks', 'PR (1)'])
    // A stage action would leave at once here, so the note goes in through the composer.
    await view.press({ text: 'Add instructions…' })
    assert.ok(view.find({ text: 'Selected action · Next artifact: proposal' }))
    await view.type(field, 'Keep accessible colors')
    tree[`${CHANGE}/proposal.md`] = PROPOSAL_MD
    await refresh()
    assert.ok(view.find({ text: 'Build plan actions' }))
    assert.ok(view.find({ text: 'Scope ✓' }))
    assert.equal(view.find({ text: 'Send to terminal' })?.disabled, true)
    assert.equal(view.valueOf(field), 'Keep accessible colors')

    tree[`${CHANGE}/design.md`] = '# Design'
    tree[`${CHANGE}/specs/dark-theme/spec.md`] = SPEC_MD
    tree[tasksFile] = TASKS_MD.replace('[x]', '[ ]') + '\n~~~md\n- [ ] example\n~~~\n<!-- - [x] comment -->\n'
    await refresh()
    assert.ok(view.find({ text: 'Review plan actions' }))
    assert.ok(view.find({ text: '0 of 2 tasks' }))
    assert.equal(view.find({ text: 'Start implementation' })?.disabled, true)
    assert.deepEqual(tabs(), ['Specs', 'Tasks', 'PR (1)', 'Review (1)'])
    await view.press({ text: 'Review 1 blocking issue' })
    assert.equal(view.valueOf(inspector), 'review')
    assert.ok(view.find({ text: /Scenario lacks THEN step/ }))
    valid = true
    await refresh()
    assert.deepEqual(tabs(), ['Specs', 'Tasks', 'PR (1)'])
    assert.equal(view.valueOf(inspector), 'specs')
    assert.equal(view.find({ text: 'Send to terminal' })?.disabled, true)
    await view.press({ text: 'Start implementation' })
    assert.equal(view.valueOf(field), 'Keep accessible colors')
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    await view.press({ text: 'Send to terminal' })
    assert.ok(view.find({ type: 'Card', text: /Sent to terminal/ }))
    assert.equal(view.find(field), null)
    focus = { kind: 'terminal', paneKey: 'tab:second' }
    await refresh()
    assert.ok(view.find({ text: 'Switch to the Claude terminal' }))
    assert.equal((await worker.request('workspace.reset', { workspaceId: 'w1' })).reset, false)
    focus = { kind: 'terminal', paneKey: 'tab:first' }
    tree[tasksFile] = tree[tasksFile].replace('[ ] 1.1', '[x] 1.1')
    await refresh()
    assert.ok(view.find({ text: 'Implement actions' }))
    assert.deepEqual(tabs(), ['Specs', 'Tasks', 'PR (1)'])
    assert.equal(view.valueOf(inspector), 'tasks')
    assert.deepEqual(taskMarks(), ['✓', '☐'])
    assert.equal(view.find(readiness), null)
    // Once implementation runs, continuing it needs no review: the first press sends.
    await view.press({ text: 'Continue implementation' })
    assert.ok(view.find({ text: 'Continue implementation · Sent to terminal.' }))
    assert.equal(view.find(field), null)
    assert.equal(host.callsOf('terminal.sendText').length, 2)
    tree[tasksFile] = tree[tasksFile].replace('[ ] 1.2', '[x] 1.2')
    await refresh()
    assert.ok(view.find({ text: 'Verify & MR actions' }))
    assert.ok(view.find({ text: '2 of 2 tasks' }))
    assert.deepEqual(taskMarks(), ['✓', '✓'])
    assert.ok(view.find(readiness))
    assert.equal(host.callsOf('terminal.sendText').length, 2)
    assert.equal(runs.filter(row => row[2] === 'send').length, 0)
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('a bound Scope can continue only the selected plan, including after an external edit', async () => {
  let done = false
  const { main, host } = setUp({
    tree: { ...BASE_SKILLS, [`${CHANGE}/.openspec.yaml`]: 'schema: spec-driven' },
    storage: { 'workspace-lock:w1': { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: null } },
    commandResponder: (cmd, args) => {
      if (cmd === 'openspec' && args[0] === 'status') {
        return JSON.stringify({ isPlanningComplete: false, artifacts: [
          { id: 'proposal', status: done ? 'done' : 'ready', requires: [] },
          { id: 'design', status: done ? 'ready' : 'blocked', requires: ['proposal'] }
        ] })
      }
      return defaultResponder(cmd, args)
    }
  })
  const worker = await mountWorker(main, { host })
  const first = await worker.request('workspace.get', undefined)
  assert.equal(first.task?.step, 'start')
  assert.equal(first.sessionLocked, true)
  assert.equal(first.emptyStart, null)
  assert.equal(first.task?.procedures[0].label, 'Next artifact: proposal')
  assert.equal(first.task?.procedures.some(action => action.id === 'new'), false)
  done = true
  const second = await worker.request('workspace.get', { fresh: true })
  assert.equal(second.task?.step, 'build-plan')
  assert.equal(second.task?.change, first.task?.change)
  assert.equal(second.task?.procedures[0].label, 'Next artifact: design')
  await worker.deactivate()
})

test('Step 0 empty workspace starts unlocked, respects openspecByDefault, and locks on first procedure', async () => {
  const emptyTree = {
    ...BASE_SKILLS,
    [`${PATH}/openspec/board.json`]: BOARD_JSON,
    [`${PATH}/openspec/config.yaml`]: 'schema: spec-driven\n'
  }
  const { host, main } = setUp({
    agent: 'codex',
    branch: 'feat/proj-42-webhook-retries',
    displayName: 'Webhooks',
    tree: emptyTree,
    settings: { openspecByDefault: false }
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', { agent: 'codex' })
  assert.equal(snap.openspecByDefault, false)
  assert.equal(snap.sessionLocked, false)
  assert.equal(snap.task, null)
  assert.equal(snap.emptyStart?.suggestedSlug, 'proj-42-webhook-retries')
  assert.equal(snap.emptyStart?.ticket?.key, 'PROJ-42')

  const sent = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: null, procedure: 'new' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'codex' },
    command: '$openspec-new-change proj-42-webhook-retries',
    note: ''
  })
  assert.equal(sent.kind, 'confirmed')
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    { terminalId: 't1', text: '$openspec-new-change proj-42-webhook-retries', enter: true }
  ])
  assert.equal(worker.posts.some((post) => post.event === 'board.changed'), true)

  const afterLock = await worker.request('workspace.get', { agent: 'codex' })
  assert.equal(afterLock.sessionLocked, true)
  assert.equal(afterLock.pendingPlan, undefined)
  assert.equal(
    (host.data().storage['workspace-lock:w1'] as { boundChange: string }).boundChange,
    'proj-42-webhook-retries'
  )
  await worker.deactivate()
})

test('native Orca chat accepts a guided message by Orca ID before locking the session', async () => {
  const emptyTree = {
    ...BASE_SKILLS,
    [`${PATH}/openspec/board.json`]: BOARD_JSON,
    [`${PATH}/openspec/config.yaml`]: 'schema: spec-driven\n'
  }
  const { host, main, runs } = setUp({
    agent: 'antigravity',
    terminalId: null,
    agentState: 'waiting',
    branch: 'feat/proj-42-webhook-retries',
    displayName: 'Webhooks',
    tree: emptyTree
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.sessionLocked, false)

  const explored = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: null, procedure: 'explore' },
    target: { kind: 'chat', sessionId: 'orca-chat-1', agent: 'antigravity' },
    command: snap.emptyStart?.procedures.find((action) => action.id === 'explore')?.previewCommand ?? '',
    note: ''
  })
  assert.equal(explored.kind, 'confirmed')
  assert.equal(explored.lock, 'saved')
  assert.equal(explored.delivery, 'queued')
  const delivery = runs.find((row) => row[2] === 'send')
  assert.equal(delivery?.[4], 'orca_session_id:orca-chat-1')
  assert.match(delivery?.[5] ?? '', /^--text=Use the openspec-explore skill/)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  const lockedSnap = await worker.request('workspace.get', undefined)
  assert.equal(lockedSnap.sessionLocked, true)
  await worker.deactivate()
})

test('native chat receives a guided action while pointers remain unsent and reject traversal and control chars', async () => {
  const { host, main, runs } = setUp({ agent: 'claude', terminalId: null })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)

  const applied = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'chat', sessionId: 'orca-chat-1', agent: 'claude' },
    command: '/openspec-apply-change proj-7-dark-mode',
    note: ''
  })
  assert.equal(applied.kind, 'confirmed')
  assert.equal(runs.find((row) => row[2] === 'send')?.[5], '--text=/openspec-apply-change proj-7-dark-mode')

  const chatPrepared = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'specs/dark-theme/spec.md',
    item: 'Requirement: Persist theme selection',
    target: { kind: 'chat', agent: 'claude', sessionId: 'orca-chat-1' }
  })
  assert.equal(chatPrepared.sent, false)
  assert.equal(
    chatPrepared.preparedText,
    'Regarding openspec/changes/proj-7-dark-mode/specs/dark-theme/spec.md (Requirement: Persist theme selection): '
  )

  const hostile = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'design.md',
    item: 'Bad\nitem',
    target: { kind: 'chat', agent: 'claude', sessionId: 'orca-chat-1' }
  })
  assert.equal(hostile.preparedText, undefined)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('Superpowers conflict hard-blocks procedures in the worker without sending text', async () => {
  const conflictTree = {
    ...TREE,
    [`${HOME}/.claude/settings.json`]: JSON.stringify({
      enabledPlugins: { 'superpowers@anthropic-plugin-directory': true }
    })
  }
  const { host, main } = setUp({ agent: 'claude', tree: conflictTree })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.ok(snap.preflight?.superpowers !== null)

  const procResult = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.deepEqual(procResult, { kind: 'refused', reason: en['blockers.superpowers'] })

  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('same commands and file timestamps cannot confirm a different plan', async () => {
  const tree = { ...TREE }
  const { host, main } = setUp({ tree })
  const worker = await mountWorker(main, { host })
  const snapshot = await worker.request('workspace.get', { agent: 'claude' })
  const apply = snapshot.task?.procedures.find(action => action.id === 'apply')
  assert.ok(apply)
  tree[`${CHANGE}/design.md`] += '\nUpdated design decision.'
  const result = await worker.request('message.send', {
    workspaceId: 'w1', planRevision: snapshot.planRevision,
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    intent: { kind: 'procedure', procedure: 'apply', change: 'proj-7-dark-mode' },
    command: apply.previewCommand, note: ''
  })
  assert.deepEqual(result, { kind: 'refused', reason: en['control.planChanged'] })
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)
  await worker.deactivate()
})

test('a dirty parallel plan and overlaps block dispatch alone, including a fresh worker request', async () => {
  const tree = { ...TREE, [`${CHANGE}/tasks.md`]: TASKS_MD + '\n## 2. More\nFiles: src/theme.ts\nDepends on: none\n\n- [ ] 2.1 Update view\n' }
  const { main, host } = setUp({
    tree, commandResponder: (command, args) => {
      if (command === 'git' && args[0] === 'status') return ' M openspec/changes/proj-7-dark-mode/tasks.md\n'
      return defaultResponder(command, args)
    }
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.task?.procedures.find(action => action.id === 'apply')?.disabledReason, null)
  const parallel = snap.task?.procedures.find(action => action.id === 'parallel')
  assert.ok(parallel?.disabledReason)
  assert.ok(snap.task?.checkpoints.some(f => f.kind === 'overlap'))
  assert.ok(snap.task?.checkpoints.some(f => f.kind === 'uncommitted'))
  const refused = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1', target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'parallel' },
    command: parallel.previewCommand, note: ''
  })
  assert.equal(refused.kind, 'refused')
  assert.equal(refused.reason, parallel.disabledReason)
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('validation ERROR holds the review-plan Apply gate; clean validation unlocks Apply', async () => {
  const readyTree = {
    ...TREE,
    [`${CHANGE}/tasks.md`]: TASKS_MD.replace('- [x] 1.1', '- [ ] 1.1')
  }
  let valid = false
  const { host, main } = setUp({
    tree: readyTree,
    commandResponder: (cmd, args) => {
      if (cmd === 'openspec' && args[0] === '--version') return '2.4.1\n'
      if (cmd === 'openspec' && args[0] === 'validate') {
        return JSON.stringify({
          items: [
            {
              id: 'proj-7-dark-mode',
              type: 'change',
              valid,
              issues: valid ? [] : [{ level: 'ERROR', path: 'specs/dark-theme/spec.md', message: 'Scenario lacks THEN step' }]
            }
          ]
        })
      }
      return ''
    }
  })
  const worker = await mountWorker(main, { host })
  const gated = await worker.request('workspace.get', undefined)
  assert.equal(gated.task?.step, 'review-plan')
  assert.equal(gated.task?.procedures[0]?.id, 'update')
  const blockedApply = await worker.request('message.send', {
    planRevision: gated.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.equal(blockedApply.kind, 'refused')
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  valid = true
  const unlocked = await worker.request('workspace.get', { fresh: true })
  assert.equal(unlocked.task?.procedures[0]?.id, 'apply')
  assert.equal(unlocked.task?.procedures[0]?.disabledReason, null)
  valid = false
  const rechecked = await worker.request('message.send', {
    planRevision: unlocked.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: unlocked.task?.procedures[0]?.previewCommand ?? '', note: ''
  })
  assert.equal(rechecked.kind, 'refused')
  assert.equal(rechecked.reason, blockedApply.reason)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('each artifact carries its files from the worker listing, by the pattern OpenSpec reports or by convention', async () => {
  const ref = { workspaceId: 'w1', change: 'proj-7-dark-mode' }
  const tree = { ...TREE, [`${CHANGE}/specs/other/spec.md`]: SPEC_MD,
    [`${PATH}/openspec/board.json`]: JSON.stringify({ files: { exclude: ['private'] } }),
    [`${CHANGE}/specs/private/spec.md`]: SPEC_MD }
  const files = (snapshot: WorkspaceSnapshot) => snapshot.task?.artifacts.map(artifact => [artifact.id, artifact.output, artifact.files])
  const byConvention = [
    ['proposal', 'proposal.md', ['proposal.md']],
    ['specs', 'specs/**/*.md', ['specs/dark-theme/spec.md', 'specs/other/spec.md']],
    ['design', 'design.md', ['design.md']],
    ['tasks', 'tasks.md', ['tasks.md']]
  ]

  const offline = setUp({ tree })
  const fallback = await mountWorker(offline.main, { host: offline.host })
  assert.deepEqual(files(await fallback.request('workspace.get', undefined)), byConvention)
  for (const path of byConvention.flatMap(([, , paths]) => paths as string[])) {
    assert.equal((await fallback.request('change.edit', { ...ref, path })).opened, true, path)
  }
  await fallback.deactivate()

  // A path the CLI reports is never taken as is: only the pattern is, matched against the listing.
  const reported = setUp({
    tree,
    commandResponder: (cmd, args) => cmd === 'openspec' && args[0] === 'status'
      ? JSON.stringify({
          isPlanningComplete: false,
          artifactPaths: { proposal: { existingOutputPaths: ['/etc/passwd', `${CHANGE}/specs/private/spec.md`] } },
          artifacts: [
            { id: 'proposal', status: 'done', requires: [], outputPath: 'proposal.md' },
            { id: 'specs', status: 'done', requires: ['proposal'], outputPath: 'specs/*/spec.md' },
            { id: 'design', status: 'done', requires: ['proposal'], outputPath: '../../../README.md' },
            { id: 'tasks', status: 'blocked', requires: ['specs', 'design'], outputPath: 'plan/tasks.md' }
          ]
        })
      : defaultResponder(cmd, args)
  })
  const worker = await mountWorker(reported.main, { host: reported.host })
  assert.deepEqual(files(await worker.request('workspace.get', undefined)), [
    byConvention[0],
    ['specs', 'specs/*/spec.md', ['specs/dark-theme/spec.md', 'specs/other/spec.md']],
    byConvention[2],
    ['tasks', 'plan/tasks.md', []]
  ])
  await worker.deactivate()
})

test('a line opens the file at that place through the Orca CLI, and falls back to a plain open', async () => {
  const ref = { workspaceId: 'w1', change: 'proj-7-dark-mode' }
  const path = 'openspec/changes/proj-7-dark-mode/tasks.md'
  let positions = true
  const { host, runs, main } = setUp({
    commandResponder: (command, args) => args[0] !== 'file'
      ? defaultResponder(command, args)
      : positions ? response({ opened: true }) : JSON.stringify({ ok: false, error: { code: 'renderer_unavailable' } })
  })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)
  const fileRuns = () => runs.filter(([, verb]) => verb === 'file').map(([, ...args]) => args)

  assert.equal((await worker.request('change.edit', { ...ref, path: 'tasks.md', line: 4 })).opened, true)
  assert.deepEqual(fileRuns(), [[
    'file', 'open', '--path', path, '--line', '4', '--worktree', `path:${PATH}`, '--focus', '--environment', 'local', '--json'
  ]])
  assert.equal(host.callsOf('editor.open').length, 0)

  // An Orca that cannot place the cursor still opens the file.
  positions = false
  assert.equal((await worker.request('change.edit', { ...ref, path: 'tasks.md', line: 4 })).opened, true)
  assert.equal(fileRuns().length, 2)
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'w1', path }])

  // Only a whole line number from 1 reaches the command line, and only for a file of the change.
  positions = true
  for (const line of [0, -3, 2.5, 1e9]) {
    assert.equal((await worker.request('change.edit', { ...ref, path: 'tasks.md', line })).opened, true, String(line))
  }
  assert.equal((await worker.request('change.edit', { ...ref, path: '../tasks.md', line: 4 })).opened, false)
  assert.equal(fileRuns().length, 2)
  assert.equal(host.callsOf('editor.open').length, 5)
  await worker.deactivate()
})

test('both file actions recheck exact membership and reject generic, excluded or stale paths', async () => {
  const ref = { workspaceId: 'w1', change: 'proj-7-dark-mode' }
  const tree = { ...TREE, [`${CHANGE}/specs/other/spec.md`]: SPEC_MD,
    [`${PATH}/openspec/board.json`]: JSON.stringify({ files: { exclude: ['private'] } }),
    [`${CHANGE}/private/notes.md`]: 'ignored' }
  const { host, main } = setUp({ tree })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)
  const target = { kind: 'chat', sessionId: 'demo', agent: 'claude' } as const
  for (const file of ['specs', '../tasks.md', 'private/notes.md', 'specs/removed/spec.md']) {
    assert.equal((await worker.request('change.edit', { ...ref, path: file })).opened, false)
    assert.equal((await worker.request('chat.target', { ...ref, file, target })).preparedText, undefined)
  }
  assert.equal(host.callsOf('editor.open').length, 0)
  assert.equal((await worker.request('change.edit', { ...ref, path: 'specs/other/spec.md' })).opened, true)
  const result = await worker.request('chat.target', { ...ref, file: 'specs/other/spec.md', target })
  assert.ok(result.preparedText?.includes('specs/other/spec.md'))
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('chat.target sends an allowlisted pointer with enter: false, focuses the terminal, and rejects traversal or control chars', async () => {
  const { host, main } = setUp()
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)

  const ok = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'specs/dark-theme/spec.md',
    item: 'Requirement: Persist theme selection',
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' }
  })
  assert.equal(ok.sent, true)
  assert.equal(ok.focused, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    {
      terminalId: 't1',
      text: 'Regarding openspec/changes/proj-7-dark-mode/specs/dark-theme/spec.md (Requirement: Persist theme selection): ',
      enter: false
    }
  ])
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 't1' }])

  const traversal = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: '../../board.json',
    item: null,
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' }
  })
  assert.equal(traversal.sent, false)

  const hostile = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'design.md',
    item: 'Decision\r\n!rm -rf /',
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' }
  })
  assert.equal(hostile.sent, false)
  assert.equal(host.callsOf('terminal.sendText').length, 1)
  await worker.deactivate()
})

test('full-branch <baseRef>..HEAD archive seals workspace across follow-up commits or deleted archive dir and refuses second task', async () => {
  // Archive folder was committed earlier in refs/remotes/origin/main..HEAD, then deleted on disk,
  // and someone even placed a second change folder openspec/changes/proj-8-second on disk!
  const postArchiveTree = {
    ...BASE_SKILLS,
    [`${PATH}/openspec/board.json`]: BOARD_JSON,
    [`${PATH}/openspec/specs/dark-theme/spec.md`]: SPEC_MD,
    [`${PATH}/openspec/changes/proj-8-second/proposal.md`]: '# Second attempt'
  }
  const { host, main } = setUp({
    branch: 'feat/unrelated-branch-name',
    displayName: 'Unrelated workspace name',
    tree: postArchiveTree,
    commandResponder: (cmd, args) => {
      if (cmd === 'openspec' && args[0] === '--version') return '2.4.1\n'
      if (cmd === 'git' && args[0] === 'remote') return 'git@git.example.com:team/app.git\n'
      if (cmd === 'git' && args[0] === 'for-each-ref') return 'refs/remotes/origin/main\nrefs/heads/main\n'
      if (cmd === 'git' && args[0] === 'log') {
        assert.ok(args.includes('refs/remotes/origin/main..HEAD'))
        return 'openspec/changes/archive/2026-12-17-proj-7-dark-mode/proposal.md\nopenspec/changes/proj-8-second/proposal.md\n'
      }
      if (cmd === 'glab') {
        return JSON.stringify([
          {
            iid: 55,
            state: 'opened',
            draft: false,
            title: 'PROJ-7: dark mode',
            web_url: 'https://git.example.com/team/app/-/merge_requests/55'
          }
        ])
      }
      return ''
    }
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.pullRequests', undefined)
  assert.equal(snap.sessionLocked, true)
  assert.equal(snap.workspaceSealed, true)
  assert.ok(snap.sealedNotice?.includes('proj-8-second'))
  assert.equal(snap.task?.change, 'proj-7-dark-mode')
  assert.equal(snap.task?.archived, true)
  assert.equal(snap.task?.step, 'verify-finish')
  assert.deepEqual(snap.task?.procedures, [])
  assert.equal(snap.task?.pullRequests?.[0]?.number, 55)
  // The seal is read from the branch history. Nothing was bound here, so nothing is saved.
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)

  const refusedStart = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-8-second', procedure: 'propose' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.equal(refusedStart.kind, 'refused')
  assert.match(refusedStart.reason, /already completed/)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  // Legacy change.files and change.read are removed
  await assert.rejects(() => worker.request('change.read', { path: 'proposal.md' }))
  await assert.rejects(() => worker.request('change.files', {}))
  await worker.deactivate()
})

test('a single-task request from an older panel is refused and sends nothing', async () => {
  const { host, main } = setUp({ agent: 'codex' })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  const retired = { kind: 'task', change: 'proj-7-dark-mode', task: '1.2 Wire persistence and verify reload test passes' }
  const result = await worker.request('message.send', {
    planRevision: snap.planRevision,
    workspaceId: 'w1',
    intent: retired as never,
    target: { kind: 'terminal', terminalId: 't1', agent: 'codex' },
    command: '$openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
    note: ''
  })
  assert.equal(result.kind, 'refused')
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

const RUN_LINE = (fields: Record<string, unknown>): string => `${JSON.stringify(fields)}\n`

const MINUTE = 60_000

test('agent time comes from the run log, with other changes filling in until the change has its own tasks', async () => {
  const archivedRuns = `${PATH}/openspec/changes/archive/2025-12-01-old/agent-runs.jsonl`
  const tree: Record<string, string> = {
    ...TREE,
    [`${PATH}/openspec/board.json`]: JSON.stringify({
      ...JSON.parse(BOARD_JSON),
      runs: { folders: ['tmp/agent-runs'] }
    }),
    [`${CHANGE}/agent-runs.jsonl`]:
      RUN_LINE({ task: '1.1', durationMs: 3 * MINUTE, costUsd: 2 }) +
      RUN_LINE({ task: '1.1', durationMs: MINUTE }) +
      RUN_LINE({ durationMs: MINUTE }) +
      RUN_LINE({ task: '1.2', costUsd: 0.5 }),
    [archivedRuns]: RUN_LINE({ task: '1.1', durationMs: 8 * MINUTE }),
    [`${PATH}/tmp/agent-runs/loose.jsonl`]: RUN_LINE({ task: 'a', durationMs: 6 * MINUTE }),
    [`${PATH}/tmp/agent-runs/notes.txt`]: RUN_LINE({ task: 'b', durationMs: 600 * MINUTE })
  }
  const { host, main } = setUp({ tree })
  const worker = await mountWorker(main, { host })
  const time = async (fresh = false) => (await worker.request('workspace.get', { agent: null, fresh })).task?.time
  // 1.1 is done and took 4 minutes; 1.2 is open and is estimated from 1.1 and the two other logs.
  assert.deepEqual(await time(), { spentMs: 5 * MINUTE, remainingTasks: 1, estimate: { ms: 6 * MINUTE, lowMs: 4 * MINUTE, highMs: 8 * MINUTE } })

  // Other changes are read again on a refresh, not on every look.
  tree[archivedRuns] = RUN_LINE({ task: '1.1', durationMs: 20 * MINUTE })
  assert.equal((await time())?.estimate?.ms, 6 * MINUTE)
  assert.equal((await time(true))?.estimate?.ms, 10 * MINUTE)

  tree[`${CHANGE}/tasks.md`] = TASKS_MD.replace('[ ]', '[x]')
  assert.deepEqual(await time(true), { spentMs: 5 * MINUTE, remainingTasks: 0, estimate: null })
  await worker.deactivate()
})

test('without a run log the change carries no time', async () => {
  const { host, main } = setUp({ tree: { ...TREE, [`${CHANGE}/agent-runs.jsonl`]: RUN_LINE({ task: '1.1', durationMs: MINUTE }) } })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', undefined)).task?.time, null)
  await worker.deactivate()
})

const FRESH_TREE = { ...BASE_SKILLS, [`${PATH}/openspec/board.json`]: BOARD_JSON }

test('an existing workspace can explicitly link the active chat without a new request, even after restart', async () => {
  const lock = { lockedAt: 10, boundChange: 'proj-7-dark-mode', completedChange: null }
  const target = { kind: 'chat', agent: 'codex', sessionId: 'orca-chat-1' } as const
  const { host, main, runs } = setUp({
    terminalId: null, agent: target.agent, agentState: 'done', storage: { 'workspace-lock:w1': lock }
  })
  const worker = await mountWorker(main, { host })
  const read = () => worker.request('workspace.get', { agent: target.agent })
  const before = await read()
  const view = await mount(pilot, { host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': read,
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'workspace.attach': input => worker.request('workspace.attach', input)
  } }) })
  try {
    assert.equal(before.pilotTarget, undefined)
    await view.press({ label: 'More actions' })
    await view.press({ text: 'Link Pilot to this chat…' })
    assert.deepEqual(lockOf(host), lock)
    await view.press({ text: 'Link chat' })
    assert.deepEqual(lockOf(host), { ...lock, pilotTarget: target })
    assert.equal(runs.some(row => row[2] === 'send' || row[2] === 'launch'), false)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
  const restarted = await mountWorker(main, { host })
  try {
    const after = await restarted.request('workspace.get', { agent: target.agent })
    assert.deepEqual(after.pilotTarget, target)
    assert.equal(after.task?.step, before.task?.step)
    assert.equal(after.planRevision, before.planRevision)
  } finally {
    await restarted.deactivate()
  }
})

test('simultaneous transfer, reset and rebinding cannot overwrite each other', async () => {
  const previous = { kind: 'chat', agent: 'codex', sessionId: 'closed-chat' } as const
  const target = { ...previous, sessionId: 'orca-chat-1' }
  const lock = {
    lockedAt: 10, boundChange: 'proj-7-dark-mode', completedChange: null,
    pilotTarget: previous, planRequested: true
  } satisfies WorkspaceLockRecord
  const { host, main, runs } = setUp({
    tree: FRESH_TREE, branch: 'feat/new-title', displayName: 'New title',
    terminalId: null, agent: target.agent, storage: { 'workspace-lock:w1': lock }
  })
  const worker = await mountWorker(main, { host })
  try {
    const request = { workspaceId: 'w1', previous, target }
    const [moved, reset, bound, duplicate] = await Promise.all([
      worker.request('workspace.attach', request),
      worker.request('workspace.reset', { workspaceId: request.workspaceId }),
      worker.request('workspace.bind', { workspaceId: request.workspaceId, change: lock.boundChange }),
      worker.request('workspace.attach', request)
    ])
    assert.equal(moved.attached, true)
    assert.equal(reset.reset || bound.bound || duplicate.attached, false)
    assert.deepEqual(lockOf(host), { ...lock, pilotTarget: target })
    const after = await worker.request('workspace.get', { agent: target.agent })
    assert.equal(after.pendingPlan, lock.boundChange)
    assert.equal(after.emptyStart?.suggestedSlug, lock.boundChange)
    assert.equal(runs.some(row => row[2] === 'send'), false)
  } finally {
    await worker.deactivate()
  }
})

test('a plan stays with its exact session until a confirmed handover with the old chat absent', async () => {
  const first = { kind: 'chat', sessionId: 'chat-a123456', agent: 'codex' } as const
  const second = { ...first, sessionId: 'chat-b123456' }
  let focus: ChatFocus = first
  let open = true
  let truncated = false
  let status: AgentState = 'done'
  const tree: Record<string, string> = { ...FRESH_TREE }
  const { host, main, runs } = setUp({
    terminalId: null, tree, tab: () => focus,
    commandResponder(cmd, args) {
      if (args[0] !== 'agent') return defaultResponder(cmd, args)
      if (args[1] === 'list') {
        const sessions = open ? [first, second] : [second]
        return response({ agents: sessions.map(entry => chat(entry.agent, entry.sessionId, entry === first ? status : 'done')), truncated })
      }
      if (args[1] === 'send') {
        status = 'working'
        return accepted(first.sessionId)
      }
      if (args[1] === 'read' && status === 'waiting') return response({
        ...chat(first.agent, first.sessionId, status), source: 'chat',
        entries: [{ kind: 'message', role: 'assistant', text: 'Which theme should be the default?' }]
      })
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(pilot, { host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'workspace.attach': input => worker.request('workspace.attach', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  const refresh = () => view.press({ label: 'Refresh' })
  const read = () => worker.request('workspace.get', { agent: 'codex' })
  try {
    await view.press({ text: 'Create plan…' })
    assert.equal(lockOf(host), undefined)
    await view.press({ type: 'Button', text: 'Create plan' })
    const pin = lockOf(host)
    assert.deepEqual(pin?.pilotTarget, first)
    assert.equal(pin?.planRequested, true)
    assert.equal(view.find({ type: 'Button', text: 'Create plan…' }), null)
    assert.equal(view.find({ text: 'Check files' }), null)
    status = 'waiting'
    await refresh()
    assert.ok(view.find({ text: 'Which theme should be the default?' }))
    assert.equal(view.find({ text: 'Check files' }), null)
    status = 'done'
    await refresh()
    await view.press({ text: 'Check files' })
    assert.ok(view.find({ text: 'No plan files found yet' }))
    assert.equal((await read()).pendingPlan, 'proj-7-dark-mode')
    tree[`${CHANGE}/.openspec.yaml`] = 'schema: spec-driven'
    await refresh()
    assert.ok(view.find({ text: 'No plan files found yet' }))
    assert.equal(view.find({ type: 'Button', text: 'Create plan…' }), null)
    await view.press({ label: 'More actions' })
    assert.ok(view.find({ text: 'Request the plan again…' }))
    await view.press({ label: 'Back' })
    tree[`${CHANGE}/proposal.md`] = PROPOSAL_MD
    await refresh()
    const progress = await read()
    assert.equal(progress.pendingPlan, undefined)
    assert.equal(progress.task?.step, 'build-plan')
    assert.ok(view.find({ text: 'Complete plan…' }))

    focus = second
    const reads = runs.filter(row => row[2] === 'read').length
    await refresh()
    assert.ok(view.find({ text: 'Switch to the Codex chat' }))
    assert.ok(view.find({ text: 'a123456 · Plan' }))
    assert.equal(view.find({ text: 'Complete plan…' }), null)
    assert.equal(view.find({ text: 'Move Pilot here…' }), null)
    assert.equal(view.find({ label: 'More actions' }), null)
    assert.equal(runs.filter(row => row[2] === 'read').length, reads)
    const procedure = progress.task!.procedures[0]
    for (const target of [first, second]) {
      const input: SendMessage = {
        workspaceId: 'w1', target, intent: { kind: 'procedure', change: progress.task!.change, procedure: procedure.id },
        command: procedure.previewCommand, note: '', planRevision: progress.planRevision, follow: false
      }
      const rejected = await worker.request('message.send', input)
      assert.deepEqual(rejected, { kind: 'refused', reason: en['binding.otherAgent'] })
    }
    assert.equal((await worker.request('workspace.reset', { workspaceId: 'w1' })).reset, false)
    assert.equal((await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-7-dark-mode' })).bound, false)
    assert.equal((await worker.request('chat.target', {
      workspaceId: 'w1', change: 'proj-7-dark-mode', file: 'proposal.md', item: null, target: second
    })).preparedText, undefined)
    const move = { workspaceId: 'w1', target: second, previous: first }
    assert.equal((await worker.request('workspace.attach', move)).attached, false)
    assert.deepEqual(lockOf(host), pin)
    focus = first
    await refresh()
    assert.ok(view.find({ text: 'Complete plan…' }))
    focus = second
    open = false
    await refresh()
    await view.press({ text: 'Move Pilot here…' })
    await view.press({ text: 'Cancel' })
    assert.deepEqual(lockOf(host), pin)
    await view.press({ text: 'Move Pilot here…' })
    open = true
    await view.press({ text: 'Link chat' })
    assert.deepEqual(lockOf(host), pin)
    open = false
    truncated = true
    assert.equal((await worker.request('workspace.attach', move)).attached, false)
    truncated = false
    focus = { kind: 'outside' }
    assert.equal((await worker.request('workspace.attach', move)).attached, false)
    focus = second
    await refresh()
    await view.press({ text: 'Move Pilot here…' })
    await view.press({ text: 'Link chat' })
    assert.deepEqual(lockOf(host), { ...pin, pilotTarget: second })
    assert.equal((await read()).planRevision, progress.planRevision)
    assert.ok(view.find({ text: 'Complete plan…' }))
    assert.equal((await worker.request('workspace.attach', move)).attached, false)
    assert.equal(runs.filter(row => row[2] === 'send').length, 1)
    assert.equal((await worker.request('workspace.reset', { workspaceId: 'w1' })).reset, true)
    assert.equal((await read()).pilotTarget, undefined)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('an unsettled or unlisted active tab never falls back to the remaining chat', async () => {
  let active = 'first'
  const { host, main, runs } = setUp({
    terminalId: null, tree: FRESH_TREE, tab: () => ({ kind: 'chat', sessionId: active }),
    commandResponder(command, args) {
      if (args[0] !== 'agent') return defaultResponder(command, args)
      if (args[1] === 'list') return response({ agents: [chat('codex', 'first', 'done')] })
      if (args[1] === 'read') {
        active = 'new-tab'
        return response({
          ...chat('codex', 'first', 'done'), source: 'chat',
          entries: [{ kind: 'message', role: 'assistant', text: 'Continue?' }]
        })
      }
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await worker.request('workspace.get', undefined)
    const switching = await worker.request('chat.context', { follow: true })
    assert.equal(switching.context.kind, 'switching')
    assert.deepEqual(switching.focus, { kind: 'chat', sessionId: 'new-tab' })
    const count = runs.length
    assert.deepEqual(await worker.request('chat.focus', { workspaceId: 'w1' }), { kind: 'chat', sessionId: 'new-tab' })
    assert.deepEqual(await worker.request('chat.focus', { workspaceId: 'other' }), { kind: 'unavailable' })
    assert.equal(runs.length, count)
    const unknown = await worker.request('chat.context', { follow: true })
    assert.equal(unknown.context.kind, 'unavailable')
    assert.equal((await worker.request('chat.context', { follow: false })).context.kind, 'current')
    assert.deepEqual(
      runs.filter(row => row[2] === 'read').map(row => row[4]),
      ['orca_session_id:first', 'orca_session_id:new-tab']
    )
    assert.equal(runs.some(row => row[2] === 'send'), false)
  } finally {
    await worker.deactivate()
  }
})

test('following a tab refreshes the question, approval and skill, and rejects a switch at confirmation', async () => {
  let active = 'first'
  let state: AgentState = 'done'
  const { host, main, runs } = setUp({
    terminalId: null, tree: FRESH_TREE,
    tab(workspace) {
      assert.equal(workspace, `p1::${PATH}`)
      return { kind: 'chat', sessionId: active }
    },
    commandResponder(command, args) {
      if (args[0] !== 'agent') return defaultResponder(command, args)
      if (args[1] === 'list') return response({ agents: [chat('antigravity', 'second', 'done'), chat('codex', 'first', state)] })
      if (args[1] === 'read') {
        const first = args[3] === 'orca_session_id:first'
        return response({
          ...chat(first ? 'codex' : 'antigravity', first ? 'first' : 'second', first ? state : 'done'),
          source: 'chat', entries: [{ kind: 'message', role: 'assistant', text: first ? 'Какой вариант выбрать?' : 'Готово.' }]
        })
      }
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(pilot, { locale: 'ru-RU', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  const status = async (next: AgentState) => {
    state = next
    await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state, receivedAt: 2 })
  }
  const start = { text: 'Составить план…' }
  const question = { text: 'Какой вариант выбрать?' }
  try {
    assert.equal(view.find({ type: 'Select' }), null)
    assert.equal(view.find({ text: 'Активный чат' }), null)
    assert.ok(view.find({ type: 'Text', text: 'Codex' }))
    assert.ok(view.find({ type: 'Text', text: '● Свободен' }))
    assert.ok(view.find({ text: 'Вопрос в последнем ответе' }))
    assert.ok(view.find(question))
    assert.equal(view.find(start)?.disabled, false)
    assert.deepEqual(runs.filter(row => row[2] === 'read').map(row => row.slice(3, 7)),
      [['--id', 'orca_session_id:first', '--limit', '1']])
    await view.press(start)
    await status('waiting')
    assert.ok(view.find({ type: 'Text', text: '● Ждёт ответа' }))
    assert.ok(view.find({ text: 'Ответьте в открытом чате Orca.' }))
    assert.ok(view.find(question))
    assert.equal(view.find(start), null)
    assert.equal(view.find({ type: 'Button', text: 'Составить план' }), null)
    await status('blocked')
    assert.ok(view.find({ type: 'Text', text: '● Ждёт подтверждения' }))
    assert.ok(view.find({ type: 'Text', text: /Проверьте запрос в чате Orca/ }))
    assert.equal(view.find(question), null)
    await status('working')
    assert.ok(view.find({ type: 'Spinner', label: 'Работает' }))
    assert.equal(view.find({ type: 'Text', text: /занят|Ждёт/ }), null)
    assert.equal(view.find(start), null)
    await status('done')
    await view.press(start)
    await view.toggle({ label: 'Текст поручения' })
    assert.equal(view.find({ type: 'CodeView' })?.props.code, '$openspec-propose proj-7-dark-mode')
    // The user switches before the next focus poll. The worker still checks the tab on submit.
    active = 'second'
    await view.press({ type: 'Button', text: 'Составить план' })
    assert.equal(runs.some(row => row[2] === 'send'), false)
    assert.equal(lockOf(host), undefined)
    assert.equal(view.find(question), null)
    assert.ok(view.find({ text: 'Чат сменился. Предыдущее поручение не отправлено.' }))
    assert.ok(view.find({ type: 'Text', text: 'Antigravity' }))
    assert.equal(view.find({ type: 'Text', text: 'Codex' }), null)
    await view.press(start)
    await view.toggle({ label: 'Текст поручения' })
    assert.equal(view.find({ type: 'CodeView' })?.props.code, 'Use the openspec-propose skill: proj-7-dark-mode')
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

for (const { agent, command } of [
  { agent: 'codex', command: '$openspec-propose proj-7-dark-mode' },
  { agent: 'antigravity', command: 'Use the openspec-propose skill: proj-7-dark-mode' }
]) {
  test(`control panel previews and confirms the exact ${agent} instruction through the worker`, async () => {
    const { host, main, runs } = setUp({
      agent, agentState: 'done', terminalId: null, tree: FRESH_TREE, settings: { confirmBeforeSend: 'never' }
    })
    const worker = await mountWorker(main, { host })
    const view = await mount(pilot, { locale: 'ru-RU', host: mockHost({ requests: {
      'chat.context': input => worker.request('chat.context', input),
      'chat.focus': input => worker.request('chat.focus', input),
      'workspace.get': input => worker.request('workspace.get', input),
      'message.send': input => worker.request('message.send', input)
    } }) })
    try {
      await view.press({ text: 'Составить план…' })
      await view.press({ text: 'Добавить условие' })
      await view.type({ label: 'Условие' }, 'Учти тёмную тему')
      await view.toggle({ label: 'Текст поручения' })
      const text = `${command}\n\nУчти тёмную тему`
      assert.equal(view.find({ type: 'CodeView' })?.props.code, text)
      assert.equal(view.find({ label: 'Условие' })?.props.onSubmit, undefined)
      assert.equal(runs.some(row => row[2] === 'send'), false)
      assert.equal(lockOf(host), undefined)
      await view.press({ type: 'Button', text: 'Составить план' })
      const messages = runs.filter(row => row[2] === 'send')
      assert.equal(messages.length, 1)
      assert.equal(messages[0][4], 'orca_session_id:orca-chat-1')
      assert.equal(messages[0][5], `--text=${text}`)
      assert.equal(lockOf(host)?.boundChange, 'proj-7-dark-mode')
      assert.deepEqual(host.callsOf('terminal.sendText'), [])
      assert.deepEqual(view.errors, [])
      assert.deepEqual(view.warnings, [])
    } finally {
      await view.unmount()
      await worker.deactivate()
    }
  })
}

const LAUNCHED = response({
  worktreeId: `p1::${PATH}`,
  outcome: {
    kind: 'structured', sessionId: 'created',
    handle: 'structured-agent-session-created', tabId: 'structured-agent-session-created'
  },
  receipt: { mode: 'structured', preferred: 'structured', reason: 'requested', detail: 'Chat opened.' }
})

interface NewChatSetup {
  tree?: Record<string, string>
  agent?: { id: string; name: string }
  models?: string | null
  launch?: string | null
  delivery?: string | null
}

function newChatSetup({
  tree = FRESH_TREE, agent = { id: 'pi', name: 'Pi' }, models = null, launch = LAUNCHED, delivery = accepted('created')
}: NewChatSetup = {}) {
  let sent = false
  return setUp({
    noAgent: true,
    tab: () => sent ? { kind: 'chat', sessionId: 'created' } : { kind: 'outside' },
    tree,
    commandResponder: (cmd, args) => {
      if (args[0] !== 'agent') return defaultResponder(cmd, args)
      switch (args[1]) {
        case 'list': return response({ agents: sent ? [chat(agent.id, 'created', 'working')] : [], truncated: false })
        case 'installed': return response({ agents: [{ ...agent, default: true }] })
        case 'models': return models
        case 'launch': return launch
        case 'send':
          sent = true
          return delivery
        default: return null
      }
    }
  })
}

const NEW_PROMPT = {
  planRevision: planRevision({
    branch: 'feat/proj-7-dark-mode', sessionLocked: false, suggestedSlug: 'proj-7-dark-mode', hasOpenspecRoot: true
  }),
  workspaceId: 'w1',
  intent: { kind: 'procedure', change: null, procedure: 'propose' },
  target: { kind: 'new', agent: 'pi' },
  command: '/skill:openspec-propose proj-7-dark-mode',
  note: 'Add keyboard support.\nKeep the existing theme.'
} as const

test('a workspace without OpenSpec can start a setup chat but cannot dispatch Explore until a root exists', async () => {
  const tree = { ...BASE_SKILLS }
  const { host, main, runs } = newChatSetup({ tree })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { locale: 'ru-RU', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'chat.models': input => worker.request('chat.models', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  try {
    const explore = { text: 'Обсудить задачу' }
    const init = { text: 'Инициализировать OpenSpec' }
    assert.ok(view.find({ type: 'Text', text: /Сначала инициализируйте OpenSpec/ }))
    assert.equal(view.find(explore)?.disabled, true)
    assert.equal(view.find(init)?.disabled, false)
    assert.equal(view.find({ text: /Начать чат/ }), null)
    const snap = await worker.request('workspace.get', { agent: 'pi' })
    const command = snap.emptyStart?.procedures.find(action => action.id === 'explore')?.previewCommand
    assert.ok(command)
    const refused = await worker.request('message.send', {
      ...NEW_PROMPT, intent: { kind: 'procedure', change: null, procedure: 'explore' }, command
    })
    assert.equal(refused.kind, 'refused')
    assert.match(refused.reason, /Initialize OpenSpec first/)
    assert.equal(runs.some(row => row[2] === 'launch' || row[2] === 'send'), false)
    assert.equal(lockOf(host), undefined)
    await view.press(init)
    await view.press({ text: 'Начать чат для настройки OpenSpec' })
    assert.match(runs.find(row => row[2] === 'send')?.[5] ?? '', /^--text=Initialize OpenSpec/)
    assert.equal(view.find(init)?.disabled, true)
    assert.equal(view.find(init)?.props.tone, 'accent')
    assert.equal(view.find(explore)?.disabled, true)
    const afterSend = await worker.request('workspace.get', { agent: 'pi' })
    assert.equal(afterSend.emptyStart?.hasOpenspecRoot, false)
    tree[`${PATH}/openspec/config.yaml`] = 'schema: spec-driven'
    const ready = await worker.request('workspace.get', { agent: 'pi' })
    assert.equal(ready.emptyStart?.procedures.find(action => action.id === 'explore')?.disabledReason, null)
    assert.equal(ready.emptyStart?.procedures.some(action => action.id === 'init'), false)
    await view.press({ label: 'Обновить' })
    assert.equal(view.find(explore)?.disabled, true)
    assert.equal(view.find(explore)?.props.tone, 'neutral')
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('Start chat with Codex sends the reviewed action to the session behind the new chat tab', async () => {
  const { host, main, runs } = newChatSetup({
    agent: { id: 'codex', name: 'Codex' },
    models: response({ models: [
      { id: 'gpt-deep', label: 'GPT Deep', efforts: [{ value: 'xhigh', label: 'Extra high' }] }
    ] })
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(panel, { locale: 'ru-RU', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'chat.models': input => worker.request('chat.models', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  try {
    await view.select({ label: 'Модель' }, 'gpt-deep')
    await view.select({ label: 'Уровень рассуждений' }, 'xhigh')
    await view.press({ text: 'Обсудить задачу' })
    const field = { label: 'Дополнительные указания' }
    await view.type(field, 'Проверь тему')
    await view.press({ text: 'Начать чат с Codex' })
    const commands = runs.filter(row => row[2] === 'launch' || row[2] === 'send')
    assert.deepEqual(commands.map(row => row[2]), ['launch', 'send'])
    assert.deepEqual(commands[0].slice(1), [
      'agent', 'launch', '--worktree', 'path:/work/app', '--agent', 'codex',
      '--surface', 'chat', '--focus', '--model=gpt-deep', '--effort=xhigh', '--environment', 'local', '--json'
    ])
    assert.equal(commands[1][4], 'orca_session_id:created')
    assert.match(commands[1][5], /^--text=\$openspec-explore .*\n\nПроверь тему$/)
    assert.ok(view.find({ text: 'Чат запущен. Сообщение поставлено в очередь чата.' }))
    assert.equal(view.find({ text: 'Обсудить задачу' })?.disabled, true)
    assert.equal(view.find(field), null)
    assert.equal(view.find({ label: 'Модель' }), null)
    assert.ok(lockOf(host)?.lockedAt)
    assert.deepEqual(host.callsOf('terminal.sendText'), [])
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('a launch with a session address sends exactly the preview as one argument to that address', async () => {
  const { host, main, runs } = newChatSetup({
    launch: response({ outcome: { kind: 'structured', sessionId: 'created', handle: 'orca_session_id:created' } })
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('chat.context', undefined), {
    workspaceId: 'w1',
    context: { kind: 'start', agents: [{ id: 'pi', name: 'Pi', preferred: true }] }
  })
  const sent = await worker.request('message.send', NEW_PROMPT)
  assert.equal(sent.kind, 'confirmed')
  assert.equal(sent.delivery, 'queued')
  assert.deepEqual(sent.target, { kind: 'chat', agent: 'pi', sessionId: 'created' })
  assert.deepEqual(lockOf(host)?.pilotTarget, sent.target)
  assert.deepEqual(runs.filter((row) => row[2] === 'launch' || row[2] === 'send').map((row) => row.slice(1)), [
    ['agent', 'launch', '--worktree', 'path:/work/app', '--agent', 'pi', '--surface', 'chat', '--focus', '--environment', 'local', '--json'],
    ['agent', 'send', '--id', 'orca_session_id:created', `--text=${NEW_PROMPT.command}\n\n${NEW_PROMPT.note}`, '--environment', 'local', '--json']
  ])
  assert.equal((await worker.request('workspace.get', { agent: 'pi' })).sessionLocked, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

const MODEL_LISTING = response({ agent: 'pi', origin: 'provider', models: [
  { id: 'pi/fast', label: 'Pi Fast', isDefault: true, efforts: [] },
  { id: 'pi/deep', label: 'Pi Deep', isDefault: false, efforts: [
    { value: 'low', label: 'Low' }, { value: 'high', label: 'High' }, 'max', { value: 'low', label: 'Again' }, { label: 'No value' }
  ] },
  { id: 'pi/deep', label: 'Listed twice' },
  { id: 'pi/\u001b[2J', label: 'Control character' },
  { id: '  ', label: 'Blank' },
  { label: 'No id' },
  { id: 'pi/bare' }
] })

test('the models of an installed agent are listed once, cleaned, and offered only before a chat exists', async () => {
  const { host, main, runs } = newChatSetup({ models: MODEL_LISTING })
  const worker = await mountWorker(main, { host })
  const expected = [
    { id: 'pi/fast', label: 'Pi Fast', preferred: true, efforts: [] },
    { id: 'pi/deep', label: 'Pi Deep', preferred: false, efforts: [
      { id: 'low', label: 'Low' }, { id: 'high', label: 'High' }, { id: 'max', label: 'max' }
    ] },
    { id: 'pi/bare', label: 'pi/bare', preferred: false, efforts: [] }
  ]
  assert.deepEqual(await worker.request('chat.models', { workspaceId: 'w1', agent: 'pi' }), { models: expected })
  assert.deepEqual(await worker.request('chat.models', { workspaceId: 'w1', agent: 'pi' }), { models: expected })
  assert.deepEqual(runs.filter((row) => row[2] === 'models').map((row) => row.slice(1)), [
    ['agent', 'models', '--agent', 'pi', '--worktree', 'path:/work/app', '--environment', 'local', '--json']
  ])
  // An agent Orca did not list as installed, or another workspace, is never passed to the CLI.
  assert.deepEqual(await worker.request('chat.models', { workspaceId: 'w1', agent: '--help' }), { models: null })
  assert.deepEqual(await worker.request('chat.models', { workspaceId: 'other', agent: 'pi' }), { models: null })
  assert.equal(runs.filter((row) => row[2] === 'models').length, 1)
  await worker.deactivate()

  for (const listing of [
    null,
    'incomplete JSON',
    response({ models: [] }),
    response({ models: 'none' }),
    JSON.stringify({ ok: false, error: { code: 'capability_unsupported' } })
  ]) {
    const empty = newChatSetup({ models: listing })
    const other = await mountWorker(empty.main, { host: empty.host })
    assert.deepEqual(await other.request('chat.models', { workspaceId: 'w1', agent: 'pi' }), { models: null })
    await other.deactivate()
  }

  // With a chat open nothing can be launched, so no listing is read.
  const open = setUp({ terminalId: null, tree: FRESH_TREE })
  const busy = await mountWorker(open.main, { host: open.host })
  assert.deepEqual(await busy.request('chat.models', { workspaceId: 'w1', agent: 'claude' }), { models: null })
  assert.equal(open.runs.some((row) => row[2] === 'models'), false)
  await busy.deactivate()
})

test('a new chat launches with a listed model and effort, and anything unlisted starts nothing', async () => {
  const { host, main, runs } = newChatSetup({ models: MODEL_LISTING })
  const worker = await mountWorker(main, { host })
  const launches = () => runs.filter((row) => row[2] === 'launch').map((row) => row.slice(7))
  for (const target of [
    { kind: 'new', agent: 'pi', model: 'pi/unknown' },
    { kind: 'new', agent: 'pi', model: 'pi/deep', effort: 'extreme' },
    { kind: 'new', agent: 'pi', model: 'pi/fast', effort: 'high' },
    { kind: 'new', agent: 'pi', effort: 'high' },
    { kind: 'new', agent: 'pi', model: '--focus' }
  ] as const) {
    const refused = await worker.request('message.send', { ...NEW_PROMPT, target })
    assert.equal(refused.kind, 'refused')
    assert.match(refused.reason, /model or reasoning effort is no longer available/)
  }
  assert.deepEqual(launches(), [])
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)

  const sent = await worker.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'new', agent: 'pi', model: 'pi/deep', effort: 'high' }
  })
  assert.equal(sent.kind, 'confirmed')
  assert.deepEqual(launches(), [
    ['--surface', 'chat', '--focus', '--model=pi/deep', '--effort=high', '--environment', 'local', '--json']
  ])
  assert.equal(runs.filter((row) => row[2] === 'models').length, 1)
  await worker.deactivate()

  // A model alone is enough, and without a listing only the agent's own default can start.
  const alone = newChatSetup({ models: MODEL_LISTING })
  const second = await mountWorker(alone.main, { host: alone.host })
  await second.request('message.send', { ...NEW_PROMPT, target: { kind: 'new', agent: 'pi', model: 'pi/fast' } })
  assert.deepEqual(alone.runs.find((row) => row[2] === 'launch')?.slice(7),
    ['--surface', 'chat', '--focus', '--model=pi/fast', '--environment', 'local', '--json'])
  await second.deactivate()

  const unlisted = newChatSetup()
  const third = await mountWorker(unlisted.main, { host: unlisted.host })
  assert.equal((await third.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'new', agent: 'pi', model: 'pi/fast' }
  })).kind, 'refused')
  assert.equal((await third.request('message.send', NEW_PROMPT)).kind, 'confirmed')
  assert.equal(unlisted.runs.filter((row) => row[2] === 'launch').length, 1)
  await third.deactivate()
})

test('the review setting reaches the panel and anything unrecognised means irreversible actions only', async () => {
  for (const { settings, expected } of [
    { settings: undefined, expected: 'irreversible' },
    { settings: { confirmBeforeSend: 'never' }, expected: 'never' },
    { settings: { confirmBeforeSend: 'always' }, expected: 'always' },
    { settings: { confirmBeforeSend: 'sometimes' }, expected: 'irreversible' },
    { settings: { confirmBeforeSend: true }, expected: 'irreversible' }
  ] as const) {
    for (const tree of [TREE, FRESH_TREE]) {
      const { host, main } = setUp({ settings, tree })
      const worker = await mountWorker(main, { host })
      assert.equal((await worker.request('workspace.get', undefined)).confirmBeforeSend, expected)
      await worker.deactivate()
    }
  }
  const { host, main } = setUp({ unfocused: true })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', undefined)).confirmBeforeSend, 'irreversible')
  await worker.deactivate()
})

test('native CLI envelopes retain the destination and distinguish refusal from a lost receipt', async () => {
  const immediate = response({ status: 'accepted', receipt: {
    orcaSessionId: 'created', requestId: 'request-2', delivery: 'admitted'
  } })
  for (const { reply, expected } of [
    { reply: immediate, expected: 'confirmed' },
    { reply: accepted('created'), expected: 'confirmed' },
    { reply: response({ status: 'refused' }), expected: 'refused' },
    { reply: response({ status: 'rejected' }), expected: 'refused' },
    { reply: JSON.stringify({ ok: false, error: { code: 'invalid_argument' } }), expected: 'refused' },
    { reply: response({ status: 'accepted' }), expected: 'uncertain' },
    { reply: accepted('other'), expected: 'uncertain' },
    { reply: JSON.stringify({ ok: false, error: { code: 'runtime_timeout' } }), expected: 'uncertain' },
    { reply: 'incomplete JSON', expected: 'uncertain' },
    { reply: null, expected: 'uncertain' }
  ]) {
    const { host, main, runs } = newChatSetup({ delivery: reply })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('message.send', NEW_PROMPT)
    assert.equal(result.kind, expected)
    if (result.kind === 'confirmed') {
      assert.equal(result.delivery, reply === immediate ? 'accepted' : 'queued')
      assert.deepEqual(result.target, { kind: 'chat', sessionId: 'created', agent: 'pi' })
      assert.equal(result.lock, 'saved')
    } else {
      assert.equal(result.opened?.sessionId, 'created')
      assert.equal(host.data().storage['workspace-lock:w1'], undefined)
    }
    assert.equal(runs.filter(row => row[2] === 'launch').length, 1)
    assert.equal(runs.filter(row => row[2] === 'send').length, 1)
    assert.deepEqual(host.callsOf('terminal.sendText'), [])
    assert.equal((await worker.request('workspace.get', undefined)).sessionLocked, expected === 'confirmed')
    await worker.deactivate()
  }
})

test('concurrent submissions for one workspace can only launch and send once', async () => {
  const { host, main, runs } = newChatSetup()
  const worker = await mountWorker(main, { host })
  const results = await Promise.all([
    worker.request('message.send', NEW_PROMPT),
    worker.request('message.send', NEW_PROMPT)
  ])
  assert.equal(results.filter(result => result.kind === 'confirmed').length, 1)
  assert.ok(results.some(result => result.kind === 'refused' && /already being sent/.test(result.reason)))
  assert.deepEqual(runs.filter((row) => row[2] === 'launch' || row[2] === 'send').map((row) => row[2]),
    ['launch', 'send'])
  await worker.deactivate()
})

test('a terminal, missing launch or inconsistent chat identity never sends, locks or retries', async () => {
  for (const outcome of [
    null,
    { kind: 'terminal', handle: 't1' },
    { kind: 'structured', sessionId: 'created', handle: 'structured-agent-session-other' },
    { kind: 'structured', sessionId: 'other', handle: 'orca_session_id:created' },
    { kind: 'structured', sessionId: 'created', handle: 'term_123' },
    { kind: 'structured', handle: 'structured-agent-session-created' },
    { kind: 'structured', sessionId: 'created' },
    { kind: 'structured', sessionId: '', handle: 'structured-agent-session-' },
    { kind: 'structured', sessionId: 'a\nb', handle: 'structured-agent-session-a\nb' }
  ]) {
    const { host, main, runs } = newChatSetup({ launch: outcome && response({ outcome }) })
    const worker = await mountWorker(main, { host })
    const result = await worker.request('message.send', NEW_PROMPT)
    assert.equal(result.kind, 'refused')
    assert.equal(result.opened, undefined)
    assert.equal(runs.some((row) => row[2] === 'send'), false)
    assert.equal(runs.filter((row) => row[2] === 'launch').length, 1)
    assert.deepEqual(host.callsOf('terminal.sendText'), [])
    assert.equal(host.data().storage['workspace-lock:w1'], undefined)
    await worker.deactivate()
  }
})

test('a different workspace, stale preview, unavailable agent and changed stage cannot start a chat', async () => {
  const { host, main, runs } = newChatSetup()
  const worker = await mountWorker(main, { host })
  for (const input of [
    { ...NEW_PROMPT, workspaceId: 'other' },
    { ...NEW_PROMPT, command: 'wrong' },
    { ...NEW_PROMPT, target: { kind: 'new', agent: 'unknown' } },
    { ...NEW_PROMPT, intent: { ...NEW_PROMPT.intent, procedure: 'apply' } },
    { ...NEW_PROMPT, note: 'text\u001b[2J' }
  ] as const) {
    const result = await worker.request('message.send', input)
    assert.equal(result.kind, 'refused')
  }
  assert.equal(runs.some((row) => row[2] === 'launch' || row[2] === 'send'), false)
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)
  await worker.deactivate()
})

test('a change of focus during destination lookup cancels both messages and terminal pointers', async () => {
  let focused = 'w1'
  const { host, main } = setUp({
    focusedId: () => focused,
    commandResponder: (cmd, args) => {
      if (args[0] === 'agent' && args[1] === 'list') focused = 'different-id-same-name'
      return defaultResponder(cmd, args)
    }
  })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)
  const target = { kind: 'terminal', terminalId: 't1', agent: 'claude' } as const
  const message = await worker.request('message.send', {
    planRevision: null,
    workspaceId: 'w1', intent: { kind: 'free' }, target, command: '', note: 'Hello'
  })
  assert.equal(message.kind, 'refused')
  assert.match(message.reason, /focused workspace changed/)
  focused = 'w1'
  const pointer = await worker.request('chat.target', {
    workspaceId: 'w1', change: 'proj-7-dark-mode', file: 'design.md', target
  })
  assert.equal(pointer.sent, false)
  assert.match(pointer.message, /focused workspace changed/)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  assert.deepEqual(host.callsOf('terminal.focus'), [])
  await worker.deactivate()
})

test('the worker rechecks the selected agent before delivery, even if the panel saw it ready', async () => {
  let state: AgentState = 'waiting'
  const { host, main, runs } = setUp({
    terminalId: null, tree: FRESH_TREE,
    commandResponder: (cmd, args) => {
      if (args[0] !== 'agent') return defaultResponder(cmd, args)
      if (args[1] === 'list') return response({ agents: [chat('pi', 'other', 'working'), chat('pi', 'mine', state)] })
      return args[1] === 'send' ? accepted('mine') : null
    }
  })
  const worker = await mountWorker(main, { host })
  const target = { kind: 'chat', agent: 'pi', sessionId: 'mine' } as const
  const input = { ...NEW_PROMPT, target }
  assert.equal((await worker.request('chat.context', undefined)).context.kind, 'current')
  for (const busy of ['working', 'blocked'] as const) {
    state = busy
    assert.deepEqual(await worker.request('message.send', input), {
      kind: 'refused', reason: t('en', `blockers.agent.${busy}`)
    })
    const free = await worker.request('message.send', { ...input, command: '', intent: { kind: 'free' }, locale: 'ru' })
    assert.deepEqual(free, { kind: 'refused', reason: t('ru', `blockers.agent.${busy}`) })
  }
  assert.equal(runs.some(row => row[2] === 'send'), false)
  assert.equal(lockOf(host), undefined)
  state = 'waiting'
  assert.equal((await worker.request('message.send', input)).kind, 'confirmed')
  assert.equal(runs.filter(row => row[2] === 'send').length, 1)
  await worker.deactivate()
})

test('multiple chats are addressed by Orca ID, never by position, working state or provider session', async () => {
  let open = true
  const { host, main, runs } = setUp({
    terminalId: null,
    tree: FRESH_TREE,
    commandResponder: (cmd, args) => {
      if (args[0] !== 'agent') return defaultResponder(cmd, args)
      if (args[1] === 'list') return response({
        agents: [chat('claude', 'other'), ...(open ? [chat('claude', 'mine')] : [])]
      })
      if (args[1] === 'send') return accepted('mine')
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  const current = await worker.request('chat.context', undefined)
  assert.equal(current.context.kind, 'current')
  const input = {
    planRevision: null,
    workspaceId: 'w1', target: { kind: 'chat', agent: 'claude', sessionId: 'mine' },
    intent: { kind: 'free' }, command: '', note: '--now hello'
  } as const
  assert.equal((await worker.request('message.send', input)).kind, 'confirmed')
  open = false
  assert.equal((await worker.request('message.send', input)).kind, 'refused')
  assert.equal((await worker.request('message.send', {
    ...input, target: { ...input.target, agent: 'codex', sessionId: 'other' }
  })).kind, 'refused')
  assert.equal((await worker.request('message.send', NEW_PROMPT)).kind, 'refused')
  assert.deepEqual(runs.filter((row) => row[2] === 'send').map((row) => row.slice(3, 6)),
    [['--id', 'orca_session_id:mine', '--text=--now hello']])
  assert.equal(runs.some((row) => row[2] === 'launch' || row[2] === 'installed'), false)
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)
  await worker.deactivate()
})

test('Orca workspace identity selects a chat whose CLI worktree ID combines the repository and path', async () => {
  const workspaceId = 'identity:wt2:local:00000000-0000-4000-8000-000000000001'
  const { host, main, runs } = setUp({ workspaceId, terminalId: null, agent: 'codex', tree: FRESH_TREE })
  const worker = await mountWorker(main, { host })
  const snapshot = await worker.request('chat.context', undefined)
  assert.equal(snapshot.workspaceId, workspaceId)
  assert.equal(snapshot.context.kind, 'current')
  assert.deepEqual(host.callsOf('agents.list'), [{ workspaceId }])
  assert.equal(runs.find((row) => row[2] === 'list')?.[4], workspaceId)
  const result = await worker.request('message.send', {
    planRevision: null,
    workspaceId, target: { kind: 'chat', agent: 'codex', sessionId: 'orca-chat-1' },
    intent: { kind: 'free' }, command: '', note: 'Hello'
  })
  assert.equal(result.kind, 'confirmed')
  assert.equal(runs.find((row) => row[2] === 'send')?.[4], 'orca_session_id:orca-chat-1')
  await worker.deactivate()
})

test('incomplete, duplicate and foreign native sessions never become message destinations', async () => {
  const mine = chat('claude', 'mine')
  for (const list of [
    null,
    { agents: [] },
    { agents: [mine], truncated: true },
    { agents: [mine, mine] },
    { agents: [{ ...mine, orcaSessionId: '' }] },
    { agents: [{ ...mine, orcaSessionId: 'orca_session_id:mine' }] },
    { agents: [{ ...mine, worktreeId: 'other' }] },
    { agents: [{ ...mine, worktreeId: `p2::${PATH}` }] },
    { agents: [{ ...mine, worktreeId: 'p1::/work/other' }] },
    { agents: [{ ...mine, hostId: 'remote' }] }
  ]) {
    const { host, main, runs } = setUp({
      terminalId: null,
      tree: FRESH_TREE,
      commandResponder: (cmd, args) => args[0] === 'agent' && args[1] === 'list'
        ? list && response(list) : defaultResponder(cmd, args)
    })
    const worker = await mountWorker(main, { host })
    assert.equal((await worker.request('chat.context', undefined)).context.kind, 'unavailable')
    const result = await worker.request('message.send', {
      planRevision: null,
      workspaceId: 'w1', target: { kind: 'chat', agent: 'claude', sessionId: 'mine' },
      intent: { kind: 'free' }, command: '', note: 'Hello'
    })
    assert.equal(result.kind, 'refused')
    assert.equal(runs.some((row) => row[2] === 'launch' || row[2] === 'send'), false)
    await worker.deactivate()
  }
})

test('Free chat stays available with Superpowers and does not lock OpenSpec', async () => {
  const { host, main, runs } = setUp({
    tree: { ...FRESH_TREE, [`${HOME}/.agents/skills/using-superpowers/SKILL.md`]: '# Conflict' },
    agent: 'claude', terminalId: null
  })
  const worker = await mountWorker(main, { host })
  const target = { kind: 'chat', agent: 'claude', sessionId: 'orca-chat-1' } as const
  const blocked = await worker.request('message.send', { ...NEW_PROMPT, target })
  assert.deepEqual(blocked, { kind: 'refused', reason: en['blockers.superpowers'] })
  const free = await worker.request('message.send', {
    planRevision: null,
    workspaceId: 'w1', target, intent: { kind: 'free' }, command: '', note: 'Explore options'
  })
  assert.equal(free.kind, 'confirmed')
  assert.deepEqual(runs.filter((row) => row[2] === 'send').map((row) => row[5]), ['--text=Explore options'])
  assert.equal((await worker.request('workspace.get', { agent: 'claude' })).sessionLocked, false)
  await worker.deactivate()
})

test('editing a specification does not seal the workspace until the branch delivers it', async () => {
  let committed = false
  const { host, main } = setUp({
    tree: FRESH_TREE,
    commandResponder(command, args) {
      if (command === 'git') {
        if (args[0] === 'status') return ' M openspec/specs/theme/spec.md\n'
        if (args[0] === 'for-each-ref') return 'refs/heads/main\n'
        if (args[0] === 'log') return committed ? 'openspec/specs/theme/spec.md\n' : ''
      }
      return defaultResponder(command, args)
    }
  })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', undefined)).sessionLocked, false)
  assert.equal(host.data().storage['workspace-lock:w1'], undefined)
  committed = true
  assert.equal((await worker.request('workspace.get', undefined)).workspaceSealed, true)
  await worker.deactivate()
})

test('a terminal refusal keeps the workspace unlocked', async () => {
  const { host, main } = setUp({ tree: FRESH_TREE, agent: 'pi', rejectTerminal: true })
  const worker = await mountWorker(main, { host })
  const result = await worker.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'terminal', agent: 'pi', terminalId: 't1' }, note: ''
  })
  assert.equal(result.kind, 'refused')
  assert.equal((await worker.request('workspace.get', undefined)).sessionLocked, false)
  assert.equal(host.callsOf('terminal.sendText').length, 1)
  await worker.deactivate()
})

test('a storage error after acceptance keeps the lock in memory without repeated sends', async () => {
  let offline = true
  const { host, main, runs } = setUp({ tree: FRESH_TREE, agent: 'pi', rejectStorage: () => offline })
  const worker = await mountWorker(main, { host })
  const sent = await worker.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'terminal', agent: 'pi', terminalId: 't1' }, note: ''
  })
  assert.equal(sent.kind, 'confirmed')
  assert.equal(sent.lock, 'pending')
  assert.equal(sent.delivery, 'terminal')
  const state = await worker.request('workspace.get', { agent: 'pi' })
  assert.equal(state.sessionLocked, true)
  assert.equal(state.lockPending, true)
  offline = false
  const retried = await worker.request('workspace.get', { agent: 'pi', fresh: true })
  assert.equal(retried.lockPending, false)
  assert.equal(retried.sessionLocked, true)
  assert.equal(host.callsOf('terminal.sendText').length, 1)
  assert.equal(runs.some((row) => row[2] === 'send'), false)
  await worker.deactivate()
})

const lockOf = (host: { data(): { storage: Record<string, unknown> } }): WorkspaceLockRecord | undefined =>
  host.data().storage['workspace-lock:w1'] as WorkspaceLockRecord | undefined

for (const agentState of ['waiting', 'blocked', 'working', 'done'] as const) {
  test(`terminal in ${agentState} checks Free chat, review references and guided sends`, async () => {
    const { host, main } = setUp({ agentState })
    const worker = await mountWorker(main, { host })
    const { task, planRevision } = await worker.request('workspace.get', { agent: 'claude' })
    const apply = task?.procedures.find(action => action.id === 'apply')
    assert.ok(task && apply)
    const destination = {
      workspaceId: 'w1', locale: 'ru', target: { kind: 'terminal', terminalId: 't1', agent: 'claude' }
    } as const
    const free = await worker.request('message.send', {
      planRevision: null,
      ...destination, intent: { kind: 'free' }, command: '', note: 'Hello'
    })
    const reference = await worker.request('chat.target', {
      ...destination, change: task.change, file: 'design.md', item: null
    })
    assert.equal(lockOf(host), undefined)
    const guided = await worker.request('message.send', {
      planRevision,
      ...destination, intent: { kind: 'procedure', procedure: 'apply', change: task.change },
      command: apply.previewCommand, note: ''
    })
    if (agentState === 'done') {
      assert.equal(free.kind, 'confirmed')
      assert.equal(reference.sent, true)
      assert.equal(guided.kind, 'confirmed')
      assert.equal(lockOf(host)?.boundChange, task.change)
      assert.deepEqual(host.callsOf('terminal.sendText'), [
        { terminalId: 't1', text: 'Hello', enter: true },
        { terminalId: 't1', text: 'Regarding openspec/changes/proj-7-dark-mode/design.md: ', enter: false },
        { terminalId: 't1', text: apply.previewCommand, enter: true }
      ])
      assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 't1' }])
    } else {
      assert.equal(free.kind, 'refused')
      assert.equal(guided.kind, 'refused')
      assert.match(free.reason, agentState === 'working' ? /завершения хода/ : /терминале/)
      assert.equal(guided.reason, free.reason)
      assert.deepEqual(reference, { sent: false, focused: false, message: free.reason })
      assert.deepEqual(host.callsOf('terminal.sendText'), [])
      assert.deepEqual(host.callsOf('terminal.focus'), [])
      assert.equal(lockOf(host), undefined)
    }
    await worker.deactivate()
  })
}

test('missing and unknown host states leave the terminal unavailable in the panel and worker', async () => {
  const { host, main } = setUp()
  const worker = await mountWorker(main, { host })
  const target = { kind: 'terminal', terminalId: 't1', agent: 'claude' } as const
  const reason = t('en', 'worker.targetClosedOrUnavailable')
  for (const fields of [{}, { state: 'unknown' }]) {
    host.respond('agents.list', { agents: [{ agent: 'claude', terminalId: 't1', title: 'app', stateStartedAt: 1, ...fields }] })
    const view = await mount(panel, { host: mockHost({ requests: {
      'chat.context': () => worker.request('chat.context', undefined),
      'workspace.get': input => worker.request('workspace.get', input),
      'workspace.pullRequests': input => worker.request('workspace.pullRequests', input)
    } }) })
    try {
      assert.ok(view.find({ type: 'Text', text: reason }))
      assert.deepEqual(await worker.request('message.send', {
        planRevision: null,
        workspaceId: 'w1', target, intent: { kind: 'free' }, command: '', note: 'Hello'
      }), { kind: 'refused', reason })
    } finally {
      await view.unmount()
    }
  }
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('a new terminal question stops stale sends and references even with a ready peer', async () => {
  const lock = { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: null }
  const { host, main } = setUp({ storage: { 'workspace-lock:w1': lock } })
  const worker = await mountWorker(main, { host })
  const { task, planRevision } = await worker.request('workspace.get', { agent: 'claude' })
  const apply = task?.procedures.find(action => action.id === 'apply')
  assert.ok(task && apply)
  const { context } = await worker.request('chat.context', undefined)
  assert.equal(context.kind, 'current')
  const { target, state } = context.sessions[0]
  assert.equal(state, 'done')
  assert.equal(target.kind, 'terminal')

  host.respond('agents.list', {
    agents: [
      { agent: 'claude', terminalId: 't2', title: 'claude', state: 'done', stateStartedAt: 1 },
      { agent: 'claude', terminalId: 't1', title: 'claude', state: 'waiting', stateStartedAt: 1 }
    ]
  } satisfies HostMethods['agents.list']['result'])
  const result = await worker.request('message.send', {
    planRevision,
    workspaceId: 'w1', target, intent: { kind: 'procedure', procedure: 'apply', change: task.change },
    command: apply.previewCommand, note: ''
  })
  const pointer = await worker.request('chat.target', {
    workspaceId: 'w1', change: task.change, file: 'design.md', target
  })
  const reason = t('en', 'blockers.terminalWaiting')
  assert.deepEqual(result, { kind: 'refused', reason })
  assert.deepEqual(pointer, { sent: false, focused: false, message: reason })
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  assert.deepEqual(host.callsOf('terminal.focus'), [])
  assert.deepEqual(host.callsOf('storage.set'), [])
  assert.deepEqual(lockOf(host), lock)
  await worker.deactivate()
})

test('a matched change is bound only on request, and only a change the worker offered', async () => {
  const { host, main } = setUp()
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', undefined)).matchedBy, 'name')

  const foreign = await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-8-other' })
  assert.equal(foreign.bound, false)
  assert.match(foreign.message, /not available/)
  const otherWorkspace = await worker.request('workspace.bind', { workspaceId: 'w2', change: 'proj-7-dark-mode' })
  assert.equal(otherWorkspace.bound, false)
  assert.equal(lockOf(host), undefined)

  const bound = await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-7-dark-mode' })
  assert.deepEqual(bound, { bound: true, message: 'Bound to proj-7-dark-mode.' })
  assert.equal(lockOf(host)?.boundChange, 'proj-7-dark-mode')
  const after = await worker.request('workspace.get', undefined)
  assert.equal(after.sessionLocked, true)
  assert.equal(after.matchedBy, null)
  assert.equal(after.task?.change, 'proj-7-dark-mode')

  const second = await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-8-other' })
  assert.equal(second.bound, false)
  assert.match(second.message, /bound to proj-7-dark-mode/)
  assert.equal(lockOf(host)?.boundChange, 'proj-7-dark-mode')
  await worker.deactivate()
})

test('a guided send binds the matched change it acted on', async () => {
  const { host, main } = setUp()
  const worker = await mountWorker(main, { host })
  const before = await worker.request('workspace.get', { agent: 'claude' })
  const apply = before.task?.procedures.find((action) => action.id === 'apply')
  assert.equal(apply?.disabledReason, null)
  const sent = await worker.request('message.send', {
    planRevision: before.planRevision,
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: apply?.previewCommand ?? '',
    note: ''
  })
  assert.equal(sent.kind, 'confirmed')
  assert.equal(sent.lock, 'saved')
  assert.equal(lockOf(host)?.boundChange, 'proj-7-dark-mode')
  assert.equal((await worker.request('workspace.get', { agent: 'claude' })).matchedBy, null)
  await worker.deactivate()
})

test('reading records that the bound change was archived, and nothing else', async () => {
  const { host, main } = setUp({
    tree: {
      ...FRESH_TREE,
      [`${PATH}/openspec/changes/archive/2026-12-17-proj-7-dark-mode/proposal.md`]: PROPOSAL_MD
    },
    storage: { 'workspace-lock:w1': { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: null } }
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.workspaceSealed, true)
  assert.equal(snap.task?.archived, true)
  assert.deepEqual(lockOf(host), { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: 'proj-7-dark-mode' })
  await worker.deactivate()
})

test('a reset detaches a sealed workspace, stops inference, and leaves binding to the user', async () => {
  const { host, main } = setUp({
    storage: {
      'workspace-lock:w1': { lockedAt: 5, boundChange: 'proj-7-dark-mode', completedChange: 'proj-7-dark-mode' }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', undefined)).workspaceSealed, true)
  const refused = await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-8-other' })
  assert.equal(refused.bound, false)
  assert.match(refused.message, /already completed/)

  assert.equal((await worker.request('workspace.reset', { workspaceId: 'w2' })).reset, false)
  assert.equal(lockOf(host)?.completedChange, 'proj-7-dark-mode')

  const reset = await worker.request('workspace.reset', { workspaceId: 'w1' })
  assert.deepEqual(reset, { reset: true, message: 'Binding reset. Pick a change or start a new one.' })
  const stored = lockOf(host)
  assert.equal(typeof stored?.resetAt, 'number')
  assert.deepEqual(stored, { lockedAt: null, boundChange: null, completedChange: null, resetAt: stored?.resetAt })

  // The name still matches the workspace, but a reset workspace is not guessed again.
  const start = await worker.request('workspace.get', undefined)
  assert.equal(start.sessionLocked, false)
  assert.equal(start.workspaceSealed, false)
  assert.equal(start.task, null)
  assert.equal(start.matchedBy, null)
  assert.deepEqual(start.availableChanges, ['proj-7-dark-mode', 'proj-8-other'])

  const bound = await worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-8-other' })
  assert.equal(bound.bound, true, bound.message)
  const rebound = await worker.request('workspace.get', undefined)
  assert.equal(rebound.task?.change, 'proj-8-other')
  assert.equal(rebound.sessionLocked, true)
  assert.equal(lockOf(host)?.resetAt, stored?.resetAt)

  const russian = await worker.request('workspace.reset', { workspaceId: 'w1', locale: 'ru' })
  assert.equal(russian.message, 'Привязка сброшена. Выберите изменение или начните новое.')
  await worker.deactivate()
})

test('after a reset a new change may reuse the name of an archived one without sealing again', async () => {
  const tree = {
    ...FRESH_TREE,
    [`${PATH}/openspec/changes/archive/2026-12-01-proj-7-dark-mode/proposal.md`]: PROPOSAL_MD
  }
  const sealed = setUp({ tree, agent: 'pi' })
  const sealedWorker = await mountWorker(sealed.main, { host: sealed.host })
  assert.equal((await sealedWorker.request('workspace.get', { agent: 'pi' })).workspaceSealed, true)
  await sealedWorker.deactivate()

  const { host, main } = setUp({
    tree,
    agent: 'pi',
    storage: { 'workspace-lock:w1': { lockedAt: null, boundChange: null, completedChange: null, resetAt: 9 } }
  })
  const worker = await mountWorker(main, { host })
  assert.equal((await worker.request('workspace.get', { agent: 'pi' })).workspaceSealed, false)
  const sent = await worker.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'terminal', agent: 'pi', terminalId: 't1' }, note: ''
  })
  assert.equal(sent.kind, 'confirmed')
  const stored = lockOf(host)
  assert.deepEqual(stored, {
    lockedAt: stored?.lockedAt,
    boundChange: 'proj-7-dark-mode',
    completedChange: null,
    pilotTarget: { kind: 'terminal', agent: 'pi', terminalId: 't1' },
    planRequested: true,
    resetAt: 9,
    ignoredArchives: ['2026-12-01-proj-7-dark-mode']
  })
  const waiting = await worker.request('workspace.get', { agent: 'pi' })
  assert.equal(waiting.sessionLocked, true)
  assert.equal(waiting.workspaceSealed, false)
  assert.equal(waiting.task, null)
  await worker.deactivate()
})

test('a binding cannot be reset or changed while a message is being sent', async () => {
  const { host, main } = newChatSetup()
  const worker = await mountWorker(main, { host })
  const [sent, reset, bound] = await Promise.all([
    worker.request('message.send', NEW_PROMPT),
    worker.request('workspace.reset', { workspaceId: 'w1' }),
    worker.request('workspace.bind', { workspaceId: 'w1', change: 'proj-7-dark-mode' })
  ])
  assert.equal(sent.kind, 'confirmed')
  assert.equal(reset.reset, false)
  assert.match(reset.message, /already being sent/)
  assert.equal(bound.bound, false)
  assert.equal(lockOf(host)?.boundChange, 'proj-7-dark-mode')
  await worker.deactivate()
})

test('worker localizes snapshot, checkpoints, send, target, edit, and chat errors in Russian while keeping commands and pointers English', async () => {
  const { host, main, runs } = setUp({
    tree: {
      ...TREE,
      [`${CHANGE}/tasks.md`]: TASKS_MD.replace('- [x] 1.1', '- [ ] 1.1'),
      [`${PATH}/openspec/board.json`]: JSON.stringify({
        complete: 'legacy',
        ticket: { pattern: '^proj-(\\d+)', key: 'PROJ-$1', url: 'https://tracker.example.com/browse/{ticket}' }
      })
    },
    agent: 'claude',
    terminalId: null,
    commandResponder(command, args) {
      if (args[0] === 'agent' && args[1] === 'list') return response({ agents: [chat('claude', 'orca-chat-1')] })
      if (args[0] === 'agent' && args[1] === 'send') return accepted('orca-chat-1')
      if (command === 'openspec' && args[0] === 'validate') {
        return JSON.stringify({
          items: [{ valid: false, issues: [{ level: 'ERROR', path: 'specs/dark-theme/spec.md', message: 'Missing SHALL keyword' }] }]
        })
      }
      return defaultResponder(command, args)
    }
  })
  const worker = await mountWorker(main, { host })

  const ruSnap = await worker.request('workspace.get', { agent: 'claude', locale: 'ru' })
  assert.ok(ruSnap.problems.some((p) => p.includes('больше не читается')))
  assert.equal(ruSnap.task?.procedures[0].id, 'update')
  assert.equal(ruSnap.task?.procedures[0].label, 'Исправить ошибки плана')
  assert.match(ruSnap.task?.procedures[0].tooltip ?? '', /Согласовать спеки/)
  assert.equal(ruSnap.task?.procedures[0].previewCommand, '/openspec-update-change proj-7-dark-mode')
  const valCp = ruSnap.task?.checkpoints.find((c) => c.id === 'validation-0')
  assert.equal(valCp?.title, 'Спека требует внимания')
  assert.equal(valCp?.detail, 'specs/dark-theme/spec.md: Missing SHALL keyword')

  const enSnap = await worker.request('workspace.get', { agent: 'claude' })
  assert.equal(enSnap.task?.procedures[0].label, 'Fix plan issues')
  assert.equal(enSnap.task?.checkpoints.find((c) => c.id === 'validation-0')?.title, 'Spec validation needs attention')

  const target = { kind: 'chat', agent: 'claude', sessionId: 'orca-chat-1' } as const
  const sent = await worker.request('message.send', {
    planRevision: ruSnap.planRevision,
    workspaceId: 'w1',
    target,
    intent: { kind: 'procedure', procedure: 'update', change: 'proj-7-dark-mode' },
    command: '/openspec-update-change proj-7-dark-mode',
    note: 'Поправь формулировки',
    locale: 'ru'
  })
  assert.equal(sent.kind, 'confirmed')
  assert.equal(sent.delivery, 'queued')
  assert.deepEqual(sent.target, target)
  assert.ok(runs.some((row) => row[2] === 'send' && row[5] === '--text=/openspec-update-change proj-7-dark-mode\n\nПоправь формулировки'))

  const pointer = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'proposal.md',
    item: 'Proposal',
    target,
    locale: 'ru'
  })
  assert.equal(pointer.preparedText, 'Regarding openspec/changes/proj-7-dark-mode/proposal.md (Proposal): ')
  assert.match(pointer.message, /Ссылка на proposal\.md подготовлена ниже/)

  const edited = await worker.request('change.edit', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    path: 'proposal.md',
    locale: 'ru'
  })
  assert.equal(edited.opened, true)
  assert.equal(edited.message, 'Открыт файл proposal.md')

  const missingFile = await worker.request('change.edit', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    path: '../secret.md',
    locale: 'ru'
  })
  assert.equal(missingFile.opened, false)
  assert.match(missingFile.message, /не относится к изменению/)

  await worker.deactivate()
})

const REMOTE_WORKSPACE = {
  id: 'w-remote',
  kind: 'worktree' as const,
  name: 'add-dark-mode',
  projectId: 'p1',
  path: '/srv/app',
  branch: 'feat/add-dark-mode',
  hostId: 'runtime:example-server'
}

test('without a focused workspace the panel shows a placeholder, even when Orca lists remote workspaces', async () => {
  for (const extraWorkspaces of [[], [REMOTE_WORKSPACE]]) {
    const { host, main, runs } = setUp({ unfocused: true, extraWorkspaces })
    const worker = await mountWorker(main, { host })
    const snap = await worker.request('workspace.get', undefined)
    assert.equal(snap.workspaceId, null)
    assert.equal(snap.workspaceMissing, 'unfocused')
    assert.deepEqual(snap.problems, [])
    assert.deepEqual(runs, [])
    await worker.deactivate()
  }
})

test('without a focused workspace the worker does not need the workspace list', async () => {
  const { main } = setUp({ unfocused: true })
  const failing = mockHost({
    results: {
      'workspace.readContext': () => null,
      'workspace.list': () => { throw new Error('Orca is busy') }
    }
  })
  const worker = await mountWorker(main, { host: failing })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.workspaceMissing, 'unfocused')
  assert.deepEqual(snap.problems, [])
  await worker.deactivate()
})

test('a focused workspace on another host is not on this computer and is never read locally', async () => {
  const { host, main, runs, watchers } = setUp({ hostId: 'ssh:dev-box' })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', { locale: 'ru' })
  assert.equal(snap.workspaceId, null)
  assert.equal(snap.workspaceMissing, 'notLocal')
  assert.deepEqual(snap.problems, [])
  assert.deepEqual(runs, [])
  assert.deepEqual(watchers, [])
  const chat = await worker.request('chat.context', { locale: 'ru' })
  assert.deepEqual(chat.context, { kind: 'unavailable', problem: t('ru', 'worker.remoteWorkspaceUnsupported') })
  await worker.deactivate()
})

test('a focused workspace missing from a complete list is not on this computer; a cut-off list stays a warning', async () => {
  // A workspace focused on a paired Orca server has an id that this computer's list lacks.
  const paired = setUp({ focusedId: () => 'identity:example-server|w-remote' })
  const pairedWorker = await mountWorker(paired.main, { host: paired.host })
  const snap = await pairedWorker.request('workspace.get', undefined)
  assert.equal(snap.workspaceId, null)
  assert.equal(snap.workspaceMissing, 'notLocal')
  assert.deepEqual(snap.problems, [])
  assert.deepEqual(paired.runs, [])
  await pairedWorker.deactivate()

  const cut = setUp({ focusedId: () => 'identity:example-server|w-remote', listTruncated: true })
  const cutWorker = await mountWorker(cut.main, { host: cut.host })
  const cutSnap = await cutWorker.request('workspace.get', { locale: 'ru' })
  assert.equal(cutSnap.workspaceMissing, null)
  assert.deepEqual(cutSnap.problems, [t('ru', 'worker.workspaceNotListed')])
  await cutWorker.deactivate()
})

test('an open unstarted chat tab is recognized as ready, receives the first message directly, and bridges post-send startup', async () => {
  let started = false
  const { host, main, runs } = setUp({
    noAgent: true, tree: FRESH_TREE, tab: () => ({ kind: 'chat', sessionId: 'start-tab-1' }),
    commandResponder(command, args) {
      if (args[0] !== 'agent') return defaultResponder(command, args)
      if (args[1] === 'list') return response({ agents: [], truncated: false })
      if (args[1] === 'read' && args[3] === 'orca_session_id:start-tab-1') {
        return response({
          orcaSessionId: 'start-tab-1', kind: 'chat', source: 'chat', agent: 'codex',
          entries: [], limited: false, ...(started ? { state: 'working' } : {})
        })
      }
      if (args[1] === 'send' && args[3] === 'orca_session_id:start-tab-1') {
        started = true
        return accepted('start-tab-1')
      }
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(pilot, { locale: 'ru-RU', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  try {
    assert.ok(view.find({ type: 'Text', text: 'Codex' }))
    assert.ok(view.find({ type: 'Text', text: '● Свободен' }))
    assert.equal(view.find({ text: /Не удалось определить активный чат/ }), null)
    const start = { text: 'Составить план…' }
    assert.equal(view.find(start)?.disabled, false)
    await view.press(start)
    await view.press({ type: 'Button', text: 'Составить план' })
    assert.equal(runs.some(row => row[2] === 'launch'), false)
    const sent = runs.filter(row => row[2] === 'send')
    assert.equal(sent.length, 1)
    assert.equal(sent[0][4], 'orca_session_id:start-tab-1')
    assert.deepEqual(lockOf(host)?.pilotTarget, { kind: 'chat', agent: 'codex', sessionId: 'start-tab-1' })
    // Even before `agent list` catches up, the post-send `working` state stays visible instead of focusUnknown.
    assert.ok(view.find({ type: 'Spinner', label: 'Работает' }))
    assert.equal(view.find({ text: /Не удалось определить активный чат/ }), null)
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('an unstarted tab works beside an open chat, while linked sessions stay isolated until closed and then allow handover', async () => {
  const first = { kind: 'chat', sessionId: 'chat-live', agent: 'codex' } as const
  const empty = { kind: 'chat', sessionId: 'chat-empty', agent: 'antigravity' } as const
  const dormant = { kind: 'chat', sessionId: 'chat-dormant', agent: 'codex' } as const
  let focus: ChatFocus = empty
  let liveOpen = true
  const { host, main, runs } = setUp({
    noAgent: true, tree: FRESH_TREE, tab: () => focus,
    commandResponder(command, args) {
      if (args[0] !== 'agent') return defaultResponder(command, args)
      if (args[1] === 'list') {
        return response({ agents: liveOpen ? [chat(first.agent, first.sessionId, 'done')] : [], truncated: false })
      }
      if (args[1] === 'read' && args[3] === `orca_session_id:${empty.sessionId}`) {
        return response({ orcaSessionId: empty.sessionId, kind: 'chat', source: 'chat', agent: empty.agent, entries: [], limited: false })
      }
      if (args[1] === 'read' && args[3] === `orca_session_id:${dormant.sessionId}`) {
        return response({
          orcaSessionId: dormant.sessionId, kind: 'chat', source: 'chat', agent: dormant.agent,
          entries: [{ kind: 'message', role: 'assistant', text: 'Old reply' }], limited: true
        })
      }
      if (args[1] === 'send' && args[3] === `orca_session_id:${first.sessionId}`) return accepted(first.sessionId)
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  const view = await mount(pilot, { locale: 'en', host: mockHost({ requests: {
    'chat.context': input => worker.request('chat.context', input),
    'chat.focus': input => worker.request('chat.focus', input),
    'workspace.get': input => worker.request('workspace.get', input),
    'workspace.pullRequests': input => worker.request('workspace.pullRequests', input),
    'workspace.attach': input => worker.request('workspace.attach', input),
    'message.send': input => worker.request('message.send', input)
  } }) })
  try {
    // Unlocked workspace: focusing a new empty Antigravity tab beside an open Codex chat selects Antigravity.
    assert.ok(view.find({ type: 'Text', text: 'Antigravity' }))
    assert.equal(view.find({ type: 'Text', text: 'Codex' }), null)
    // An unlisted transcript with history and no live state stays unconfirmed.
    focus = dormant
    assert.deepEqual((await worker.request('chat.context', { follow: true })).context, {
      kind: 'unavailable',
      problem: en['control.focusUnknown']
    })
    // Lock Pilot to the live Codex chat.
    focus = first
    await view.press({ label: 'Refresh' })
    await view.press({ text: 'Create plan…' })
    await view.press({ type: 'Button', text: 'Create plan' })
    assert.deepEqual(lockOf(host)?.pilotTarget, first)
    // While the linked chat is still open, switching to the empty tab reads nothing and points back to Codex.
    const readsBefore = runs.filter(row => row[2] === 'read').length
    focus = empty
    await view.press({ label: 'Refresh' })
    assert.equal(runs.filter(row => row[2] === 'read').length, readsBefore)
    assert.ok(view.find({ text: 'Switch to the Codex chat' }))
    assert.equal(view.find({ text: /Could not check Orca tabs/ }), null)
    // Once the linked chat closes, Pilot can be moved to the focused empty Antigravity tab.
    liveOpen = false
    await view.press({ label: 'Refresh' })
    await view.press({ text: 'Move Pilot here…' })
    await view.press({ text: 'Link chat' })
    assert.deepEqual(lockOf(host)?.pilotTarget, empty)
    assert.ok(view.find({ type: 'Text', text: 'Antigravity' }))
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
    await worker.deactivate()
  }
})

test('readChat returns switching when workspace focus settles from unavailable to a chat during listing', async () => {
  let polls = 0
  const { host, main } = setUp({
    noAgent: true, tree: FRESH_TREE,
    tab: () => (++polls === 1 ? { kind: 'unavailable' } : { kind: 'chat', sessionId: 'settled-chat' }),
    commandResponder(command, args) {
      if (args[0] !== 'agent') return defaultResponder(command, args)
      if (args[1] === 'list') return response({ agents: [], truncated: false })
      if (args[1] === 'installed') return response({ agents: [{ id: 'codex', name: 'Codex', default: true }] })
      return null
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    const first = await worker.request('chat.context', { follow: true })
    assert.equal(first.context.kind, 'switching')
    assert.deepEqual(first.focus, { kind: 'chat', sessionId: 'settled-chat' })
  } finally {
    await worker.deactivate()
  }
})
