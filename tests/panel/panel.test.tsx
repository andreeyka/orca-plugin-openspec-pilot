import { assert, mockHost, mount, test, type TestPanel, type TreeSnapshot } from 'orca/testing'
import { createTranslator, SUPPORTED_LOCALES } from '../../src/shared/i18n/index'
import { agentBlocker } from '../../src/shared/message'
import * as pilot from '../support/pilot'
import type {
  ActiveTaskView, AgentModel, AgentState, ChatContext, ChatFocus, ChatTarget, ChildWorkerStatus, SendMessage, SendResult, PluginVersionInput, PluginVersionView, PreflightReport,
  PullRequest, WorkspaceQueryInput, WorkspaceSnapshot, WorkTime
} from '../../src/shared/protocol'

// Exercise the detailed workbench independently of the default control panel.
const panel = { ...pilot, default: pilot.FullPanel }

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
    strictValidation: 'passed',
    schemaName: 'spec-driven',
    artifacts: [
      { id: 'proposal', status: 'done', requires: [], output: 'proposal.md', files: ['proposal.md'] },
      { id: 'specs', status: 'done', requires: ['proposal'], output: 'specs/**/*.md', files: ['specs/dark-theme/spec.md'] },
      { id: 'design', status: 'done', requires: ['proposal'], output: 'design.md', files: ['design.md'] },
      { id: 'tasks', status: 'done', requires: ['specs', 'design'], output: 'tasks.md', files: ['tasks.md'] }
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
    time: null,
    checkpoints: [
      {
        id: 'open-question-0',
        tone: 'warning',
        kind: 'question',
        title: 'Open question to settle',
        detail: 'Should dark mode follow prefers-color-scheme on first launch?',
        targetFile: 'design.md',
        targetItem: 'Should dark mode follow prefers-color-scheme on first launch?',
        fixAction: null
      },
      {
        id: 'uncovered-req-0',
        tone: 'accent',
        kind: 'uncovered',
        title: 'Requirement has no covering task yet',
        detail: 'High Contrast Mode is not covered by a task package.',
        targetFile: 'specs/dark-theme/spec.md',
        targetItem: 'Requirement: High Contrast Mode',
        fixAction: 'update'
      }
    ],
    parsed: {
      declaredCapabilities: ['dark-theme'],
      requirements: [
        {
          capability: 'dark-theme',
          file: 'specs/dark-theme/spec.md',
          line: 3,
          name: 'Theme Persistence',
          delta: 'ADDED',
          scenarios: 1,
          coveringTasks: ['1.1', '1.2']
        },
        {
          capability: 'dark-theme',
          file: 'specs/dark-theme/spec.md',
          line: 12,
          name: 'High Contrast Mode',
          delta: 'MODIFIED',
          scenarios: 0,
          coveringTasks: []
        }
      ],
      decisions: [{ text: 'Store theme token set in **CSS custom properties**', line: 9 }],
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
            { id: '1.1', text: '1.1 store the flag', line: 3, done: true },
            { id: '1.2', text: secondTaskText, line: 4, done: false }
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
    planRevision: 'version-1',
    workspaceMissing: null,
    workspaceName: 'PROJ-7',
    branch: 'feat/proj-7-dark-mode',
    openspecByDefault: true,
    // Most tests here exercise the composer and its draft; the first-press tests opt out.
    confirmBeforeSend: 'always',
    sessionLocked: true,
    lockPending: false,
    matchedBy: null,
    workspaceSealed: false,
    sealedNotice: null,
    preflight: CLEAN_PREFLIGHT,
    availableChanges: ['proj-7-dark-mode'],
    emptyStart: null,
    task: makeTask(),
    problems: [],
    pullRequestsPending: false,
    checkedAt: 0,
    ...overrides
  }
}

// Every drawn box with the words in it, in file order. `findAll` leaves out a box that holds another box.
type DrawnBox = { key?: string; props: Record<string, unknown>; text: string }
function boxes(view: TestPanel): DrawnBox[] {
  const found: DrawnBox[] = []
  const walk = (node: TreeSnapshot | string): string => {
    if (typeof node === 'string') return node
    const box: DrawnBox = { key: node.key, props: node.props ?? {}, text: '' }
    if (node.type === 'Box') found.push(box)
    box.text = (node.children ?? []).map(walk).join(' ')
    return box.text
  }
  const tree = view.tree()
  if (tree) walk(tree)
  return found
}

// Green boxes with a border: the bar of the current stage and the card of the section in work.
// Finished documents are tinted without a border.
const greenBordered = (view: TestPanel) => boxes(view)
  .filter((box) => box.props.background === 'success' && box.props.border === 'success')
const stageBars = (view: TestPanel) => greenBordered(view).filter((box) => box.props.height === 8)
// The tree holds every tab, so the card of the workers who work now is left out by its key.
const workCards = (view: TestPanel) => greenBordered(view)
  .filter((box) => box.props.radius === 'lg' && box.key !== 'workers-card')

function assertZeroTextInputsAndNoFilesTab(view: TestPanel): void {
  assert.equal(view.findAll({ type: 'Input' }).length, 0)
  assert.equal(view.findAll({ type: 'Textarea' }).length, 0)
  assert.equal(view.find({ type: 'Tab', label: 'Files' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
}

const MINUTE = 60_000

interface HostSetup {
  dispatched?: unknown[]
  agentState?: AgentState
  terminalId?: string | null
  agentKind?: string
  snapshot?: WorkspaceSnapshot | ((input?: WorkspaceQueryInput) => WorkspaceSnapshot)
  pullRequests?: (input?: WorkspaceQueryInput) => WorkspaceSnapshot
  context?: () => ChatContext | Promise<ChatContext>
  tab?: () => ChatFocus
  onSend?: (input: SendMessage) => SendResult | Promise<SendResult>
  focusedId?: () => string
  onBind?: (change: string) => { bound: boolean; message: string }
  onReset?: () => { reset: boolean; message: string }
  version?: (input?: PluginVersionInput) => PluginVersionView
  update?: () => { started: boolean; message: string }
  models?: (agent: string) => AgentModel[] | null
  modelRequests?: string[]
}

function hostWith(options: HostSetup = {}) {
  const dispatched = options.dispatched ?? []
  const terminalId = options.terminalId === undefined ? 't1' : options.terminalId
  const state = options.agentState ?? (terminalId ? 'done' : 'waiting')
  const agentKind = options.agentKind ?? 'claude'
  const snapOption = options.snapshot ?? makeSnapshot()
  const getSnap = typeof snapOption === 'function' ? snapOption : () => snapOption
  const getPrs = options.pullRequests ?? getSnap

  return mockHost({
    requests: {
      'chat.focus': () => options.tab?.() ?? { kind: 'outside' },
      'chat.context': async input => ({
        workspaceId: options.focusedId?.() ?? 'w1',
        ...(input?.follow && options.tab ? { focus: options.tab() } : {}),
        context: await options.context?.() ?? {
          kind: 'current',
          sessions: [{
            target: terminalId
              ? { kind: 'terminal', terminalId, agent: agentKind }
              : { kind: 'chat', sessionId: 'sess-42', agent: agentKind },
            state, title: '⚪ app: working'
          }]
        }
      }),
      'chat.models': ({ agent }) => {
        options.modelRequests?.push(agent)
        return { models: options.models?.(agent) ?? null }
      },
      'workspace.get': (input) => getSnap(input),
      'workspace.pullRequests': (input) => getPrs(input),
      'workspace.bind': (input) => {
        dispatched.push({ kind: 'bind', input })
        return options.onBind?.(input.change) ?? { bound: true, message: `Bound to ${input.change}.` }
      },
      'workspace.reset': (input) => {
        dispatched.push({ kind: 'reset', input })
        return options.onReset?.() ?? { reset: true, message: 'Binding reset.' }
      },
      'change.edit': (input) => {
        dispatched.push({ kind: 'edit', input })
        return { opened: true, message: `Opened ${input.path}` }
      },
      'message.send': (input): SendResult | Promise<SendResult> => {
        dispatched.push({ kind: input.intent.kind, input })
        if (options.onSend) return options.onSend(input)
        const { target } = input
        const lock = input.intent.kind === 'free' ? 'none' : 'saved'
        if (target.kind === 'new') throw new Error('Provide a launch response')
        return target.kind === 'terminal'
          ? { kind: 'confirmed', target, delivery: 'terminal', lock }
          : { kind: 'confirmed', target, delivery: 'accepted', lock }
      },
      'chat.target': (input) => {
        dispatched.push({ kind: 'target', input })
        return input.target.kind !== 'terminal'
          ? { sent: false, focused: false, preparedText: `Regarding ${input.file}: `, message: 'Pointer ready below' }
          : { sent: true, focused: true, message: `Prepared ${input.file} in chat` }
      },
      ...(options.version ? {
        'plugin.version': (input?: PluginVersionInput) => {
          dispatched.push({ kind: 'version', input })
          return options.version!(input)
        }
      } : {}),
      ...(options.update ? {
        'plugin.update': () => {
          dispatched.push({ kind: 'update' })
          return options.update!()
        }
      } : {})
    }
  })
}

function versionView(overrides: Partial<PluginVersionView> = {}): PluginVersionView {
  return {
    installed: '1.3.3',
    latest: 'v1.4.0',
    comparison: 'newer',
    checkedAt: Date.UTC(2026, 11, 17, 9, 30),
    check: 'ok',
    checkProblem: null,
    autoCheck: true,
    releaseUrl: 'https://github.com/example-org/orca-plugin-openspec-pilot/releases/tag/v1.4.0',
    canUpdate: true,
    updateBlocker: null,
    updating: false,
    outcome: null,
    ...overrides
  }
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

test('the green bar follows the current stage from Scope through Verify & MR', async () => {
  let snapshot = makeSnapshot({ sessionLocked: false, task: null })
  const view = await mount(panel, { host: hostWith({ snapshot: () => snapshot }) })

  for (const locale of ['en', 'ru'] as const) {
    const required = panel.PILOT_STEPS.reduce((width, step) => width + step.minWidth[locale], 0)
    assert.ok(required <= 320 - 24)
  }
  for (const { step, index, label } of panel.PILOT_STEPS) {
    if (step !== 'start') {
      snapshot = makeSnapshot({ task: makeTask({ step }) })
      await view.press({ label: 'Refresh' })
    }
    const bars = stageBars(view)
    assert.equal(bars.length, 1)
    // The only other bordered green box is the card of the section in work, and no stage carries a caption of its own.
    assert.equal(greenBordered(view).length, bars.length + workCards(view).length)
    assert.ok(workCards(view).length <= 1)
    assert.equal(view.find({ type: 'Text', text: /^(Now|First)$/ }), null)
    assert.equal(view.find({ type: 'Row', text: label })?.props.justify, 'center')
    assert.equal(view.find({ type: 'Text', text: label.split(' ')[0] })?.props.tone, 'success')
    assert.equal(view.findAll({ type: 'Progress', label: / completion$/ }).length, 4)
    assert.equal(view.find({ type: 'Progress', label: `${index}. ${label} completion` }), null)
  }
  await view.unmount()
})

test('Review plan renders OpenSpec lock indicator (no Switch), 5-stage stepper, Points to review, Specs tab without Files tab, and zero text inputs', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({ dispatched }) })
  assertZeroTextInputsAndNoFilesTab(view)

  // Locked session hides Switch and shows OpenSpec lock indicator
  assert.equal(view.find({ type: 'Switch', label: 'OpenSpec' }), null)
  assert.ok(view.find({ type: 'Text', text: '🔒 OpenSpec' }))
  assert.equal(view.find({ label: 'Active change in this workspace' }), null)

  for (const { step, index, label } of panel.PILOT_STEPS) {
    const column = view.find({ type: 'Box', testId: step })
    assert.equal(column?.props.grow, true)
    assert.equal(column?.props.width, 0)
    const caption = view.find({ type: 'Row', text: `${label}${index < 3 ? ' ✓' : ''}` })
    assert.equal(caption?.props.justify, 'center')
    assert.equal(caption?.props.wrap, true)
  }
  assert.equal(view.find({ type: 'Text', text: 'plan ✓' })?.props.tone, 'neutral')
  assert.equal(view.find({ type: 'Progress', label: '2. Build plan completion' })?.props.value, 100)
  assert.equal(view.find({ type: 'Text', text: 'Implement' })?.props.muted, true)
  assert.equal(view.find({ type: 'Progress', label: '4. Implement completion' })?.props.value, 0)
  assert.ok(view.find({ text: 'Locked to workspace' }))
  assert.equal(view.find({ label: 'Show workspace details' }), null)
  assert.equal(view.find({ label: 'Collapse workspace details' }), null)
  assert.equal(view.find({ type: 'Text', text: 'PROJ-7' })?.props.truncate, true)
  assert.equal(view.find({ type: 'Text', text: 'feat/proj-7-dark-mode' })?.props.truncate, true)
  assert.ok(view.find({ text: 'Next: wire the toggle' }))
  assert.ok(view.find({ text: 'PROJ-7' }))
  // The pull request stands on a tab of its own, and the summary above the tabs does not name it.
  assert.ok(view.find({ type: 'Tab', label: 'PR (1)' }))
  assert.equal(view.find({ text: /#14|dark mode toggle/ }), null)

  assert.ok(view.find({ text: 'Claude · app · finished' }))
  assert.equal(view.find({ label: 'Workspace chat' }), null)
  assert.ok(view.find({ type: 'Text', text: 'feat/proj-7-dark-mode' }))

  // Specs says what needs attention and how much the plan holds; findings and task coverage live elsewhere.
  assert.equal(view.find({ text: /Open question to settle/ }), null)
  assert.equal(view.find({ text: /Covered by|No task/ }), null)
  assert.ok(view.find({ text: 'needs attention' }))
  assert.ok(view.find({ type: 'Badge', text: 'Questions 1' }))
  assert.equal(view.find({ type: 'Box', testId: 'verdict' })?.text.includes('1'), true)
  // One summary: the requirements with what happens to them, then the scenarios and the decisions.
  // The tree holds every tab, so the card of the open requests on the PR tab is left out by its key.
  const [summary, ...others] = boxes(view)
    .filter((box) => box.props.background === 'muted' && box.props.radius === 'lg' && box.key !== 'requests-card')
  assert.deepEqual(others, [])
  assert.equal(view.find({ type: 'Heading', text: '2' })?.props.level, 1)
  for (const label of ['requirements', '1 scenario · 1 decision']) {
    assert.equal(view.find({ type: 'Text', text: label })?.props.truncate, true, label)
    assert.ok(summary.text.includes(label), label)
  }
  assert.equal(view.find({ text: '+1' })?.props.tone, 'success')
  assert.equal(view.find({ text: '~1' })?.props.tone, 'accent')

  // The only capability starts open, with its count at the right edge: one line for each requirement,
  // with a mark for its delta kind on its tint.
  assert.equal(view.find({ type: 'Collapsible', label: 'dark-theme' })?.props.open, true)
  assert.equal(view.find({ type: 'Text', text: '2' })?.props.muted, true)
  const added = view.find({ type: 'Text', text: '+' })
  assert.equal(added?.props.tone, 'success')
  for (const name of ['Theme Persistence', 'High Contrast Mode']) {
    assert.equal(view.find({ type: 'Text', text: name })?.props.truncate, true, name)
    // A name is plain text in a row that is pressed as a whole, so a long one ends in an ellipsis.
    assert.equal(view.find({ type: 'Link', text: name }), null)
    assert.ok(view.find({ type: 'ListItem', text: new RegExp(`${name}$`) }), name)
  }
  // What the change adds lies on a tint; what it only touches does not.
  // (The icons of finished documents are tinted boxes too, with no words in them.)
  const tinted = boxes(view).filter((box) => box.props.background === 'success' && box.props.radius === 'md' && box.text)
  assert.deepEqual(tinted.map((box) => box.text), ['+ Theme Persistence'])
  // No document is read in the panel: a press on a name shows that place in Orca's editor.
  assert.equal(view.find({ text: /persist the chosen theme|Reload preserves dark mode|low-glare theme/ }), null)
  assert.equal(view.find({ text: 'Open in editor' }), null)
  assert.equal(view.find({ type: 'Collapsible', label: /Proposal/ }), null)
  assert.equal(view.find({ label: /^Details/ }), null)
  await view.press({ type: 'ListItem', text: /High Contrast Mode$/ })
  assert.deepEqual(dispatched.pop(), { kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'specs/dark-theme/spec.md', line: 12, locale: 'en' } })
  assert.ok(view.find({ text: 'Opened specs/dark-theme/spec.md' }))
  await view.toggle({ type: 'Collapsible', label: 'dark-theme' })
  assert.equal(view.find({ text: 'High Contrast Mode' }), null)

  // The decisions open on request, each as the words of its line.
  assert.equal(view.find({ text: 'Store theme token set in CSS custom properties' }), null)
  await view.toggle({ type: 'Collapsible', label: 'Decisions' })
  await view.press({ type: 'ListItem', text: 'Store theme token set in CSS custom properties' })
  assert.deepEqual(dispatched.pop(), { kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'design.md', line: 9, locale: 'en' } })
  await view.toggle({ type: 'Collapsible', label: 'Decisions' })

  await view.press({ text: 'View' })
  assert.equal(view.find({ label: 'Inspector' })?.props.value, 'review')
  assert.ok(view.find({ text: /Open question to settle/ }))
  await view.press({ text: 'Reconcile' })
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Send to terminal' })
  assert.deepEqual(dispatched[0], {
    kind: 'procedure',
    input: {
      workspaceId: 'w1', intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'update' },
      target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
      planRevision: 'version-1', command: '/openspec-update-change proj-7-dark-mode', note: '', locale: 'en'
    }
  })

  const toChatButtons = view.findAll({ type: 'IconButton', label: 'To chat ↗' })
  assert.equal(toChatButtons.length, 2)
  await view.press(toChatButtons[0])
  assert.deepEqual(dispatched[1], {
    kind: 'target',
    input: {
      workspaceId: 'w1',
      change: 'proj-7-dark-mode',
      file: 'design.md',
      item: 'Should dark mode follow prefers-color-scheme on first launch?',
      target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
      locale: 'en'
    }
  })
  assert.ok(view.find({ text: 'Prepared design.md in chat' }))

  await view.unmount()
})

test('the summary, tab strip and selected sections share a single inspector surface', async () => {
  const view = await mount(panel, { host: hostWith() })
  const inspector = { type: 'Box', testId: 'change-inspector' }
  const tabs = { type: 'Tabs', label: 'Inspector' }
  const content = {
    specs: 'Theme Persistence', tasks: '1.1 store the flag',
    review: 'Should dark mode follow prefers-color-scheme on first launch?'
  }
  for (const [tab, expected] of Object.entries(content)) {
    await view.select(tabs, tab)
    const surface = view.find(inspector)
    assert.ok(surface)
    assert.equal(surface.props.background, 'card')
    assert.equal(surface.props.border, true)
    assert.ok(surface.text.includes('proj-7-dark-mode'))
    assert.ok(surface.text.includes('1 of 2 tasks'))
    const strip = view.find(tabs)
    assert.ok(strip && strip.path.startsWith(surface.path))
    assert.equal(strip.props.value, tab)
    assert.ok(view.find({ type: 'Text', text: expected })?.path.startsWith(strip.path), expected)
    assert.ok(view.find({ type: 'Separator' })?.path.startsWith(strip.path))
    assert.ok(view.findAll({ type: 'Card' }).every(card => !card.path.startsWith(surface.path)))
  }
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('each planning document is an icon beside the change name that opens its file', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({ dispatched }) })
  const surface = view.find({ type: 'Box', testId: 'change-inspector' })
  const icons = view.findAll({ type: 'IconButton' }).filter(button => button.path.startsWith(surface!.path))
    .filter(button => ['Proposal', 'Specs', 'Design', 'Tasks'].includes(String(button.props.label)))
  assert.deepEqual(icons.map(button => [button.props.label, button.props.icon, button.props.disabled]), [
    ['Proposal', 'file-text', false], ['Specs', 'book', false], ['Design', 'lightbulb', false], ['Tasks', 'check', false]
  ])
  assert.deepEqual(icons.map(button => button.props.tooltip), [
    'Proposal: open proposal.md', 'Specs: open specs/dark-theme/spec.md', 'Design: open design.md', 'Tasks: open tasks.md'
  ])
  assert.equal(view.find({ type: 'Badge', text: /proposal|specs|design|tasks/ }), null)

  await view.press({ type: 'IconButton', label: 'Tasks' })
  assert.deepEqual(dispatched, [{
    kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'tasks.md', locale: 'en' }
  }])
  assert.ok(view.find({ text: 'Opened tasks.md' }))

  // The count sits in one row with its bar, and the icons in one row with the name.
  const rowOf = (path: string): string => path.split('/').slice(0, -2).join('/')
  const tileOf = (path: string): string => path.split('/').slice(0, -1).join('/')
  const bar = view.find({ type: 'Progress', label: 'proj-7-dark-mode tasks' })
  const count = view.find({ type: 'Text', text: '1 of 2 tasks' })
  const name = view.find({ type: 'Text', text: 'proj-7-dark-mode' })
  assert.equal(bar?.props.value, 50)
  assert.equal(rowOf(bar!.path), rowOf(count!.path))
  assert.equal(rowOf(name!.path), rowOf(tileOf(icons[0].path)))
  assert.notEqual(rowOf(name!.path), rowOf(bar!.path))
  assert.ok(rowOf(bar!.path).startsWith(surface!.path))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('several files of one document are listed under the name and each opens on a press', async () => {
  const dispatched: unknown[] = []
  const artifacts = makeTask().artifacts.map(artifact => artifact.id === 'specs'
    ? { ...artifact, files: ['specs/dark-theme/spec.md', 'specs/settings/spec.md'] }
    : artifact)
  const view = await mount(panel, { host: hostWith({ dispatched, snapshot: makeSnapshot({ task: makeTask({ artifacts }) }) }) })
  const specs = { type: 'IconButton', label: 'Specs' }
  assert.equal(view.find(specs)?.props.tooltip, 'Specs: show 2 files')
  assert.equal(view.find({ type: 'List', label: 'Specs: files' }), null)

  await view.press(specs)
  assert.deepEqual(dispatched, [])
  assert.equal(view.find(specs)?.props.tooltip, 'Specs: hide the file list')
  assert.equal(view.find(specs)?.props.variant, 'outline')
  const list = view.find({ type: 'List', label: 'Specs: files' })
  assert.deepEqual(
    view.findAll({ type: 'ListItem' }).filter(item => item.path.startsWith(list!.path)).map(item => item.text),
    ['specs/dark-theme/spec.md', 'specs/settings/spec.md']
  )
  await view.press({ type: 'ListItem', text: 'specs/settings/spec.md' })
  assert.deepEqual(dispatched, [{
    kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'specs/settings/spec.md', locale: 'en' }
  }])

  await view.press(specs)
  assert.equal(view.find({ type: 'List', label: 'Specs: files' }), null)
  assert.equal(view.find(specs)?.props.variant, 'ghost')
  await view.unmount()
})

