import type { PullRequestRule, PullRequestsConfig } from '../openspec/config'
import type { PullRequest, Ticket } from './protocol'

export interface RunOptions {
  cwd?: string
  timeoutMs?: number
  allowNonZeroStdout?: boolean
  /** Variables added to the inherited environment for this command only. */
  env?: Record<string, string>
}

export type Runner = (command: string, args: string[], options?: number | RunOptions) => Promise<string | null>

export type HostingProvider = 'github' | 'gitlab'

export interface BranchPullRequestQuery {
  workspacePath: string
  branch: string | null
  ticket: Ticket | null
  config: PullRequestsConfig
  fresh?: boolean
}

export interface BranchPullRequestResult {
  pullRequests: PullRequest[] | null
  unknown: boolean
}

export interface RememberedBranchPullRequests extends BranchPullRequestResult {
  pending: boolean
}

export const CACHE_MS = 300_000
export const TICKETS_PER_SEARCH = 6
export const PARALLEL_SEARCHES = 3
export const GH_TIMEOUT_MS = 10_000
export const FAILURE_MS = 60_000
const REMOTE_TIMEOUT_MS = 5_000
const RESULTS_PER_SEARCH = '100'
const BRANCH_LIST_LIMIT = '20'
const GITLAB_SEARCH_LIMIT = '50'
const STATES = new Set(['open', 'closed', 'merged'])
const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'develop', 'trunk', 'HEAD'])
const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029)
const CONTROL = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}]`)
const GITHUB_HOST = /(^|[.-])github([.-]|$)/

const isHttpUrl = (value: string): boolean => value.startsWith('https://') || value.startsWith('http://')

interface Found {
  number?: unknown
  state?: unknown
  isDraft?: unknown
  title?: unknown
  url?: unknown
  repository?: { nameWithOwner?: unknown }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function mentionsKey(text: string, key: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9])${escape(key)}(?![0-9A-Za-z])`, 'i').test(text)
}

export function parseSearch(json: string): PullRequest[] | null {
  let rows: unknown
  try {
    rows = JSON.parse(json)
  } catch {
    return null
  }
  if (!Array.isArray(rows)) {
    return null
  }
  return (rows as Found[]).flatMap((row): PullRequest[] => {
    const { number, state, title, url } = row
    const repository = row.repository?.nameWithOwner
    if (
      typeof number !== 'number' ||
      typeof state !== 'string' ||
      !STATES.has(state) ||
      typeof title !== 'string' ||
      typeof url !== 'string' ||
      !url.startsWith('https://') ||
      typeof repository !== 'string'
    ) {
      return []
    }
    return [{ repository, number, state: state as PullRequest['state'], draft: row.isDraft === true, title, url }]
  })
}

export function pullRequestsOf(found: PullRequest[], ticket: string): PullRequest[] {
  return found
    .filter((pr) => mentionsKey(pr.title, ticket))
    .sort((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number)
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size))
  }
  return result
}

export function pullRequestFinder(run: Runner, now: () => number = Date.now) {
  const cache = new Map<string, { at: number; value: PullRequest[] }>()
  const failedAt = new Map<string, number>()
  const keyOf = (rule: PullRequestRule, ticket: string): string => `${rule.owner}\n${ticket}`

  async function search(rule: PullRequestRule, tickets: string[]): Promise<PullRequest[] | null> {
    const query = rule.search.replaceAll('{ticket}', tickets.join(' OR '))
    const output = await run(
      'gh',
      [
        'search',
        'prs',
        '--owner',
        rule.owner,
        '--json',
        'repository,number,state,isDraft,title,url',
        '--limit',
        RESULTS_PER_SEARCH,
        '--',
        query
      ],
      GH_TIMEOUT_MS
    )
    return output === null ? null : parseSearch(output)
  }

  const lookedUp = (rule: PullRequestRule, unique: string[]): Map<string, PullRequest[] | null> =>
    new Map(unique.map((ticket) => [ticket, cache.get(keyOf(rule, ticket))?.value ?? null]))

  async function searchGroup(rule: PullRequestRule, group: string[]): Promise<void> {
    const found = await search(rule, group)
    for (const ticket of group) {
      if (found === null) {
        failedAt.set(keyOf(rule, ticket), now())
      } else {
        failedAt.delete(keyOf(rule, ticket))
        cache.set(keyOf(rule, ticket), { at: now(), value: pullRequestsOf(found, ticket) })
      }
    }
  }

  const needsSearch = (rule: PullRequestRule, ticket: string, fresh: boolean): boolean => {
    const key = keyOf(rule, ticket)
    const cached = cache.get(key)
    const failed = failedAt.get(key)
    if (fresh) {
      return true
    }
    if (failed !== undefined && now() - failed < FAILURE_MS) {
      return false
    }
    return !cached || now() - cached.at >= CACHE_MS
  }

  const find = async (rule: PullRequestRule, tickets: string[], fresh = false): Promise<Map<string, PullRequest[] | null>> => {
    const unique = [...new Set(tickets)]
    const queue = chunks(
      unique.filter((ticket) => needsSearch(rule, ticket, fresh)),
      TICKETS_PER_SEARCH
    )
    const lane = async (): Promise<void> => {
      for (let group = queue.shift(); group; group = queue.shift()) {
        await searchGroup(rule, group)
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_SEARCHES, queue.length) }, lane))
    return lookedUp(rule, unique)
  }

  const remembered = (rule: PullRequestRule, tickets: string[]): Map<string, PullRequest[] | null> =>
    lookedUp(rule, [...new Set(tickets)])

  return Object.assign(find, { remembered })
}

