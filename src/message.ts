import { buildCommand } from './apply'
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
  const starting = snap.task?.step === 'review-plan'
  if (intent.kind === 'task') return starting
  return intent.procedure === 'finish' || intent.procedure === 'parallel' ||
    (intent.procedure === 'apply' && starting)
}

export function instructionFor(
  snap: WorkspaceSnapshot,
  intent: MessageIntent,
  agent: string | null,
  locale?: Locale
): Instruction {
  const tr = createTranslator(locale)
  if (intent.kind === 'free') return { text: '' }
  if (snap.workspaceSealed) {
    return { refused: tr('message.workspaceSealed') }
  }
  if (snap.preflight?.superpowers) return { refused: tr('blockers.superpowers') }
  const task = snap.task
  if ((task?.change ?? null) !== intent.change) {
    return { refused: tr('message.activeTaskChanged') }
  }
  if (intent.kind === 'procedure') return procedureInstruction(snap, intent.procedure, locale)
  if (intent.kind !== 'task' || !task || task.archived || !task.parsed.packages.some((group) =>
    group.tasks.some((item) => !item.done && item.text === intent.task)
  )) {
    return { refused: tr('message.taskNotOpen') }
  }
  // A single task is an implementation action and shares the plan's Apply gate.
  const apply = procedureInstruction(snap, 'apply', locale)
  if ('refused' in apply) return apply
  return buildCommand(task.taskTemplate, {
    change: task.change,
    ticket: task.ticket,
    task: intent.task,
    branch: snap.branch ?? 'HEAD'
  }, agent, locale)
}
