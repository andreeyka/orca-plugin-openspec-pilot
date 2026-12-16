import { defineCheck } from 'orca/testing'
import type {
  ActiveTaskView,
  ArtifactNode,
  PreflightReport,
  PullRequest,
  WorkspaceSnapshot
} from './protocol'

const TRACKER = 'https://tracker.example.com/browse/'
const REPO = 'example-org/notes'

const ticket = (key: string) => ({ key, url: `${TRACKER}${key}` })

const pr = (number: number, state: PullRequest['state'], title: string, draft = false): PullRequest => ({
  repository: REPO,
  number,
  state,
  draft,
  title,
  url: `https://github.com/${REPO}/pull/${number}`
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

const ALL_DONE_ARTIFACTS: ArtifactNode[] = [
  { id: 'proposal', status: 'done', requires: [] },
  { id: 'specs', status: 'done', requires: ['proposal'] },
  { id: 'design', status: 'done', requires: ['proposal'] },
  { id: 'tasks', status: 'done', requires: ['specs', 'design'] }
]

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
  spend: null,
  checkpoints: [
    {
      id: 'open-question-0',
      tone: 'warning',
      blockingApply: false,
      title: 'Open question to settle',
      detail: 'Should large image attachments wait on Wi-Fi by default?',
      targetFile: 'design.md',
      targetItem: 'Should large image attachments wait on Wi-Fi by default?',
      fixAction: null
    },
    {
      id: 'uncovered-req-conflict',
      tone: 'accent',
      blockingApply: false,
      title: 'Requirement has no covering task yet',
      detail: 'Conflict Copy Preservation is not listed in a task package Covers line.',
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
        name: 'Conflict Copy Preservation',
        delta: 'MODIFIED',
        summary: 'The sync engine SHALL keep both versions when two devices edit the same note offline.',
        scenarios: [],
        coveringTasks: []
      }
    ],
    decisions: ['Use IndexedDB append-only log for queued mutations so edits survive tab reloads.'],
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
          { id: '1.1', text: '1.1 build the IndexedDB queue store in src/sync/queue.ts', done: false, hasVerification: false },
          { id: '1.2', text: '1.2 verify offline replay ordering in src/sync/queue.test.ts', done: false, hasVerification: true }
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
          { id: '2.1', text: '2.1 show queued edit count in the toolbar', done: false, hasVerification: false },
          { id: '2.2', text: '2.2 add reconnect retry control and verify tests', done: false, hasVerification: true }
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
      previewCommand: '/openspec-apply-change note-42-offline-sync'
    },
    {
      id: 'parallel',
      label: 'Dispatch parallel workers',
      primary: false,
      disabledReason: null,
      previewCommand: 'Dispatch independent task groups in openspec/changes/note-42-offline-sync/tasks.md across parallel workers'
    },
    {
      id: 'update',
      label: 'Check plan coherence',
      primary: false,
      disabledReason: null,
      previewCommand: '/openspec-update-change note-42-offline-sync'
    }
  ],
  childWorkers: []
}

const BASE_RESULTS = {
  'workspace.readContext': {
    workspaceId: 'w-42',
    branch: 'feat/note-42-offline-sync',
    displayName: 'NOTE-42',
    terminals: [{ id: 't1', title: 'notes-web' }]
  },
  'agents.list': {
    agents: [{ terminalId: 't1', title: 'notes-web', agent: 'claude', state: 'waiting', stateStartedAt: 0 }]
  }
}

const NATIVE_CHAT_RESULTS = {
  'workspace.readContext': {
    workspaceId: 'w-42',
    branch: 'feat/note-42-offline-sync',
    displayName: 'NOTE-42',
    terminals: []
  },
  'agents.list': {
    agents: [
      {
        terminalId: null,
        title: 'Offline sync planning',
        agent: 'antigravity',
        state: 'waiting',
        stateStartedAt: 0,
        sessionId: 'chat-42'
      }
    ]
  }
}

function scenarioWith(
  snapshot: WorkspaceSnapshot,
  options?: { persisted?: { workspace?: Record<string, unknown> }; nativeChat?: boolean }
) {
  return {
    results: options?.nativeChat ? NATIVE_CHAT_RESULTS : BASE_RESULTS,
    requests: {
      'workspace.get': () => snapshot,
      'workspace.pullRequests': () => snapshot
    },
    ...(options?.persisted ? { persisted: options.persisted } : {})
  }
}

