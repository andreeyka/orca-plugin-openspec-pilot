import type { ArtifactNode } from './openspec-cli'
import type { PreflightReport } from './preflight'
import type { Checkpoint, ParsedChange } from './spec-parser'

export type { ArtifactNode } from './openspec-cli'
export type { PreflightReport, SuperpowersConflict, WorkflowSkillId } from './preflight'
export type {
  Checkpoint,
  DeltaKind,
  ParsedChange,
  SpecRequirement,
  SpecScenario,
  TaskPackage,
  TaskPackageItem
} from './spec-parser'

export type PilotStep = 'start' | 'build-plan' | 'review-plan' | 'apply' | 'verify-finish'

export type ProcedureId =
  | 'init'
  | 'explore'
  | 'new'
  | 'continue'
  | 'propose'
  | 'ff'
  | 'update'
  | 'apply'
  | 'parallel'
  | 'verify'
  | 'finish'

export interface ProcedureAction {
  id: ProcedureId
  label: string
  primary: boolean
  disabledReason: string | null
  previewCommand: string
}

export interface Count {
  done: number
  total: number
}

export interface PullRequest {
  repository: string
  number: number
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  title: string
  url: string
}

export interface Ticket {
  key: string
  url: string | null
}

export interface Spend {
  key: string
  runs: number
  costUsd: number
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  durationMs: number
  checkFailures: number
  escalated: number
}

export interface ChangeSpend {
  total: Spend
  byModel: Spend[]
}

export interface ChangeSpendDetail extends ChangeSpend {
  byTask: Spend[]
  byAgent: Spend[]
}

export interface SpendMonth {
  month: string
  total: Spend
  byModel: Spend[]
}

export interface SpendHistory {
  months: SpendMonth[]
  total: Spend
  byModel: Spend[]
}

export interface ChildWorkerStatus {
  id: string
  name: string
  branch: string | null
  state: 'working' | 'permission' | 'done' | 'active' | 'inactive'
}

export interface WorkspaceLockRecord {
  lockedAt: number
  boundChange: string | null
  completedChange: string | null
}

export interface EmptyStartView {
  suggestedSlug: string
  ticket: Ticket | null
  hasOpenspecRoot: boolean
  procedures: ProcedureAction[]
}

export interface ActiveTaskView {
  change: string
  archived: boolean
  directory: string
  step: PilotStep
  schemaName: string
  artifacts: ArtifactNode[]
  tasks: Count
  resume: string | null
  ticket: Ticket | null
  pullRequests: PullRequest[] | null
  pullRequestsUnknown: boolean
  spend: ChangeSpend | null
  checkpoints: Checkpoint[]
  parsed: ParsedChange
  procedures: ProcedureAction[]
  childWorkers: ChildWorkerStatus[]
}

export interface WorkspaceSnapshot {
  workspaceId: string | null
  workspaceName: string | null
  branch: string | null
  openspecByDefault: boolean
  sessionLocked: boolean
  workspaceSealed: boolean
  sealedNotice: string | null
  preflight: PreflightReport | null
  availableChanges: string[]
  emptyStart: EmptyStartView | null
  task: ActiveTaskView | null
  problems: string[]
  spendEnabled: boolean
  pullRequestsPending: boolean
  checkedAt: number
}

export interface ChangeRef {
  workspaceId: string
  change: string
}

export interface WorkspaceQueryInput {
  agent?: string | null
  selectedChange?: string | null
  fresh?: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'workspace.get': { input: WorkspaceQueryInput | undefined; output: WorkspaceSnapshot }
    'workspace.pullRequests': { input: WorkspaceQueryInput | undefined; output: WorkspaceSnapshot }
    'procedure.run': {
      input: {
        workspaceId: string
        change: string | null
        procedure: ProcedureId
        terminalId: string | null
        agent?: string | null
      }
      output: { sent: boolean; message: string; preparedText?: string | null }
    }
    'task.run': {
      input: ChangeRef & { task: string; terminalId: string | null; agent?: string | null }
      output: { sent: boolean; message: string; preparedText?: string | null }
    }
    'chat.target': {
      input: ChangeRef & { file: string; item?: string | null; terminalId: string | null }
      output: { sent: boolean; focused: boolean; message: string; preparedText?: string | null }
    }
    'change.edit': { input: ChangeRef & { path: string }; output: { opened: boolean; message: string } }
    'change.spend': { input: ChangeRef; output: { spend: ChangeSpendDetail | null } }
    'spend.history': { input: undefined; output: { history: SpendHistory | null } }
  }
  interface PluginPanelEvents {
    'board.changed': { at: number }
  }
}