test('a document without a file is a disabled icon that names the file to come and what it waits for', async () => {
  const dispatched: unknown[] = []
  const task = makeTask({
    step: 'build-plan',
    tasks: { done: 0, total: 0 },
    artifacts: [
      { id: 'proposal', status: 'done', requires: [], output: 'proposal.md', files: ['proposal.md'] },
      { id: 'specs', status: 'skipped', requires: ['proposal'], output: 'specs/**/*.md', files: [] },
      { id: 'research', status: 'ready', requires: ['proposal'], output: 'specs/**/*.md', files: [] },
      { id: 'design', status: 'ready', requires: ['proposal'], output: 'design.md', files: [] },
      { id: 'adr', status: 'done', requires: [], output: 'adr.txt', files: [] },
      { id: 'tasks', status: 'blocked', requires: ['research', 'design', 'adr', 'specs'], output: 'tasks.md', files: [] },
      { id: 'notes', status: 'blocked', requires: [], output: 'notes.md', files: [] }
    ]
  })
  const view = await mount(panel, { host: hostWith({ dispatched, snapshot: makeSnapshot({ task }) }) })
  const hint = (label: string) => view.find({ type: 'IconButton', label })?.props

  assert.equal(view.find({ type: 'IconButton', label: 'Specs' }), null)
  assert.equal(hint('Proposal')?.disabled, false)
  assert.deepEqual(
    [hint('research')?.icon, hint('research')?.disabled, hint('research')?.tooltip],
    ['file', true, 'research: no file yet. specs/…/spec.md is created next']
  )
  assert.equal(hint('Design')?.tooltip, 'Design: no file yet. design.md is created next')
  assert.equal(hint('Tasks')?.tooltip, 'Tasks: no file yet. tasks.md is created once these are ready: research, Design')
  assert.equal(hint('notes')?.tooltip, 'notes: no file yet. notes.md is created later')
  assert.equal(hint('adr')?.tooltip, 'adr: ready, but its file is not among the files of this change')
  assert.equal(hint('adr')?.disabled, true)

  // Only a finished document stands on the green tint, whether or not its file can be opened.
  const tint = (label: string) => {
    const icon = view.find({ type: 'IconButton', label })
    return view.findAll({ type: 'Box' }).find(box => icon?.path === `${box.path}/#0`)?.props.background
  }
  assert.deepEqual(
    ['Proposal', 'adr', 'research', 'Design', 'Tasks', 'notes'].map(tint),
    ['success', 'success', 'none', 'none', 'none', 'none']
  )
  assert.equal(stageBars(view).length, 1)

  await view.press({ type: 'IconButton', label: 'Design' }).catch(() => undefined)
  assert.deepEqual(dispatched, [])
  assert.equal(view.find({ text: 'No tasks yet' }), null)
  assert.equal(view.find({ type: 'Progress', label: 'proj-7-dark-mode tasks' }), null)
  await view.unmount()
})

test('Review follows findings without stealing a manual selection or leaving an empty tab', async () => {
  let task = makeTask({ checkpoints: [] })
  let workspaceId = 'w1'
  const view = await mount(panel, { host: hostWith({ snapshot: () => makeSnapshot({ task, workspaceId }) }) })
  const tabs = { label: 'Inspector' }
  const selected = () => view.find(tabs)?.props.value
  assert.equal(selected(), 'specs')
  assert.equal(view.find({ type: 'Tab', label: /Review/ }), null)
  await view.select(tabs, 'tasks')
  const point = makeTask().checkpoints[1]
  task = makeTask({ checkpoints: [
    ...Array.from({ length: 7 }, (_, i) => ({ ...point, id: String(i), detail: 'Uncovered ' + i })),
    { ...point, id: 'old', kind: 'stale', title: 'Older tasks', detail: 'Check the date', targetFile: null }
  ] })
  await view.press({ label: 'Refresh' })
  assert.equal(selected(), 'tasks')
  assert.equal(view.find({ text: 'Uncovered 0' }), null)
  assert.ok(view.find({ label: 'Review (8)' }))
  // Tasks counts its own findings by kind and leads to Review; the list opens there, five of a kind at first.
  assert.ok(view.find({ text: 'need attention' }))
  assert.ok(view.find({ type: 'Badge', text: 'No task 7' }))
  assert.ok(view.find({ type: 'Badge', text: 'Outdated tasks 1' }))
  await view.press({ text: 'View' })
  assert.equal(selected(), 'review')
  assert.equal(view.findAll({ type: 'Callout' }).length, 0)
  assert.ok(view.find({ type: 'Badge', text: '7' }))
  assert.ok(view.find({ text: 'Older tasks' }))
  assert.equal(view.findAll({ text: /^Uncovered / }).length, 5)
  await view.press({ text: 'Show 2 more' })
  assert.equal(view.findAll({ text: /^Uncovered / }).length, 7)
  assert.equal(view.findAll({ type: 'IconButton', label: 'Open in editor' }).length, 7)
  await view.press({ text: 'Show fewer' })
  assert.equal(view.findAll({ text: /^Uncovered / }).length, 5)
  assert.equal(view.findAll({ text: 'Reconcile' }).length, 1)
  task = makeTask({ step: 'apply', checkpoints: [] })
  await view.press({ label: 'Refresh' })
  assert.equal(selected(), 'tasks')
  task = makeTask()
  await view.press({ label: 'Refresh' })
  assert.equal(selected(), 'specs')
  await view.select(tabs, 'review')
  workspaceId = 'w2'
  await view.press({ label: 'Refresh' })
  assert.equal(selected(), 'specs')
  await view.unmount()
})

test('blockers lead to Review with the right count and no ambiguous file action', async () => {
  const task = makeTask()
  const issue = { ...task.checkpoints[1], targetFile: null, title: 'Invalid plan' }
  task.checkpoints = [
    { ...issue, kind: 'validation-error', id: 'error' },
    { ...issue, kind: 'overlap', id: 'overlap', title: 'Shared files' }
  ]
  task.procedures[0].disabledReason = 'Invalid plan'
  task.procedures.push({ ...task.procedures[0], id: 'parallel', primary: false, label: 'Dispatch parallel workers' })
  const view = await mount(panel, { host: hostWith({ snapshot: makeSnapshot({ task }) }) })
  assert.ok(view.find({ text: 'Review 1 blocking issue' }))
  await view.press({ text: 'Review 2 blocking issues' })
  assert.equal(view.find({ label: 'Inspector' })?.props.value, 'review')
  assert.equal(view.find({ type: 'IconButton', label: 'Open in editor' }), null)
  assert.equal(view.find({ type: 'IconButton', label: 'To chat ↗' }), null)
  assert.equal(view.find({ text: 'Reconcile' })?.disabled, false)
  await view.unmount()
})

test('Pre-start Step 0 allows toggling OpenSpec off/on, and locks hiding the Switch once a procedure starts', async () => {
  const dispatched: unknown[] = []
  let locked = false
  const makeStep0 = () =>
    makeSnapshot({
      sessionLocked: locked,
      availableChanges: ['proj-8-unclaimed', 'proj-9-unclaimed'],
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
      snapshot: () => makeStep0(),
      onSend: ({ target }) => {
        assert.equal(target.kind, 'terminal')
        locked = true
        return { kind: 'confirmed', target, delivery: 'terminal', lock: 'saved' }
      }
    })
  })
  assertZeroTextInputsAndNoFilesTab(view)

  // Before lock, Switch is visible and ON by default
  const sw = view.find({ type: 'Switch', label: 'OpenSpec' })
  assert.ok(sw)
  assert.equal(view.valueOf({ type: 'Switch', label: 'OpenSpec' }), true)
  assert.ok(view.find({ label: 'Bind an existing active change' }))

  // Free chat stays available before the first guided send.
  await view.toggle({ type: 'Switch', label: 'OpenSpec' })
  assert.equal(view.persisted.workspace.openspecEnabled, 'off')
  assert.ok(view.find({ text: 'Free chat' }))
  assert.equal(view.find({ text: 'Explore decisions' }), null)

  // Re-enable via button
  await view.press({ text: 'Enable OpenSpec workflow' })
  assert.equal(view.persisted.workspace.openspecEnabled, 'on')
  assert.ok(view.find({ text: 'Explore decisions' }))

  await view.press({ text: 'Explore decisions' })
  await view.type({ label: 'Additional instructions' }, 'Limit the scope')
  assert.deepEqual(dispatched, [])
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
  await view.press({ text: 'Cancel action' })
  assertZeroTextInputsAndNoFilesTab(view)
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Explore decisions' })
  await view.press({ text: 'Send to terminal' })
  assert.deepEqual(dispatched, [
    { kind: 'procedure', input: {
      workspaceId: 'w1', intent: { kind: 'procedure', change: null, procedure: 'explore' },
      target: { kind: 'terminal', terminalId: 't1', agent: 'claude' },
      planRevision: 'version-1', command: '/openspec-explore proj-7-dark-mode', note: '', locale: 'en'
    } }
  ])
  assert.equal(view.find({ type: 'Switch', label: 'OpenSpec' }), null)
  assert.ok(view.find({ type: 'Text', text: '🔒 OpenSpec' }))
  // An unclaimed change stays on offer while the locked session has no change yet.
  assert.ok(view.find({ label: 'Bind an existing active change' }))

  await view.unmount()
})

test('native chat is selected by Orca ID, accepts a note and leaves To chat as a copy-ready pointer', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, {
    host: hostWith({
      dispatched,
      terminalId: null,
      agentKind: 'antigravity'
    })
  })
  assertZeroTextInputsAndNoFilesTab(view)

  assert.ok(view.find({ text: 'Antigravity · waiting for you' }))
  assert.equal(view.find({ text: '●' })?.props.tone, 'success')
  assert.equal(view.find({ type: 'Text', text: '⚪ app: working' })?.props.truncate, true)
  await view.press({ text: 'Start implementation' })
  assert.equal(view.find({ text: 'Start implementation' })?.props.icon, 'play')
  assert.ok(view.find({ text: 'Selected action · Start implementation' }))
  assert.equal(view.find({ text: 'Send to chat' })?.props.tone, 'accent')
  assert.equal(view.find({ text: 'Cancel action' })?.props.variant, 'ghost')
  await view.type({ label: 'Additional instructions' }, 'Keep the tests')
  assert.deepEqual(dispatched, [])
  await view.toggle({ label: 'What the agent will receive' })
  assert.equal(view.find({ type: 'CodeView' })?.props.code, '/openspec-apply-change proj-7-dark-mode\n\nKeep the tests')
  await view.press({ text: 'Send to chat' })
  assert.deepEqual(dispatched[0], {
    kind: 'procedure', input: {
      workspaceId: 'w1', target: { kind: 'chat', agent: 'antigravity', sessionId: 'sess-42' },
      intent: { kind: 'procedure', procedure: 'apply', change: 'proj-7-dark-mode' },
      planRevision: 'version-1', command: '/openspec-apply-change proj-7-dark-mode', note: 'Keep the tests', locale: 'en'
    }
  })
  // Rows of Specs and Tasks only open their place; a pointer for the chat comes from a finding.
  assert.equal(view.find({ label: /^Target / }), null)
  await view.select({ label: 'Inspector' }, 'review')
  await view.press(view.findAll({ type: 'IconButton', label: 'To chat ↗' })[0])
  assert.ok(view.find({ text: /Ready for Orca chat/ }))
  await view.press({ text: 'Dismiss' })
  assert.equal(view.find({ text: /Ready for Orca chat/ }), null)

  await view.unmount()
})

