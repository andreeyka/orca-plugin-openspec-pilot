import { createTranslator, type Locale, type Translate } from './i18n/index'

export interface TicketRule {
  pattern: RegExp
  key: string
  url: string | null
}

export interface PullRequestRule {
  owner: string
  search: string
}

export type PullRequestsConfig =
  | { mode: 'off' }
  | { mode: 'auto'; provider: 'auto' | 'github' | 'gitlab' }
  | { mode: 'search'; provider: 'github' | 'gitlab'; owner: string | null; search: string }

export interface RunsRule {
  file: string
  folders: string[]
}

export const DEFAULT_RUNS_FILE = 'agent-runs.jsonl'

export interface ProcedureTemplates {
  init: string
  explore: string
  newChange: string
  continueChange: string
  propose: string
  ff: string
  update: string
  apply: string
  task: string
  parallelDispatch: string
  verify: string
  finish: string
}

export interface BoardConfig {
  runs: RunsRule | null
  requiredArtifacts: string[]
  resumeLine: RegExp | null
  ticket: TicketRule | null
  pullRequests: PullRequestRule | null
  pullRequestsConfig: PullRequestsConfig
  procedures: ProcedureTemplates
  apply: string
  finish: string
  task: string
  agent: string
  applyAnywhere: boolean
  exclude: string[]
}

export const CONFIG_FILE = 'board.json'

export const DEFAULT_FINISH_PROMPT =
  'Check whether the OpenSpec change {change} is finished: compare openspec/changes/{change}/tasks.md with the code, the git history and its pull requests, and tick each task that is really done. If every task is done, run /opsx:archive {change}. Otherwise list what is left and stop without starting it.'

export const DEFAULT_PROCEDURES: ProcedureTemplates = {
  init: 'Initialize OpenSpec in this repository with `openspec init --tools none --no-animation` and stop before creating a change.',
  explore:
    '/opsx:explore Plan the change "{change}" on branch "{branch}": inspect the codebase and existing openspec/specs/ first, ask one blocking question at a time with a grounded recommendation, and stop once clear without writing code.',
  newChange: '/opsx:new {change}',
  continueChange: '/opsx:continue {change}',
  propose: '/opsx:propose {change}',
  ff: '/opsx:ff {change}',
  update: '/opsx:update {change}',
  apply: '/opsx:apply {change}',
  task: '/opsx:apply {change} only task {task}',
  parallelDispatch:
    'Dispatch the independent parallel task groups in openspec/changes/{change}/tasks.md across local Orca child worktrees off branch "{branch}", keeping each worker within its declared Files scope, and stop before merging.',
  verify: '/opsx:verify {change}',
  finish: DEFAULT_FINISH_PROMPT
}

export const DEFAULT_CONFIG: BoardConfig = {
  runs: null,
  requiredArtifacts: ['proposal.md', 'design.md', 'tasks.md', 'specs'],
  resumeLine: null,
  ticket: null,
  pullRequests: null,
  pullRequestsConfig: { mode: 'auto', provider: 'auto' },
  procedures: { ...DEFAULT_PROCEDURES },
  apply: DEFAULT_PROCEDURES.apply,
  finish: DEFAULT_PROCEDURES.finish,
  task: DEFAULT_PROCEDURES.task,
  agent: 'claude',
  applyAnywhere: false,
  exclude: []
}

const SAFE_PATH_PART = /^[^/\\\0]+$/
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
const AGENT = /^[a-z][a-z0-9-]{0,31}$/
const PROCEDURE_KEYS: (keyof ProcedureTemplates)[] = [
  'init',
  'explore',
  'newChange',
  'continueChange',
  'propose',
  'ff',
  'update',
  'apply',
  'task',
  'parallelDispatch',
  'verify',
  'finish'
]

type Raw = Record<string, unknown>

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

function compile(source: unknown, field: string, problems: string[], tr: Translate): RegExp | null {
  if (typeof source !== 'string' || source === '') {
    problems.push(tr('configProblems.regexNonEmpty', { field }))
    return null
  }
  try {
    return new RegExp(source, 'm')
  } catch {
    problems.push(tr('configProblems.regexInvalid', { field }))
    return null
  }
}