interface RemoteInfo {
  host: string
  repoSlug: string
}

function parseRemote(remoteUrl: string | null): RemoteInfo | null {
  if (!remoteUrl) {
    return null
  }
  const trimmed = remoteUrl.trim()
  if (!trimmed || /\s/.test(trimmed)) {
    return null
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (!['https:', 'http:', 'ssh:', 'git:'].includes(parsed.protocol)) {
        return null
      }
      const host = parsed.hostname.toLowerCase()
      const repoSlug = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
      if (!host || !repoSlug || !repoSlug.includes('/')) {
        return null
      }
      return { host, repoSlug }
    } catch {
      return null
    }
  }
  const scp = /^(?:[^@/:]+@)?([A-Za-z0-9.-]+):\/?(.+)$/.exec(trimmed)
  if (!scp) {
    return null
  }
  const host = scp[1].toLowerCase()
  const rawPath = scp[2]
  if (host.length <= 1 || rawPath.includes('\\')) {
    return null
  }
  const repoSlug = rawPath.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  if (!repoSlug || !repoSlug.includes('/')) {
    return null
  }
  return { host, repoSlug }
}

export function repoSlugFromRemote(remoteUrl: string | null): string {
  return parseRemote(remoteUrl)?.repoSlug ?? ''
}

export function detectProviderFromRemote(remoteUrl: string | null): HostingProvider | null {
  const parsed = parseRemote(remoteUrl)
  if (!parsed) {
    return null
  }
  if (parsed.host === 'github.com' || parsed.host.endsWith('.github.com') || GITHUB_HOST.test(parsed.host)) {
    return 'github'
  }
  return 'gitlab'
}

interface GithubBranchRow {
  number?: unknown
  state?: unknown
  isDraft?: unknown
  title?: unknown
  url?: unknown
  repository?: { nameWithOwner?: unknown } | null
  headRepository?: { name?: unknown } | null
  headRepositoryOwner?: { login?: unknown } | null
}

interface GitlabMrRow {
  iid?: unknown
  state?: unknown
  draft?: unknown
  work_in_progress?: unknown
  title?: unknown
  web_url?: unknown
  references?: { full?: unknown } | null
}

function normalizeGitlabState(state: string): PullRequest['state'] | null {
  const lower = state.toLowerCase()
  if (lower === 'opened' || lower === 'open') {
    return 'open'
  }
  if (lower === 'merged' || lower === 'closed') {
    return lower
  }
  return null
}

function parseGitlabRepo(fullRef: unknown, fallbackRepo: string): string {
  if (typeof fullRef === 'string') {
    const bang = fullRef.indexOf('!')
    if (bang > 0) {
      return fullRef.slice(0, bang)
    }
  }
  return fallbackRepo
}

