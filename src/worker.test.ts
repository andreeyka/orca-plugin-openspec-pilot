import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { SUPERPOWERS_BLOCK_REASON } from './changes'
import { fakeFiles } from './fake-files'
import { register } from './handlers'
import { t } from './i18n/index'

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
  hostId?: string
  focusedId?: () => string
  agent?: string
  noAgent?: boolean
  rejectStorage?: boolean
  agentState?: 'working' | 'blocked' | 'waiting' | 'done'
  terminalId?: string | null
  branch?: string
  displayName?: string
  tree?: Record<string, string>
  storage?: Record<string, { lockedAt: number; boundChange: string | null; completedChange: string | null }>
  settings?: Record<string, boolean>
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
const chat = (agent: string, orcaSessionId: string) => ({
  kind: 'chat', agent, title: 'Plan', state: 'working', hostId: 'local', worktreeId: `p1::${PATH}`, orcaSessionId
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
  const agentState = options.agentState ?? 'waiting'
  const terminalId = options.noAgent ? null : options.terminalId === undefined ? 't1' : options.terminalId
  const responder = options.commandResponder ?? defaultResponder

  const host = mockHost({
    storage: options.storage,
    settings: options.settings,
    results: {
      ...(options.rejectStorage ? { 'storage.set': () => { throw new Error('Storage unavailable') } } : {}),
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
        truncated: false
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
      'terminal.sendText': { accepted: true },
      'terminal.focus': { focused: true },
      'editor.open': { opened: true }
    }
  })

  const io = {
    ...fakeFiles(options.tree ?? TREE),
    homeDir: HOME,
    run: async (command: string, args: string[]) => {
      runs.push([command, ...args])
      if (args[0] === 'agent' && !options.commandResponder && !terminalId) {
        if (args[1] === 'list') return response({ agents: [chat(agent, 'orca-chat-1')] })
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

test('resolves the focused workspace task, persists lock, parses specs/design/packages, and looks up branch PRs asynchronously', async () => {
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
  assert.equal(first.sessionLocked, true)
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
  assert.equal(
    (host.data().storage['workspace-lock:w1'] as { boundChange: string }).boundChange,
    'proj-7-dark-mode'
  )

  const withPrs = await worker.request('workspace.pullRequests', undefined)
  assert.equal(withPrs.pullRequestsPending, false)
  assert.equal(withPrs.task?.pullRequests?.[0]?.number, 14)
  assert.equal(withPrs.task?.step, 'verify-finish')
  await worker.deactivate()
})

test('Step 0 empty workspace starts unlocked, respects openspecByDefault, and locks irreversibly on first procedure', async () => {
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
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: null, procedure: 'new' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'codex' },
    command: '$openspec-new-change proj-42-webhook-retries',
    note: ''
  })
  assert.equal(sent.sent, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    { terminalId: 't1', text: '$openspec-new-change proj-42-webhook-retries', enter: true }
  ])
  assert.equal(worker.posts.some((post) => post.event === 'board.changed'), true)

  const afterLock = await worker.request('workspace.get', { agent: 'codex' })
  assert.equal(afterLock.sessionLocked, true)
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
    agentState: 'working',
    branch: 'feat/proj-42-webhook-retries',
    displayName: 'Webhooks',
    tree: emptyTree
  })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.sessionLocked, false)

  const explored = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: null, procedure: 'explore' },
    target: { kind: 'chat', sessionId: 'orca-chat-1', agent: 'antigravity' },
    command: snap.emptyStart?.procedures.find((action) => action.id === 'explore')?.previewCommand ?? '',
    note: ''
  })
  assert.equal(explored.sent, true)
  assert.equal(explored.locked, true)
  const delivery = runs.find((row) => row[2] === 'send')
  assert.equal(delivery?.[4], 'orca_session_id:orca-chat-1')
  assert.match(delivery?.[5] ?? '', /^--text=Use the openspec-explore skill/)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  const lockedSnap = await worker.request('workspace.get', undefined)
  assert.equal(lockedSnap.sessionLocked, true)
  await worker.deactivate()
})

test('native chat receives the single task while pointers remain unsent and reject traversal and control chars', async () => {
  const { host, main, runs } = setUp({ agent: 'claude', terminalId: null })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)

  const taskPrepared = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'task', change: 'proj-7-dark-mode', task: '1.2 Wire persistence and verify reload test passes' },
    target: { kind: 'chat', sessionId: 'orca-chat-1', agent: 'claude' },
    command: '/openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
    note: ''
  })
  assert.equal(taskPrepared.sent, true)
  assert.equal(
    runs.find((row) => row[2] === 'send')?.[5],
    '--text=/openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes'
  )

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