const STEP0_SNAPSHOT: WorkspaceSnapshot = {
  workspaceId: 'w-42',
  workspaceName: 'NOTE-42',
  branch: 'feat/note-42-offline-sync',
  openspecByDefault: true,
  sessionLocked: false,
  workspaceSealed: false,
  sealedNotice: null,
  preflight: CLEAN_PREFLIGHT,
  availableChanges: ['note-31-shared-folders'],
  emptyStart: {
    suggestedSlug: 'note-42-offline-sync',
    ticket: ticket('NOTE-42'),
    hasOpenspecRoot: true,
    procedures: [
      {
        id: 'explore',
        label: 'Explore decisions',
        primary: true,
        disabledReason: null,
        previewCommand: '/openspec-explore note-42-offline-sync'
      },
      {
        id: 'new',
        label: 'Start step by step',
        primary: false,
        disabledReason: null,
        previewCommand: '/openspec-new-change note-42-offline-sync'
      },
      {
        id: 'propose',
        label: 'Draft full plan',
        primary: false,
        disabledReason: null,
        previewCommand: '/openspec-propose note-42-offline-sync'
      }
    ]
  },
  task: null,
  problems: [],
  spendEnabled: false,
  pullRequestsPending: false,
  checkedAt: 0
}

const REVIEW_PLAN_SNAPSHOT: WorkspaceSnapshot = {
  workspaceId: 'w-42',
  workspaceName: 'NOTE-42',
  branch: 'feat/note-42-offline-sync',
  openspecByDefault: true,
  sessionLocked: true,
  workspaceSealed: false,
  sealedNotice: null,
  preflight: CLEAN_PREFLIGHT,
  availableChanges: ['note-42-offline-sync'],
  emptyStart: null,
  task: DEMO_TASK,
  problems: [],
  spendEnabled: false,
  pullRequestsPending: false,
  checkedAt: 0
}

const SUPERPOWERS_SNAPSHOT: WorkspaceSnapshot = {
  ...STEP0_SNAPSHOT,
  preflight: SUPERPOWERS_PREFLIGHT,
  emptyStart: {
    ...STEP0_SNAPSHOT.emptyStart!,
    procedures: STEP0_SNAPSHOT.emptyStart!.procedures.map((action) => ({
      ...action,
      disabledReason: 'Disable Superpowers before running OpenSpec Pilot procedures'
    }))
  }
}

const IMPLEMENTING_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  task: {
    ...DEMO_TASK,
    step: 'apply',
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
    procedures: [
      {
        id: 'apply',
        label: 'Continue implementation',
        primary: true,
        disabledReason: null,
        previewCommand: '/openspec-apply-change note-42-offline-sync'
      },
      {
        id: 'update',
        label: 'Reconcile plan',
        primary: false,
        disabledReason: null,
        previewCommand: '/openspec-update-change note-42-offline-sync'
      }
    ],
    childWorkers: [
      { id: 'w-pkg1', name: 'note-42-pkg1', branch: 'feat/note-42-offline-sync-pkg1', state: 'done' },
      { id: 'w-pkg2', name: 'note-42-pkg2', branch: 'feat/note-42-offline-sync-pkg2', state: 'working' }
    ]
  }
}

const SEALED_SNAPSHOT: WorkspaceSnapshot = {
  ...REVIEW_PLAN_SNAPSHOT,
  workspaceSealed: true,
  task: {
    ...DEMO_TASK,
    archived: true,
    directory: 'changes/archive/2026-04-17-note-42-offline-sync',
    step: 'verify-finish',
    tasks: { done: 4, total: 4 },
    resume: null,
    pullRequests: [pr(124, 'open', 'NOTE-42: offline edit queue and conflict copies')],
    checkpoints: [],
    parsed: {
      ...DEMO_TASK.parsed,
      openQuestions: [],
      packages: DEMO_TASK.parsed.packages.map((pkg) => ({
        ...pkg,
        tasks: pkg.tasks.map((item) => ({ ...item, done: true }))
      }))
    },
    procedures: []
  }
}

export default defineCheck({
  noFocusedWorkspace: {},
  step0FreshWorkspace: scenarioWith(STEP0_SNAPSHOT),
  step0OpenspecOff: scenarioWith(STEP0_SNAPSHOT, { persisted: { workspace: { openspecEnabled: 'off' } } }),
  superpowersConflict: scenarioWith(SUPERPOWERS_SNAPSHOT),
  reviewPlanWithSpecs: scenarioWith(REVIEW_PLAN_SNAPSHOT),
  implementingWithWorkers: scenarioWith(IMPLEMENTING_SNAPSHOT),
  sealedCompletedWorkspace: scenarioWith(SEALED_SNAPSHOT),
  nativeChatAgent: scenarioWith(REVIEW_PLAN_SNAPSHOT, { nativeChat: true })
})