test('Superpowers conflict offers Turn off OpenSpec before lock, and hides escape button once session is locked', async () => {
  const superpowersPreflight: PreflightReport = {
    ...CLEAN_PREFLIGHT,
    superpowers: {
      source: '~/.claude/settings.json',
      remediation: 'claude plugin disable superpowers@anthropic-plugin-directory'
    }
  }

  // Unlocked Step 0: Turn off OpenSpec is available
  const unlockedConflict = makeSnapshot({
    sessionLocked: false,
    preflight: superpowersPreflight,
    task: null,
    emptyStart: {
      suggestedSlug: 'proj-7-dark-mode',
      ticket: null,
      hasOpenspecRoot: true,
      procedures: [
        {
          id: 'explore',
          label: 'Explore decisions',
          primary: true,
          disabledReason: 'Disable Superpowers before running OpenSpec Pilot procedures',
          previewCommand: '/openspec-explore proj-7-dark-mode'
        }
      ]
    }
  })
  const unlockedView = await mount(panel, { host: hostWith({ snapshot: unlockedConflict }) })
  assert.ok(unlockedView.find({ text: /Superpowers is active for this agent/ }))
  assert.equal(unlockedView.find({ text: 'Explore decisions' })?.disabled, true)
  await unlockedView.press({ text: 'Turn off OpenSpec' })
  assert.ok(unlockedView.find({ text: 'Free chat' }))
  await unlockedView.unmount()

  // Locked active task: Turn off OpenSpec is NOT available; developer must disable Superpowers
  const lockedConflict = makeSnapshot({
    sessionLocked: true,
    preflight: superpowersPreflight,
    task: makeTask({
      step: 'apply',
      procedures: [
        {
          id: 'apply',
          label: 'Continue implementation',
          primary: true,
          disabledReason: 'Disable Superpowers before running OpenSpec Pilot procedures',
          previewCommand: '/openspec-apply-change proj-7-dark-mode'
        }
      ]
    })
  })
  const lockedView = await mount(panel, { host: hostWith({ snapshot: lockedConflict }) })
  assert.ok(lockedView.find({ text: /Superpowers is active for this agent/ }))
  assert.equal(lockedView.find({ text: 'Turn off OpenSpec' }), null)
  assert.equal(lockedView.find({ text: 'Continue implementation' })?.disabled, true)
  await lockedView.unmount()
})

function verificationTask(): ActiveTaskView {
  const task = makeTask({
    step: 'verify-finish', tasks: { done: 2, total: 2 }, resume: null, checkpoints: [],
    procedures: [
      { id: 'verify', label: 'Verify against specs', primary: true, disabledReason: null,
        previewCommand: '/openspec-verify-change proj-7-dark-mode' },
      { id: 'finish', label: 'Finish & archive', primary: false, disabledReason: null,
        previewCommand: '/openspec-archive-change proj-7-dark-mode' }
    ]
  })
  for (const group of task.parsed.packages) for (const item of group.tasks) item.done = true
  return task
}

test('Verify and Finish keep their own icons and the composer names just the selected action', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const dispatched: unknown[] = []
    const view = await mount(panel, { theme, host: hostWith({
      snapshot: makeSnapshot({ task: verificationTask() }), dispatched
    }) })
    const verify = { type: 'Button', text: 'Verify against specs' }
    const finish = { type: 'Button', text: 'Finish & archive' }
    const checkSelection = (selection?: string) => {
      assert.equal(view.find(verify)?.props.icon, 'check')
      assert.equal(view.find(finish)?.props.icon, 'flag')
      assert.equal(view.find(verify)?.props.variant, selection === finish.text ? 'outline' : 'solid')
      assert.equal(view.find(finish)?.props.variant, selection === finish.text ? 'solid' : 'outline')
      assert.deepEqual(view.findAll({ type: 'Text', text: /^Selected action/ }).map(node => node.text),
        selection ? [`Selected action · ${selection}`] : [])
    }
    checkSelection()
    await view.press(verify)
    checkSelection(verify.text)
    await view.press(finish)
    checkSelection(finish.text)
    await view.press({ text: 'Cancel action' })
    checkSelection()
    assert.deepEqual(dispatched, [])
    await view.unmount()
  }
})

test('Implement stage opens Tasks tab with one-line tasks that only open their place and no workers', async () => {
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
  assertZeroTextInputsAndNoFilesTab(view)

  // Workers are counted in the name of their tab, and the summary carries no badge for them.
  assert.equal(view.find({ type: 'Badge', text: /Workers/ }), null)
  assert.ok(view.find({ type: 'Tab', label: 'Workers (1)' }))
  assert.equal(view.find({ label: 'Inspector' })?.props.value, 'tasks')
  // Workers stand on a tab of their own.
  assert.equal(view.find({ text: 'proj-7-pkg1' }), null)
  assert.equal(view.find({ text: /Parallel Orca workers/ }), null)
  // The section the work stands in is open on a card of its own, and names how far it has come.
  assert.equal(view.find({ type: 'Collapsible', label: '1. Theme State & Toggle' })?.props.open, true)
  const [card, ...otherCards] = workCards(view)
  assert.deepEqual(otherCards, [])
  for (const part of ['Now', '1 of 2', '1.1 store the flag', '2.5 merged']) {
    assert.ok(card.text.includes(part), part)
  }
  assert.equal(view.find({ type: 'Heading', text: 'Now' })?.props.level, 3)
  assert.equal(view.find({ type: 'Progress', label: 'Tasks done in 1. Theme State & Toggle' })?.props.value, 50)
  // In it the finished task recedes, and the task the work comes to next stands on a card of its own.
  assert.equal(view.find({ type: 'Text', text: '1.1 store the flag' })?.props.muted, true)
  // The tree holds the Workers and PR tabs too, where the worker and the open request on their cards have
  // surfaces of the same kind.
  const next = boxes(view).filter((box) => box.props.background === 'card' && box.props.radius === 'md' &&
    !/proj-7-pkg1|dark mode toggle/.test(box.text))
  assert.deepEqual(next.map((box) => [box.props.border, /^☐ 2\.5 merged/.test(box.text)]), [[true, true]])
  // A task is one line however long it is, and its section's metadata is read in the file.
  assert.equal(view.find({ text: /^Covers:|^Files:/ }), null)
  assert.equal(view.find({ label: /^Details/ }), null)
  assert.equal(view.find({ text: 'Open in editor' }), null)
  const long = view.find({ type: 'Text', text: /^2\.5 merged/ })
  assert.equal(long?.text.trim(), LONG_TASK.trim())
  assert.equal(long?.props.truncate, true)
  assert.equal(long?.props.weight, 'medium')
  assert.deepEqual(view.errors, [])
  assert.equal(view.find({ type: 'Link', text: /^2\.5 merged/ }), null)
  await view.press({ type: 'ListItem', text: /2\.5 merged/ })
  assert.deepEqual(dispatched.pop(), { kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'tasks.md', line: 4, locale: 'en' } })

  // A task row carries no controls: tasks are started from the stage actions.
  assert.equal(view.find({ label: /^Run task|^Target task/ }), null)
  assert.deepEqual(view.findAll({ type: 'IconButton' }).filter((button) => button.props.icon === 'play' || button.props.icon === 'terminal'), [])
  assert.deepEqual(dispatched, [])

  await view.unmount()
})

test('workers stand on a tab of their own that is there only while they are', async () => {
  const worker = (id: string, state: ChildWorkerStatus['state']): ChildWorkerStatus =>
    ({ id, name: `proj-7-${id}`, branch: `feat/proj-7-dark-mode-${id}`, state })
  let workers: ChildWorkerStatus[] = []
  const view = await mount(panel, { host: hostWith({
    snapshot: () => makeSnapshot({ task: makeTask({ step: 'apply', childWorkers: workers, pullRequests: [] }) })
  }) })
  const tabs = { label: 'Inspector' }
  const selected = () => view.find(tabs)?.props.value
  const labels = () => view.findAll({ type: 'Tab' }).map(tab => tab.label)
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'Review (2)'])

  // Workers appear between Tasks and Review without taking the selection.
  workers = [worker('pkg1', 'working'), worker('pkg2', 'done'), worker('pkg3', 'inactive')]
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'Workers (3)', 'Review (2)'])
  assert.equal(selected(), 'tasks')
  assert.equal(view.find({ text: 'proj-7-pkg1' }), null)
  await view.select(tabs, 'workers')
  assert.equal(selected(), 'workers')

  // The tab carries no heading of its own, no branch and no badge: a worker is one line.
  assert.equal(view.find({ text: /Parallel Orca workers/ }), null)
  assert.equal(view.find({ type: 'Code' }), null)
  assert.equal(view.find({ type: 'Badge', text: /^(working|done|inactive)$/ }), null)
  const card = () => view.find({ type: 'Box', testId: 'workers-card' })
  const names = (from: { path: string } | null, inside: boolean) => view.findAll({ type: 'Text', text: /^proj-7-pkg/ })
    .filter(name => from !== null && name.path.startsWith(from.path) === inside)
  const marks = () => view.findAll({ testId: 'worker-state' }).map(mark => [mark.type, mark.text || mark.props.label])

  // While nobody waits, whoever works stands on a green card like the section in work.
  assert.equal(card()?.props.background, 'success')
  assert.equal(card()?.props.border, 'success')
  assert.ok(view.find({ type: 'Heading', text: 'Working now' }))
  assert.ok(card()?.text.includes('1 of 3'))
  assert.deepEqual(names(card(), true).map(name => [name.text, name.props.weight]), [['proj-7-pkg1', 'medium']])
  // The others are lines below with their state at the right edge; finished and inactive ones recede.
  const inspector = view.find({ type: 'Box', testId: 'change-inspector' })
  assert.deepEqual(names(inspector, true).filter(name => !name.path.startsWith(card()!.path))
    .map(name => [name.text, name.props.muted]), [['proj-7-pkg2', true], ['proj-7-pkg3', true]])
  assert.deepEqual(marks(), [['Spinner', 'working'], ['Text', '✓'], ['Text', '◌']])
  assert.deepEqual(view.findAll({ type: 'Text', text: /^(working|✓ done|inactive)$/ })
    .map(word => [word.text, word.props.tone, word.props.muted]),
  [['working', undefined, false], ['✓ done', 'success', false], ['inactive', undefined, true]])

  // A worker that waits for the person takes the card, now yellow, and the one that works joins the lines.
  workers = [worker('pkg1', 'working'), worker('pkg2', 'permission'), worker('pkg3', 'active')]
  await view.press({ label: 'Refresh' })
  assert.equal(selected(), 'workers')
  assert.equal(card()?.props.background, 'warning')
  assert.equal(card()?.props.border, 'warning')
  assert.ok(view.find({ type: 'Heading', text: 'Waiting for you' }))
  assert.ok(card()?.text.includes('1 of 3'))
  assert.deepEqual(names(card(), true).map(name => name.text), ['proj-7-pkg2'])
  assert.deepEqual(marks(), [['Text', '●'], ['Spinner', 'working'], ['Text', '○']])
  assert.equal(view.find({ type: 'Text', text: 'permission' })?.props.tone, 'warning')

  // With nobody working or waiting there is no card, only lines.
  workers = [worker('pkg1', 'done'), worker('pkg2', 'inactive')]
  await view.press({ label: 'Refresh' })
  assert.equal(card(), null)
  assert.equal(view.find({ type: 'Heading', text: /Working now|Waiting for you/ }), null)
  assert.deepEqual(marks(), [['Text', '✓'], ['Text', '◌']])

  // Four tab names are wider than a narrow panel, so the strip scrolls sideways.
  const strip = boxes(view).filter((box) => box.props.paddingX === 'xs' && box.text.includes('proj-7-pkg1'))
  assert.deepEqual(strip.map((box) => box.props.scroll), ['x'])

  // When the last worker goes, so does the tab, and the stage default comes back.
  workers = []
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'Review (2)'])
  assert.equal(selected(), 'tasks')
  assert.deepEqual(view.errors, [])
  await view.unmount()

  // In Russian the card agrees with the number of workers on it.
  for (const [states, heading, count] of [
    [['permission', 'inactive'], 'Ждёт вас', '1 из 2'],
    [['permission', 'permission', 'done'], 'Ждут вас', '2 из 3'],
    [['working', 'inactive'], 'Сейчас работает', '1 из 2'],
    [['working', 'working', 'working'], 'Сейчас работают', '3 из 3']
  ] as const) {
    const list: readonly ChildWorkerStatus['state'][] = states
    const ru = await mount(panel, { locale: 'ru-RU', host: hostWith({
      snapshot: makeSnapshot({ task: makeTask({
        step: 'apply', childWorkers: list.map((state, i) => worker(`pkg${i}`, state)), pullRequests: []
      }) })
    }) })
    assert.deepEqual(ru.findAll({ type: 'Tab' }).map(tab => tab.label),
      ['Спеки', 'Задачи', `Воркеры (${list.length})`, 'Замечания (2)'])
    await ru.select({ label: 'Инспектор' }, 'workers')
    assert.ok(ru.find({ type: 'Heading', text: heading }), heading)
    assert.ok(ru.find({ type: 'Box', testId: 'workers-card' })?.text.includes(count), count)
    if (list.includes('inactive')) assert.ok(ru.find({ type: 'Text', text: 'неактивен' }))
    if (list.includes('permission')) assert.ok(ru.find({ type: 'Text', text: 'нужно разрешение' }))
    await ru.unmount()
  }
})

test('pull and merge requests stand on a tab of their own led by a card of the open ones', async () => {
  const request = (number: number, state: PullRequest['state'], title: string, draft = false): PullRequest =>
    ({ repository: 'example-org/app', number, state, draft, title, url: `https://github.com/example-org/app/pull/${number}` })
  let requests: PullRequest[] = []
  const host = hostWith({ snapshot: () => makeSnapshot({ task: makeTask({ step: 'apply', pullRequests: requests }) }) })
  const view = await mount(panel, { host })
  const tabs = { label: 'Inspector' }
  const selected = () => view.find(tabs)?.props.value
  const labels = () => view.findAll({ type: 'Tab' }).map(tab => tab.label)
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'Review (2)'])

  // Requests appear before Review without taking the selection, and the summary above the tabs names none of them.
  requests = [
    request(9, 'merged', 'PROJ-7: theme tokens'),
    request(7, 'closed', 'PROJ-7: first toggle try'),
    request(15, 'open', 'PROJ-7: contrast fixes', true),
    request(14, 'open', 'PROJ-7: dark mode toggle')
  ]
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'PR (4)', 'Review (2)'])
  assert.equal(selected(), 'tasks')
  assert.equal(view.find({ text: /PROJ-7: |#14/ }), null)
  assert.equal(view.find({ type: 'Badge', text: /^(open|draft)$/ }), null)
  await view.select(tabs, 'requests')
  assert.equal(selected(), 'requests')

  // Like the section in work, the open ones, drafts included, stand on a card, each on a surface of its own.
  const card = () => view.find({ type: 'Box', testId: 'requests-card' })
  assert.equal(card()?.props.background, 'muted')
  assert.equal(card()?.props.border, true)
  assert.equal(view.find({ type: 'Heading', text: 'Open' })?.props.level, 3)
  assert.ok(card()?.text.includes('2 of 4'))
  const titles = (inside: boolean) => view.findAll({ type: 'Text', text: /^PROJ-7: / })
    .filter(title => title.path.startsWith(card()!.path) === inside)
  assert.deepEqual(titles(true).map(title => [title.text, title.props.weight, title.props.muted]),
    [['PROJ-7: dark mode toggle', 'medium', false], ['PROJ-7: contrast fixes', 'medium', false]])
  // The merged and closed ones are dimmed lines below, and every title is cut to one line.
  assert.deepEqual(titles(false).map(title => [title.text, title.props.muted, title.props.truncate]),
    [['PROJ-7: theme tokens', true, true], ['PROJ-7: first toggle try', true, true]])
  // A mark of the state stands at the left, and at the right edge the number of an open request or a state in words.
  assert.deepEqual(view.findAll({ testId: 'request-state' }).map(mark => [mark.text, mark.props.tone ?? null]),
    [['●', null], ['◌', null], ['✓', 'success'], ['✕', null]])
  assert.deepEqual(view.findAll({ testId: 'request-end' }).map(end => [end.text, end.props.tone ?? null, end.props.muted]),
    [['#14', null, true], ['draft', null, true], ['✓ merged', 'success', false], ['closed', null, true]])
  assert.equal(view.find({ type: 'Link', text: /#14/ }), null)

  // A press anywhere on the line opens the request in the browser.
  await view.press({ type: 'ListItem', text: /dark mode toggle/ })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: 'https://github.com/example-org/app/pull/14' }])
  host.respond('shell.openExternal', { opened: false, reason: 'cancelled' })
  await view.press({ type: 'ListItem', text: /theme tokens/ })
  assert.equal(view.find({ text: /Could not open/ }), null)
  host.respond('shell.openExternal', { opened: false, reason: 'consent-unavailable' })
  await view.press({ type: 'ListItem', text: /contrast fixes/ })
  assert.ok(view.find({ text: 'Could not open #15 in the browser.' }))

  // With nothing open there is no card, only lines.
  requests = [request(9, 'merged', 'PROJ-7: theme tokens')]
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'PR (1)', 'Review (2)'])
  assert.equal(selected(), 'requests')
  assert.equal(card(), null)
  assert.equal(view.find({ type: 'Heading', text: 'Open' }), null)

  // When the last request goes, so does the tab, and the stage default comes back.
  requests = []
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), ['Specs', 'Tasks', 'Review (2)'])
  assert.equal(selected(), 'tasks')
  assert.deepEqual(view.errors, [])
  await view.unmount()

  // GitLab merge requests name the tab MR, give their numbers as GitLab writes them, and in Russian the card
  // agrees with the number of requests on it.
  const merge = (number: number, state: PullRequest['state']): PullRequest => ({
    repository: 'team/app', number, state, draft: false, title: `PROJ-7: part ${number}`,
    url: `https://gitlab.example.com/team/app/-/merge_requests/${number}`
  })
  for (const [open, heading, count] of [[1, 'Открыт', '1 из 2'], [2, 'Открыты', '2 из 3']] as const) {
    const list = [...Array.from({ length: open }, (_, i) => merge(20 + i, 'open')), merge(10, 'merged')]
    const ru = await mount(panel, { locale: 'ru-RU', host: hostWith({
      snapshot: makeSnapshot({ task: makeTask({ step: 'apply', pullRequests: list }) })
    }) })
    assert.deepEqual(ru.findAll({ type: 'Tab' }).map(tab => tab.label), ['Спеки', 'Задачи', `MR (${list.length})`, 'Замечания (2)'])
    await ru.select({ label: 'Инспектор' }, 'requests')
    assert.ok(ru.find({ type: 'Heading', text: heading }), heading)
    assert.ok(ru.find({ type: 'Box', testId: 'requests-card' })?.text.includes(count), count)
    assert.ok(ru.find({ type: 'Text', text: '!20' }))
    assert.ok(ru.find({ type: 'Text', text: '✓ влит' }))
    await ru.unmount()
  }
})