export function parseBranchPullRequests(
  provider: HostingProvider,
  json: string,
  fallbackRepo: string
): PullRequest[] | null {
  let rows: unknown
  try {
    rows = JSON.parse(json)
  } catch {
    return null
  }
  if (!Array.isArray(rows)) {
    return null
  }
  if (provider === 'github') {
    return rows.flatMap((entry): PullRequest[] => {
      if (!entry || typeof entry !== 'object') {
        return []
      }
      const row = entry as GithubBranchRow
      const { number, state, title, url } = row
      if (
        typeof number !== 'number' ||
        !Number.isFinite(number) ||
        typeof state !== 'string' ||
        typeof title !== 'string' ||
        typeof url !== 'string' ||
        !isHttpUrl(url)
      ) {
        return []
      }
      const normalizedState = state.toLowerCase()
      if (!STATES.has(normalizedState)) {
        return []
      }
      const fromRepo =
        typeof row.repository?.nameWithOwner === 'string' && row.repository.nameWithOwner !== ''
          ? row.repository.nameWithOwner
          : null
      const fromHead =
        typeof row.headRepositoryOwner?.login === 'string' &&
        row.headRepositoryOwner.login !== '' &&
        typeof row.headRepository?.name === 'string' &&
        row.headRepository.name !== ''
          ? `${row.headRepositoryOwner.login}/${row.headRepository.name}`
          : null
      const repository = fromRepo ?? fromHead ?? fallbackRepo
      return [
        {
          repository,
          number,
          state: normalizedState as PullRequest['state'],
          draft: row.isDraft === true,
          title,
          url
        }
      ]
    })
  }
  return rows.flatMap((entry): PullRequest[] => {
    if (!entry || typeof entry !== 'object') {
      return []
    }
    const row = entry as GitlabMrRow
    const { iid, state, title, web_url: url } = row
    if (
      typeof iid !== 'number' ||
      !Number.isFinite(iid) ||
      typeof state !== 'string' ||
      typeof title !== 'string' ||
      typeof url !== 'string' ||
      !isHttpUrl(url)
    ) {
      return []
    }
    const normalizedState = normalizeGitlabState(state)
    if (!normalizedState) {
      return []
    }
    const repository = parseGitlabRepo(row.references?.full, fallbackRepo)
    return [
      {
        repository,
        number: iid,
        state: normalizedState,
        draft: row.draft === true || row.work_in_progress === true,
        title,
        url
      }
    ]
  })
}

