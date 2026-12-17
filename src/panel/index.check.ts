import { defineCheck } from 'orca/testing'
import { activeTaskProcedures, emptyStartProcedures } from '../openspec/changes'
import { DEFAULT_CONFIG } from '../openspec/config'
import { artifactViews } from '../openspec/cli'
import type {
  ActiveTaskView,
  AgentModel,
  ChatContext,
  ArtifactNode,
  ArtifactView,
  PluginVersionView,
  PreflightReport,
  PullRequest,
  WorkspaceQueryInput,
  WorkspaceSnapshot
} from '../shared/protocol'

const TRACKER = 'https://tracker.example.com/browse/'
const REPO = 'example-org/notes'

const ticket = (key: string) => ({ key, url: `${TRACKER}${key}` })

// Every scenario answers plugin.version itself: otherwise check would run the real
// worker, which reads version tags over the network.
const UP_TO_DATE: PluginVersionView = {
  installed: '1.13.1',
  latest: 'v1.13.1',
  comparison: 'same',
  checkedAt: Date.UTC(2026, 3, 17, 9, 30),
  check: 'ok',
  checkProblem: null,
  autoCheck: true,
  releaseUrl: null,
  canUpdate: false,
  updateBlocker: null,
  updating: false,
  outcome: null
}

const UPDATE_AVAILABLE: PluginVersionView = {
  ...UP_TO_DATE,
  latest: 'v1.14.0',
  comparison: 'newer',
  releaseUrl: 'https://github.com/example-org/orca-plugin-openspec-pilot/releases/tag/v1.14.0',
  canUpdate: true
}

const UPDATE_NEEDS_APPROVAL: PluginVersionView = {
  ...UPDATE_AVAILABLE,
  outcome: {
    tone: 'warning',
    message: 'Version 1.14.0 asks for more access and needs your approval. Run this command in a terminal: Orca lists the new access and how to approve it.',
    detail: 'OpenSpec Pilot 1.14.0 needs your approval before Orca runs it.',
    command: 'orca plugin update example-org.openspec-pilot'
  }
}

const pr = (number: number, state: PullRequest['state'], title: string, draft = false): PullRequest => ({
  repository: REPO,
  number,
  state,
  draft,
  title,
  url: `https://github.com/${REPO}/pull/${number}`
})

// A GitLab merge request of the same repository.
const mr = (number: number, state: PullRequest['state'], title: string, draft = false): PullRequest => ({
  ...pr(number, state, title, draft),
  url: `https://gitlab.example.com/${REPO}/-/merge_requests/${number}`
})

const CLEAN_PREFLIGHT: PreflightReport = {
  superpowers: null,
  openspecCli: true,
  installedSkills: ['explore', 'new', 'continue', 'propose', 'ff', 'update', 'apply', 'verify', 'archive'],
  hasExtendedProfile: true,
  hasOrcaOpenspec: false,
  profileHint: null
}

const SUPERPOWERS_PREFLIGHT: PreflightReport = {
  ...CLEAN_PREFLIGHT,
  superpowers: {
    source: '~/.claude/settings.json',
    remediation: 'claude plugin disable superpowers@anthropic-plugin-directory'
  }
}

const PLAN_FILES = ['proposal.md', 'design.md', 'tasks.md', 'specs/conflict-copy/spec.md', 'specs/offline-queue/spec.md']

const artifactsWith = (statuses: ArtifactNode['status'][], files: string[]): ArtifactView[] =>
  artifactViews([
    { id: 'proposal', status: statuses[0], requires: [] },
    { id: 'specs', status: statuses[1], requires: ['proposal'] },
    { id: 'design', status: statuses[2], requires: ['proposal'] },
    { id: 'tasks', status: statuses[3], requires: ['specs', 'design'] }
  ], files)

const ALL_DONE_ARTIFACTS = artifactsWith(['done', 'done', 'done', 'done'], PLAN_FILES)