test('open and completed tasks use distinct read-only marks that follow the file in both themes', async () => {
  for (const theme of ['light', 'dark'] as const) {
    const task = makeTask({ step: 'apply' })
    const dispatched: unknown[] = []
    const view = await mount(panel, { theme, host: hostWith({
      snapshot: () => makeSnapshot({ task }), dispatched
    }) })
    const marks = () => view.findAll({ testId: 'task-state' })
    // A finished task has a green check; an open one a grey box, so green stays what is done.
    assert.deepEqual(marks().map(mark => [mark.text, mark.props.tone, mark.props.muted]),
      [['✓', 'success', false], ['☐', 'neutral', true]])
    assert.ok(marks().every(mark => !mark.disabled))
    assert.equal(view.find({ type: 'Checkbox' }), null)
    task.parsed.packages[0].tasks[1].done = true
    task.tasks.done = task.tasks.total
    await view.press({ label: 'Refresh' })
    assert.deepEqual(marks().map(mark => mark.text), ['✓', '✓'])
    assert.equal(view.find({ label: 'Run task 1.2' }), null)
    assert.deepEqual(dispatched, [])
    await view.unmount()
  }
})

test('tasks sit under their sections in file order, with the section in work open', async () => {
  const task = makeTask({ step: 'apply' })
  const section = task.parsed.packages[0]
  const done = { id: null, text: 'Repeated label', line: 9, done: true }
  task.parsed.packages = [
    { ...section, title: 'Already finished', tasks: [done] }, section,
    { ...section, tasks: [{ ...done, done: false }] }
  ]
  const view = await mount(panel, { host: hostWith({ snapshot: () => makeSnapshot({ task }) }) })
  const expected = [done.text, ...section.tasks.map(item => item.text), done.text]
  const labels = () => view.findAll({ type: 'Text' }).map(node => node.text).filter(text => expected.includes(text))
  const sections = () => view.findAll({ type: 'Collapsible' }).map(node => [node.props.title, node.props.open])
  // A finished section is one line, and the first section with an open task shows its tasks.
  assert.deepEqual(sections(), [
    ['Already finished', false], ['1. Theme State & Toggle', true], ['1. Theme State & Toggle', false]
  ])
  // Each section gives its count beside its name: finished in green, in work on its card, not begun in grey.
  const counts = () => ['✓ 1/1', '1 of 2', '0/1'].map(text => {
    const count = view.find({ type: 'Text', text })
    return count ? [count.props.tone ?? null, count.props.muted ?? false] : null
  })
  assert.deepEqual(counts(), [['success', false], [null, false], [null, true]])
  assert.deepEqual(workCards(view).map((box) => box.text.includes('1 of 2') && !box.text.includes('0/1')), [true])
  assert.deepEqual(labels(), section.tasks.map(item => item.text))
  assert.deepEqual(view.findAll({ testId: 'task-state' }).map(node => node.text), ['✓', '☐'])
  // A closed card keeps its label, count and heading, and puts away its bar and tasks.
  await view.toggle(view.findAll({ type: 'Collapsible' })[1])
  assert.deepEqual(workCards(view).map((box) => box.text.trim()), ['Now 1 of 2'])
  assert.deepEqual(sections()[1], ['1. Theme State & Toggle', false])
  assert.equal(view.find({ type: 'Progress', label: /^Tasks done in / }), null)
  assert.deepEqual(labels(), [])
  await view.toggle(view.findAll({ type: 'Collapsible' })[1])
  await view.toggle(view.findAll({ type: 'Collapsible' })[0])
  await view.toggle(view.findAll({ type: 'Collapsible' })[2])
  assert.deepEqual(labels(), expected)
  assert.deepEqual(view.findAll({ testId: 'task-state' }).map(node => node.text), ['✓', '✓', '☐', '☐'])
  // What the person opened stays open over a refresh, and an archived change offers no runs
  // and has no section in work.
  task.archived = true
  task.step = 'verify-finish'
  await view.press({ label: 'Refresh' })
  assert.deepEqual(labels(), expected)
  assert.equal(view.findAll({ label: /^Run task / }).length, 0)
  assert.deepEqual(workCards(view), [])
  assert.equal(view.find({ type: 'Heading', text: /^(Now|First)$/ }), null)
  task.archived = false
  // Tasks above the first heading have no section, and a lone section starts open.
  task.parsed.packages = [{ ...section, title: '', tasks: [done] }]
  await view.press({ label: 'Refresh' })
  assert.deepEqual(sections(), [])
  assert.deepEqual(labels(), [done.text])
  task.parsed.packages = [{ ...section, title: 'Only section', tasks: [done] }]
  await view.press({ label: 'Refresh' })
  assert.deepEqual(sections(), [['Only section', true]])
  assert.ok(view.find({ type: 'Text', text: '✓ 1/1' }))
  // With every task finished no section is in work.
  assert.deepEqual(workCards(view), [])
  task.archived = true
  task.parsed.packages = [{ ...section, tasks: [] }]
  await view.press({ label: 'Refresh' })
  assert.ok(view.find({ text: /All tasks completed/ }))
  await view.unmount()
})

test('before implementation the first section only comes first, and the tabs keep 12 px from the card edges', async () => {
  const view = await mount(panel, { host: hostWith({ snapshot: makeSnapshot({ task: makeTask({ step: 'review-plan' }) }) }) })
  await view.select({ label: 'Inspector' }, 'tasks')
  assert.equal(view.find({ type: 'Heading', text: 'First' })?.props.level, 3)
  assert.equal(view.find({ type: 'Heading', text: 'Now' }), null)
  assert.equal(workCards(view).length, 1)
  // The summary stands 12 px in. The tab names stand 4 px in and their content 8 px further.
  const find = (node: TreeSnapshot | string, key: string): TreeSnapshot | null => {
    if (typeof node === 'string') return null
    if (node.key === key) return node
    for (const child of node.children ?? []) {
      const found = find(child, key)
      if (found) return found
    }
    return null
  }
  const tree = view.tree()
  const card = tree ? find(tree, 'change-inspector') : null
  const parts = (card?.children ?? []).filter((node): node is TreeSnapshot => typeof node !== 'string')
  assert.deepEqual(parts.map((node) => [node.type, node.props?.paddingX]), [['Box', 'md'], ['Box', 'xs']])
  const content = boxes(view).filter((box) => box.props.paddingX === 'sm' && box.text.includes('First'))
  assert.ok(content.length >= 1)
  await view.unmount()
})

test('busy and blocked agents keep procedure and review controls visible and disabled', async () => {
  for (const agentState of ['working', 'blocked'] as const) {
    for (const terminalId of ['t1', null]) {
      const view = await mount(panel, { host: hostWith({ terminalId, agentState, snapshot: implementing() }) })
      const key = agentBlocker(terminalId ? 'terminal' : 'chat', agentState)
      assert.ok(key)
      const reason = createTranslator('en')(key)
      assert.ok(view.find({ type: 'Text', text: reason }))
      for (const button of [
        { text: 'Continue implementation' }, { text: 'Dispatch parallel workers' }, { text: 'Reconcile plan' },
        { text: 'Add instructions…' }
      ]) {
        assert.equal(view.find(button)?.disabled, true)
        assert.equal(view.find(button)?.props.tooltip, reason)
      }
      await view.select({ label: 'Inspector' }, 'review')
      assert.equal(view.find({ text: 'Reconcile' })?.disabled, true)
      assert.equal(view.find({ label: 'Refresh' })?.disabled, false)
      await view.unmount()
    }
  }
})

for (const agentState of ['waiting', 'blocked', 'working'] as const) {
  test(`a ${agentState} terminal disables all input even with review off and leaves the editor available`, async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const tr = createTranslator(locale)
      const key = agentBlocker('terminal', agentState)
      assert.ok(key)
      const reason = tr(key)
      const dispatched: unknown[] = []
      const view = await mount(panel, { locale, host: hostWith({
        agentState, dispatched, snapshot: makeSnapshot({ confirmBeforeSend: 'never' })
      }) })
      assert.ok(view.find({ type: 'Text', text: reason }))
      await view.press({ text: tr('verdict.open') })
      for (const control of [
        view.find({ text: 'Start implementation' }),
        view.find({ text: tr('review.reconcile') }),
        view.find({ type: 'IconButton', label: tr('review.toChat') })
      ]) {
        assert.equal(control?.disabled, true)
        assert.equal(control?.props.tooltip, reason)
      }
      await view.press(view.findAll({ type: 'IconButton', label: tr('review.openInEditor') })[0])
      assert.deepEqual(dispatched.pop(), {
        kind: 'edit', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', path: 'design.md', locale }
      })
      await view.unmount()

      const free = await mount(panel, { locale, host: hostWith({
        agentState, dispatched, snapshot: { ...FIRST_STEP, openspecByDefault: false, confirmBeforeSend: 'never' }
      }) })
      const field = { label: tr('composer.freeMessageLabel') }
      await free.type(field, 'Keep this draft')
      const send = free.find({ text: tr('composer.sendToTerminal') })
      assert.equal(send?.disabled, true)
      assert.equal(send?.props.tooltip, reason)
      await free.submit(field)
      assert.deepEqual(dispatched, [])
      await free.unmount()
    }
  })
}

test('verification readiness follows the active stage, completion count and workspace state', async () => {
  const ready = verificationTask()
  let snapshot = makeSnapshot({ task: ready })
  const view = await mount(panel, { host: hostWith({ snapshot: () => snapshot }) })
  const caption = { type: 'Text', text: 'All tasks complete. Ready for verification.' }
  const notice = view.find(caption)
  assert.ok(notice)
  assert.ok(view.find({ testId: 'change-inspector' })?.text.includes(caption.text))
  await view.select({ label: 'Inspector' }, 'specs')
  assert.equal(view.findAll(caption).length, 1)
  const merged = { ...ready, pullRequests: ready.pullRequests?.map(pr => ({ ...pr, state: 'merged' as const })) ?? [] }
  for (const hidden of [
    makeSnapshot({ task: { ...ready, step: 'apply', pullRequests: null, pullRequestsUnknown: true } }),
    makeSnapshot({ task: { ...merged, tasks: { done: 0, total: 0 } } }),
    makeSnapshot({ task: { ...merged, tasks: { done: 1, total: 2 } } }),
    makeSnapshot({ task: { ...ready, archived: true } }),
    makeSnapshot({ task: ready, workspaceSealed: true })
  ]) {
    snapshot = hidden
    await view.press({ label: 'Refresh' })
    assert.equal(view.find(caption), null)
  }
  snapshot = makeSnapshot({ task: { ...ready, pullRequests: null } })
  await view.press({ label: 'Refresh' })
  assert.equal(view.findAll(caption).length, 1)
  await view.unmount()
})

test('sealed completed workspace marks all 5 stages done, blocks second change, and renders GitLab !ref links without Files tab', async () => {
  const sealedSnap = makeSnapshot({
    sessionLocked: true,
    workspaceSealed: true,
    sealedNotice:
      'This workspace already completed "proj-7-dark-mode". Create a new Orca workspace for "proj-8-second" instead of reusing this one.',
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
  // Even if workspace persisted openspecEnabled: 'off' earlier, locked/sealed overrides it
  const view = await mount(panel, {
    host: hostWith({ snapshot: sealedSnap }),
    persisted: { workspace: { openspecEnabled: 'off' } }
  })
  assertZeroTextInputsAndNoFilesTab(view)

  assert.equal(view.find({ type: 'Switch', label: 'OpenSpec' }), null)
  assert.equal(stageBars(view).length, 0)
  for (const { index, label } of panel.PILOT_STEPS) {
    assert.ok(view.find({ type: 'Row', text: `${label} ✓` }))
    assert.equal(view.find({ type: 'Text', text: `${label.split(' ').at(-1)} ✓` })?.props.tone, 'neutral')
    assert.equal(view.find({ type: 'Progress', label: `${index}. ${label} completion` })?.props.value, 100)
  }
  assert.ok(view.find({ text: /Workspace task completed \(proj-7-dark-mode\)/ }))
  assert.ok(view.find({ text: /Second change blocked in completed workspace/ }))
  assert.ok(view.find({ text: 'Archived on branch' }))
  // A GitLab merge request names the tab MR and gives its number as GitLab writes it.
  assert.ok(view.find({ type: 'Tab', label: 'MR (1)' }))
  await view.select({ label: 'Inspector' }, 'requests')
  assert.ok(view.find({ type: 'Text', text: '!29' }))
  assert.equal(view.find({ label: 'Run task 1.2' }), null)
  // A wrongly sealed workspace is not a dead end.
  assert.ok(view.find({ type: 'IconButton', label: 'Reset binding' }))

  await view.unmount()
})

test('a matched change is offered, not locked: Bind asks the worker and the banner goes away', async () => {
  const dispatched: unknown[] = []
  let bound = false
  const view = await mount(panel, {
    host: hostWith({
      dispatched,
      snapshot: () => makeSnapshot(bound ? {} : { sessionLocked: false, matchedBy: 'name' }),
      onBind: (change) => {
        bound = true
        return { bound: true, message: `Bound to ${change}.` }
      }
    })
  })
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
  assert.equal(view.find({ type: 'IconButton', label: 'Reset binding' }), null)
  assert.ok(view.find({ type: 'Callout', text: /Not bound yet: proj-7-dark-mode/ }))
  assert.ok(view.find({ text: /workspace or branch name mentions this change/ }))
  assert.ok(view.find({ text: 'Start implementation' }))

  await view.press({ type: 'Button', text: 'Bind' })
  assert.deepEqual(dispatched, [
    { kind: 'bind', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', locale: 'en' } }
  ])
  assert.equal(view.find({ text: /Not bound yet/ }), null)
  assert.equal(view.find({ type: 'Switch', label: 'OpenSpec' }), null)
  assert.ok(view.find({ type: 'Text', text: '🔒 OpenSpec' }))
  assert.ok(view.find({ text: 'Bound to proj-7-dark-mode.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()

  const russian = await mount(panel, {
    locale: 'ru',
    host: hostWith({ snapshot: makeSnapshot({ sessionLocked: false, matchedBy: 'touched' }) })
  })
  assert.ok(russian.find({ type: 'Callout', text: /Ещё не привязано: proj-7-dark-mode/ }))
  assert.ok(russian.find({ text: /единственное изменение, которое затронула ветка/ }))
  assert.ok(russian.find({ type: 'Button', text: 'Привязать' }))
  assert.ok(russian.find({ type: 'Button', text: 'Не это изменение' }))
  await russian.unmount()
})

test('Not this change resets at once before the lock; a locked workspace asks first and Keep cancels', async () => {
  const dispatched: unknown[] = []
  let state: 'matched' | 'bound' | 'start' = 'matched'
  const startSnap = makeSnapshot({
    sessionLocked: false,
    task: null,
    availableChanges: ['proj-7-dark-mode'],
    emptyStart: { suggestedSlug: 'proj-7-dark-mode', ticket: null, hasOpenspecRoot: true, procedures: [] }
  })
  const view = await mount(panel, {
    host: hostWith({
      dispatched,
      snapshot: () =>
        state === 'start' ? startSnap : makeSnapshot(state === 'bound' ? {} : { sessionLocked: false, matchedBy: 'name' }),
      onReset: () => {
        state = 'start'
        return { reset: true, message: 'Binding reset.' }
      },
      onBind: (change) => {
        state = 'bound'
        return { bound: true, message: `Bound to ${change}.` }
      }
    })
  })

  await view.press({ type: 'Button', text: 'Not this change' })
  assert.deepEqual(dispatched, [{ kind: 'reset', input: { workspaceId: 'w1', locale: 'en' } }])
  assert.equal(view.find({ text: /Not bound yet/ }), null)
  assert.ok(view.find({ text: 'Binding reset.' }))
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))

  // After the reset the one unclaimed change is offered with a single press.
  assert.ok(view.find({ type: 'Code', text: 'proj-7-dark-mode' }))
  assert.equal(view.find({ label: 'Bind an existing active change' }), null)
  await view.press({ type: 'Button', text: 'Bind' })
  assert.deepEqual(dispatched[1], {
    kind: 'bind', input: { workspaceId: 'w1', change: 'proj-7-dark-mode', locale: 'en' }
  })
  assert.ok(view.find({ type: 'Text', text: '🔒 OpenSpec' }))

  await view.press({ type: 'IconButton', label: 'Reset binding' })
  assert.ok(view.find({ type: 'Callout', text: /Detach this workspace from proj-7-dark-mode\?/ }))
  assert.ok(view.find({ text: /OpenSpec is locked in this workspace\. Reset the binding/ }))
  assert.equal(dispatched.length, 2)
  await view.press({ type: 'Button', text: 'Keep' })
  assert.equal(view.find({ text: /Detach this workspace/ }), null)
  assert.equal(dispatched.length, 2)

  await view.press({ type: 'IconButton', label: 'Reset binding' })
  await view.press({ type: 'Button', text: 'Reset' })
  assert.deepEqual(dispatched[2], { kind: 'reset', input: { workspaceId: 'w1', locale: 'en' } })
  assert.equal(view.find({ text: /Detach this workspace/ }), null)
  assert.equal(view.find({ type: 'IconButton', label: 'Reset binding' }), null)
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('several unclaimed changes are bound from the Scope select, and a refusal is shown without binding', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, {
    host: hostWith({
      dispatched,
      snapshot: makeSnapshot({
        sessionLocked: false,
        task: null,
        availableChanges: ['proj-8-unclaimed', 'proj-9-unclaimed'],
        emptyStart: { suggestedSlug: 'proj-7-dark-mode', ticket: null, hasOpenspecRoot: true, procedures: [] }
      }),
      onBind: () => ({ bound: false, message: 'That change is not available to this workspace. Refresh the panel.' })
    })
  })
  await view.select({ label: 'Bind an existing active change' }, 'proj-9-unclaimed')
  assert.deepEqual(dispatched, [
    { kind: 'bind', input: { workspaceId: 'w1', change: 'proj-9-unclaimed', locale: 'en' } }
  ])
  assert.ok(view.find({ text: /not available to this workspace/ }))
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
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

test('agent time shows on Tasks when the board reads a run log, and nowhere without one', async () => {
  const offView = await mount(panel, { host: hostWith({ snapshot: makeSnapshot({ task: makeTask({ step: 'apply' }) }) }) })
  assert.equal(offView.find({ label: 'Inspector' })?.props.value, 'tasks')
  assert.equal(offView.find({ text: 'agent time left' }), null)
  assert.equal(offView.find({ text: 'spent so far' }), null)
  assert.equal(offView.find({ text: 'Spend' }), null)
  assert.deepEqual(offView.findAll({ type: 'Tab' }).map(tab => tab.label), ['Specs', 'Tasks', 'PR (1)', 'Review (2)'])
  await offView.unmount()

  let time: WorkTime = { spentMs: 24 * MINUTE, remainingTasks: 1, estimate: { ms: 50 * MINUTE, lowMs: 35 * MINUTE, highMs: 55 * MINUTE } }
  const view = await mount(panel, { host: hostWith({ snapshot: () => makeSnapshot({ task: makeTask({ step: 'apply', time }) }) }) })
  assertZeroTextInputsAndNoFilesTab(view)
  assert.ok(view.find({ type: 'Heading', text: '~50 min' }))
  assert.ok(view.find({ text: '35–55 min' }))
  assert.ok(view.find({ text: 'agent time left' }))
  assert.ok(view.find({ type: 'Heading', text: '24 min' }))
  assert.ok(view.find({ text: 'spent so far' }))
  // The tiles sit under the verdict and above the task list
  const shown = view.findAll({ type: 'Text' }).map((text) => text.text)
  const order = ['needs attention', 'agent time left', '1.1 store the flag'].map((text) => shown.indexOf(text))
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], order.join(' '))

  // Before a task has finished there is nothing to go by
  time = { spentMs: 0, remainingTasks: 2, estimate: null }
  await view.press({ label: 'Refresh' })
  assert.equal(view.findAll({ type: 'Heading', text: '—' }).length, 2)
  assert.ok(view.find({ text: 'after the first finished task' }))

  // A finished change keeps what it took
  time = { spentMs: 90 * MINUTE, remainingTasks: 0, estimate: null }
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ text: 'agent time left' }), null)
  assert.ok(view.find({ type: 'Heading', text: '1 h 30 min' }))

  time = { spentMs: 0, remainingTasks: 0, estimate: null }
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ text: 'spent so far' }), null)
  await view.unmount()
})

