import { assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { ActiveTaskView, PreflightReport, Spend, WorkspaceSnapshot } from './protocol'

const CLEAN_PREFLIGHT: PreflightReport = {
  superpowers: null,
  openspecCli: true,
  installedSkills: ['explore', 'new', 'continue', 'propose', 'ff', 'update', 'apply', 'verify', 'archive'],
  hasExtendedProfile: true,
  hasOrcaOpenspec: false,
  profileHint: null
}

const LONG_TASK = `2.5 ${'merged and deployed, checked on staging; '.repeat(26)}`

function makeTask(overrides: Partial<ActiveTaskView> = {}, secondTaskText = '1.2 wire the toggle'): ActiveTaskView {
  return {
    change: 'proj-7-dark-mode',
    archived: false,
    directory: 'changes/proj-7-dark-mode',
    step: 'review-plan',
    schemaName: 'spec-driven',
    artifacts: [
      { id: 'proposal', status: 'done', requires: [] },
      { id: 'specs', status: 'done', requires: ['proposal'] },
      { id: 'design', status: 'done', requires: ['proposal'] },
      { id: 'tasks', status: 'done', requires: ['specs', 'design'] }
    ],
    tasks: { done: 1, total: 2 },
    resume: 'wire the toggle',
    ticket: { key: 'PROJ-7', url: 'https://tracker.example.com/browse/PROJ-7' },
    pullRequests: [
      {
        repository: 'example-org/app',
        number: 14,
        state: 'open',
        draft: false,
        title: 'PROJ-7: dark mode toggle',
        url: 'https://github.com/example-org/app/pull/14'
      }
    ],
    pullRequestsUnknown: false,
    spend: null,
    checkpoints: [
      {
        id: 'open-question-0',
        tone: 'warning',
        blockingApply: false,
        title: 'Open question to settle',
        detail: 'Should dark mode follow prefers-color-scheme on first launch?',
        targetFile: 'design.md',
        targetItem: 'Should dark mode follow prefers-color-scheme on first launch?',
        fixAction: null
      },
      {
        id: 'uncovered-req-0',
        tone: 'accent',
        blockingApply: false,
        title: 'Requirement has no covering task yet',
        detail: 'High Contrast Mode is not covered by a task package.',
        targetFile: 'specs/dark-theme/spec.md',
        targetItem: 'Requirement: High Contrast Mode',
        fixAction: 'update'
      }
    ],
    parsed: {
      why: 'People working late need a low-glare theme.',
      declaredCapabilities: ['dark-theme'],
      requirements: [
        {
          capability: 'dark-theme',
          file: 'specs/dark-theme/spec.md',
          name: 'Theme Persistence',
          delta: 'ADDED',
          summary: 'The app SHALL persist the chosen theme across reloads.',
          scenarios: [
            {
              name: 'Reload preserves dark mode',
              steps: ['WHEN dark mode is selected', 'THEN reloading keeps dark mode active']
            }
          ],
          coveringTasks: ['1.1', '1.2']
        },
        {
          capability: 'dark-theme',
          file: 'specs/dark-theme/spec.md',
          name: 'High Contrast Mode',
          delta: 'MODIFIED',
          summary: 'The app SHALL increase border contrast when requested.',
          scenarios: [],
          coveringTasks: []
        }
      ],
      decisions: ['Store theme token set in CSS custom properties'],
      openQuestions: [{ source: 'design.md', text: 'Should dark mode follow prefers-color-scheme on first launch?' }],
      packages: [
        {
          index: 1,
          title: '1. Theme State & Toggle',
          covers: ['dark-theme/Theme Persistence'],
          files: ['src/theme.ts', 'src/toggle.tsx'],
          dependsOn: [],
          parallel: true,
          tasks: [
            { id: '1.1', text: '1.1 store the flag', done: true, hasVerification: false },
            { id: '1.2', text: secondTaskText, done: false, hasVerification: true }
          ]
        }
      ]
    },
    procedures: [
      {
        id: 'apply',
        label: 'Start implementation',
        primary: true,
        disabledReason: null,
        previewCommand: '/openspec-apply-change proj-7-dark-mode'
      },
      {
        id: 'update',
        label: 'Reconcile plan',
        primary: false,
        disabledReason: null,
        previewCommand: '/openspec-update-change proj-7-dark-mode'
      }
    ],
    childWorkers: [],
    ...overrides
  }
}

function makeSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    workspaceId: 'w1',
    workspaceName: 'PROJ-7',
    branch: 'feat/proj-7-dark-mode',
    defaultMode: 'pilot',
    preflight: CLEAN_PREFLIGHT,
    availableChanges: ['proj-7-dark-mode'],
    emptyStart: null,
    task: makeTask(),
    problems: [],
    spendEnabled: false,
    pullRequestsPending: false,
    checkedAt: 0,
    ...overrides
  }
}

