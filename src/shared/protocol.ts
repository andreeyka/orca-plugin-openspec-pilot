import type { Locale } from './i18n/index'
import type { ArtifactView } from '../openspec/cli'
import type { PreflightReport } from '../openspec/preflight'
import type { Checkpoint, ParsedChange } from '../openspec/spec-parser'

export type { Locale } from './i18n/index'
export type { ArtifactNode, ArtifactView } from '../openspec/cli'
export type { PreflightReport, SuperpowersConflict, WorkflowSkillId } from '../openspec/preflight'
export type {
  Checkpoint,
  DeltaKind,
  ParsedChange,
  SpecRequirement,
  TaskPackage,
  TaskPackageItem
} from '../openspec/spec-parser'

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

// What the open tasks may still take: the estimate and the range it may fall in.
export interface WorkEstimate {
  ms: number
  lowMs: number
  highMs: number
}

// Agent work time from the run log: what the change has taken and what its open tasks may still take.
export interface WorkTime {
  spentMs: number
  remainingTasks: number
  // Null while no finished task has a recorded duration, and once no task is open.
  estimate: WorkEstimate | null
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
  // Only an accepted procedure (or an explicit handover) selects a recipient.
  pilotTarget?: PilotTarget
  planRequested?: true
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
  // Null unless the board reads a run log.
  time: WorkTime | null
  strictValidation: 'passed' | 'failed' | 'unavailable'
  checkpoints: Checkpoint[]
  parsed: ParsedChange
  procedures: ProcedureAction[]
  childWorkers: ChildWorkerStatus[]
}

// Which guided actions open the composer for review instead of sending on the first press.
export type ConfirmMode = 'irreversible' | 'never' | 'always'

export const CONFIRM_MODES: readonly ConfirmMode[] = ['irreversible', 'never', 'always']

// Why the panel has no workspace to read: none is focused, or the focused one is not on this computer.
export type WorkspaceMissing = 'unfocused' | 'notLocal'

export interface WorkspaceSnapshot {
  workspaceId: string | null
  /** Identifies the branch, stage and planning inputs, independent of polling and agent status. */
  planRevision: string | null
  workspaceMissing: WorkspaceMissing | null
  workspaceName: string | null
  branch: string | null
  openspecByDefault: boolean
  confirmBeforeSend: ConfirmMode
  sessionLocked: boolean
  lockPending: boolean
  pilotTarget?: PilotTarget
  pendingPlan?: string
  // The task is only a guess until the user binds it or sends a guided action.
  matchedBy: ChangeMatch | null
  workspaceSealed: boolean
  sealedNotice: string | null
  preflight: PreflightReport | null
  availableChanges: string[]
  emptyStart: EmptyStartView | null
  task: ActiveTaskView | null
  problems: string[]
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
  follow?: boolean
}

export type ChatFocus =
  | { kind: 'chat'; sessionId: string }
  | { kind: 'terminal'; paneKey: string }
  | { kind: 'outside' }
  | { kind: 'unavailable' }

export function sameFocus(first: ChatFocus, second: ChatFocus): boolean {
  if (first.kind === 'terminal') return second.kind === 'terminal' && first.paneKey === second.paneKey
  return first.kind === 'chat'
    ? second.kind === 'chat' && first.sessionId === second.sessionId
    : first.kind === second.kind
}

export type ChatAttention =
  | { kind: 'approval' }
  | { kind: 'question'; text: string | null }
  | { kind: 'reply'; text: string }

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type ChatTarget = {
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

export type PilotTarget = Exclude<MessageTarget, NewChatTarget>

export interface OpenSession {
  target: PilotTarget
  paneKey?: string
  title: string
  state: AgentState
  attention?: ChatAttention
}

export type ChatContext =
  | { kind: 'current'; sessions: OpenSession[] }
  | { kind: 'start'; agents: { id: string; name: string; preferred: boolean }[] }
  | { kind: 'unavailable'; problem: string }

export interface ChatSnapshot {
  workspaceId: string | null
  context: ChatContext | { kind: 'switching' }
  focus?: ChatFocus
}

export function sameTarget(first: MessageTarget, second: MessageTarget): boolean {
  if (first.agent !== second.agent) return false
  switch (first.kind) {
    case 'new': return second.kind === 'new'
    case 'chat': return second.kind === 'chat' && first.sessionId === second.sessionId
    case 'terminal': return second.kind === 'terminal' && first.terminalId === second.terminalId
  }
}

export function targetInFocus(target: PilotTarget, focus: ChatFocus | null, paneKey?: string): boolean {
  return target.kind === 'chat'
    ? focus?.kind === 'chat' && focus.sessionId === target.sessionId
    : focus?.kind === 'terminal' && focus.paneKey === paneKey
}

export function requestsPlan(procedure: ProcedureId): boolean {
  return procedure === 'propose' || procedure === 'ff'
}

export type MessageIntent =
  | { kind: 'procedure'; procedure: ProcedureId; change: string | null }
  | { kind: 'free' }

export interface SendMessage {
  workspaceId: string
  follow?: boolean
  planRevision: string | null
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
    'workspace.attach': {
      input: { workspaceId: string; previous: PilotTarget | null; target: ChatTarget; locale?: Locale }
      output: { attached: boolean; message: string }
    }
    'workspace.reset': { input: { workspaceId: string; locale?: Locale }; output: { reset: boolean; message: string } }
    'chat.context': { input: ChatContextInput | undefined; output: ChatSnapshot }
    'chat.focus': { input: { workspaceId: string }; output: ChatFocus }
    // null: this agent takes no model at launch, or its provider listed none.
    'chat.models': { input: ChatModelsInput; output: { models: AgentModel[] | null } }
    'message.send': { input: SendMessage; output: SendResult }
    'chat.target': {
      input: ChangeRef & { file: string; item?: string | null; target: MessageTarget; locale?: Locale }
      output: { sent: boolean; focused: boolean; message: string; preparedText?: string | null }
    }
    'change.edit': {
      input: ChangeRef & { path: string; line?: number; locale?: Locale }
      output: { opened: boolean; message: string }
    }
    'plugin.version': { input: PluginVersionInput | undefined; output: PluginVersionView }
    'plugin.update': { input: { locale?: Locale } | undefined; output: { started: boolean; message: string } }
  }
  interface PluginPanelEvents {
    'board.changed': { at: number }
    'plugin.version.changed': { at: number }
  }
}