const DEMO_TASK: ActiveTaskView = {
  change: 'note-42-offline-sync',
  archived: false,
  directory: 'changes/note-42-offline-sync',
  step: 'review-plan',
  schemaName: 'spec-driven',
  artifacts: ALL_DONE_ARTIFACTS,
  tasks: { done: 0, total: 4 },
  resume: 'build the IndexedDB queue store in src/sync/queue.ts',
  ticket: ticket('NOTE-42'),
  pullRequests: [],
  pullRequestsUnknown: false,
  time: null,
  checkpoints: [
    {
      id: 'open-question-0',
      tone: 'accent',
      kind: 'question',
      title: 'Open question to settle',
      detail: 'Should large image attachments wait on Wi-Fi by default?',
      targetFile: 'design.md',
      targetItem: 'Should large image attachments wait on Wi-Fi by default?',
      fixAction: null
    },
    {
      id: 'uncovered-req-conflict',
      tone: 'warning',
      kind: 'uncovered',
      title: 'Requirement has no linked task yet',
      detail: 'Conflict Copy Preservation is not listed in any task group Covers: line.',
      targetFile: 'specs/conflict-copy/spec.md',
      targetItem: 'Requirement: Conflict Copy Preservation',
      fixAction: 'update'
    }
  ],
  parsed: {
    why: 'Notes written on a train or a plane are lost when the app closes before it reconnects.',
    declaredCapabilities: ['offline-queue', 'conflict-copy'],
    requirements: [
      {
        capability: 'offline-queue',
        file: 'specs/offline-queue/spec.md',
        line: 3,
        name: 'Local Edit Queue',
        delta: 'ADDED',
        summary: 'The client SHALL persist note edits locally while offline and replay them in order upon reconnect.',
        scenarios: [
          {
            name: 'Edit saved offline replays after reconnect',
            steps: ['WHEN the user edits a note without network access', 'THEN the edit is queued locally and sent on reconnect']
          }
        ],
        coveringTasks: ['1.1', '1.2']
      },
      {
        capability: 'conflict-copy',
        file: 'specs/conflict-copy/spec.md',
        line: 3,
        name: 'Conflict Copy Preservation',
        delta: 'MODIFIED',
        summary: 'The sync engine SHALL keep both versions when two devices edit the same note offline.',
        scenarios: [],
        coveringTasks: []
      }
    ],
    decisions: [{ text: 'Use IndexedDB append-only log for queued mutations so edits survive tab reloads.', line: 12 }],
    openQuestions: [{ source: 'design.md', text: 'Should large image attachments wait on Wi-Fi by default?' }],
    packages: [
      {
        index: 1,
        title: '1. Local Queue Store',
        covers: ['offline-queue/Local Edit Queue'],
        files: ['src/sync/queue.ts', 'src/sync/queue.test.ts'],
        dependsOn: [],
        parallel: true,
        tasks: [
          { id: '1.1', text: '1.1 build the IndexedDB queue store in src/sync/queue.ts', line: 3, done: false, hasVerification: false },
          { id: '1.2', text: '1.2 verify offline replay ordering in src/sync/queue.test.ts', line: 4, done: false, hasVerification: true }
        ]
      },
      {
        index: 2,
        title: '2. Editor Sync Status Indicator',
        covers: ['offline-queue/Local Edit Queue'],
        files: ['src/ui/sync-pill.tsx', 'src/ui/sync-pill.test.tsx'],
        dependsOn: ['1'],
        parallel: false,
        tasks: [
          { id: '2.1', text: '2.1 show queued edit count in the toolbar', line: 8, done: false, hasVerification: false },
          { id: '2.2', text: '2.2 add reconnect retry control and verify tests', line: 9, done: false, hasVerification: true }
        ]
      }
    ]
  },
  procedures: [],
  childWorkers: []
}

const CURRENT_CHAT: ChatContext = {
  kind: 'current',
  sessions: [
    { target: { kind: 'chat', agent: 'antigravity', sessionId: 'chat-42' }, title: 'Offline sync and conflict resolution after reconnecting a mobile device', state: 'waiting' }
  ]
}
const NEW_CHAT: ChatContext = {
  kind: 'start',
  agents: [{ id: 'codex', name: 'Codex', preferred: true }, { id: 'claude', name: 'Claude', preferred: false }]
}
const MULTIPLE_CHATS: ChatContext = {
  kind: 'current',
  sessions: [...CURRENT_CHAT.sessions,
    { target: { kind: 'chat', agent: 'claude', sessionId: 'chat-43' }, title: 'Merge conflicts', state: 'working' }]
}