test('Superpowers conflict hard-blocks procedures and tasks in the worker without sending text', async () => {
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
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.deepEqual(procResult, { sent: false, message: SUPERPOWERS_BLOCK_REASON })

  const taskResult = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'task', change: 'proj-7-dark-mode', task: '1.2 Wire persistence and verify reload test passes' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.deepEqual(taskResult, { sent: false, message: SUPERPOWERS_BLOCK_REASON })
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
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
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.equal(blockedApply.sent, false)
  const blockedTask = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'task', change: 'proj-7-dark-mode', task: '1.2 Wire persistence and verify reload test passes' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '/openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
    note: ''
  })
  assert.equal(blockedTask.sent, false)
  assert.equal(blockedTask.message, blockedApply.message)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  valid = true
  const unlocked = await worker.request('workspace.get', { fresh: true })
  assert.equal(unlocked.task?.procedures[0]?.id, 'apply')
  assert.equal(unlocked.task?.procedures[0]?.disabledReason, null)
  valid = false
  const rechecked = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: unlocked.task?.procedures[0]?.previewCommand ?? '', note: ''
  })
  assert.equal(rechecked.sent, false)
  assert.equal(rechecked.message, blockedApply.message)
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
  assert.equal(
    (host.data().storage['workspace-lock:w1'] as { completedChange: string }).completedChange,
    'proj-7-dark-mode'
  )

  const refusedStart = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'procedure', change: 'proj-8-second', procedure: 'propose' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
    command: '',
    note: ''
  })
  assert.equal(refusedStart.sent, false)
  assert.match(refusedStart.message, /already completed/)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  // Legacy change.files and change.read are removed
  await assert.rejects(() => worker.request('change.read', { path: 'proposal.md' }))
  await assert.rejects(() => worker.request('change.files', {}))
  await worker.deactivate()
})

test('a single open task is translated for the target agent; completed or foreign tasks are refused', async () => {
  const { host, main } = setUp({ agent: 'codex' })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)
  const ok = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'task', change: 'proj-7-dark-mode', task: '1.2 Wire persistence and verify reload test passes' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'codex' },
    command: '$openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
    note: ''
  })
  assert.equal(ok.sent, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    {
      terminalId: 't1',
      text: '$openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
      enter: true
    }
  ])
  const done = await worker.request('message.send', {
    workspaceId: 'w1',
    intent: { kind: 'task', change: 'proj-7-dark-mode', task: '1.1 Add token palette and verify unit tests pass' },
    target: { kind: 'terminal', terminalId: 't1', agent: 'codex' },
    command: '$openspec-apply-change proj-7-dark-mode only task 1.1 Add token palette and verify unit tests pass',
    note: ''
  })
  assert.equal(done.sent, false)
  assert.match(done.message, /not an open task/)
  await worker.deactivate()
})

const RUN_LINE = (fields: Record<string, unknown>): string => `${JSON.stringify(fields)}\n`

test('spend detail and monthly history work across active, archived, and configured folders', async () => {
  const spendTree = {
    ...TREE,
    [`${PATH}/openspec/board.json`]: JSON.stringify({
      ...JSON.parse(BOARD_JSON),
      runs: { folders: ['tmp/agent-runs'] }
    }),
    [`${CHANGE}/agent-runs.jsonl`]:
      RUN_LINE({ at: '2026-01-10T10:00:00Z', model: 'claude-sonnet-5-5', agentType: 'main', task: '1.1', costUsd: 2 }) +
      RUN_LINE({ at: '2026-01-11T10:00:00Z', model: 'claude-haiku-5-5', agentType: 'Explore', task: '1.2', costUsd: 0.5 }),
    [`${PATH}/openspec/changes/archive/2025-12-01-old/agent-runs.jsonl`]: RUN_LINE({
      at: '2025-12-05T10:00:00Z',
      model: 'claude-sonnet-5-5',
      costUsd: 1
    }),
    [`${PATH}/tmp/agent-runs/loose.jsonl`]: RUN_LINE({
      at: '2026-02-01T10:00:00Z',
      model: 'claude-haiku-5-5',
      costUsd: 0.25
    })
  }
  const { host, main } = setUp({ tree: spendTree })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', undefined)
  assert.equal(snap.spendEnabled, true)
  assert.equal(snap.task?.spend?.total.costUsd, 2.5)
  const detail = await worker.request('change.spend', { workspaceId: 'w1', change: 'proj-7-dark-mode' })
  assert.deepEqual(detail.spend?.byTask.map((t) => t.key), ['1.1', '1.2'])
  const { history } = await worker.request('spend.history', undefined)
  assert.equal(history?.total.costUsd, 3.75)
  await worker.deactivate()
})

const FRESH_TREE = { ...BASE_SKILLS, [`${PATH}/openspec/board.json`]: BOARD_JSON }