const FIRST_STEP = makeSnapshot({
  task: null, sessionLocked: false, availableChanges: [],
  emptyStart: {
    suggestedSlug: 'add-dark-mode', ticket: null, hasOpenspecRoot: true,
    procedures: [{
      id: 'propose', primary: true, label: 'Draft full plan', disabledReason: null,
      previewCommand: '$openspec-propose add-dark-mode'
    }]
  }
})

const FIRST_CHAT = { kind: 'chat', agent: 'codex', sessionId: 'chat-first' } as const
const SECOND_CHAT = { ...FIRST_CHAT, sessionId: 'chat-second' }

test('control panel opens a separate review even when the full view sends on the first press', async () => {
  const dispatched: unknown[] = []
  const view = await mount(pilot, { locale: 'ru-RU', host: hostWith({
    dispatched, snapshot: { ...FIRST_STEP, confirmBeforeSend: 'never' }, context: () => chats(FIRST_CHAT)
  }) })
  assertZeroTextInputsAndNoFilesTab(view)
  assert.equal(view.find({ label: 'Инспектор' }), null)
  await view.press({ text: 'Составить план…' })
  assert.ok(view.find({ text: 'Получатель · Codex · Theme' }))
  assert.ok(view.find({ text: 'Изменение · add-dark-mode' }))
  assert.ok(view.find({ text: 'После отправки Pilot в этом воркспейсе будет доступен только у выбранного агента.' }))
  assert.equal(view.find({ type: 'Textarea' }), null)
  await view.press({ text: 'Добавить условие' })
  await view.type({ label: 'Условие' }, 'Сначала тесты')
  await view.toggle({ label: 'Текст поручения' })
  assert.equal(view.find({ type: 'CodeView' })?.props.code, '$openspec-propose add-dark-mode\n\nСначала тесты')
  assert.deepEqual(dispatched, [])
  await view.press({ type: 'Button', text: 'Составить план' })
  assert.deepEqual(dispatched, [{ kind: 'procedure', input: {
    workspaceId: 'w1', planRevision: 'version-1', target: FIRST_CHAT,
    intent: { kind: 'procedure', change: null, procedure: 'propose' },
    command: '$openspec-propose add-dark-mode', note: 'Сначала тесты', locale: 'ru'
  } }])
  assertZeroTextInputsAndNoFilesTab(view)
  await view.press({ text: 'Составить план…' })
  assert.equal(view.find({ label: 'Условие' }), null)
  await view.unmount()
})

test('conditions follow their chat and action even across equally named tabs and editor switches', async () => {
  const dispatched: unknown[] = []
  let active: ChatFocus = FIRST_CHAT
  const view = await mount(pilot, { host: hostWith({
    dispatched, tab: () => active, context: () => readyChats(FIRST_CHAT, SECOND_CHAT)
  }) })
  const open = { text: 'Start implementation…' }
  const picker = { label: 'Workspace chat' }
  assert.equal(view.find(picker), null)
  assert.equal(view.find(open)?.disabled, false)
  await view.press(open)
  await view.press({ text: 'Add a condition' })
  await view.type({ label: 'Condition' }, 'Only the first task')
  await view.press({ text: 'Cancel' })
  await view.press({ label: 'More actions' })
  await view.press({ text: 'Revise plan…' })
  assert.equal(view.find({ label: 'Condition' }), null)
  await view.press({ text: 'Cancel' })
  active = SECOND_CHAT
  await view.press({ label: 'Refresh' })
  await view.press(open)
  assert.equal(view.find({ label: 'Condition' }), null)
  await view.press({ text: 'Cancel' })
  active = FIRST_CHAT
  await view.press({ label: 'Refresh' })
  await view.press(open)
  assert.equal(view.valueOf({ label: 'Condition' }), 'Only the first task')
  active = { kind: 'outside' }
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ type: 'Button', text: 'Start implementation' }), null)
  assert.ok(view.find({ text: /Open an agent chat/ }))
  assert.ok(view.find({ text: /previous assignment was not sent/ }))
  active = { kind: 'unavailable' }
  await view.press({ label: 'Refresh' })
  assert.equal(view.find(open)?.disabled, true)
  assert.ok(view.find({ text: /Could not confirm the active chat/ }))
  assert.equal(view.find(picker), null)
  active = FIRST_CHAT
  await view.press({ label: 'Refresh' })
  await view.press(open)
  assert.equal(view.valueOf({ label: 'Condition' }), 'Only the first task')
  assert.deepEqual(dispatched, [])
  await view.unmount()
})

test('a changed plan invalidates confirmation even when all commands stay identical', async () => {
  const dispatched: unknown[] = []
  let snapshot = makeSnapshot()
  const view = await mount(pilot, { host: hostWith({ dispatched, snapshot: () => snapshot }) })
  await view.press({ text: 'Start implementation…' })
  await view.press({ text: 'Add a condition' })
  await view.type({ label: 'Condition' }, 'No schema changes')
  snapshot = { ...snapshot, planRevision: 'version-2' }
  await view.post('board.changed', { at: 1 })
  assert.ok(view.find({ text: /plan or branch changed/ }))
  assert.equal(view.find({ type: 'Button', text: 'Start implementation' }), null)
  await view.press({ text: 'Cancel' })
  await view.press({ text: 'Start implementation…' })
  assert.equal(view.valueOf({ label: 'Condition' }), 'No schema changes')
  assert.deepEqual(dispatched, [])
  await view.unmount()
})

test('unknown delivery requires an explicit check and never retries on a refresh', async () => {
  const dispatched: unknown[] = []
  const view = await mount(pilot, { host: hostWith({
    dispatched, snapshot: FIRST_STEP, context: () => chats(FIRST_CHAT), onSend: () => ({ kind: 'uncertain' })
  }) })
  await view.press({ text: 'Create plan…' })
  await view.press({ type: 'Button', text: 'Create plan' })
  assert.equal(view.find({ type: 'Button', text: 'Create plan' }), null)
  await view.press({ text: 'Back' })
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ text: 'Create plan…' }), null)
  await view.press({ text: 'I checked delivery in Orca' })
  assert.ok(view.find({ text: 'Create plan…' }))
  assert.equal(dispatched.length, 1)
  await view.unmount()
})

test('busy agents do not block documents, requirements or inspection of task and review sources', async () => {
  const dispatched: unknown[] = []
  const view = await mount(pilot, { host: hostWith({ dispatched, agentState: 'working' }) })
  assert.equal(view.find({ text: 'Start implementation…' }), null)
  await view.press({ type: 'ListItem', text: /Documents/ })
  await view.press({ type: 'ListItem', text: /design\.md/ })
  await view.press({ label: 'Back to materials' })
  await view.press({ type: 'ListItem', text: /Specs/ })
  await view.press({ type: 'ListItem', text: /Theme Persistence/ })
  await view.press({ label: 'Back to materials' })
  await view.press({ type: 'ListItem', text: /Tasks/ })
  await view.press({ type: 'ListItem', text: /wire the toggle/ })
  await view.press({ label: 'Back to materials' })
  await view.press({ type: 'ListItem', text: /Plan checks/ })
  assert.equal(view.find({ label: 'To chat ↗' }), null)
  assert.equal(view.find({ text: 'Reconcile' }), null)
  await view.press(view.findAll({ label: 'Open in editor' })[0])
  const ref = { workspaceId: 'w1', change: 'proj-7-dark-mode', locale: 'en' }
  assert.deepEqual(dispatched, [
    { kind: 'edit', input: { ...ref, path: 'design.md' } },
    { kind: 'edit', input: { ...ref, path: 'specs/dark-theme/spec.md', line: 3 } },
    { kind: 'edit', input: { ...ref, path: 'tasks.md', line: 4 } },
    { kind: 'edit', input: { ...ref, path: 'design.md' } }
  ])
  assertZeroTextInputsAndNoFilesTab(view)
  await view.unmount()
})

test('full view starts at the active chat and a manual selection cannot override the control panel', async () => {
  const dispatched: unknown[] = []
  const view = await mount(pilot, { host: hostWith({
    dispatched, tab: () => SECOND_CHAT, context: () => readyChats(FIRST_CHAT, SECOND_CHAT)
  }) })
  const picker = { label: 'Workspace chat' }
  assert.equal(view.find(picker), null)
  await view.press({ label: 'More actions' })
  await view.press({ text: 'Full view' })
  assert.ok(view.find({ label: 'Inspector' }))
  assert.equal(view.persisted.plugin.fullView, true)
  assert.equal(view.valueOf(picker), 'chat:chat-second')
  await view.select(picker, 'chat:chat-first')
  await view.press({ text: 'Control panel' })
  assert.equal(view.find(picker), null)
  assert.equal(view.persisted.plugin.fullView, false)
  assert.equal(view.find({ label: 'Inspector' }), null)
  await view.press({ text: 'Start implementation…' })
  assert.ok(view.find({ text: /Codex · second · Theme/ }))
  assert.deepEqual(dispatched, [])
  await view.unmount()
})

function readyChats(...targets: ChatTarget[]): ChatContext {
  return {
    kind: 'current',
    sessions: targets.map((target) => ({ target, state: 'done', title: 'Theme' }))
  }
}

function chats(...targets: ChatTarget[]): ChatContext {
  return {
    kind: 'current',
    sessions: targets.map((target) => ({ target, state: 'waiting', title: 'Theme' }))
  }
}

test('before the first chat, the composer starts with the default agent and targets the opened chat thereafter', async () => {
  const dispatched: unknown[] = []
  let context: ChatContext = { kind: 'start', agents: [
    { id: 'claude', name: 'Claude', preferred: false },
    { id: 'codex', name: 'Codex', preferred: true }
  ] }
  let locked = false
  const view = await mount(panel, { host: hostWith({
    dispatched,
    snapshot: () => ({ ...FIRST_STEP, sessionLocked: locked }),
    context: () => context,
    onSend: () => {
      context = chats(FIRST_CHAT)
      locked = true
      return { kind: 'confirmed', delivery: 'queued', target: FIRST_CHAT, lock: 'saved' }
    }
  }) })
  assert.equal(view.valueOf({ label: 'Agent for new chat' }), 'new:codex')
  assert.equal(view.find({ text: 'Draft full plan' })?.disabled, false)
  await view.press({ text: 'Draft full plan' })
  assert.ok(view.find({ text: 'Start chat with Codex' }))
  assert.deepEqual(dispatched, [])
  await view.submit({ label: 'Additional instructions' })
  assert.deepEqual(dispatched, [{
    kind: 'procedure', input: {
      workspaceId: 'w1', target: { kind: 'new', agent: 'codex' },
      intent: { kind: 'procedure', change: null, procedure: 'propose' },
      planRevision: 'version-1', command: '$openspec-propose add-dark-mode', note: '', locale: 'en'
    }
  }])
  assert.equal(view.find({ label: 'OpenSpec', type: 'Switch' }), null)
  assert.equal(view.find({ label: 'Agent for new chat' }), null)
  assert.ok(view.find({ type: 'Card', text: /Chat started\. Message queued in chat\./ }))
  assert.equal(view.find({ text: /^Selected action/ }), null)
  assert.equal(view.find({ label: 'Additional instructions' }), null)
  await view.press({ text: 'Draft full plan' })
  assert.ok(view.find({ text: 'Send to chat' }))
  assert.equal(view.persisted.workspace.destination, 'chat:chat-first')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('identical tab titles remain distinguishable even if session IDs have the same suffix', async () => {
  const view = await mount(panel, { host: hostWith({
    snapshot: FIRST_STEP, context: () => chats(
      { ...FIRST_CHAT, sessionId: 'chat-a123456' }, { ...FIRST_CHAT, sessionId: 'chat-b123456' }
    )
  }) })
  assert.deepEqual(view.find({ label: 'Workspace chat' })?.props.options, [
    { value: 'chat:chat-a123456', label: 'Codex · a123456 · Theme' },
    { value: 'chat:chat-b123456', label: 'Codex · b123456 · Theme' }
  ])
  await view.unmount()
})

test('matching chat names require a choice and a closed chat never silently redirects a pending draft', async () => {
  const dispatched: unknown[] = []
  let context = chats(FIRST_CHAT, SECOND_CHAT)
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: FIRST_STEP, context: () => context,
    onSend: () => ({ kind: 'uncertain' })
  }) })
  const picker = { label: 'Workspace chat' }
  assert.equal(view.valueOf(picker), '')
  assert.equal(view.find({ label: 'Agent for new chat' }), null)
  await view.select(picker, 'chat:chat-first')
  await view.press({ text: 'Draft full plan' })
  await view.type({ label: 'Additional instructions' }, 'No new settings')
  await view.select(picker, 'chat:chat-second')
  context = chats(SECOND_CHAT, FIRST_CHAT)
  await view.press({ label: 'Refresh' })
  assert.equal(view.valueOf(picker), 'chat:chat-second')
  await view.press({ text: 'Send to chat' })
  assert.deepEqual(dispatched, [{
    kind: 'procedure', input: {
      workspaceId: 'w1', target: SECOND_CHAT, intent: { kind: 'procedure', change: null, procedure: 'propose' },
      planRevision: 'version-1', command: '$openspec-propose add-dark-mode', note: 'No new settings', locale: 'en'
    }
  }])
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
  context = chats(FIRST_CHAT)
  await view.press({ label: 'Refresh' })
  assert.equal(view.valueOf({ label: 'Additional instructions' }), 'No new settings')
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  assert.ok(view.find({ text: /previous destination closed/ }))
  assert.ok(view.find({ text: /Check the chat before sending again/ }))
  assert.equal(view.find({ text: /will queue/ }), null)
  await view.select(picker, 'chat:chat-first')
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, false)
  assert.equal(dispatched.length, 1)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('switching providers updates the preview and retains the note until explicit submission', async () => {
  const dispatched: unknown[] = []
  const pi = { ...SECOND_CHAT, agent: 'pi' }
  const view = await mount(panel, { host: hostWith({
    dispatched, context: () => chats(FIRST_CHAT, pi),
    snapshot: (input) => makeSnapshot({
      task: null, sessionLocked: false, availableChanges: [],
      emptyStart: {
        suggestedSlug: 'add-dark-mode', ticket: null, hasOpenspecRoot: true,
        procedures: [{
          id: 'propose', primary: true, label: 'Draft full plan', disabledReason: null,
          previewCommand: input?.agent === 'pi' ? '/skill:openspec-propose add-dark-mode' : '$openspec-propose add-dark-mode'
        }]
      }
    })
  }) })
  await view.select({ label: 'Workspace chat' }, 'chat:chat-first')
  await view.press({ text: 'Draft full plan' })
  await view.type({ label: 'Additional instructions' }, 'Keep the shortcuts')
  await view.toggle({ label: 'What the agent will receive' })
  assert.equal(view.find({ type: 'CodeView' })?.props.code, '$openspec-propose add-dark-mode\n\nKeep the shortcuts')
  await view.select({ label: 'Workspace chat' }, 'chat:chat-second')
  assert.equal(view.find({ type: 'CodeView' })?.props.code, '/skill:openspec-propose add-dark-mode\n\nKeep the shortcuts')
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Send to chat' })
  assert.deepEqual(dispatched, [{
    kind: 'procedure', input: {
      workspaceId: 'w1', target: pi, intent: { kind: 'procedure', change: null, procedure: 'propose' },
      planRevision: 'version-1', command: '/skill:openspec-propose add-dark-mode', note: 'Keep the shortcuts', locale: 'en'
    }
  }])
  await view.unmount()
})