const DEMO_MODELS: AgentModel[] = [
  {
    id: 'codex-default',
    label: 'Codex 5',
    preferred: true,
    efforts: [{ id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }]
  },
  { id: 'codex-fast', label: 'Codex Mini', preferred: false, efforts: [] }
]
const WAITING_TERMINAL: ChatContext = {
  kind: 'current',
  sessions: [{ target: { kind: 'terminal', terminalId: 'term-1', agent: 'claude' }, title: 'Claude terminal', state: 'waiting' }]
}

function scenarioWith(
  snapshot: WorkspaceSnapshot,
  options?: {
    persisted?: { workspace?: Record<string, unknown>; plugin?: Record<string, unknown> }
    chat?: ChatContext
    models?: AgentModel[] | null
    version?: PluginVersionView
  }
) {
  const context = options?.chat ?? (snapshot.emptyStart ? NEW_CHAT : CURRENT_CHAT)
  function load(input?: WorkspaceQueryInput): WorkspaceSnapshot {
    const { branch, preflight, task, emptyStart } = snapshot
    const common = { agent: input?.agent ?? null, config: DEFAULT_CONFIG, branch, preflight, locale: input?.locale }
    if (emptyStart) {
      const procedures = emptyStartProcedures({ ...emptyStart, ...common })
      return { ...snapshot, emptyStart: { ...emptyStart, procedures } }
    }
    if (!task) return snapshot
    const procedures = activeTaskProcedures({
      ...task, ...common,
      status: {
        schemaName: task.schemaName, artifacts: task.artifacts,
        applyRequires: ['tasks'], isPlanningComplete: task.artifacts.every(a => a.status === 'done' || a.status === 'skipped')
      }
    })
    return { ...snapshot, task: { ...task, procedures } }
  }
  return {
    requests: {
      'chat.context': () => ({ workspaceId: snapshot.workspaceId, context }),
      'chat.models': () => ({ models: options?.models ?? null }),
      'workspace.get': load,
      'workspace.pullRequests': load,
      'plugin.version': options?.version ?? UP_TO_DATE
    },
    ...(options?.persisted ? { persisted: options.persisted } : {})
  }
}

const STEP0_SNAPSHOT: WorkspaceSnapshot = {
  workspaceId: 'w-42',
  workspaceMissing: null,
  workspaceName: 'NOTE-42',
  branch: 'feat/note-42-offline-sync',
  openspecByDefault: true,
  confirmBeforeSend: 'irreversible',
  sessionLocked: false,
  lockPending: false,
  matchedBy: null,
  workspaceSealed: false,
  sealedNotice: null,
  preflight: CLEAN_PREFLIGHT,
  availableChanges: ['note-31-shared-folders'],
  emptyStart: {
    suggestedSlug: 'note-42-offline-sync',
    ticket: ticket('NOTE-42'),
    hasOpenspecRoot: true,
    procedures: []
  },
  task: null,
  problems: [],
  pullRequestsPending: false,
  checkedAt: 0
}

const REVIEW_PLAN_SNAPSHOT: WorkspaceSnapshot = {
  workspaceId: 'w-42',
  workspaceMissing: null,
  workspaceName: 'NOTE-42',
  branch: 'feat/note-42-offline-sync',
  openspecByDefault: true,
  confirmBeforeSend: 'irreversible',
  sessionLocked: true,
  lockPending: false,
  matchedBy: null,
  workspaceSealed: false,
  sealedNotice: null,
  preflight: CLEAN_PREFLIGHT,
  availableChanges: ['note-42-offline-sync'],
  emptyStart: null,
  task: DEMO_TASK,
  problems: [],
  pullRequestsPending: false,
  checkedAt: 0
}

const SUPERPOWERS_SNAPSHOT: WorkspaceSnapshot = {
  ...STEP0_SNAPSHOT,
  preflight: SUPERPOWERS_PREFLIGHT
}

const BUILD_PLAN_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  task: {
    ...DEMO_TASK,
    step: 'build-plan',
    tasks: { done: 0, total: 0 },
    resume: null,
    checkpoints: [],
    artifacts: artifactsWith(['done', 'ready', 'ready', 'blocked'], ['proposal.md']),
    parsed: {
      ...DEMO_TASK.parsed, requirements: [], decisions: [], openQuestions: [], packages: []
    }
  }
}