const isWebUrlTemplate = (value: string): boolean => /^https?:\/\/[^\s]+$/.test(value)

function parseTicket(raw: unknown, problems: string[], tr: Translate): TicketRule | null {
  if (!isObject(raw)) {
    problems.push(tr('configProblems.ticketObject'))
    return null
  }
  const pattern = compile(raw.pattern, 'ticket.pattern', problems, tr)
  if (typeof raw.key !== 'string' || raw.key === '') {
    problems.push(tr('configProblems.ticketKey'))
    return null
  }
  if (raw.url !== undefined && (typeof raw.url !== 'string' || !isWebUrlTemplate(raw.url))) {
    problems.push(tr('configProblems.ticketUrl'))
    return null
  }
  return pattern ? { pattern, key: raw.key, url: typeof raw.url === 'string' ? raw.url : null } : null
}

function parsePullRequestsField(
  raw: unknown,
  problems: string[],
  tr: Translate
): { legacy: PullRequestRule | null; modern: PullRequestsConfig } {
  if (raw === false) {
    return { legacy: null, modern: { mode: 'off' } }
  }
  if (raw === true) {
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  if (!isObject(raw)) {
    problems.push(tr('configProblems.pullRequestsType'))
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  let provider: 'github' | 'gitlab' = 'github'
  if (raw.provider !== undefined) {
    if (raw.provider === 'github' || raw.provider === 'gitlab') {
      provider = raw.provider
    } else {
      problems.push(tr('configProblems.pullRequestsProvider'))
      return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
    }
  }
  if (provider === 'gitlab' && raw.owner === undefined && raw.search === undefined) {
    return { legacy: null, modern: { mode: 'auto', provider: 'gitlab' } }
  }
  let owner: string | null = null
  if (raw.owner !== undefined) {
    if (typeof raw.owner === 'string' && OWNER.test(raw.owner)) {
      owner = raw.owner
    } else {
      problems.push(tr('configProblems.pullRequestsOwner'))
      return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
    }
  } else if (provider === 'github') {
    problems.push(tr('configProblems.pullRequestsOwner'))
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  const search = raw.search === undefined ? '{ticket}' : raw.search
  if (typeof search !== 'string' || !search.includes('{ticket}')) {
    problems.push(tr('configProblems.pullRequestsSearch'))
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  const legacy = provider === 'github' && owner ? { owner, search } : null
  return { legacy, modern: { mode: 'search', provider, owner, search } }
}

const isSafeSegment = (value: string): boolean => SAFE_PATH_PART.test(value) && value !== '.' && value !== '..'

const isSafeFolder = (value: string): boolean => value.split('/').every(isSafeSegment)

function parseRunsRule(raw: unknown, problems: string[], tr: Translate): RunsRule | null {
  if (raw === false) {
    return null
  }
  if (raw === true) {
    return { file: DEFAULT_RUNS_FILE, folders: [] }
  }
  if (!isObject(raw)) {
    problems.push(tr('configProblems.runsType'))
    return null
  }
  let file = DEFAULT_RUNS_FILE
  if (raw.file !== undefined) {
    if (typeof raw.file === 'string' && isSafeSegment(raw.file)) {
      file = raw.file
    } else {
      problems.push(tr('configProblems.runsFile', { defaultFile: DEFAULT_RUNS_FILE }))
    }
  }
  let folders: string[] = []
  if (raw.folders !== undefined) {
    if (isStringList(raw.folders) && raw.folders.every(isSafeFolder)) {
      folders = raw.folders
    } else {
      problems.push(tr('configProblems.runsFolders'))
    }
  }
  return { file, folders }
}

function parseProcedures(raw: unknown, base: ProcedureTemplates, problems: string[], tr: Translate): ProcedureTemplates {
  if (!isObject(raw)) {
    problems.push(tr('configProblems.proceduresObject'))
    return base
  }
  const next: ProcedureTemplates = { ...base }
  for (const [key, value] of Object.entries(raw)) {
    if (!PROCEDURE_KEYS.includes(key as keyof ProcedureTemplates)) {
      problems.push(tr('configProblems.proceduresUnknown', { key }))
      continue
    }
    const typedKey = key as keyof ProcedureTemplates
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(tr('configProblems.proceduresTemplate', { key }))
      continue
    }
    if (typedKey === 'task' && !value.includes('{task}')) {
      problems.push(tr('configProblems.proceduresTaskPlaceholder'))
      continue
    }
    next[typedKey] = value
  }
  return next
}

export function parseConfig(text: string | null, locale?: Locale): { config: BoardConfig; problems: string[] } {
  const tr = createTranslator(locale)
  if (text === null) {
    return { config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } }, problems: [] }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return {
      config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } },
      problems: [tr('configProblems.invalidJson', { file: CONFIG_FILE })]
    }
  }
  if (!isObject(raw)) {
    return {
      config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } },
      problems: [tr('configProblems.notJsonObject', { file: CONFIG_FILE })]
    }
  }
  const problems: string[] = []
  const config: BoardConfig = { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } }

  if (raw.requiredArtifacts !== undefined) {
    if (isStringList(raw.requiredArtifacts) && raw.requiredArtifacts.every((name) => SAFE_PATH_PART.test(name))) {
      config.requiredArtifacts = raw.requiredArtifacts
    } else {
      problems.push(tr('configProblems.requiredArtifacts'))
    }
  }
  if (raw.complete !== undefined) {
    problems.push(tr('configProblems.completeRemoved'))
  }
  if (raw.resumeLine !== undefined) {
    config.resumeLine = compile(raw.resumeLine, 'resumeLine', problems, tr)
  }
  if (raw.ticket !== undefined) {
    config.ticket = parseTicket(raw.ticket, problems, tr)
  }
  if (raw.pullRequests !== undefined) {
    const parsed = parsePullRequestsField(raw.pullRequests, problems, tr)
    config.pullRequests = parsed.legacy
    config.pullRequestsConfig = parsed.modern
  }
  if (raw.apply !== undefined) {
    if (typeof raw.apply === 'string' && raw.apply.trim() !== '') {
      config.apply = raw.apply
      config.procedures.apply = raw.apply
    } else {
      problems.push(tr('configProblems.applyTemplate'))
    }
  }
  if (raw.finish !== undefined) {
    if (typeof raw.finish === 'string' && raw.finish.trim() !== '') {
      config.finish = raw.finish
      config.procedures.finish = raw.finish
    } else {
      problems.push(tr('configProblems.finishTemplate'))
    }
  }
  if (raw.task !== undefined) {
    if (typeof raw.task === 'string' && raw.task.includes('{task}')) {
      config.task = raw.task
      config.procedures.task = raw.task
    } else {
      problems.push(tr('configProblems.taskTemplate'))
    }
  }
  if (raw.procedures !== undefined) {
    config.procedures = parseProcedures(raw.procedures, config.procedures, problems, tr)
    config.apply = config.procedures.apply
    config.finish = config.procedures.finish
    config.task = config.procedures.task
  }
  if (raw.agent !== undefined) {
    if (typeof raw.agent === 'string' && AGENT.test(raw.agent)) {
      config.agent = raw.agent
    } else {
      problems.push(tr('configProblems.agentName'))
    }
  }
  if (raw.applyAnywhere !== undefined) {
    if (typeof raw.applyAnywhere === 'boolean') {
      config.applyAnywhere = raw.applyAnywhere
    } else {
      problems.push(tr('configProblems.applyAnywhere'))
    }
  }
  if (raw.runs !== undefined) {
    config.runs = parseRunsRule(raw.runs, problems, tr)
  }
  if (raw.files !== undefined) {
    const exclude = isObject(raw.files) ? raw.files.exclude : undefined
    if (isStringList(exclude) && exclude.every((name) => SAFE_PATH_PART.test(name))) {
      config.exclude = exclude
    } else {
      problems.push(tr('configProblems.filesExclude'))
    }
  }
  return { config, problems }
}