test('preparing a reference preserves a draft and a removed action prevents submission', async () => {
  const dispatched: unknown[] = []
  let task = makeTask()
  const view = await mount(panel, { host: hostWith({
    terminalId: null, dispatched, snapshot: () => makeSnapshot({ task })
  }) })
  await view.press({ text: 'Start implementation' })
  const field = { label: 'Additional instructions' }
  await view.type(field, 'Use the existing tokens')
  await view.select({ label: 'Inspector' }, 'review')
  await view.press(view.findAll({ type: 'IconButton', label: 'To chat ↗' })[0])
  assert.ok(view.find({ text: /Ready for Orca chat/ }))
  assert.equal(view.valueOf(field), 'Use the existing tokens')
  task = makeTask({ procedures: [], step: 'build-plan' })
  await view.press({ label: 'Refresh' })
  assert.ok(view.find({ text: /no longer available at this stage/ }))
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  await view.select({ label: 'Inspector' }, 'review')
  assert.equal(view.find({ text: 'Reconcile' })?.disabled, true)
  assert.equal(view.valueOf(field), 'Use the existing tokens')
  await view.submit(field)
  assert.equal(dispatched.length, 1)
  assert.equal(view.valueOf(field), 'Use the existing tokens')
  await view.press({ text: 'Cancel action' })
  assertZeroTextInputsAndNoFilesTab(view)
  await view.unmount()
})

test('a blocked Apply disables the stage action while allowing reconciliation', async () => {
  const task = makeTask({ step: 'apply' })
  task.procedures = task.procedures.map((action) =>
    action.id === 'apply' ? { ...action, disabledReason: 'Fix the plan first' } : action)
  const view = await mount(panel, { host: hostWith({ snapshot: makeSnapshot({ task }) }) })
  assert.equal(view.find({ text: 'Start implementation' })?.disabled, true)
  assert.ok(view.find({ text: /Fix the plan first/ }))
  await view.select({ label: 'Inspector' }, 'review')
  assert.equal(view.find({ text: 'Reconcile' })?.disabled, false)
  await view.unmount()
})

test('a chat keeps a draft while busy, blocks Enter and resumes on a waiting event', async () => {
  let state: AgentState = 'waiting'
  let lockPending = false
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: () => makeSnapshot({ lockPending }),
    context: () => ({ kind: 'current', sessions: [{ target: FIRST_CHAT, state, title: 'Theme' }] }),
    onSend: () => {
      lockPending = true
      return { kind: 'confirmed', target: FIRST_CHAT, delivery: 'accepted', lock: 'pending' }
    }
  }) })
  await view.press({ text: 'Start implementation' })
  const field = { label: 'Additional instructions' }
  await view.type(field, 'Keep the shortcuts')
  state = 'working'
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state, receivedAt: 1 })
  assert.ok(view.find({ text: 'Codex · busy' }))
  assert.equal(view.find({ text: '●' })?.props.tone, 'warning')
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  assert.equal(view.find({ text: 'Start implementation' })?.disabled, true)
  assert.equal(view.find({ text: 'Start implementation' })?.props.tone, 'accent')
  await view.submit(field)
  assert.deepEqual(dispatched, [])
  assert.equal(view.valueOf(field), 'Keep the shortcuts')
  state = 'waiting'
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state, receivedAt: 2 })
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, false)
  assert.equal(view.valueOf(field), 'Keep the shortcuts')
  await view.press({ text: 'Send to chat' })
  assert.equal(view.find(field), null)
  assert.equal(view.find({ text: /will queue/ }), null)
  assert.equal(view.findAll({ type: 'Text', text: 'Sent to chat.' }).length, 1)
  assert.ok(view.find({ type: 'Card', text: /Sent to chat/ }))
  assert.equal(view.findAll({ type: 'Callout', text: /retry saving/ }).length, 1)
  await view.press({ type: 'ListItem', text: /Theme Persistence$/ })
  assert.ok(view.find({ text: /Opened specs\/dark-theme\/spec\.md/ }))
  assert.ok(view.find({ text: 'Sent to chat.' }))
  lockPending = false
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ text: /retry saving/ }), null)
  assert.equal(dispatched.length, 2)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

for (const free of [false, true]) {
  test(`a terminal question keeps the ${free ? 'Free chat' : 'guided'} draft until a new explicit send`, async () => {
    const target = { kind: 'terminal', terminalId: 't1', agent: 'claude' } as const
    const reason = createTranslator('en')('blockers.terminalWaiting')
    const dispatched: unknown[] = []
    let state: AgentState = 'done'
    const view = await mount(panel, { host: hostWith({
      dispatched, snapshot: { ...FIRST_STEP, openspecByDefault: !free },
      context: () => ({ kind: 'current', sessions: [{ target, title: 'app', state }] }),
      onSend: () => {
        if (dispatched.length === 1) {
          state = 'waiting'
          return { kind: 'refused', reason }
        }
        return { kind: 'confirmed', target, delivery: 'terminal', lock: free ? 'none' : 'saved' }
      }
    }) })
    try {
      if (!free) await view.press({ text: 'Draft full plan' })
      const field = { label: free ? 'Message' : 'Additional instructions' }
      const send = { text: 'Send to terminal' }
      await view.type(field, 'Keep this draft')
      await view.press(send)
      assert.equal(view.find(send)?.disabled, true)
      assert.equal(view.findAll({ type: 'Text', text: reason }).length, 1)
      await view.press({ label: 'Refresh' })
      assert.equal(view.valueOf(field), 'Keep this draft')
      await view.submit(field)
      state = 'done'
      await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', terminalId: 't1', state, receivedAt: 2 })
      assert.equal(view.find(send)?.disabled, false)
      assert.equal(view.find({ type: 'Text', text: reason }), null)
      assert.equal(view.valueOf(field), 'Keep this draft')
      assert.equal(dispatched.length, 1)
      await view.press(send)
      assert.equal(dispatched.length, 2)
      assert.deepEqual(dispatched[1], dispatched[0])
      assert.ok(view.find({ text: 'Sent to terminal.' }))
      if (free) assert.equal(view.valueOf(field), '')
      else assert.equal(view.find(field), null)
    } finally {
      await view.unmount()
    }
  })
}

test('returning to done clears the terminal question without replaying a review reference', async () => {
  const target = { kind: 'terminal', terminalId: 't1', agent: 'claude' } as const
  const reason = createTranslator('en')('blockers.terminalWaiting')
  let state: AgentState = 'done'
  let attempts = 0
  const view = await mount(panel, { host: mockHost({ requests: {
    'workspace.get': makeSnapshot(),
    'chat.context': () => ({ workspaceId: 'w1', context: { kind: 'current', sessions: [{ target, title: 'app', state }] } }),
    'chat.target': () => {
      attempts++
      return attempts === 1 ? { sent: false, focused: false, message: reason }
        : { sent: true, focused: true, message: 'Inserted' }
    }
  } }) })
  try {
    await view.press({ text: 'Start implementation' })
    const field = { label: 'Additional instructions' }
    await view.type(field, 'Keep this draft')
    await view.press({ text: 'View' })
    const reference = () => view.findAll({ type: 'IconButton', label: 'To chat ↗' })[0]
    await view.press(reference())
    state = 'waiting'
    await view.press({ label: 'Refresh' })
    assert.equal(reference().disabled, true)
    assert.equal(view.findAll({ type: 'Text', text: reason }).length, 1)
    state = 'done'
    await view.press({ label: 'Refresh' })
    assert.equal(view.find({ type: 'Text', text: reason }), null)
    assert.equal(attempts, 1)
    await view.press(reference())
    assert.equal(attempts, 2)
    assert.equal(view.valueOf(field), 'Keep this draft')
  } finally {
    await view.unmount()
  }
})

test('the panel preserves drafts across explicit refusals, lost replies and mismatched confirmations', async () => {
  for (const failure of ['refusal', 'timeout', 'foreign'] as const) {
    const dispatched: unknown[] = []
    const view = await mount(panel, { host: hostWith({
      dispatched, snapshot: FIRST_STEP, context: () => chats(FIRST_CHAT),
      onSend: () => {
        if (failure === 'refusal') return { kind: 'refused', reason: 'Review the destination.' }
        if (failure === 'timeout') throw new Error('Request timed out')
        return { kind: 'confirmed', delivery: 'queued', target: SECOND_CHAT, lock: 'saved' }
      }
    }) })
    await view.press({ text: 'Draft full plan' })
    const field = { label: 'Additional instructions' }
    await view.type(field, 'Do this once')
    await view.submit(field)
    await view.press({ label: 'Refresh' })
    assert.equal(view.valueOf(field), 'Do this once')
    assert.equal(view.find({ text: /will queue|Message queued/ }), null)
    assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
    const warning = failure === 'refusal' ? /Review the destination/ : /Check the chat before sending again/
    assert.equal(view.findAll({ type: 'Text', text: warning }).length, 1)
    assert.ok(view.find({ type: 'Card', text: warning }))
    assert.equal(view.persisted.workspace.destination, 'chat:chat-first')
    assert.equal(dispatched.length, 1)
    await view.unmount()
  }
})

test('changing an instruction detaches the draft until a fresh action is selected', async () => {
  let task = makeTask()
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: () => makeSnapshot({ task }), context: () => chats(FIRST_CHAT)
  }) })
  const action = { text: 'Start implementation' }
  const field = { label: 'Additional instructions' }
  await view.press(action)
  await view.type(field, 'Keep this text')
  task = makeTask({ procedures: task.procedures.map(a => ({ ...a, previewCommand: a.previewCommand + ' changed' })) })
  await view.press({ label: 'Refresh' })
  task = makeTask()
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  assert.equal(view.find(action)?.props.icon, 'play')
  assert.equal(view.find({ text: /^Selected action/ }), null)
  assert.equal(view.find({ text: /will queue/ }), null)
  assert.ok(view.find({ text: /Review your note/ }))
  await view.submit(field)
  assert.equal(view.valueOf(field), 'Keep this text')
  await view.press(action)
  assert.equal(view.valueOf(field), 'Keep this text')
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, false)
  assert.deepEqual(dispatched, [])
  await view.unmount()
})

function pendingReply() {
  let resolve!: (result: SendResult) => void
  const reply = new Promise<SendResult>(done => { resolve = done })
  return { reply, resolve }
}

test('binding while sending keeps only unconfirmed notes, without a second dispatch', async () => {
  for (const { theme, confirmed } of [{ theme: 'light', confirmed: true }, { theme: 'dark', confirmed: false }] as const) {
    let snap = FIRST_STEP
    const dispatched: unknown[] = []
    const pending = pendingReply()
    const view = await mount(panel, { theme, host: hostWith({
      dispatched, snapshot: () => snap, context: () => chats(FIRST_CHAT), onSend: () => pending.reply
    }) })
    const field = { label: 'Additional instructions' }
    await view.press({ text: 'Draft full plan' })
    await view.type(field, 'Keep until confirmed')
    const sending = view.press({ text: 'Send to chat' })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(view.find({ text: 'Sending…' })?.disabled, true)
    assert.equal(view.find({ text: 'Cancel action' })?.disabled, true)
    assert.equal(view.find({ text: /will queue/ }), null)
    snap = makeSnapshot()
    const binding = view.post('board.changed', { at: 1 })
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(view.find({ text: 'Review plan actions' }))
    pending.resolve(confirmed ? { kind: 'confirmed', target: FIRST_CHAT, delivery: 'queued', lock: 'saved' }
      : { kind: 'uncertain' })
    await Promise.all([sending, binding])
    if (confirmed) {
      assert.equal(view.find(field), null)
      assert.ok(view.find({ text: 'Message queued in chat.' }))
    } else {
      assert.equal(view.valueOf(field), 'Keep until confirmed')
      assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
      assert.ok(view.find({ text: /Check the chat before sending again/ }))
      assert.ok(view.find({ text: /Review your note/ }))
      assert.equal(view.find({ text: /will queue/ }), null)
    }
    assert.equal(dispatched.length, 1)
    assert.deepEqual(view.errors, [])
    await view.unmount()
  }
})

test('a late confirmation cannot clear another workspace draft or lock its switch', async () => {
  let workspaceId = 'w1'
  const pending = pendingReply()
  const view = await mount(panel, { host: hostWith({
    focusedId: () => workspaceId, snapshot: () => ({ ...FIRST_STEP, workspaceId }),
    context: () => chats(workspaceId === 'w1' ? FIRST_CHAT : SECOND_CHAT), onSend: () => pending.reply
  }) })
  await view.press({ text: 'Draft full plan' })
  const sending = view.press({ text: 'Send to chat' })
  await new Promise(resolve => setImmediate(resolve))
  workspaceId = 'w2'
  const switching = view.emit('workspace.changed', {
    context: { workspaceId, displayName: 'Another workspace', branch: 'feat/theme', terminals: [] }
  })
  await new Promise(resolve => setImmediate(resolve))
  const preparing = view.press({ text: 'Draft full plan' })
  await new Promise(resolve => setImmediate(resolve))
  const field = { label: 'Additional instructions' }
  const typing = view.type(field, 'New workspace note')
  pending.resolve({ kind: 'confirmed', target: FIRST_CHAT, delivery: 'accepted', lock: 'saved' })
  await Promise.all([sending, switching, preparing, typing])
  assert.ok(view.find({ type: 'Switch', label: 'OpenSpec' }))
  assert.equal(view.find({ text: 'Sent to chat.' }), null)
  assert.equal(view.valueOf(field), 'New workspace note')
  assert.equal(view.persisted.workspace.destination, 'chat:chat-second')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Free chat sends plain text and switching on OpenSpec later keeps the same chat', async () => {
  const dispatched: unknown[] = []
  let state: AgentState = 'done'
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: { ...FIRST_STEP, openspecByDefault: false },
    context: () => ({ kind: 'current', sessions: [{ target: FIRST_CHAT, state, title: 'Theme' }] })
  }) })
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  assert.equal(view.find({ text: /will queue/ }), null)
  await view.type({ label: 'Message' }, 'What can we do here?')
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, false)
  state = 'working'
  await view.press({ text: 'Send to chat' })
  assert.deepEqual(dispatched, [{
    kind: 'free', input: {
      workspaceId: 'w1', target: FIRST_CHAT, intent: { kind: 'free' }, planRevision: null, command: '', note: 'What can we do here?', locale: 'en'
    }
  }])
  assert.equal(view.valueOf({ label: 'Message' }), '')
  assert.ok(view.find({ text: 'Sent to chat.' }))
  await view.type({ label: 'Message' }, 'A second draft')
  assert.equal(view.find({ text: 'Sent to chat.' }), null)
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, true)
  await view.submit({ label: 'Message' })
  assert.equal(dispatched.length, 1)
  state = 'done'
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state, receivedAt: 2 })
  assert.equal(view.find({ text: 'Send to chat' })?.disabled, false)
  await view.toggle({ label: 'OpenSpec' })
  await view.press({ text: 'Draft full plan' })
  assert.equal(view.valueOf({ label: 'Additional instructions' }), '')
  assert.ok(view.find({ text: 'Send to chat' }))
  assert.equal(view.persisted.workspace.destination, 'chat:chat-first')
  await view.unmount()
})

