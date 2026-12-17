import type { Locale } from './i18n/index'
import type { ArtifactView } from './openspec-cli'
import type { PreflightReport } from './preflight'
import type { Checkpoint, ParsedChange } from './spec-parser'

export type { Locale } from './i18n/index'
export type { ArtifactNode, ArtifactView } from './openspec-cli'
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
  tooltip?: string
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

// How the shown change was found when nobody has bound it yet.
export type ChangeMatch = 'name' | 'touched'

export interface WorkspaceLockRecord {
  // Null after a reset, until the next guided send or explicit bind.
  lockedAt: number | null
  boundChange: string | null
  completedChange: string | null
  // Set by a reset. From then on nothing is inferred from names or branch history.
  resetAt?: number | null
  // Archive folders that already carried the bound name when it was bound.
  ignoredArchives?: string[]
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
  artifacts: ArtifactView[]
  tasks: Count
  resume: string | null
  ticket: Ticket | null
  pullRequests: PullRequest[] | null
  pullRequestsUnknown: boolean
  spend: ChangeSpend | null
  checkpoints: Checkpoint[]
  parsed: ParsedChange
  procedures: ProcedureAction[]
  taskTemplate: string
  childWorkers: ChildWorkerStatus[]
}

// Which guided actions open the composer for review instead of sending on the first press.
export type ConfirmMode = 'irreversible' | 'never' | 'always'

export const CONFIRM_MODES: readonly ConfirmMode[] = ['irreversible', 'never', 'always']

// Why the panel has no workspace to read: none is focused, or the focused one is not on this computer.
export type WorkspaceMissing = 'unfocused' | 'notLocal'

export interface WorkspaceSnapshot {
  workspaceId: string | null
  workspaceMissing: WorkspaceMissing | null
  workspaceName: string | null
  branch: string | null
  openspecByDefault: boolean
  confirmBeforeSend: ConfirmMode
  sessionLocked: boolean
  lockPending: boolean
  // The task is only a guess until the user binds it or sends a guided action.
  matchedBy: ChangeMatch | null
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
  fresh?: boolean
  locale?: Locale
}

export interface ChatContextInput {
  locale?: Locale
}

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export interface ChatTarget {
  kind: 'chat'
  agent: string
  sessionId: string
}

export interface NewChatTarget {
  kind: 'new'
  agent: string
  model?: string | null
  effort?: string | null
}

export interface AgentModel {
  id: string
  label: string
  preferred: boolean
  efforts: { id: string; label: string }[]
}

export interface ChatModelsInput {
  workspaceId: string
  agent: string
}

export type MessageTarget =
  | ChatTarget
  | NewChatTarget
  | { kind: 'terminal'; terminalId: string; agent: string | null }

export interface OpenSession {
  target: Exclude<MessageTarget, NewChatTarget>
  title: string
  state: AgentState
}

export type ChatContext =
  | { kind: 'current'; sessions: OpenSession[] }
  | { kind: 'start'; agents: { id: string; name: string; preferred: boolean }[] }
  | { kind: 'unavailable'; problem: string }

export interface ChatSnapshot {
  workspaceId: string | null
  context: ChatContext
}

export function sameTarget(first: MessageTarget, second: MessageTarget): boolean {
  if (first.agent !== second.agent) return false
  switch (first.kind) {
    case 'new': return second.kind === 'new'
    case 'chat': return second.kind === 'chat' && first.sessionId === second.sessionId
    case 'terminal': return second.kind === 'terminal' && first.terminalId === second.terminalId
  }
}

export type MessageIntent =
  | { kind: 'procedure'; procedure: ProcedureId; change: string | null }
  | { kind: 'task'; change: string; task: string }
  | { kind: 'free' }

export interface SendMessage {
  workspaceId: string
  target: MessageTarget
  intent: MessageIntent
  command: string
  note: string
  locale?: Locale
}

export type SendResult =
  | { kind: 'refused'; reason: string; opened?: ChatTarget }
  | { kind: 'uncertain'; opened?: ChatTarget }
  | ({ kind: 'confirmed'; lock: 'none' | 'saved' | 'pending' } & (
      | { delivery: 'accepted' | 'queued'; target: ChatTarget }
      | { delivery: 'terminal'; target: Extract<MessageTarget, { kind: 'terminal' }> }
    ))

export interface PluginUpdateOutcome {
  tone: 'success' | 'neutral' | 'warning' | 'danger'
  message: string
  /** Orca's own explanation, shown verbatim. */
  detail: string | null
  /** A command the user can run in a terminal to review or retry the update. */
  command: string | null
}

export interface PluginVersionView {
  installed: string
  /** The newest `vX.Y.Z` tag on the plugin's repository, or null when unknown or absent. */
  latest: string | null
  /** Where the version on Git stands relative to the installed one. */
  comparison: 'newer' | 'same' | 'behind' | 'unknown'
  checkedAt: number | null
  check: 'ok' | 'failed' | 'unsafe' | 'never'
  checkProblem: string | null
  autoCheck: boolean
  releaseUrl: string | null
  canUpdate: boolean
  /** Why Update is not offered although Git is ahead. */
  updateBlocker: string | null
  updating: boolean
  /** The result of the last update, reported once. */
  outcome: PluginUpdateOutcome | null
}

export interface PluginVersionInput {
  fresh?: boolean
  locale?: Locale
}

declare module 'orca' {
  interface PluginRequests {
    'workspace.get': { input: WorkspaceQueryInput | undefined; output: WorkspaceSnapshot }
    'workspace.pullRequests': { input: WorkspaceQueryInput | undefined; output: WorkspaceSnapshot }
    'workspace.bind': { input: ChangeRef & { locale?: Locale }; output: { bound: boolean; message: string } }
    'workspace.reset': { input: { workspaceId: string; locale?: Locale }; output: { reset: boolean; message: string } }
    'chat.context': { input: ChatContextInput | undefined; output: ChatSnapshot }
    // null: this agent takes no model at launch, or its provider listed none.
    'chat.models': { input: ChatModelsInput; output: { models: AgentModel[] | null } }
    'message.send': { input: SendMessage; output: SendResult }
    'chat.target': {
      input: ChangeRef & { file: string; item?: string | null; target: MessageTarget; locale?: Locale }
      output: { sent: boolean; focused: boolean; message: string; preparedText?: string | null }
    }
    'change.edit': { input: ChangeRef & { path: string; locale?: Locale }; output: { opened: boolean; message: string } }
    'change.spend': { input: ChangeRef; output: { spend: ChangeSpendDetail | null } }
    'spend.history': { input: undefined; output: { history: SpendHistory | null } }
    'plugin.version': { input: PluginVersionInput | undefined; output: PluginVersionView }
    'plugin.update': { input: { locale?: Locale } | undefined; output: { started: boolean; message: string } }
  }
  interface PluginPanelEvents {
    'board.changed': { at: number }
    'plugin.version.changed': { at: number }
  }
}