function assertZeroTextInputs(view: TestPanel): void {
  assert.equal(view.findAll({ type: 'Input' }).length, 0)
  assert.equal(view.findAll({ type: 'Textarea' }).length, 0)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
}

const spend = (key: string, runs: number, costUsd: number): Spend => ({
  key,
  runs,
  costUsd,
  inputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 58367,
  outputTokens: 1_200_000,
  durationMs: 90_000,
  checkFailures: 1,
  escalated: 2
})

const MODELS = [spend('claude-sonnet-5-5', 3, 7.1), spend('claude-fable-5-2', 2, 4.9), spend('claude-haiku-5-5', 4, 0.4)]

const DETAIL = {
  total: spend('total', 9, 12.4),
  byModel: MODELS,
  byTask: [spend('1.2', 2, 1.5), spend('1.10', 3, 9.9), spend('no task', 4, 1)],
  byAgent: [spend('main', 5, 11), spend('Explore', 4, 1.4)]
}

const HISTORY = {
  total: spend('total', 14, 15.4),
  byModel: MODELS,
  months: [
    { month: '2026-01', total: spend('2026-01', 5, 3), byModel: [spend('claude-haiku-5-5', 5, 3)] },
    { month: '2026-02', total: spend('2026-02', 9, 12.4), byModel: MODELS }
  ]
}

interface HostSetup {
  dispatched?: unknown[]
  agentState?: 'working' | 'blocked' | 'waiting' | 'done'
  snapshot?: WorkspaceSnapshot | ((input: unknown) => WorkspaceSnapshot)
  pullRequests?: (input: unknown) => WorkspaceSnapshot
}

function hostWith(options: HostSetup = {}) {
  const dispatched = options.dispatched ?? []
  const state = options.agentState ?? 'waiting'
  const snapOption = options.snapshot ?? makeSnapshot()
  const getSnap = typeof snapOption === 'function' ? snapOption : () => snapOption
  const getPrs = options.pullRequests ?? getSnap

  return mockHost({
    results: {
      'agents.list': {
        agents: [{ terminalId: 't1', title: 'app: working', agent: 'claude', state, stateStartedAt: 0 }]
      },
      'workspace.readContext': {
        workspaceId: 'w1',
        branch: 'feat/proj-7-dark-mode',
        displayName: 'PROJ-7',
        terminals: [{ id: 't1', title: '⚪ app: working' }]
      }
    },
    requests: {
      'workspace.get': (input) => getSnap(input),
      'workspace.pullRequests': (input) => getPrs(input),
      'change.files': () => ({ files: ['proposal.md', 'design.md', 'tasks.md'], truncated: false }),
      'change.read': ({ path }) => ({ text: `# ${path}` }),
      'change.edit': (input) => {
        dispatched.push({ kind: 'edit', input })
        return { opened: true, message: `Opened ${input.path}` }
      },
      'change.spend': () => ({ spend: DETAIL }),
      'spend.history': () => ({ history: HISTORY }),
      'procedure.run': (input) => {
        dispatched.push({ kind: 'procedure', input })
        return { sent: true, message: `Sent ${input.procedure}` }
      },
      'task.run': (input) => {
        dispatched.push({ kind: 'task', input })
        return { sent: true, message: `Sent single task ${input.task}` }
      },
      'chat.target': (input) => {
        dispatched.push({ kind: 'target', input })
        return { sent: true, focused: true, message: `Prepared ${input.file} in chat` }
      }
    }
  })
}