const BOUND_START_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  task: {
    ...DEMO_TASK,
    step: 'start',
    tasks: { done: 0, total: 0 },
    resume: null,
    checkpoints: [],
    artifacts: artifactsWith(['ready', 'blocked', 'blocked', 'blocked'], []),
    parsed: { why: null, declaredCapabilities: [], requirements: [], decisions: [], openQuestions: [], packages: [] }
  }
}

// A plan that adds, changes, removes and renames requirements, split into three sections of work.
const [QUEUE_PACKAGE, STATUS_PACKAGE] = DEMO_TASK.parsed.packages
const [QUEUE_REQUIREMENT, CONFLICT_REQUIREMENT] = DEMO_TASK.parsed.requirements
const THREE_SECTION_TASK: ActiveTaskView = {
  ...DEMO_TASK,
  tasks: { done: 0, total: 8 },
  checkpoints: [],
  parsed: {
    ...DEMO_TASK.parsed,
    declaredCapabilities: ['offline-queue', 'conflict-copy', 'offline-banner'],
    requirements: [
      QUEUE_REQUIREMENT,
      { ...QUEUE_REQUIREMENT, line: 14, name: 'Retry After Reconnect With Exponential Backoff And Jitter', delta: 'MODIFIED', scenarios: QUEUE_REQUIREMENT.scenarios },
      CONFLICT_REQUIREMENT,
      {
        ...CONFLICT_REQUIREMENT, capability: 'offline-banner', file: 'specs/offline-banner/spec.md',
        name: 'Blocking Offline Banner', delta: 'REMOVED'
      },
      {
        ...CONFLICT_REQUIREMENT, capability: 'offline-banner', file: 'specs/offline-banner/spec.md', line: 12,
        name: 'Inline Reconnect Status', delta: 'RENAMED'
      }
    ],
    decisions: [
      ...DEMO_TASK.parsed.decisions,
      { text: 'Replay queued edits in the order they were made.', line: 16 },
      { text: 'Keep both versions of a note edited on two devices.', line: 20 },
      { text: 'Retry with a growing delay, never in a tight loop.', line: 24 }
    ],
    openQuestions: [],
    packages: [
      {
        ...QUEUE_PACKAGE,
        tasks: [
          ...QUEUE_PACKAGE.tasks,
          { id: '1.3', text: '1.3 keep the queue across tab reloads and browser restarts', line: 5, done: false, hasVerification: false }
        ]
      },
      {
        ...STATUS_PACKAGE,
        tasks: [
          ...STATUS_PACKAGE.tasks,
          { id: '2.3', text: '2.3 announce sync state changes to screen readers', line: 10, done: false, hasVerification: false }
        ]
      },
      {
        index: 3,
        title: '3. Checks and docs',
        covers: ['conflict-copy/Conflict Copy Preservation'],
        files: ['README.md'],
        dependsOn: ['1', '2'],
        parallel: false,
        tasks: [
          { id: '3.1', text: '3.1 run types, validate, test and check on the whole change', line: 14, done: false, hasVerification: true },
          { id: '3.2', text: '3.2 describe offline editing in README.md', line: 15, done: false, hasVerification: false }
        ]
      }
    ]
  }
}

// The same plan with the first section finished and one task of the second.
const SECTION_IN_WORK_TASK: ActiveTaskView = {
  ...THREE_SECTION_TASK,
  step: 'apply',
  tasks: { done: 4, total: 8 },
  resume: '2.2 add reconnect retry control and verify tests',
  parsed: {
    ...THREE_SECTION_TASK.parsed,
    packages: THREE_SECTION_TASK.parsed.packages.map((pkg, idx) => ({
      ...pkg,
      tasks: pkg.tasks.map((item, position) => ({ ...item, done: idx === 0 || (idx === 1 && position === 0) }))
    }))
  }
}

const IMPLEMENTING_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  task: {
    ...DEMO_TASK,
    step: 'apply',
    pullRequests: [pr(123, 'open', 'NOTE-42: offline sync', true)],
    tasks: { done: 2, total: 4 },
    resume: '2.1 show queued edit count in the toolbar',
    checkpoints: [],
    parsed: {
      ...DEMO_TASK.parsed,
      openQuestions: [],
      packages: DEMO_TASK.parsed.packages.map((pkg, idx) =>
        idx === 0 ? { ...pkg, tasks: pkg.tasks.map((item) => ({ ...item, done: true })) } : pkg
      )
    },
    childWorkers: [
      { id: 'w-pkg1', name: 'note-42-pkg1', branch: 'feat/note-42-offline-sync-pkg1', state: 'done' },
      { id: 'w-pkg2', name: 'note-42-pkg2', branch: 'feat/note-42-offline-sync-pkg2', state: 'working' }
    ]
  }
}