function normalizeBranchForLookup(branch: string | null): string | null {
  if (!branch || CONTROL.test(branch)) {
    return null
  }
  const cleaned = branch.trim().replace(/^refs\/heads\//, '')
  if (!cleaned || cleaned.startsWith('-') || DEFAULT_BASE_BRANCHES.has(cleaned)) {
    return null
  }
  return cleaned
}

export function branchPullRequestFinder(run: Runner, now: () => number = Date.now) {
  const cache = new Map<string, { at: number; value: PullRequest[] }>()
  const failedAt = new Map<string, number>()

  const keyOf = (query: Omit<BranchPullRequestQuery, 'fresh'>, safeBranch: string | null): string => {
    const { workspacePath, ticket, config } = query
    if (config.mode === 'off') {
      return `${workspacePath}\noff`
    }
    const extra = config.mode === 'search' ? `${config.owner ?? ''}\n${config.search}` : ''
    return `${workspacePath}\n${config.mode}\n${config.provider}\n${extra}\n${safeBranch ?? ''}\n${ticket?.key ?? ''}`
  }

  const isActiveSearch = (query: Omit<BranchPullRequestQuery, 'fresh'>): boolean =>
    query.config.mode === 'search' &&
    query.ticket !== null &&
    (query.config.provider === 'gitlab' || query.config.owner !== null)

  const canLookup = (query: Omit<BranchPullRequestQuery, 'fresh'>, safeBranch: string | null): boolean => {
    if (query.config.mode === 'off') {
      return false
    }
    if (isActiveSearch(query)) {
      return true
    }
    return safeBranch !== null
  }

  const inFailureCooldown = (key: string): boolean => {
    const failed = failedAt.get(key)
    return failed !== undefined && now() - failed < FAILURE_MS
  }

  const hasFreshCache = (key: string): boolean => {
    const cached = cache.get(key)
    return cached !== undefined && now() - cached.at < CACHE_MS
  }

  async function lookupByBranch(
    workspacePath: string,
    provider: HostingProvider,
    branch: string,
    fallbackRepo: string
  ): Promise<PullRequest[] | null> {
    if (provider === 'github') {
      const output = await run(
        'gh',
        [
          'pr',
          'list',
          '--head',
          branch,
          '--state',
          'all',
          '--limit',
          BRANCH_LIST_LIMIT,
          '--json',
          'number,state,isDraft,title,url,headRepository,headRepositoryOwner'
        ],
        { cwd: workspacePath, timeoutMs: GH_TIMEOUT_MS }
      )
      return output === null ? null : parseBranchPullRequests('github', output, fallbackRepo)
    }
    const output = await run(
      'glab',
      ['mr', 'list', '--source-branch', branch, '--all', '--per-page', BRANCH_LIST_LIMIT, '-F', 'json'],
      { cwd: workspacePath, timeoutMs: GH_TIMEOUT_MS }
    )
    return output === null ? null : parseBranchPullRequests('gitlab', output, fallbackRepo)
  }

  async function lookupBySearch(
    workspacePath: string,
    config: Extract<PullRequestsConfig, { mode: 'search' }>,
    ticket: Ticket
  ): Promise<PullRequest[] | null> {
    const searchQuery = config.search.replaceAll('{ticket}', ticket.key)
    if (CONTROL.test(searchQuery) || CONTROL.test(ticket.key)) {
      return null
    }
    if (config.provider === 'github') {
      if (!config.owner) {
        return null
      }
      const output = await run(
        'gh',
        [
          'search',
          'prs',
          '--owner',
          config.owner,
          '--json',
          'repository,number,state,isDraft,title,url',
          '--limit',
          RESULTS_PER_SEARCH,
          '--',
          searchQuery
        ],
        { cwd: workspacePath, timeoutMs: GH_TIMEOUT_MS }
      )
      const parsed = output === null ? null : parseSearch(output)
      return parsed === null ? null : pullRequestsOf(parsed, ticket.key)
    }
    if (searchQuery.trim().startsWith('-')) {
      return null
    }
    const output = await run(
      'glab',
      ['mr', 'list', '--search', searchQuery, '--all', '--per-page', GITLAB_SEARCH_LIMIT, '-F', 'json'],
      { cwd: workspacePath, timeoutMs: GH_TIMEOUT_MS }
    )
    const parsed = output === null ? null : parseBranchPullRequests('gitlab', output, '')
    return parsed === null ? null : pullRequestsOf(parsed, ticket.key)
  }

  const remembered = (query: Omit<BranchPullRequestQuery, 'fresh'>): RememberedBranchPullRequests => {
    const safeBranch = normalizeBranchForLookup(query.branch)
    if (!canLookup(query, safeBranch)) {
      return { pullRequests: null, unknown: false, pending: false }
    }
    const key = keyOf(query, safeBranch)
    const cached = cache.get(key)
    const unknown = isActiveSearch(query) && cached === undefined
    if (inFailureCooldown(key) || hasFreshCache(key)) {
      return { pullRequests: cached?.value ?? null, unknown, pending: false }
    }
    return { pullRequests: cached?.value ?? null, unknown, pending: true }
  }

  const find = async (query: BranchPullRequestQuery): Promise<BranchPullRequestResult> => {
    const { workspacePath, ticket, config, fresh = false } = query
    const safeBranch = normalizeBranchForLookup(query.branch)
    if (!canLookup(query, safeBranch)) {
      return { pullRequests: null, unknown: false }
    }
    const key = keyOf(query, safeBranch)
    const cached = cache.get(key)
    const searchMode = isActiveSearch(query)
    if (!fresh && (inFailureCooldown(key) || hasFreshCache(key))) {
      return { pullRequests: cached?.value ?? null, unknown: searchMode && cached === undefined }
    }

    let found: PullRequest[] | null = null
    if (config.mode === 'search' && ticket !== null && (config.provider === 'gitlab' || config.owner !== null)) {
      found = await lookupBySearch(workspacePath, config, ticket)
    } else if (safeBranch !== null && config.mode !== 'off') {
      let provider: HostingProvider | null = config.provider === 'auto' ? null : config.provider
      let fallbackRepo = ''
      if (provider === null) {
        const remote = await run('git', ['remote', 'get-url', 'origin'], {
          cwd: workspacePath,
          timeoutMs: REMOTE_TIMEOUT_MS
        })
        provider = detectProviderFromRemote(remote)
        fallbackRepo = repoSlugFromRemote(remote)
      }
      if (provider !== null) {
        found = await lookupByBranch(workspacePath, provider, safeBranch, fallbackRepo)
      }
    }

    if (found === null) {
      failedAt.set(key, now())
      return { pullRequests: cached?.value ?? null, unknown: searchMode && cached === undefined }
    }
    failedAt.delete(key)
    cache.set(key, { at: now(), value: found })
    return { pullRequests: found, unknown: false }
  }

  return Object.assign(find, { find, remembered })
}