test('while a load runs a new one waits and runs once, and the fresh flag is kept', async () => {
  const started: boolean[] = []
  let release: () => void = () => undefined
  const load = panel.singleFlight(async (fresh) => {
    started.push(fresh)
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  const first = load()
  void load()
  void load(true)
  void load()
  assert.deepEqual(started, [false])
  release()
  await first
  await Promise.resolve()
  assert.deepEqual(started, [false, true])
  release()
})

test('status glyphs and a trailing state are cut from an agent title', () => {
  assert.equal(panel.cleanTitle('⚪ claude: done'), 'claude')
  assert.equal(panel.cleanTitle('⚪ app: needs approval'), 'app')
  assert.equal(panel.cleanTitle('✳ working'), 'working')
  assert.equal(panel.cleanTitle(null), '')
})

test('Review plan renders 5-stage stepper, Points to review, structured specs, and zero text inputs', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({ dispatched }) })
  assertZeroTextInputs(view)

  assert.ok(view.find({ text: '1. Start ✓' }))
  assert.ok(view.find({ text: '2. Build plan ✓' }))
  assert.ok(view.find({ text: '3. Review plan' }))
  assert.ok(view.find({ text: '4. Implement' }))
  assert.ok(view.find({ text: '5. Verify & MR' }))
  assert.ok(view.find({ text: 'Next: wire the toggle' }))
  assert.ok(view.find({ text: 'PROJ-7' }))
  assert.ok(view.find({ text: 'app#14' }))

  const picker = view.find({ label: 'Target agent in "PROJ-7"' })
  assert.deepEqual(picker?.props.options, [{ value: 't1', label: 'Claude, waiting for you — "app"' }])

  // Calm checkpoints + spec cards on auto-selected Overview & Specs tab
  assert.ok(view.find({ text: /Open question to settle/ }))
  assert.ok(view.find({ text: 'Covered by 1.1, 1.2' }))
  assert.ok(view.find({ text: 'No task yet' }))
  assert.ok(view.find({ text: 'Store theme token set in CSS custom properties' }))

  // Reconcile action on checkpoint
  await view.press({ text: 'Reconcile' })
  assert.deepEqual(dispatched[0], {
    kind: 'procedure',
    input: { workspaceId: 'w1', change: 'proj-7-dark-mode', procedure: 'update', terminalId: 't1' }
  })

  // "To chat ↗" dispatches chat.target without any panel Input/Textarea
  const toChatButtons = view.findAll({ text: 'To chat ↗' })
  assert.ok(toChatButtons.length >= 4)
  await view.press(toChatButtons[0])
  assert.deepEqual(dispatched[1], {
    kind: 'target',
    input: {
      workspaceId: 'w1',
      change: 'proj-7-dark-mode',
      file: 'design.md',
      item: 'Should dark mode follow prefers-color-scheme on first launch?',
      terminalId: 't1'
    }
  })
  assert.ok(view.find({ text: 'Prepared design.md in chat' }))

  await view.unmount()
})

test('Step 0 fresh workspace displays suggested slug, runs start procedures, and binds existing changes', async () => {
  const dispatched: unknown[] = []
  const queries: unknown[] = []
  const step0 = makeSnapshot({
    availableChanges: ['proj-8-existing'],
    task: null,
    emptyStart: {
      suggestedSlug: 'proj-7-dark-mode',
      ticket: { key: 'PROJ-7', url: null },
      hasOpenspecRoot: true,
      procedures: [
        {
          id: 'explore',
          label: 'Explore decisions',
          primary: true,
          disabledReason: null,
          previewCommand: '/openspec-explore proj-7-dark-mode'
        },
        {
          id: 'new',
          label: 'Start step by step',
          primary: false,
          disabledReason: null,
          previewCommand: '/openspec-new-change proj-7-dark-mode'
        }
      ]
    }
  })
  const view = await mount(panel, {
    host: hostWith({
      dispatched,
      snapshot: (input) => {
        queries.push(input)
        return step0
      }
    })
  })
  assertZeroTextInputs(view)
  assert.ok(view.find({ text: 'proj-7-dark-mode' }))

  await view.press({ text: 'Explore decisions' })
  assert.deepEqual(dispatched, [
    { kind: 'procedure', input: { workspaceId: 'w1', change: null, procedure: 'explore', terminalId: 't1' } }
  ])

  await view.select({ label: 'Bind an existing active change' }, 'proj-8-existing')
  assert.equal(view.persisted.workspace.selectedChange, 'proj-8-existing')
  assert.equal(
    (queries[queries.length - 1] as { selectedChange?: string })?.selectedChange,
    'proj-8-existing'
  )

  await view.unmount()
})

