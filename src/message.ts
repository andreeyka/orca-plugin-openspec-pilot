import { createTranslator, type Locale } from './i18n/index'
import type { MessageIntent, ProcedureId, WorkspaceSnapshot } from './protocol'

type Instruction = { text: string } | { refused: string }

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
