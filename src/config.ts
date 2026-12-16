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

function compile(source: unknown, field: string, problems: string[]): RegExp | null {
  if (typeof source !== 'string' || source === '') {
    problems.push(`${field} must be a non-empty regular expression`)
    return null
  }
  try {
    return new RegExp(source, 'm')
  } catch {
    problems.push(`${field} is not a valid regular expression`)
    return null
  }
}

const isWebUrlTemplate = (value: string): boolean => /^https?:\/\/[^\s]+$/.test(value)

function parseTicket(raw: unknown, problems: string[]): TicketRule | null {
  if (!isObject(raw)) {
    problems.push('ticket must be an object with pattern and key')
    return null
  }
  const pattern = compile(raw.pattern, 'ticket.pattern', problems)
  if (typeof raw.key !== 'string' || raw.key === '') {
    problems.push('ticket.key must be a non-empty string such as "PROJ-$1"')
    return null
  }
  if (raw.url !== undefined && (typeof raw.url !== 'string' || !isWebUrlTemplate(raw.url))) {
    problems.push('ticket.url must be an http(s) address containing {ticket}')
    return null
  }
  return pattern ? { pattern, key: raw.key, url: typeof raw.url === 'string' ? raw.url : null } : null
}

function parsePullRequestsField(
  raw: unknown,
  problems: string[]
): { legacy: PullRequestRule | null; modern: PullRequestsConfig } {
  if (raw === false) {
    return { legacy: null, modern: { mode: 'off' } }
  }
  if (raw === true) {
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  if (!isObject(raw)) {
    problems.push('pullRequests must be true, false, or an object configuring provider, owner, or search')
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  let provider: 'github' | 'gitlab' = 'github'
  if (raw.provider !== undefined) {
    if (raw.provider === 'github' || raw.provider === 'gitlab') {
      provider = raw.provider
    } else {
      problems.push('pullRequests.provider must be "github" or "gitlab"')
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
      problems.push('pullRequests.owner must be a GitHub user or organisation name')
      return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
    }
  } else if (provider === 'github') {
    problems.push('pullRequests.owner must be a GitHub user or organisation name')
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  const search = raw.search === undefined ? '{ticket}' : raw.search
  if (typeof search !== 'string' || !search.includes('{ticket}')) {
    problems.push('pullRequests.search must contain {ticket}')
    return { legacy: null, modern: { mode: 'auto', provider: 'auto' } }
  }
  const legacy = provider === 'github' && owner ? { owner, search } : null
  return { legacy, modern: { mode: 'search', provider, owner, search } }
}

const isSafeSegment = (value: string): boolean => SAFE_PATH_PART.test(value) && value !== '.' && value !== '..'

const isSafeFolder = (value: string): boolean => value.split('/').every(isSafeSegment)

function parseRunsRule(raw: unknown, problems: string[]): RunsRule | null {
  if (raw === false) {
    return null
  }
  if (raw === true) {
    return { file: DEFAULT_RUNS_FILE, folders: [] }
  }
  if (!isObject(raw)) {
    problems.push('runs must be true or an object with file and folders')
    return null
  }
  let file = DEFAULT_RUNS_FILE
  if (raw.file !== undefined) {
    if (typeof raw.file === 'string' && isSafeSegment(raw.file)) {
      file = raw.file
    } else {
      problems.push(`runs.file must be one file name inside a change, such as "${DEFAULT_RUNS_FILE}"`)
    }
  }
  let folders: string[] = []
  if (raw.folders !== undefined) {
    if (isStringList(raw.folders) && raw.folders.every(isSafeFolder)) {
      folders = raw.folders
    } else {
      problems.push('runs.folders must be a list of folders inside the workspace, such as "tmp/agent-runs"')
    }
  }
  return { file, folders }
}

function parseProcedures(raw: unknown, base: ProcedureTemplates, problems: string[]): ProcedureTemplates {
  if (!isObject(raw)) {
    problems.push('procedures must be an object mapping procedure names to non-empty command templates')
    return base
  }
  const next: ProcedureTemplates = { ...base }
  for (const [key, value] of Object.entries(raw)) {
    if (!PROCEDURE_KEYS.includes(key as keyof ProcedureTemplates)) {
      problems.push(`procedures.${key} is not a known procedure name`)
      continue
    }
    const typedKey = key as keyof ProcedureTemplates
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(`procedures.${key} must be a non-empty command template`)
      continue
    }
    if (typedKey === 'task' && !value.includes('{task}')) {
      problems.push('procedures.task must contain {task}')
      continue
    }
    next[typedKey] = value
  }
  return next
}

export function parseConfig(text: string | null): { config: BoardConfig; problems: string[] } {
  if (text === null) {
    return { config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } }, problems: [] }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return {
      config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } },
      problems: [`${CONFIG_FILE} is not valid JSON; using the defaults`]
    }
  }
  if (!isObject(raw)) {
    return {
      config: { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } },
      problems: [`${CONFIG_FILE} must hold a JSON object; using the defaults`]
    }
  }
  const problems: string[] = []
  const config: BoardConfig = { ...DEFAULT_CONFIG, procedures: { ...DEFAULT_PROCEDURES } }

  if (raw.requiredArtifacts !== undefined) {
    if (isStringList(raw.requiredArtifacts) && raw.requiredArtifacts.every((name) => SAFE_PATH_PART.test(name))) {
      config.requiredArtifacts = raw.requiredArtifacts
    } else {
      problems.push('requiredArtifacts must be a list of file or folder names inside a change')
    }
  }
  if (raw.complete !== undefined) {
    problems.push('complete is no longer read: a change is Complete once every task is ticked and no pull request is open')
  }
  if (raw.resumeLine !== undefined) {
    config.resumeLine = compile(raw.resumeLine, 'resumeLine', problems)
  }
  if (raw.ticket !== undefined) {
    config.ticket = parseTicket(raw.ticket, problems)
  }
  if (raw.pullRequests !== undefined) {
    const parsed = parsePullRequestsField(raw.pullRequests, problems)
    config.pullRequests = parsed.legacy
    config.pullRequestsConfig = parsed.modern
  }
  if (raw.apply !== undefined) {
    if (typeof raw.apply === 'string' && raw.apply.trim() !== '') {
      config.apply = raw.apply
      config.procedures.apply = raw.apply
    } else {
      problems.push('apply must be a non-empty command such as "/opsx:apply {change}"')
    }
  }
  if (raw.finish !== undefined) {
    if (typeof raw.finish === 'string' && raw.finish.trim() !== '') {
      config.finish = raw.finish
      config.procedures.finish = raw.finish
    } else {
      problems.push('finish must be a non-empty command or prompt, such as "/opsx:archive {change}"')
    }
  }
  if (raw.task !== undefined) {
    if (typeof raw.task === 'string' && raw.task.includes('{task}')) {
      config.task = raw.task
      config.procedures.task = raw.task
    } else {
      problems.push('task must be a command containing {task}, such as "/opsx:apply {change} only task {task}"')
    }
  }
  if (raw.procedures !== undefined) {
    config.procedures = parseProcedures(raw.procedures, config.procedures, problems)
    config.apply = config.procedures.apply
    config.finish = config.procedures.finish
    config.task = config.procedures.task
  }
  if (raw.agent !== undefined) {
    if (typeof raw.agent === 'string' && AGENT.test(raw.agent)) {
      config.agent = raw.agent
    } else {
      problems.push('agent must be the name of an agent Orca starts, such as "claude" or "codex"')
    }
  }
  if (raw.applyAnywhere !== undefined) {
    if (typeof raw.applyAnywhere === 'boolean') {
      config.applyAnywhere = raw.applyAnywhere
    } else {
      problems.push('applyAnywhere must be true or false')
    }
  }
  if (raw.runs !== undefined) {
    config.runs = parseRunsRule(raw.runs, problems)
  }
  if (raw.files !== undefined) {
    const exclude = isObject(raw.files) ? raw.files.exclude : undefined
    if (isStringList(exclude) && exclude.every((name) => SAFE_PATH_PART.test(name))) {
      config.exclude = exclude
    } else {
      problems.push('files.exclude must be a list of folder names')
    }
  }
  return { config, problems }
}