test('Superpowers conflict shows remediation CodeView, disables procedures and tasks, and switches to Free chat', async () => {
  const conflictSnap = makeSnapshot({
    preflight: {
      ...CLEAN_PREFLIGHT,
      superpowers: {
        source: '~/.claude/settings.json',
        remediation: 'claude plugin disable superpowers@anthropic-plugin-directory'
      }
    },
    task: makeTask({
      step: 'apply',
      procedures: [
        {
          id: 'apply',
          label: 'Continue implementation',
          primary: true,
          disabledReason: 'Disable Superpowers or switch to Free chat before running OpenSpec Pilot procedures',
          previewCommand: '/openspec-apply-change proj-7-dark-mode'
        }
      ]
    })
  })
  const view = await mount(panel, { host: hostWith({ snapshot: conflictSnap }) })
  assertZeroTextInputs(view)

  assert.ok(view.find({ text: /Superpowers is active for this agent/ }))
  const codeView = view.find({ type: 'CodeView' })
  assert.equal(codeView?.props.code, 'claude plugin disable superpowers@anthropic-plugin-directory')

  const applyBtn = view.find({ text: 'Continue implementation' })
  assert.equal(applyBtn?.disabled, true)
  const runTaskBtn = view.find({ label: 'Run task 1.2' })
  assert.equal(runTaskBtn?.disabled, true)

  await view.press({ text: 'Switch to Free chat' })
  assert.equal(view.persisted.workspace.mode, 'free')
  assert.equal(view.find({ text: /Superpowers is active for this agent/ }), null)
  assert.ok(view.find({ text: 'Switch to OpenSpec Pilot' }))
  assertZeroTextInputs(view)

  await view.unmount()
})

test('Implement stage opens Tasks tab with package metadata, child workers, single-task run, and long labels', async () => {
  const dispatched: unknown[] = []
  const applySnap = makeSnapshot({
    task: makeTask(
      {
        step: 'apply',
        childWorkers: [
          { id: 'w-pkg1', name: 'proj-7-pkg1', branch: 'feat/proj-7-dark-mode-pkg1', state: 'working' }
        ]
      },
      LONG_TASK
    )
  })
  const view = await mount(panel, { host: hostWith({ dispatched, snapshot: applySnap }) })
  assertZeroTextInputs(view)

  assert.ok(view.find({ text: 'Workers: 1' }))
  assert.ok(view.find({ text: 'proj-7-pkg1' }))
  assert.ok(view.find({ text: 'Covers: dark-theme/Theme Persistence' }))
  assert.ok(view.find({ text: 'Files: src/theme.ts, src/toggle.tsx' }))

  const boxes = view.findAll({ type: 'Checkbox' })
  assert.equal(boxes.length, 2)
  const shown = `${boxes[1].label ?? ''} ${view.find({ text: /^…/ })?.text ?? ''}`
    .replaceAll('…', '')
    .replace(/\s+/g, ' ')
  assert.equal(shown, LONG_TASK.replace(/\s+/g, ' ').trim())

  assert.equal(view.find({ label: 'Run task 1.1' }), null)
  await view.press({ label: 'Run task 1.2' })
  assert.deepEqual(dispatched[0], {
    kind: 'task',
    input: { workspaceId: 'w1', change: 'proj-7-dark-mode', task: LONG_TASK, terminalId: 't1' }
  })

  await view.press({ label: 'Target task 1.2 in chat' })
  assert.deepEqual(dispatched[1], {
    kind: 'target',
    input: {
      workspaceId: 'w1',
      change: 'proj-7-dark-mode',
      file: 'tasks.md',
      item: 'task 1.2',
      terminalId: 't1'
    }
  })

  await view.unmount()
})

test('busy or blocked agents disable procedure and single-task buttons', async () => {
  for (const agentState of ['working', 'blocked'] as const) {
    const view = await mount(panel, {
      host: hostWith({ agentState, snapshot: makeSnapshot({ task: makeTask({ step: 'apply' }) }) })
    })
    assert.equal(view.find({ text: 'Start implementation' })?.disabled, true, agentState)
    assert.equal(view.find({ label: 'Run task 1.2' })?.disabled, true, agentState)
    assert.ok(view.find({ text: /wait until it stops/ }), agentState)
    await view.unmount()
  }
})