test('the static chat title follows renames without changing the session or offering a toggle', async () => {
  let title = '💬 ' + 'A long title from the open tab '.repeat(5).trim()
  const view = await mount(panel, { host: hostWith({
    snapshot: FIRST_STEP,
    context: () => ({ kind: 'current', sessions: [{ target: FIRST_CHAT, title, state: 'waiting' }] })
  }) })
  assert.equal(view.find({ type: 'Text', text: title })?.props.truncate, true)
  assert.equal(view.find({ type: 'Text', text: '●' })?.props.tone, 'success')
  assert.equal(view.find({ type: 'ListItem', text: title }), null)
  assert.equal(view.find({ type: 'Button', text: title }), null)
  title = 'Updated tab name'
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ type: 'Text', text: title })?.props.truncate, true)
  title = ''
  await view.press({ label: 'Refresh' })
  assert.equal(view.find({ type: 'Text', text: 'Updated tab name' }), null)
  assert.equal(view.find({ text: 'Untitled chat' }), null)
  assert.equal(view.persisted.workspace.destination, 'chat:chat-first')
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('Russian locale localizes stages, tooltips, hybrid tokens, agent time, Superpowers banner, and keeps prompts/pointers English', async () => {
  const dispatched: unknown[] = []
  const seenLocales: (string | undefined)[] = []
  const ruTask = makeTask({
    time: { spentMs: 24 * MINUTE, remainingTasks: 1, estimate: { ms: 50 * MINUTE, lowMs: 35 * MINUTE, highMs: 55 * MINUTE } },
    procedures: [
      {
        id: 'apply',
        label: 'Начать реализацию',
        tooltip: 'Начать пошаговую реализацию задач из tasks.md по утверждённому плану',
        primary: true,
        disabledReason: null,
        previewCommand: '/openspec-apply-change proj-7-dark-mode'
      },
      {
        id: 'update',
        label: 'Проверить план',
        primary: false,
        disabledReason: null,
        previewCommand: '/openspec-update-change proj-7-dark-mode'
      }
    ]
  })
  const ruSnap = makeSnapshot({ task: ruTask })
  const view = await mount(panel, {
    locale: 'ru-RU',
    host: hostWith({
      dispatched,
      terminalId: null,
      agentKind: 'antigravity',
      agentState: 'waiting',
      onSend: ({ target }) => {
        assert.equal(target.kind, 'chat')
        return { kind: 'confirmed', target, delivery: 'queued', lock: 'saved' }
      },
      snapshot: (input) => {
        seenLocales.push(input?.locale)
        return ruSnap
      }
    })
  })

  assert.equal(seenLocales[0], 'ru')
  assert.equal(stageBars(view).length, 1)
  assert.ok(view.find({ text: 'Постановка ✓' }))
  assert.ok(view.find({ text: 'План ✓' }))
  assert.ok(view.find({ text: 'Ревью плана' }))
  assert.ok(view.find({ text: 'Код' }))
  assert.ok(view.find({ text: 'Приёмка' }))
  assert.ok(view.find({ text: 'Действия: ревью плана' }))
  assert.ok(view.find({ text: 'Antigravity · ждёт вас' }))

  // Documents get Russian names and say which file they open; OpenSpec tokens stay as written
  assert.equal(view.find({ type: 'Badge', text: /proposal|specs/ }), null)
  assert.equal(view.find({ type: 'IconButton', label: 'Описание' })?.props.tooltip, 'Описание — открыть proposal.md')
  assert.equal(
    view.find({ type: 'IconButton', label: 'Требования' })?.props.tooltip,
    'Требования — открыть specs/dark-theme/spec.md'
  )
  assert.ok(view.find({ type: 'IconButton', label: 'Решения' }))
  assert.ok(view.find({ type: 'IconButton', label: 'Задачи' }))
  assert.deepEqual(view.findAll({ type: 'Tab' }).map(tab => tab.label), ['Спеки', 'Задачи', 'PR (1)', 'Замечания (2)'])
  // The verdict, the counters and the sections speak Russian; delta names stay as OpenSpec writes them
  assert.ok(view.find({ text: 'требует внимания' }))
  assert.ok(view.find({ type: 'Badge', text: 'Вопросы 1' }))
  assert.equal(view.find({ text: 'Смотреть' })?.props.tooltip, 'Показать все замечания по плану')
  for (const label of ['требования', '1 сценарий · 1 решение']) {
    assert.ok(view.find({ type: 'Text', text: label }), label)
  }
  assert.ok(view.find({ type: 'Collapsible', label: 'dark-theme' }))
  assert.ok(view.find({ type: 'Collapsible', label: 'Решения' }))
  assert.equal(view.find({ label: /^Подробности|в чате$/ }), null)

  // Explanatory Russian tooltips (never raw Preview command)
  const applyBtn = view.find({ text: 'Начать реализацию' })
  assert.equal(applyBtn?.props.tooltip, 'Начать пошаговую реализацию задач из tasks.md по утверждённому плану')
  const checkBtn = view.find({ text: 'Проверить план' })
  assert.match(String(checkBtn?.props.tooltip ?? ''), /выровнять proposal|артефакты OpenSpec/)
  assert.equal(String(checkBtn?.props.tooltip ?? '').startsWith('Preview '), false)

  // Composer combines English command with Russian note verbatim
  await view.press({ text: 'Начать реализацию' })
  assert.ok(view.find({ text: 'Выбрано · Начать реализацию' }))
  await view.type({ label: 'Дополнительные указания' }, 'Начни с тестов')
  await view.toggle({ label: 'Что получит агент' })
  assert.equal(view.find({ type: 'CodeView' })?.props.code, '/openspec-apply-change proj-7-dark-mode\n\nНачни с тестов')
  await view.press({ text: 'Отправить в чат' })
  assert.ok(view.find({ text: 'Сообщение поставлено в очередь чата.' }))
  assert.equal(view.find({ text: /Выбрано ·/ }), null)
  assert.deepEqual(dispatched[0], {
    kind: 'procedure',
    input: {
      workspaceId: 'w1',
      target: { kind: 'chat', agent: 'antigravity', sessionId: 'sess-42' },
      intent: { kind: 'procedure', procedure: 'apply', change: 'proj-7-dark-mode' },
      planRevision: 'version-1', command: '/openspec-apply-change proj-7-dark-mode',
      note: 'Начни с тестов',
      locale: 'ru'
    }
  })

  // "В чат ↗" keeps English pointer and shows Russian snippet chrome
  await view.select({ type: 'Tabs', label: 'Инспектор' }, 'review')
  assert.match(String(view.find({ type: 'IconButton', label: 'В чат ↗' })?.props.tooltip), /замечание/)
  await view.press(view.findAll({ type: 'IconButton', label: 'В чат ↗' })[0])
  assert.ok(view.find({ text: /Готово для вставки в чат Orca/ }))
  assert.equal(view.find({ type: 'CodeView' })?.props.code, 'Regarding design.md: ')
  await view.press({ text: 'Скрыть' })

  // Tasks tab names its sections as the file does
  await view.select({ type: 'Tabs', label: 'Инспектор' }, 'tasks')
  assert.ok(view.find({ type: 'Collapsible', label: '1. Theme State & Toggle' }))
  assert.ok(view.find({ type: 'Text', text: '1 из 2' }))
  assert.ok(view.find({ type: 'Heading', text: /^(Сейчас|Сначала)$/ }))
  assert.equal(view.find({ label: /задачу/ }), null)

  // Agent time speaks Russian on the Tasks tab, and nothing is left of spend
  assert.ok(view.find({ type: 'Heading', text: '~50 мин' }))
  assert.ok(view.find({ text: '35–55 мин' }))
  assert.ok(view.find({ text: 'осталось агенту' }))
  assert.ok(view.find({ type: 'Heading', text: '24 мин' }))
  assert.ok(view.find({ text: 'уже ушло' }))
  assert.equal(view.find({ text: 'Расходы' }), null)

  await view.unmount()

  // Superpowers conflict in Russian suppresses duplicate disabledReason beneath buttons
  const ruConflict = makeSnapshot({
    sessionLocked: false,
    preflight: {
      ...CLEAN_PREFLIGHT,
      superpowers: { source: '~/.claude/settings.json', remediation: 'claude plugin disable superpowers' }
    },
    task: null,
    emptyStart: {
      suggestedSlug: 'proj-7-dark-mode',
      ticket: null,
      hasOpenspecRoot: true,
      procedures: [
        {
          id: 'explore',
          label: 'Обсудить задачу',
          primary: true,
          disabledReason: 'Отключите Superpowers перед запуском команд OpenSpec Pilot',
          previewCommand: '/openspec-explore proj-7-dark-mode'
        }
      ]
    }
  })
  const conflictView = await mount(panel, { locale: 'ru-RU', host: hostWith({ snapshot: ruConflict }) })
  assert.ok(conflictView.find({ text: /Для этого агента включён Superpowers/ }))
  assert.equal(conflictView.findAll({ text: 'Отключите Superpowers перед запуском команд OpenSpec Pilot' }).length, 0)
  await conflictView.unmount()
})

test('unsupported Orca locale falls back cleanly to English with explanatory tooltips', async () => {
  const seenLocales: (string | undefined)[] = []
  const view = await mount(panel, {
    locale: 'de-DE',
    host: hostWith({
      snapshot: (input) => {
        seenLocales.push(input?.locale)
        return makeSnapshot()
      }
    })
  })
  assert.equal(seenLocales[0], 'en')
  assert.ok(view.find({ text: 'Scope ✓' }))
  assert.ok(view.find({ text: 'Verify & MR' }))
  const applyBtn = view.find({ text: 'Start implementation' })
  assert.ok(applyBtn)
  assert.equal(String(applyBtn.props.tooltip ?? '').startsWith('Preview '), false)
  assert.match(String(applyBtn.props.tooltip ?? ''), /implementing/i)
  await view.unmount()
})

test('a newer Git version shows in the header and the card updates through Orca', async () => {
  const dispatched: unknown[] = []
  let current = versionView()
  const view = await mount(panel, { host: hostWith({
    dispatched,
    version: () => current,
    update: () => {
      current = versionView({ updating: true, canUpdate: false })
      return { started: true, message: 'Updating to v1.4.0. Orca reloads the panel when the update finishes.' }
    }
  }) })
  const button = view.find({ type: 'Button', text: 'v1.3.3 → v1.4.0' })
  assert.ok(button)
  assert.equal(button.props.tone, 'accent')
  assert.equal(view.find({ type: 'Card', label: 'OpenSpec Pilot version' }), null)
  await view.press(button)
  const card = view.find({ type: 'Card', label: 'OpenSpec Pilot version' })
  assert.ok(card)
  assert.match(card.text, /Installed\s*1\.3\.3/)
  assert.match(card.text, /On Git\s*v1\.4\.0/)
  assert.match(card.text, /A newer version is available\./)
  assert.match(card.text, /Checked /)
  assert.equal(view.find({ type: 'Link', text: 'Open v1.4.0 on GitHub' })?.props.href,
    'https://github.com/example-org/orca-plugin-openspec-pilot/releases/tag/v1.4.0')
  const update = view.find({ type: 'Button', text: 'Update to v1.4.0' })
  assert.equal(update?.disabled, false)
  assert.equal(view.find({ text: 'Start implementation' })?.disabled, false)
  await view.press({ type: 'Button', text: 'Update to v1.4.0' })
  assert.deepEqual(dispatched.filter((entry) => (entry as { kind: string }).kind === 'update'), [{ kind: 'update' }])
  assert.ok(view.find({ text: 'Updating to v1.4.0. Orca reloads the panel when the update finishes.' }))
  assert.ok(view.find({ type: 'Spinner' }))
  assert.equal(view.find({ type: 'Button', text: 'Update to v1.4.0' }), null)
  assert.equal(view.find({ type: 'Button', text: 'Check now' })?.disabled, true)
  const held = view.find({ text: 'Start implementation' })
  assert.equal(held?.disabled, true)
  assert.equal(held?.props.tooltip, 'OpenSpec Pilot is updating. Wait until the update finishes.')
  await view.unmount()
})

test('up to date, Git behind, no tags and a failed check never offer an update', async () => {
  const cases: [Partial<PluginVersionView>, string, RegExp][] = [
    [{ installed: '1.4.0', comparison: 'same', releaseUrl: null, canUpdate: false }, 'v1.4.0', /Up to date\./],
    [{ latest: 'v1.1.0', comparison: 'behind', releaseUrl: null, canUpdate: false }, 'v1.3.3', /newer than the newest tag on Git/],
    [{ latest: null, comparison: 'unknown', releaseUrl: null, canUpdate: false }, 'v1.3.3', /On Git\s*no version tags/],
    [{ latest: null, comparison: 'unknown', check: 'failed', releaseUrl: null, canUpdate: false,
      checkProblem: 'Could not read the version tags from github.com.' }, 'v1.3.3', /On Git\s*unavailable.*Could not read the version tags from github\.com\./s]
  ]
  for (const [overrides, label, expected] of cases) {
    const view = await mount(panel, { host: hostWith({ version: () => versionView(overrides) }) })
    const button = view.find({ type: 'Button', text: label })
    assert.ok(button, label)
    assert.equal(button.props.tone, 'neutral')
    await view.press(button)
    assert.match(view.find({ type: 'Card', label: 'OpenSpec Pilot version' })?.text ?? '', expected)
    assert.equal(view.find({ type: 'Button', text: /^Update to / }), null)
    assert.equal(view.find({ type: 'Link', text: /on GitHub$/ }), null)
    await view.unmount()
  }
})

test('with the automatic check off the card says so and Check now asks for a fresh check', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({
    dispatched,
    version: (input) => input?.fresh
      ? versionView({ autoCheck: false })
      : versionView({ autoCheck: false, check: 'never', latest: null, comparison: 'unknown', checkedAt: null, releaseUrl: null, canUpdate: false })
  }) })
  await view.press({ type: 'Button', text: 'v1.3.3' })
  const card = () => view.find({ type: 'Card', label: 'OpenSpec Pilot version' })?.text ?? ''
  assert.match(card(), /On Git\s*not checked yet/)
  assert.match(card(), /The automatic check is off/)
  await view.press({ type: 'Button', text: 'Check now' })
  const requests = dispatched.filter((entry) => (entry as { kind: string }).kind === 'version') as { input?: PluginVersionInput }[]
  assert.deepEqual(requests.map((entry) => entry.input?.fresh), [false, true])
  assert.match(card(), /On Git\s*v1\.4\.0/)
  assert.ok(view.find({ type: 'Button', text: 'Update to v1.4.0' }))
  await view.unmount()
})

test('a development folder explains why there is no update button', async () => {
  const blocker = 'OpenSpec Pilot is loaded from a development folder. Update the folder with Git and reload it in Orca.'
  const view = await mount(panel, { host: hostWith({ version: () => versionView({ canUpdate: false, updateBlocker: blocker }) }) })
  await view.press({ type: 'Button', text: 'v1.3.3 → v1.4.0' })
  assert.ok(view.find({ type: 'Callout', text: blocker }))
  assert.equal(view.find({ type: 'Button', text: /^Update to / }), null)
  await view.unmount()
})

test('an outcome opens the card once: an update after reload and an approval with its command', async () => {
  let outcome: PluginVersionView['outcome'] = { tone: 'success', message: 'Updated from 1.3.3 to 1.4.0.', detail: null, command: null }
  const reloaded = await mount(panel, { host: hostWith({
    version: () => {
      const answer = versionView({ installed: '1.4.0', comparison: 'same', canUpdate: false, releaseUrl: null, outcome })
      outcome = null
      return answer
    }
  }) })
  const card = reloaded.find({ type: 'Card', label: 'OpenSpec Pilot version' })
  assert.ok(card)
  assert.equal(reloaded.find({ type: 'Callout', label: 'Last update' })?.props.tone, 'success')
  assert.match(card.text, /Updated from 1\.3\.3 to 1\.4\.0\./)
  assert.ok(reloaded.find({ type: 'Button', text: 'v1.4.0' }))
  await reloaded.unmount()

  const approval = await mount(panel, { host: hostWith({
    version: () => versionView({
      outcome: {
        tone: 'warning',
        message: 'Version v1.4.0 asks for more access and needs your approval.',
        detail: 'OpenSpec Pilot 1.4.0 asks for new access',
        command: 'orca plugin update example-org.openspec-pilot'
      }
    })
  }) })
  assert.equal(approval.find({ type: 'Callout', label: 'Last update' })?.props.tone, 'warning')
  assert.equal(approval.find({ type: 'CodeView' })?.props.code, 'orca plugin update example-org.openspec-pilot')
  assert.ok(approval.find({ text: 'OpenSpec Pilot 1.4.0 asks for new access' }))
  await approval.unmount()
})

test('the version button stays without a focused workspace and before the worker answers', async () => {
  const view = await mount(panel, { host: hostWith({
    snapshot: makeSnapshot({ workspaceId: null, workspaceName: null, branch: null, task: null, sessionLocked: false }),
    version: () => versionView()
  }) })
  assert.ok(view.find({ type: 'Button', text: 'v1.3.3 → v1.4.0' }))
  await view.unmount()

  const silent = await mount(panel, { host: hostWith() })
  assert.ok(silent.find({ type: 'Button', text: /^v\d+\.\d+\.\d+$/ }))
  await silent.press({ type: 'Button', text: /^v\d+\.\d+\.\d+$/ })
  assert.match(silent.find({ type: 'Card', label: 'OpenSpec Pilot version' })?.text ?? '', /On Git\s*unknown/)
  await silent.unmount()
})

test('a workspace that is not on this computer gets a quiet placeholder, not a warning', async () => {
  const away = { workspaceId: null, workspaceName: null, branch: null, task: null, sessionLocked: false }
  const remote = await mount(panel, {
    locale: 'ru-RU',
    host: hostWith({ snapshot: makeSnapshot({ ...away, workspaceMissing: 'notLocal' }) })
  })
  const placeholder = remote.find({ type: 'EmptyState' })
  assert.equal(placeholder?.props.icon, 'cloud')
  assert.equal(placeholder?.props.title, 'Воркспейс не найден')
  // Two lines: Orca draws `description` as one paragraph, so both sentences are separate Text rows.
  assert.equal(placeholder?.props.description, undefined)
  assert.deepEqual(remote.findAll({ type: 'Text' }).map((line) => line.text).slice(-2), [
    'OpenSpec Pilot читает только локальные воркспейсы.',
    'Выберите воркспейс на этом компьютере.'
  ])
  assert.equal(remote.find({ type: 'Callout' }), null)
  await remote.unmount()

  const unfocused = await mount(panel, { host: hostWith({ snapshot: makeSnapshot({ ...away, workspaceMissing: 'unfocused' }) }) })
  assert.equal(unfocused.find({ type: 'EmptyState' })?.props.title, 'No workspace focused')
  assert.equal(unfocused.find({ type: 'Callout' }), null)
  await unfocused.unmount()

  const truncated = await mount(panel, { host: hostWith({
    snapshot: makeSnapshot({ ...away, problems: ['Orca did not list the focused workspace'] })
  }) })
  assert.equal(truncated.find({ type: 'EmptyState' }), null)
  assert.equal(truncated.find({ type: 'Callout' })?.props.tone, 'warning')
  await truncated.unmount()
})

