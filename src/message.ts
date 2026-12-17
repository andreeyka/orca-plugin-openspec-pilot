import { buildCommand } from './apply'
import { SUPERPOWERS_BLOCK_REASON } from './changes'
import type { MessageIntent, ProcedureId, WorkspaceSnapshot } from './protocol'

type Instruction = { text: string } | { refused: string }

export function procedureInstruction(snap: WorkspaceSnapshot, id: ProcedureId): Instruction {
  const procedures = snap.task?.procedures ?? snap.emptyStart?.procedures
  const chosen = procedures?.find((action) => action.id === id)
  if (!chosen) return { refused: 'That action is no longer available at this stage.' }
  if (chosen.disabledReason) return { refused: chosen.disabledReason }
  return { text: chosen.previewCommand }
}

export function instructionFor(
  snap: WorkspaceSnapshot,
  intent: MessageIntent,
  agent: string | null
): Instruction {
  if (intent.kind === 'free') return { text: '' }
  if (snap.workspaceSealed) {
    return { refused: 'This workspace task is already completed. Create a new Orca workspace to start another task.' }
  }
  if (snap.preflight?.superpowers) return { refused: SUPERPOWERS_BLOCK_REASON }
  const task = snap.task
  if ((task?.change ?? null) !== intent.change) {
    return { refused: 'The active task changed. Choose an action again.' }
  }
  if (intent.kind === 'procedure') return procedureInstruction(snap, intent.procedure)
  if (intent.kind !== 'task' || !task || task.archived || !task.parsed.packages.some((group) =>
    group.tasks.some((item) => !item.done && item.text === intent.task)
  )) {
    return { refused: 'That task is not an open task of this change any more.' }
  }
  // A single task is an implementation action and shares the plan's Apply gate.
  const apply = procedureInstruction(snap, 'apply')
  if ('refused' in apply) return apply
  return buildCommand(task.taskTemplate, {
    change: task.change,
    ticket: task.ticket,
    task: intent.task,
    branch: snap.branch ?? 'HEAD'
  }, agent)
}