test('branch-archived change shows Archived on branch badge, GitLab !ref links, and Files preview', async () => {
  const archivedSnap = makeSnapshot({
    task: makeTask({
      archived: true,
      directory: 'changes/archive/2026-04-17-proj-7-dark-mode',
      step: 'verify-finish',
      tasks: { done: 2, total: 2 },
      pullRequests: [
        {
          repository: 'team/app',
          number: 29,
          state: 'open',
          draft: false,
          title: 'PROJ-7: dark mode toggle',
          url: 'https://gitlab.example.com/team/app/-/merge_requests/29'
        }
      ],
      procedures: []
    })
  })
  const view = await mount(panel, { host: hostWith({ snapshot: archivedSnap }) })
  assertZeroTextInputs(view)

  assert.ok(view.find({ text: 'Archived on branch' }))
  assert.ok(view.find({ text: 'app!29' }))
  // Archived tasks never show single-task Run play buttons
  assert.equal(view.find({ label: 'Run task 1.2' }), null)

  await view.select({ label: 'Inspector' }, 'files')
  assert.equal(view.find({ label: 'File' })?.props.value, 'proposal.md')
  assert.equal(view.find({ type: 'Markdown' })?.props.content, '# proposal.md')

  await view.unmount()
})

test('pending pull requests show progress first and recover cleanly if workspace.pullRequests fails', async () => {
  const pendingSnap = makeSnapshot({
    pullRequestsPending: true,
    task: makeTask({ pullRequests: null, pullRequestsUnknown: true })
  })
  const pendingView = await mount(panel, {
    host: hostWith({ snapshot: pendingSnap, pullRequests: () => pendingSnap })
  })
  assert.ok(pendingView.find({ text: 'Checking branch pull / merge requests…' }))
  await pendingView.unmount()

  const failedView = await mount(panel, {
    host: hostWith({
      snapshot: pendingSnap,
      pullRequests: () => {
        throw new Error('workspace.pullRequests timed out')
      }
    })
  })
  assert.ok(failedView.find({ text: 'Pull / merge requests could not be checked; Refresh to retry.' }))
  assert.deepEqual(failedView.errors, [])
  await failedView.unmount()
})

test('Agent runs tab and Spend history render tables when enabled and stay hidden when disabled', async () => {
  const offView = await mount(panel, { host: hostWith() })
  assert.equal(offView.find({ text: 'Spend' }), null)
  assert.equal(offView.find({ text: /^Agent runs:/ }), null)
  await offView.unmount()

  const withSpend = makeSnapshot({
    spendEnabled: true,
    task: makeTask({ spend: { total: spend('total', 9, 12.4), byModel: MODELS } })
  })
  const view = await mount(panel, { host: hostWith({ snapshot: withSpend }) })
  assertZeroTextInputs(view)

  assert.ok(view.find({ text: 'Agent runs: $12.40 · sonnet-5-5 $7.10 · fable-5-2 $4.90 · haiku-5-5 $0.40' }))

  await view.select({ label: 'Inspector' }, 'runs')
  const byTask = view.find({ type: 'Table', label: 'Agent runs by task' })
  assert.equal((byTask?.props.rows as unknown[]).length, 3)
  const byModel = view.find({ type: 'Table', label: 'Agent runs by model' })
  assert.equal((byModel?.props.rows as { cells: { name: string } }[])[0].cells.name, 'sonnet-5-5')
  const byAgent = view.find({ type: 'Table', label: 'Agent runs by agent type' })
  assert.deepEqual(byAgent?.props.rows, [
    { key: 'main', cells: { name: 'main', runs: 5, cost: '$11.00' } },
    { key: 'Explore', cells: { name: 'Explore', runs: 4, cost: '$1.40' } }
  ])

  await view.press({ text: 'Spend' })
  assert.ok(view.find({ text: 'Agent spend, all changes: $15.40 in 14 runs' }))
  const months = view.find({ type: 'Table', label: 'Spend by month' })
  assert.equal((months?.props.rows as unknown[]).length, 2)
  await view.press({ text: 'Spend' })
  assert.equal(view.find({ type: 'Table', label: 'Spend by month' }), null)

  await view.unmount()
})