function newChatSetup(launch: string | null, delivery: string | null) {
  return setUp({
    noAgent: true,
    tree: FRESH_TREE,
    commandResponder: (cmd, args) => {
      if (args[0] !== 'agent') return defaultResponder(cmd, args)
      switch (args[1]) {
        case 'list': return response({ agents: [], truncated: false })
        case 'installed': return response({ agents: [{ id: 'pi', name: 'Pi', default: true }] })
        case 'launch': return launch
        case 'send': return delivery
        default: return null
      }
    }
  })
}

const NEW_PROMPT = {
  workspaceId: 'w1',
  intent: { kind: 'procedure', change: null, procedure: 'propose' },
  target: { kind: 'new', agent: 'pi' },
  command: '/skill:openspec-propose proj-7-dark-mode',
  note: 'Add keyboard support.\nKeep the existing theme.'
} as const

const LAUNCHED = response({ outcome: { kind: 'structured', sessionId: 'provider', handle: 'orca_session_id:created' } })

test('new chat launches once and sends exactly the preview as one argument to its structured handle', async () => {
  const { host, main, runs } = newChatSetup(LAUNCHED, accepted('created'))
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('chat.context', undefined), {
    workspaceId: 'w1',
    context: { kind: 'start', agents: [{ id: 'pi', name: 'Pi', preferred: true }] }
  })
  const sent = await worker.request('message.send', NEW_PROMPT)
  assert.equal(sent.sent, true, sent.message)
  assert.deepEqual(sent.opened, { kind: 'chat', agent: 'pi', sessionId: 'created' })
  assert.deepEqual(runs.filter((row) => row[2] === 'launch' || row[2] === 'send').map((row) => row.slice(1)), [
    ['agent', 'launch', '--worktree', 'path:/work/app', '--agent', 'pi', '--surface', 'chat', '--focus', '--environment', 'local', '--json'],
    ['agent', 'send', '--id', 'orca_session_id:created', `--text=${NEW_PROMPT.command}\n\n${NEW_PROMPT.note}`, '--environment', 'local', '--json']
  ])
  assert.equal((await worker.request('workspace.get', { agent: 'pi' })).sessionLocked, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('concurrent submissions for one workspace can only launch and send once', async () => {
  const { host, main, runs } = newChatSetup(LAUNCHED, accepted('created'))
  const worker = await mountWorker(main, { host })
  const results = await Promise.all([
    worker.request('message.send', NEW_PROMPT),
    worker.request('message.send', NEW_PROMPT)
  ])
  assert.equal(results.filter((result) => result.sent).length, 1)
  assert.match(results.find((result) => !result.sent)?.message ?? '', /already being sent/)
  assert.deepEqual(runs.filter((row) => row[2] === 'launch' || row[2] === 'send').map((row) => row[2]),
    ['launch', 'send'])
  await worker.deactivate()
})

test('terminal fallback, launch failures, missing or wrong receipts never lock or retry automatically', async () => {
  for (const { launch, delivery, sends } of [
    { launch: response({ outcome: { kind: 'terminal', handle: 't1' } }), delivery: null, sends: 0 },
    { launch: null, delivery: null, sends: 0 },
    { launch: LAUNCHED, delivery: null, sends: 1 },
    { launch: LAUNCHED, delivery: response({ status: 'rejected' }), sends: 1 },
    { launch: LAUNCHED, delivery: accepted('different'), sends: 1 }
  ]) {
    const { host, main, runs } = newChatSetup(launch, delivery)
    const worker = await mountWorker(main, { host })
    const result = await worker.request('message.send', NEW_PROMPT)
    assert.equal(result.sent, false)
    assert.equal(result.opened?.sessionId, sends ? 'created' : undefined)
    assert.equal(runs.filter((row) => row[2] === 'send').length, sends)
    assert.equal(runs.filter((row) => row[2] === 'launch').length, 1)
    assert.deepEqual(host.callsOf('terminal.sendText'), [])
    assert.equal(host.data().storage['workspace-lock:w1'], undefined)
    await worker.deactivate()
  }
})

test('a different workspace, stale preview, unavailable agent and changed stage cannot start a chat', async () => {
  const { host, main, runs } = newChatSetup(LAUNCHED, accepted('created'))
  const worker = await mountWorker(main, { host })
  for (const input of [
    { ...NEW_PROMPT, workspaceId: 'other' },
    { ...NEW_PROMPT, command: 'wrong' },
    { ...NEW_PROMPT, target: { kind: 'new', agent: 'unknown' } },
    { ...NEW_PROMPT, intent: { ...NEW_PROMPT.intent, procedure: 'apply' } },
    { ...NEW_PROMPT, note: 'text\u001b[2J' }
  ] as const) {
    const result = await worker.request('message.send', input)
    assert.equal(result.sent, false)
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
    workspaceId: 'w1', intent: { kind: 'free' }, target, command: '', note: 'Hello'
  })
  assert.equal(message.sent, false)
  assert.match(message.message, /focused workspace changed/)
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
    workspaceId: 'w1', target: { kind: 'chat', agent: 'claude', sessionId: 'mine' },
    intent: { kind: 'free' }, command: '', note: '--now hello'
  } as const
  assert.equal((await worker.request('message.send', input)).sent, true)
  open = false
  assert.equal((await worker.request('message.send', input)).sent, false)
  assert.equal((await worker.request('message.send', {
    ...input, target: { ...input.target, agent: 'codex', sessionId: 'other' }
  })).sent, false)
  assert.equal((await worker.request('message.send', NEW_PROMPT)).sent, false)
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
    workspaceId, target: { kind: 'chat', agent: 'codex', sessionId: 'orca-chat-1' },
    intent: { kind: 'free' }, command: '', note: 'Hello'
  })
  assert.equal(result.sent, true)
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
      workspaceId: 'w1', target: { kind: 'chat', agent: 'claude', sessionId: 'mine' },
      intent: { kind: 'free' }, command: '', note: 'Hello'
    })
    assert.equal(result.sent, false)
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
  assert.equal(blocked.message, SUPERPOWERS_BLOCK_REASON)
  const free = await worker.request('message.send', {
    workspaceId: 'w1', target, intent: { kind: 'free' }, command: '', note: 'Explore options'
  })
  assert.equal(free.sent, true)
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

