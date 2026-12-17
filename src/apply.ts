import { agentProfile } from './agent-profile'
import type { Ticket } from './protocol'

const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029)
const CONTROL = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}]`)

export type OpsxCommand =
  | 'explore'
  | 'new'
  | 'continue'
  | 'propose'
  | 'ff'
  | 'update'
  | 'apply'
  | 'verify'
  | 'sync'
  | 'archive'

export const COMMAND_TO_SKILL: Record<OpsxCommand, string> = {
  explore: 'openspec-explore',
  new: 'openspec-new-change',
  continue: 'openspec-continue-change',
  propose: 'openspec-propose',
  ff: 'openspec-ff-change',
  update: 'openspec-update-change',
  apply: 'openspec-apply-change',
  verify: 'openspec-verify-change',
  sync: 'openspec-sync-specs',
  archive: 'openspec-archive-change'
}

function isOpsxCommand(name: string): name is OpsxCommand {
  return Object.prototype.hasOwnProperty.call(COMMAND_TO_SKILL, name)
}

export function translateOpsx(text: string, agent: string | null): string {
  const { invocation } = agentProfile(agent)
  if (invocation === 'prose') {
    const leading = /^\s*\/opsx:([a-z-]+)(?:\s+(.*))?$/.exec(text)
    if (leading && isOpsxCommand(leading[1])) {
      const skill = COMMAND_TO_SKILL[leading[1]]
      const rest = (leading[2] ?? '').trim()
      return rest ? `Use the ${skill} skill: ${translateOpsx(rest, agent)}` : `Use the ${skill} skill`
    }
    return text.replace(/\/opsx:([a-z-]+)/g, (match, name: string) =>
      isOpsxCommand(name) ? `the ${COMMAND_TO_SKILL[name]} skill` : match
    )
  }
  return text.replace(/\/opsx:([a-z-]+)/g, (match, name: string) =>
    isOpsxCommand(name) ? `${invocation}${COMMAND_TO_SKILL[name]}` : match
  )
}

export interface TemplateVars {
  change?: string
  ticket?: Ticket | null
  task?: string | null
  artifact?: string | null
  branch?: string | null
}

export function buildCommand(
  template: string,
  vars: TemplateVars,
  agent: string | null = null
): { text: string } | { refused: string } {
  const change = vars.change ?? ''
  if (template.includes('{ticket}') && !vars.ticket) {
    return { refused: `The command needs a ticket, and "${change}" does not match the ticket pattern` }
  }
  const values: Record<string, string> = {
    change,
    ticket: vars.ticket?.key ?? '',
    task: vars.task ?? '',
    artifact: vars.artifact ?? '',
    branch: vars.branch ?? ''
  }
  for (const [name, value] of Object.entries(values)) {
    if (CONTROL.test(value)) {
      return { refused: `The ${name} name holds a control character, so nothing was typed` }
    }
  }
  const filled = template.replace(/\{(change|ticket|task|artifact|branch)\}/g, (_, name: string) => values[name])
  const text = agent === null ? filled : translateOpsx(filled, agent)
  if (CONTROL.test(text)) {
    return { refused: 'The command holds a control character, so nothing was typed' }
  }
  return { text }
}

export function buildTargetPrefix(
  changeOrDirectory: string,
  file: string,
  item: string | null
): { text: string } | { refused: string } {
  const inputs: [string, string][] = [
    ['change', changeOrDirectory],
    ['file', file],
    ['item', item ?? '']
  ]
  for (const [name, value] of inputs) {
    if (CONTROL.test(value)) {
      return { refused: `The ${name} holds a control character, so nothing was typed` }
    }
  }
  const dir = changeOrDirectory.startsWith('changes/') ? changeOrDirectory : `changes/${changeOrDirectory}`
  const suffix = item && item.trim() !== '' ? ` (${item.trim()})` : ''
  const text = `Regarding openspec/${dir}/${file}${suffix}: `
  if (CONTROL.test(text)) {
    return { refused: 'The target holds a control character, so nothing was typed' }
  }
  return { text }
}

export function applyText(
  template: string,
  change: string,
  ticket: Ticket | null,
  task: string | null = null
): { text: string } | { refused: string } {
  return buildCommand(template, { change, ticket, task }, null)
}

export const MAX_NOTE_LENGTH = 8000

export function composeMessage(command: string, note: string, terminal: boolean): { text: string } | { refused: string } {
  if (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH) {
    return { refused: `Enter up to ${MAX_NOTE_LENGTH} characters.` }
  }
  if (CONTROL.test(command) || CONTROL.test(terminal ? note : note.replace(/\n/g, ''))) {
    return { refused: terminal
      ? 'Use a single line without control characters for a terminal.'
      : 'Remove control characters from the message.' }
  }
  const text = [command, note.trim()].filter(Boolean).join(terminal ? ' ' : '\n\n')
  return text ? { text } : { refused: 'Enter a message.' }
}
