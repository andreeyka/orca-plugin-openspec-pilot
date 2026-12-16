import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { SUPERPOWERS_BLOCK_REASON } from './changes'
import { fakeFiles } from './fake-files'
import { register } from './handlers'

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
  agent?: string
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

function defaultResponder(command: string, args: string[]): string | null {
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
  const terminalId = options.terminalId === undefined ? 't1' : options.terminalId
  const responder = options.commandResponder ?? defaultResponder

  const host = mockHost({
    storage: options.storage,
    settings: options.settings,
    results: {
      'workspace.readContext': {
        workspaceId: 'w1',
        branch,
        displayName,
        terminals: terminalId ? [{ id: terminalId, title: agent }] : []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'w1',
            kind: 'worktree',
            name: displayName,
            projectId: 'p1',
            path: PATH,
            branch,
            hostId: 'local'
          },
          ...(options.extraWorkspaces ?? [])
        ],
        truncated: false
      },
      'agents.list': {
        agents: [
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

  const sent = await worker.request('procedure.run', {
    workspaceId: 'w1',
    change: 'proj-42-webhook-retries',
    procedure: 'new',
    terminalId: 't1'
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

test('native Orca chat-pane agent (terminalId: null) locks session and returns preparedText without terminal.sendText', async () => {
  const emptyTree = {
    ...BASE_SKILLS,
    [`${PATH}/openspec/board.json`]: BOARD_JSON,
    [`${PATH}/openspec/config.yaml`]: 'schema: spec-driven\n'
  }
  const { host, main } = setUp({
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

  const explored = await worker.request('procedure.run', {
    workspaceId: 'w1',
    change: null,
    procedure: 'explore',
    terminalId: null,
    agent: 'antigravity'
  })
  assert.equal(explored.sent, false)
  assert.ok(explored.preparedText?.includes('openspec-explore'))
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  const lockedSnap = await worker.request('workspace.get', undefined)
  assert.equal(lockedSnap.sessionLocked, true)
  await worker.deactivate()
})

test('native chat-pane agent prepares task.run and chat.target pointers while rejecting traversal and control chars', async () => {
  const { host, main } = setUp({ agent: 'claude', terminalId: null })
  const worker = await mountWorker(main, { host })
  await worker.request('workspace.get', undefined)

  const taskPrepared = await worker.request('task.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    task: '1.2 Wire persistence and verify reload test passes',
    terminalId: null,
    agent: 'claude'
  })
  assert.equal(taskPrepared.sent, false)
  assert.equal(
    taskPrepared.preparedText,
    '/openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes'
  )

  const chatPrepared = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'specs/dark-theme/spec.md',
    item: 'Requirement: Persist theme selection',
    terminalId: null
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
    terminalId: null
  })
  assert.equal(hostile.preparedText, undefined)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])
  await worker.deactivate()
})

test('Superpowers conflict hard-blocks procedure.run and task.run in the worker without sending text', async () => {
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

  const procResult = await worker.request('procedure.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    procedure: 'apply',
    terminalId: 't1'
  })
  assert.deepEqual(procResult, { sent: false, message: SUPERPOWERS_BLOCK_REASON })

  const taskResult = await worker.request('task.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    task: '1.2 Wire persistence and verify reload test passes',
    terminalId: 't1'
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
  const blockedApply = await worker.request('procedure.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    procedure: 'apply',
    terminalId: 't1'
  })
  assert.equal(blockedApply.sent, false)
  assert.deepEqual(host.callsOf('terminal.sendText'), [])

  valid = true
  const cleanWorker = await mountWorker(main, { host })
  const unlocked = await cleanWorker.request('workspace.get', undefined)
  assert.equal(unlocked.task?.procedures[0]?.id, 'apply')
  assert.equal(unlocked.task?.procedures[0]?.disabledReason, null)
  await worker.deactivate()
  await cleanWorker.deactivate()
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
    terminalId: 't1'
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
    terminalId: 't1'
  })
  assert.equal(traversal.sent, false)

  const hostile = await worker.request('chat.target', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    file: 'design.md',
    item: 'Decision\r\n!rm -rf /',
    terminalId: 't1'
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

  const refusedStart = await worker.request('procedure.run', {
    workspaceId: 'w1',
    change: 'proj-8-second',
    procedure: 'propose',
    terminalId: 't1'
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
  const ok = await worker.request('task.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    task: '1.2 Wire persistence and verify reload test passes',
    terminalId: 't1'
  })
  assert.equal(ok.sent, true)
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    {
      terminalId: 't1',
      text: '$openspec-apply-change proj-7-dark-mode only task 1.2 Wire persistence and verify reload test passes',
      enter: true
    }
  ])
  const done = await worker.request('task.run', {
    workspaceId: 'w1',
    change: 'proj-7-dark-mode',
    task: '1.1 Add token palette and verify unit tests pass',
    terminalId: 't1'
  })
  assert.equal(done.sent, false)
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