const COMPLETED_TASKS: ActiveTaskView = {
  ...DEMO_TASK,
  step: 'verify-finish',
  tasks: { done: 4, total: 4 },
  resume: null,
  pullRequests: [pr(123, 'open', 'NOTE-42: offline sync', true)],
  checkpoints: [],
  parsed: {
    ...DEMO_TASK.parsed,
    openQuestions: [],
    packages: DEMO_TASK.parsed.packages.map(pkg => ({
      ...pkg, tasks: pkg.tasks.map(item => ({ ...item, done: true }))
    }))
  }
}

const SEALED_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  workspaceSealed: true,
  task: {
    ...COMPLETED_TASKS,
    archived: true,
    directory: 'changes/archive/2026-04-17-note-42-offline-sync',
    pullRequests: [pr(124, 'open', 'NOTE-42: offline edit queue and conflict copies')]
  }
}

export default defineCheck({
  noFocusedWorkspace: { requests: { 'plugin.version': UP_TO_DATE } },
  workspaceNotLocal: scenarioWith({
    ...STEP0_SNAPSHOT,
    workspaceId: null,
    workspaceMissing: 'notLocal',
    workspaceName: null,
    branch: null,
    preflight: null,
    availableChanges: [],
    emptyStart: null
  }),
  step0FreshWorkspace: scenarioWith(STEP0_SNAPSHOT),
  setupRequired: scenarioWith({
    ...STEP0_SNAPSHOT,
    availableChanges: [],
    emptyStart: { suggestedSlug: 'add-dark-mode', ticket: null, hasOpenspecRoot: false, procedures: [] }
  }),
  step0OpenspecOff: scenarioWith(STEP0_SNAPSHOT, { persisted: { workspace: { openspecEnabled: 'off' } } }),
  superpowersConflict: scenarioWith(SUPERPOWERS_SNAPSHOT, {
    persisted: { workspace: { destination: 'new:claude' } }
  }),
  boundStart: scenarioWith(BOUND_START_SNAPSHOT),
  longWorkspace: scenarioWith({
    ...BOUND_START_SNAPSHOT,
    workspaceName: 'Offline sync across multiple devices',
    branch: 'feat/note-42-offline-sync-and-automatic-conflict-resolution'
  }),
  buildingPlan: scenarioWith(BUILD_PLAN_SNAPSHOT),
  matchedNotBound: scenarioWith({ ...BUILD_PLAN_SNAPSHOT, sessionLocked: false, matchedBy: 'name' }),
  reviewPlanWithSpecs: scenarioWith(REVIEW_PLAN_SNAPSHOT),
  reviewWithoutFindings: scenarioWith({
    ...REVIEW_PLAN_SNAPSHOT,
    task: { ...DEMO_TASK, checkpoints: [], parsed: { ...DEMO_TASK.parsed, openQuestions: [] } }
  }),
  reviewBlocked: scenarioWith({
    ...REVIEW_PLAN_SNAPSHOT,
    task: { ...DEMO_TASK, checkpoints: [{
      id: 'validation-0', kind: 'validation-error', tone: 'warning',
      title: 'Spec validation needs attention', detail: 'Add a scenario to the queue requirement.',
      targetFile: null, targetItem: null, fixAction: 'update'
    }] }
  }),
  parallelReviewWithTime: scenarioWith({
    ...REVIEW_PLAN_SNAPSHOT,
    task: {
      ...DEMO_TASK,
      time: { spentMs: 1_440_000, remainingTasks: 4, estimate: { ms: 3_000_000, lowMs: 2_100_000, highMs: 4_200_000 } },
      parsed: {
        ...DEMO_TASK.parsed,
        packages: DEMO_TASK.parsed.packages.map(pkg => ({ ...pkg, dependsOn: [], parallel: true }))
      }
    }
  }),
  planWithEveryDelta: scenarioWith({ ...REVIEW_PLAN_SNAPSHOT, task: THREE_SECTION_TASK }),
  sectionInWork: scenarioWith({ ...REVIEW_PLAN_SNAPSHOT, task: SECTION_IN_WORK_TASK }),
  implementingWithWorkers: scenarioWith(IMPLEMENTING_SNAPSHOT),
  // Five tabs: wider than a narrow panel, so the strip scrolls sideways there.
  workersAndFindings: scenarioWith({
    ...IMPLEMENTING_SNAPSHOT,
    task: { ...IMPLEMENTING_SNAPSHOT.task!, checkpoints: [{
      id: 'stale-0', kind: 'stale', tone: 'accent',
      title: 'Tasks may lag behind recent spec edits', detail: 'tasks.md is older than recent spec edits. Refresh tasks before coding.',
      targetFile: 'tasks.md', targetItem: null, fixAction: 'update'
    }] }
  }),
  // A worker waits for the person, so the Workers tab leads with a yellow card.
  workerWaiting: scenarioWith({
    ...IMPLEMENTING_SNAPSHOT,
    task: {
      ...IMPLEMENTING_SNAPSHOT.task!,
      childWorkers: [
        ...IMPLEMENTING_SNAPSHOT.task!.childWorkers,
        { id: 'w-pkg3', name: 'note-42-pkg3', branch: 'note-42-pkg3', state: 'permission' },
        { id: 'w-pkg4', name: 'note-42-pkg4', branch: 'note-42-pkg4', state: 'inactive' }
      ]
    }
  }),
  busyChat: scenarioWith(IMPLEMENTING_SNAPSHOT, {
    chat: { kind: 'current', sessions: [{ ...CURRENT_CHAT.sessions[0], state: 'working' }] }
  }),
  implementingBeforeFirstRun: scenarioWith({
    ...IMPLEMENTING_SNAPSHOT,
    task: { ...IMPLEMENTING_SNAPSHOT.task!, time: { spentMs: 0, remainingTasks: 2, estimate: null } }
  }),
  tasksTabWithTime: scenarioWith({
    ...IMPLEMENTING_SNAPSHOT,
    task: {
      ...IMPLEMENTING_SNAPSHOT.task!,
      time: { spentMs: 4_500_000, remainingTasks: 2, estimate: { ms: 5_400_000, lowMs: 3_600_000, highMs: 7_800_000 } }
    }
  }),
  verifyingBeforeArchive: scenarioWith({ ...REVIEW_PLAN_SNAPSHOT, task: COMPLETED_TASKS }),
  sealedCompletedWorkspace: scenarioWith(SEALED_SNAPSHOT),
  // Several merge requests of one change: the open ones lead their tab on a card, the others are lines below.
  archivedWithMergeRequests: scenarioWith({
    ...SEALED_SNAPSHOT,
    task: {
      ...SEALED_SNAPSHOT.task!,
      pullRequests: [
        mr(97, 'closed', 'NOTE-42: first try at the sync queue'),
        mr(118, 'merged', 'NOTE-42: conflict copies in the shared editor library'),
        mr(124, 'open', 'NOTE-42: offline edit queue and conflict copies'),
        mr(126, 'open', 'NOTE-42: retry the queue after the network returns', true)
      ]
    }
  }),
  nativeChatAgent: scenarioWith(STEP0_SNAPSHOT, { chat: CURRENT_CHAT }),
  newChatWithModels: scenarioWith(STEP0_SNAPSHOT, {
    chat: NEW_CHAT,
    models: DEMO_MODELS,
    persisted: { plugin: { modelByAgent: { codex: { model: 'codex-default', effort: 'high' } } } }
  }),
  terminalWaiting: scenarioWith(IMPLEMENTING_SNAPSHOT, { chat: WAITING_TERMINAL }),
  multipleChats: scenarioWith(REVIEW_PLAN_SNAPSHOT, { chat: MULTIPLE_CHATS }),
  updateAvailable: scenarioWith(REVIEW_PLAN_SNAPSHOT, { version: UPDATE_AVAILABLE, persisted: { plugin: { versionCard: true } } }),
  updateNeedsApproval: scenarioWith(REVIEW_PLAN_SNAPSHOT, { version: UPDATE_NEEDS_APPROVAL }),
  upToDate: scenarioWith(REVIEW_PLAN_SNAPSHOT, { persisted: { plugin: { versionCard: true } } })
})
