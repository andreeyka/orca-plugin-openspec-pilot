import { createTranslator, type Locale, type MessageKey } from './i18n/index'
import { requestsPlan } from './protocol'
import type { AgentState, MessageIntent, OpenSession, ProcedureId, WorkspaceSnapshot } from './protocol'

type Instruction = { text: string } | { refused: string }

const TERMINAL_BLOCKERS: Record<Exclude<AgentState, 'done'>, MessageKey> = {
  working: 'blockers.terminalWorking',
  blocked: 'blockers.terminalBlocked',
  waiting: 'blockers.terminalWaiting'
}

// A waiting terminal may be prompting for an answer. Even a reference without Enter can disrupt it.
export function agentBlocker(kind: OpenSession['target']['kind'], state: AgentState | null | undefined, follow = false): MessageKey | null {
  if (state === 'done') return null
  if (!state || !Object.hasOwn(TERMINAL_BLOCKERS, state)) return 'worker.targetClosedOrUnavailable'
  if (kind === 'terminal') return TERMINAL_BLOCKERS[state]
  if (state === 'waiting') return follow ? 'control.answerInChat' : null
  return `blockers.agent.${state}`
}

export function procedureInstruction(snap: WorkspaceSnapshot, id: ProcedureId, locale?: Locale): Instruction {
  const tr = createTranslator(locale)
  const procedures = snap.task?.procedures ?? snap.emptyStart?.procedures
  const chosen = procedures?.find((action) => action.id === id)
  if (!chosen) return { refused: tr('message.actionUnavailable') }
  if (chosen.disabledReason) return { refused: chosen.disabledReason }
  return { text: chosen.previewCommand }
}

export type GuidedIntent = Exclude<MessageIntent, { kind: 'free' }>

// Whether pressing an action opens the composer for review instead of sending at once.
// Irreversible: the first guided message (it locks the workspace to OpenSpec), the start
// of implementation, parallel workers and finishing.
export function needsConfirmation(snap: WorkspaceSnapshot, intent: GuidedIntent): boolean {
  if (snap.pendingPlan && requestsPlan(intent.procedure)) return true
  if (snap.confirmBeforeSend !== 'irreversible') return snap.confirmBeforeSend === 'always'
  if (!snap.sessionLocked) return true
  return intent.procedure === 'finish' || intent.procedure === 'parallel' ||
    (intent.procedure === 'apply' && snap.task?.step === 'review-plan')
}

export function instructionFor(snap: WorkspaceSnapshot, intent: MessageIntent, locale?: Locale): Instruction {
  const tr = createTranslator(locale)
  if (intent.kind === 'free') return { text: '' }
  if (snap.workspaceSealed) {
    return { refused: tr('message.workspaceSealed') }
  }
  if (snap.preflight?.superpowers) return { refused: tr('blockers.superpowers') }
  if ((snap.task?.change ?? null) !== intent.change) {
    return { refused: tr('message.activeTaskChanged') }
  }
  return procedureInstruction(snap, intent.procedure, locale)
}