test('the version card speaks Russian', async () => {
  const view = await mount(panel, {
    locale: 'ru-RU',
    host: hostWith({ version: () => versionView({ updateBlocker: null }) })
  })
  await view.press({ type: 'Button', text: 'v1.3.3 → v1.4.0' })
  const card = view.find({ type: 'Card', label: 'Версия OpenSpec Pilot' })
  assert.ok(card)
  assert.match(card.text, /Установлена\s*1\.3\.3/)
  assert.match(card.text, /На Git\s*v1\.4\.0/)
  assert.match(card.text, /Доступна новая версия\./)
  assert.ok(view.find({ type: 'Button', text: 'Обновить до v1.4.0' }))
  assert.ok(view.find({ type: 'Button', text: 'Проверить' }))
  assert.ok(view.find({ type: 'Link', text: 'Открыть v1.4.0 на GitHub' }))
  await view.unmount()
})

const IMPLEMENT_PROCEDURES: ActiveTaskView['procedures'] = [
  { id: 'apply', label: 'Continue implementation', primary: true, disabledReason: null,
    previewCommand: '/openspec-apply-change proj-7-dark-mode' },
  { id: 'parallel', label: 'Dispatch parallel workers', primary: false, disabledReason: null,
    previewCommand: 'Dispatch the independent packages of proj-7-dark-mode' },
  { id: 'update', label: 'Reconcile plan', primary: false, disabledReason: null,
    previewCommand: '/openspec-update-change proj-7-dark-mode' }
]

const implementing = (confirmBeforeSend: WorkspaceSnapshot['confirmBeforeSend'] = 'irreversible') =>
  makeSnapshot({ confirmBeforeSend, task: makeTask({ step: 'apply', procedures: IMPLEMENT_PROCEDURES }) })

const CHAT = { kind: 'chat', agent: 'claude', sessionId: 'sess-42' } as const

test('a submitted terminal action stays highlighted through a question until done', async () => {
  const target = { kind: 'terminal', terminalId: 't1', agent: 'claude' } as const
  const dispatched: unknown[] = []
  let state: AgentState = 'done'
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: implementing(),
    context: () => ({ kind: 'current', sessions: [{ target, title: 'app', state }] }),
    onSend: () => {
      state = 'waiting'
      return { kind: 'confirmed', target, delivery: 'terminal', lock: 'saved' }
    }
  }) })
  try {
    const sent = { text: 'Reconcile plan' }
    await view.press(sent)
    assert.equal(view.find(sent)?.disabled, true)
    assert.equal(view.find(sent)?.props.tone, 'accent')
    state = 'done'
    await view.press({ label: 'Refresh' })
    assert.equal(view.find(sent)?.disabled, false)
    assert.equal(view.find(sent)?.props.tone, 'neutral')
    assert.equal(dispatched.length, 1)
  } finally {
    await view.unmount()
  }
})

test('only the submitted action stays highlighted from delivery through the busy turn', async () => {
  const dispatched: unknown[] = []
  let release!: (context: ChatContext) => void
  const listing = new Promise<ChatContext>(resolve => { release = resolve })
  let context: ChatContext | Promise<ChatContext> = readyChats(CHAT)
  let active: ChatFocus = CHAT
  const view = await mount(panel, { host: hostWith({
    dispatched, snapshot: { ...implementing(), pilotTarget: CHAT }, tab: () => active, context: () => context,
    onSend: () => {
      context = listing
      return { kind: 'confirmed', target: CHAT, delivery: 'accepted', lock: 'saved' }
    }
  }) })
  const primary = { text: 'Continue implementation' }
  const sent = { text: 'Reconcile plan' }
  const extra = { text: 'Add instructions…' }
  const checkLocked = () => {
    for (const button of [sent, primary, extra]) {
      assert.equal(view.find(button)?.disabled, true)
    }
    assert.equal(view.find(sent)?.props.tone, 'accent')
    assert.equal(view.find(primary)?.props.tone, 'neutral')
  }
  const send = view.press(sent)
  await new Promise(resolve => setImmediate(resolve))
  checkLocked()
  const working: ChatContext = { kind: 'current', sessions: [
    { target: CHAT, state: 'working', title: 'Theme' },
    { target: SECOND_CHAT, state: 'waiting', title: 'Notes' }
  ] }
  release(working)
  await send
  checkLocked()
  assert.equal(view.find({ label: 'Workspace chat' }), null)
  active = SECOND_CHAT
  await view.press({ label: 'Refresh' })
  assert.ok(view.find({ text: 'Switch to the Claude chat' }))
  assert.equal(view.find(primary), null)
  assert.equal(view.find(sent), null)
  active = CHAT
  await view.press({ label: 'Refresh' })
  checkLocked()
  context = readyChats(CHAT)
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state: 'waiting', receivedAt: 1 })
  assert.equal(view.find(primary)?.props.tone, 'accent')
  assert.equal(view.find(sent)?.props.tone, 'neutral')
  assert.equal(view.find(sent)?.disabled, false)
  assert.equal(view.find(extra)?.disabled, false)
  context = working
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state: 'working', receivedAt: 2 })
  assert.equal(view.find(sent)?.props.tone, 'neutral')
  assert.equal(view.find(sent)?.disabled, true)
  assert.equal(dispatched.length, 1)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a stage action goes to the open chat on the first press and names what was sent', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({ dispatched, terminalId: null, snapshot: implementing() }) })
  assertZeroTextInputsAndNoFilesTab(view)

  await view.press({ text: 'Continue implementation' })
  assert.deepEqual(dispatched, [{
    kind: 'procedure', input: {
      workspaceId: 'w1', target: CHAT, intent: { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'apply' },
      planRevision: 'version-1', command: '/openspec-apply-change proj-7-dark-mode', note: '', locale: 'en'
    }
  }])
  assert.equal(view.find({ text: 'Continue implementation · Sent to chat.' })?.props.tone, 'success')
  assert.equal(view.find({ text: /^Selected action/ }), null)
  assertZeroTextInputsAndNoFilesTab(view)

  assert.equal(view.find({ label: /^Run task/ }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('irreversible actions still open the composer, and Add instructions opens it for any other', async () => {
  const dispatched: unknown[] = []
  const view = await mount(panel, { host: hostWith({ dispatched, terminalId: null, snapshot: implementing() }) })
  const field = { label: 'Additional instructions' }

  await view.press({ text: 'Dispatch parallel workers' })
  assert.ok(view.find({ text: 'Selected action · Dispatch parallel workers' }))
  assert.ok(view.find(field))
  assert.deepEqual(dispatched, [])
  // An open draft takes the next action instead of sending it.
  assert.equal(view.find({ text: 'Add instructions…' }), null)
  await view.press({ text: 'Reconcile plan' })
  assert.ok(view.find({ text: 'Selected action · Reconcile plan' }))
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Cancel action' })

  await view.press({ text: 'Add instructions…' })
  assert.ok(view.find({ text: 'Selected action · Continue implementation' }))
  await view.type(field, 'Keep the tests')
  await view.press({ text: 'Send to chat' })
  assert.equal(dispatched.length, 1)
  assert.deepEqual((dispatched[0] as { input: SendMessage }).input.note, 'Keep the tests')
  assert.equal(view.find(field), null)
  assert.ok(view.find({ type: 'Text', text: 'Sent to chat.' }))
  assert.ok(view.find({ text: 'Add instructions…' }))
  await view.unmount()

  // Review plan: starting implementation is reviewed.
  const review = await mount(panel, { host: hostWith({
    dispatched, terminalId: null, snapshot: makeSnapshot({ confirmBeforeSend: 'irreversible' })
  }) })
  await review.press({ text: 'Start implementation' })
  assert.ok(review.find({ text: 'Selected action · Start implementation' }))
  await review.press({ text: 'Cancel action' })
  assert.equal(dispatched.length, 1)
  await review.select({ label: 'Inspector' }, 'review')
  await review.press({ text: 'Reconcile' })
  assert.equal(dispatched.length, 2)
  assert.deepEqual((dispatched[1] as { input: SendMessage }).input.intent,
    { kind: 'procedure', change: 'proj-7-dark-mode', procedure: 'update' })
  assert.ok(review.find({ type: 'Card', text: /Reconcile · Sent to chat\./ }))
  assert.equal(review.findAll({ type: 'Text', text: 'Sent to chat.' }).length, 1)
  assert.deepEqual(review.errors, [])
  await review.unmount()
})

test('a matched change is reviewed before its first action binds it, and sends on the first press once bound', async () => {
  const dispatched: unknown[] = []
  let bound = false
  const task = makeTask({ step: 'apply', procedures: IMPLEMENT_PROCEDURES })
  const view = await mount(panel, { host: hostWith({
    dispatched,
    terminalId: null,
    snapshot: () => makeSnapshot({
      confirmBeforeSend: 'irreversible', task, ...(bound ? {} : { sessionLocked: false, matchedBy: 'name' as const })
    }),
    onBind: (change) => {
      bound = true
      return { bound: true, message: `Bound to ${change}.` }
    }
  }) })
  assert.ok(view.find({ type: 'Callout', text: /Not bound yet: proj-7-dark-mode/ }))
  // Nothing would go out on the first press, so there is nothing to add instructions to.
  assert.equal(view.find({ text: 'Add instructions…' }), null)

  await view.press({ text: 'Continue implementation' })
  assert.ok(view.find({ text: 'Selected action · Continue implementation' }))
  assert.ok(view.find({ text: 'After sending, Pilot in this workspace will only be available to the selected agent.' }))
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Cancel action' })

  await view.press({ type: 'Button', text: 'Bind' })
  assert.equal(view.find({ text: /Not bound yet/ }), null)
  await view.press({ text: 'Continue implementation' })
  assert.equal(dispatched.length, 2)
  assert.equal((dispatched[1] as { kind: string }).kind, 'procedure')
  assert.ok(view.find({ text: 'Continue implementation · Sent to chat.' }))
  assert.equal(view.find({ label: 'Additional instructions' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('the review setting sends everything at once or nothing without review', async () => {
  const dispatched: unknown[] = []
  let locked = false
  const start = () => ({ ...FIRST_STEP, confirmBeforeSend: 'never' as const, sessionLocked: locked })
  const first = await mount(panel, { host: hostWith({
    dispatched, snapshot: start, onSend: ({ target }) => {
      locked = true
      return target.kind === 'terminal'
        ? { kind: 'confirmed', target, delivery: 'terminal', lock: 'saved' } : { kind: 'uncertain' }
    }
  }) })
  assert.ok(first.find({ type: 'Switch', label: 'OpenSpec' }))
  await first.press({ text: 'Draft full plan' })
  assert.equal(dispatched.length, 1)
  assert.ok(first.find({ text: 'Draft full plan · Sent to terminal.' }))
  assert.equal(first.find({ type: 'Switch', label: 'OpenSpec' }), null)
  await first.unmount()

  const finishing = await mount(panel, { host: hostWith({
    dispatched, snapshot: makeSnapshot({ confirmBeforeSend: 'never', task: verificationTask() })
  }) })
  await finishing.press({ text: 'Finish & archive' })
  assert.equal(dispatched.length, 2)
  assert.equal(finishing.find({ label: 'Additional instructions' }), null)
  await finishing.unmount()

  const reviewed = await mount(panel, { host: hostWith({ dispatched, snapshot: implementing('always') }) })
  assert.equal(reviewed.find({ text: 'Add instructions…' }), null)
  await reviewed.press({ text: 'Reconcile plan' })
  assert.ok(reviewed.find({ label: 'Additional instructions' }))
  assert.equal(dispatched.length, 2)
  await reviewed.unmount()
})

test('a first-press send that fails says so beside the actions and leaves them ready', async () => {
  for (const failure of ['refusal', 'timeout'] as const) {
    const dispatched: unknown[] = []
    let fail = true
    const view = await mount(panel, { host: hostWith({
      dispatched, terminalId: null, snapshot: implementing(),
      onSend: ({ target }) => {
        if (!fail && target.kind === 'chat') return { kind: 'confirmed', target, delivery: 'queued', lock: 'saved' }
        if (failure === 'timeout') throw new Error('timeout')
        return { kind: 'refused', reason: 'The chat changed. Review the destination.' }
      }
    }) })
    await view.press({ text: 'Reconcile plan' })
    const expected = failure === 'refusal' ? 'Reconcile plan · The chat changed. Review the destination.'
      : 'Reconcile plan · Delivery was not confirmed. Check the chat before sending again.'
    assert.equal(view.find({ text: expected })?.props.tone, 'warning')
    assert.equal(view.find({ label: 'Additional instructions' }), null)
    assert.equal(view.find({ text: 'Reconcile plan' })?.disabled, false)
    fail = false
    await view.press({ text: 'Reconcile plan' })
    assert.equal(dispatched.length, 2)
    assert.ok(view.find({ text: 'Reconcile plan · Message queued in chat.' }))
    assert.deepEqual(view.errors, [])
    await view.unmount()
  }
})

test('a busy terminal and a missing destination never receive a first-press send', async () => {
  const dispatched: unknown[] = []
  const busy = await mount(panel, { host: hostWith({ dispatched, agentState: 'working', snapshot: implementing() }) })
  assert.equal(busy.find({ text: 'Continue implementation' })?.disabled, true)
  assert.equal(busy.find({ text: 'Add instructions…' })?.disabled, true)
  await busy.unmount()

  // Two chats and no choice yet: the action opens the composer, which asks for a destination.
  const undecided = await mount(panel, { host: hostWith({
    dispatched, snapshot: implementing(), context: () => chats(FIRST_CHAT, SECOND_CHAT)
  }) })
  await undecided.press({ text: 'Continue implementation' })
  assert.ok(undecided.find({ text: 'Selected action · Continue implementation' }))
  assert.equal(undecided.find({ text: 'Send to chat' })?.disabled, true)
  assert.deepEqual(dispatched, [])
  await undecided.unmount()
})

const CODEX_MODELS: AgentModel[] = [
  { id: 'gpt-fast', label: 'GPT Fast', preferred: true, efforts: [] },
  { id: 'gpt-deep', label: 'GPT Deep', preferred: false, efforts: [
    { id: 'low', label: 'Low' }, { id: 'high', label: 'High' }
  ] }
]

test('a new chat starts with the chosen model and reasoning effort, and only after an explicit Start', async () => {
  const dispatched: unknown[] = []
  const modelRequests: string[] = []
  const agents = [
    { id: 'claude', name: 'Claude', preferred: false },
    { id: 'codex', name: 'Codex', preferred: true }
  ]
  const view = await mount(panel, {
    persisted: { plugin: { newChatModel: 'retired-model', newChatEffort: 'high' } },
    host: hostWith({
      dispatched,
      modelRequests,
      snapshot: { ...FIRST_STEP, confirmBeforeSend: 'never' },
      context: () => ({ kind: 'start', agents }),
      models: (agent) => agent === 'codex' ? CODEX_MODELS : null,
      onSend: () => ({ kind: 'confirmed', delivery: 'accepted', target: FIRST_CHAT, lock: 'saved' })
    })
  })
  const model = { label: 'Model' }
  const effort = { label: 'Reasoning effort' }
  // A remembered model the provider no longer lists falls back to the agent's default.
  assert.equal(view.valueOf(model), ':default')
  assert.deepEqual(view.find(model)?.props.options, [
    { value: ':default', label: 'Agent default · GPT Fast' },
    { value: 'gpt-fast', label: 'GPT Fast' },
    { value: 'gpt-deep', label: 'GPT Deep' }
  ])
  assert.equal(view.find(effort), null)
  await view.select(model, 'gpt-deep')
  assert.equal(view.valueOf(effort), 'high')
  await view.select(effort, 'low')
  assert.deepEqual(view.persisted.plugin, { newChatModel: 'gpt-deep', newChatEffort: 'low' })

  // Even with review off, a stage action never starts an agent on the first press.
  await view.press({ text: 'Draft full plan' })
  assert.deepEqual(dispatched, [])
  await view.press({ text: 'Start chat with Codex' })
  assert.deepEqual(dispatched[0], {
    kind: 'procedure', input: {
      workspaceId: 'w1', target: { kind: 'new', agent: 'codex', model: 'gpt-deep', effort: 'low' },
      intent: { kind: 'procedure', change: null, procedure: 'propose' },
      planRevision: 'version-1', command: '$openspec-propose add-dark-mode', note: '', locale: 'en'
    }
  })
  // The listing is read once per agent, however often the panel refreshes its destinations.
  await view.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p1', state: 'working', receivedAt: 1 })
  assert.deepEqual(modelRequests, ['codex'])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()

  // An agent without a listing offers no choice and launches with its own default.
  const plain = await mount(panel, { host: hostWith({
    dispatched: [], snapshot: FIRST_STEP, context: () => ({ kind: 'start', agents }),
    models: (agent) => agent === 'codex' ? CODEX_MODELS : null
  }) })
  await plain.select({ label: 'Agent for new chat' }, 'new:claude')
  assert.equal(plain.find(model), null)
  assert.equal(plain.find(effort), null)
  await plain.select({ label: 'Agent for new chat' }, 'new:codex')
  assert.ok(plain.find(model))
  assert.deepEqual(plain.errors, [])
  await plain.unmount()
})