test('a storage error after acceptance keeps the lock in memory without repeated sends', async () => {
  const { host, main, runs } = setUp({ tree: FRESH_TREE, agent: 'pi', rejectStorage: true })
  const worker = await mountWorker(main, { host })
  const sent = await worker.request('message.send', {
    ...NEW_PROMPT, target: { kind: 'terminal', agent: 'pi', terminalId: 't1' }, note: ''
  })
  assert.equal(sent.sent, true)
  assert.equal(sent.locked, true)
  const state = await worker.request('workspace.get', { agent: 'pi' })
  assert.equal(state.sessionLocked, true)
  assert.ok(state.problems.some((message) => message.includes('could not save')))
  assert.equal(host.callsOf('terminal.sendText').length, 1)
  assert.equal(runs.some((row) => row[2] === 'send'), false)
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
    workspaceId: 'w1',
    target,
    intent: { kind: 'procedure', procedure: 'update', change: 'proj-7-dark-mode' },
    command: '/openspec-update-change proj-7-dark-mode',
    note: 'Поправь формулировки',
    locale: 'ru'
  })
  assert.equal(sent.sent, true)
  assert.equal(sent.message, 'Сообщение поставлено в очередь чата.')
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

test('without a focused workspace the panel says why when Orca lists remote workspaces', async () => {
  const local = setUp({ unfocused: true })
  const localWorker = await mountWorker(local.main, { host: local.host })
  assert.deepEqual((await localWorker.request('workspace.get', undefined)).problems, [
    t('en', 'worker.noWorkspaceFocused')
  ])
  await localWorker.deactivate()

  const remote = setUp({ unfocused: true, extraWorkspaces: [REMOTE_WORKSPACE] })
  const remoteWorker = await mountWorker(remote.main, { host: remote.host })
  const snap = await remoteWorker.request('workspace.get', undefined)
  assert.equal(snap.workspaceId, null)
  assert.deepEqual(snap.problems, [t('en', 'worker.noLocalWorkspaceFocused')])
  assert.deepEqual((await remoteWorker.request('workspace.get', { locale: 'ru' })).problems, [
    t('ru', 'worker.noLocalWorkspaceFocused')
  ])
  assert.deepEqual(remote.runs, [])
  await remoteWorker.deactivate()
})

test('a failing workspace list still reports that no workspace is focused', async () => {
  const { main } = setUp({ unfocused: true })
  const failing = mockHost({
    results: {
      'workspace.readContext': () => null,
      'workspace.list': () => { throw new Error('Orca is busy') }
    }
  })
  const worker = await mountWorker(main, { host: failing })
  assert.deepEqual((await worker.request('workspace.get', undefined)).problems, [
    t('en', 'worker.noWorkspaceFocused')
  ])
  await worker.deactivate()
})

test('a focused workspace on another host is named as remote and never read locally', async () => {
  const { host, main, runs, watchers } = setUp({ hostId: 'ssh:dev-box' })
  const worker = await mountWorker(main, { host })
  const snap = await worker.request('workspace.get', { locale: 'ru' })
  assert.equal(snap.workspaceId, null)
  assert.deepEqual(snap.problems, [t('ru', 'worker.remoteWorkspaceUnsupported')])
  assert.deepEqual(runs, [])
  assert.deepEqual(watchers, [])
  await worker.deactivate()
})
