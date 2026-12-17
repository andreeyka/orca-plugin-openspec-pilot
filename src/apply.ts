import { agentProfile } from './agent-profile'
import { createTranslator, type Locale } from './i18n/index'
import type { Ticket } from './protocol'

const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029)
const CONTROL = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}]`)

export const hasControlCharacter = (value: string): boolean => CONTROL.test(value)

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
  agent: string | null = null,
  locale?: Locale
): { text: string } | { refused: string } {
  const tr = createTranslator(locale)
  const change = vars.change ?? ''
  if (template.includes('{ticket}') && !vars.ticket) {
    return { refused: tr('applyRefusals.needsTicket', { change }) }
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
      return { refused: tr('applyRefusals.varControlChar', { name }) }
    }
  }
  const filled = template.replace(/\{(change|ticket|task|artifact|branch)\}/g, (_, name: string) => values[name])
  const text = agent === null ? filled : translateOpsx(filled, agent)
  if (CONTROL.test(text)) {
    return { refused: tr('applyRefusals.commandControlChar') }
  }
  return { text }
}

export function buildTargetPrefix(
  changeOrDirectory: string,
  file: string,
  item: string | null,
  locale?: Locale
): { text: string } | { refused: string } {
  const tr = createTranslator(locale)
  const inputs: [string, string][] = [
    ['change', changeOrDirectory],
    ['file', file],
    ['item', item ?? '']
  ]
  for (const [name, value] of inputs) {
    if (CONTROL.test(value)) {
      return { refused: tr('applyRefusals.targetInputControlChar', { name }) }
    }
  }
  const dir = changeOrDirectory.startsWith('changes/') ? changeOrDirectory : `changes/${changeOrDirectory}`
  const suffix = item && item.trim() !== '' ? ` (${item.trim()})` : ''
  const text = `Regarding openspec/${dir}/${file}${suffix}: `
  if (CONTROL.test(text)) {
    return { refused: tr('applyRefusals.targetControlChar') }
  }
  return { text }
}

export function applyText(
  template: string,
  change: string,
  ticket: Ticket | null,
  task: string | null = null,
  locale?: Locale
): { text: string } | { refused: string } {
  return buildCommand(template, { change, ticket, task }, null, locale)
}

export const MAX_NOTE_LENGTH = 8000

export function composeMessage(
  command: string,
  note: string,
  terminal: boolean,
  locale?: Locale
): { text: string } | { refused: string } {
  const tr = createTranslator(locale)
  if (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH) {
    return { refused: tr('applyRefusals.maxNoteLength', { max: MAX_NOTE_LENGTH }) }
  }
  if (CONTROL.test(command) || CONTROL.test(terminal ? note : note.replace(/\n/g, ''))) {
    return { refused: tr(terminal ? 'applyRefusals.terminalSingleLine' : 'applyRefusals.removeControlChars') }
  }
  const text = [command, note.trim()].filter(Boolean).join(terminal ? ' ' : '\n\n')
  return text ? { text } : { refused: tr('applyRefusals.enterMessage') }
}
