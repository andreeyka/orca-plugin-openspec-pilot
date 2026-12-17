import { assert, test } from 'orca/testing'
import {
  branchPullRequestFinder,
  CACHE_MS,
  detectProviderFromRemote,
  FAILURE_MS,
  GH_TIMEOUT_MS,
  mentionsKey as mentionsTicket,
  PARALLEL_SEARCHES,
  parseBranchPullRequests,
  parseSearch,
  pullRequestFinder,
  pullRequestsOf,
  repoSlugFromRemote,
  TICKETS_PER_SEARCH,
  type RunOptions
} from '../../src/shared/pull-requests'

const row = (number: number, title: string, state = 'open') => ({
  number,
  state,
  isDraft: false,
  title,
  url: `https://github.com/example-org/app/pull/${number}`,
  repository: { nameWithOwner: 'example-org/app' }
})

const rule = { owner: 'example-org', search: '{ticket} in:title' }

test('a ticket matches as a whole key, never as a prefix of a longer one', () => {
  assert.equal(mentionsTicket('PROJ-7: dark mode', 'PROJ-7'), true)
  assert.equal(mentionsTicket('Fix (proj-7) toggle', 'PROJ-7'), true)
  assert.equal(mentionsTicket('PROJ-71: other work', 'PROJ-7'), false)
  assert.equal(mentionsTicket('XPROJ-7 other', 'PROJ-7'), false)
})

test('search rows are validated, then split by the ticket their title names', () => {
  const found = parseSearch(
    JSON.stringify([
      row(2, 'PROJ-7: theme tokens', 'merged'),
      row(1, 'PROJ-7: dark mode'),
      row(3, 'PROJ-71: unrelated'),
      { ...row(4, 'PROJ-7: bad url'), url: 'javascript:alert(1)' },
      { ...row(5, 'PROJ-7: odd state'), state: 'weird' }
    ])
  )
  assert.deepEqual(
    pullRequestsOf(found ?? [], 'PROJ-7').map((pr) => [pr.number, pr.state]),
    [
      [1, 'open'],
      [2, 'merged']
    ]
  )
  assert.deepEqual(pullRequestsOf(found ?? [], 'PROJ-71').map((pr) => pr.number), [3])
  assert.equal(parseSearch('not json'), null)
})

test('one search covers up to six tickets, and the cache spares the next look', async () => {
  const queries: string[] = []
  let clock = 0
  const find = pullRequestFinder(
    async (_command, args) => {
      queries.push(args[args.length - 1])
      return JSON.stringify([row(1, 'PROJ-1: one'), row(8, 'PROJ-8: eight')])
    },
    () => clock
  )
  const tickets = Array.from({ length: TICKETS_PER_SEARCH + 2 }, (_, index) => `PROJ-${index + 1}`)
  const found = await find(rule, tickets)
  assert.equal(queries.length, 2)
  assert.equal(queries[0], 'PROJ-1 OR PROJ-2 OR PROJ-3 OR PROJ-4 OR PROJ-5 OR PROJ-6 in:title')
  assert.deepEqual(found.get('PROJ-1')?.map((pr) => pr.number), [1])
  assert.deepEqual(found.get('PROJ-8')?.map((pr) => pr.number), [8])
  assert.deepEqual(found.get('PROJ-2'), [])

  await find(rule, tickets)
  assert.equal(queries.length, 2)
  clock = CACHE_MS
  await find(rule, tickets)
  assert.equal(queries.length, 4)
  await find(rule, tickets, true)
  assert.equal(queries.length, 6)
})

test('a failed search keeps what the last one found', async () => {
  let fail = false
  let clock = 0
  const find = pullRequestFinder(
    async () => (fail ? null : JSON.stringify([row(1, 'PROJ-1: one')])),
    () => clock
  )
  assert.deepEqual((await find(rule, ['PROJ-1'])).get('PROJ-1')?.length, 1)
  fail = true
  clock = CACHE_MS
  assert.deepEqual((await find(rule, ['PROJ-1'])).get('PROJ-1')?.length, 1)
  assert.equal((await find(rule, ['PROJ-2'])).get('PROJ-2'), null)
})

test('searches run in parallel up to the cap, each with the gh timeout', async () => {
  let running = 0
  let peak = 0
  const timeouts: (number | undefined)[] = []
  const find = pullRequestFinder(async (_command, _args, options) => {
    timeouts.push(typeof options === 'number' ? options : options?.timeoutMs)
    running += 1
    peak = Math.max(peak, running)
    await new Promise((resolve) => setTimeout(resolve, 5))
    running -= 1
    return '[]'
  })
  const tickets = Array.from({ length: TICKETS_PER_SEARCH * (PARALLEL_SEARCHES + 2) }, (_, index) => `PROJ-${index + 1}`)
  await find(rule, tickets)
  assert.equal(timeouts.length, PARALLEL_SEARCHES + 2)
  assert.equal(peak, PARALLEL_SEARCHES)
  assert.deepEqual([...new Set(timeouts)], [GH_TIMEOUT_MS])
})

test('a search that hits its timeout answers null and leaves the tickets unknown', async () => {
  const find = pullRequestFinder(async () => null)
  const found = await find(rule, ['PROJ-1', 'PROJ-2'])
  assert.equal(found.get('PROJ-1'), null)
  assert.equal(found.get('PROJ-2'), null)
})

test('a failed search is not repeated for a minute, a fresh look repeats it', async () => {
  let calls = 0
  let clock = 0
  const find = pullRequestFinder(
    async () => {
      calls += 1
      return null
    },
    () => clock
  )
  await find(rule, ['PROJ-1'])
  await find(rule, ['PROJ-1'])
  assert.equal(calls, 1)
  clock = FAILURE_MS - 1
  await find(rule, ['PROJ-1'])
  assert.equal(calls, 1)
  clock = FAILURE_MS
  await find(rule, ['PROJ-1'])
  assert.equal(calls, 2)
  await find(rule, ['PROJ-1'], true)
  assert.equal(calls, 3)
})

test('remembered answers from the cache without a search', async () => {
  let calls = 0
  const find = pullRequestFinder(async () => {
    calls += 1
    return JSON.stringify([row(1, 'PROJ-1: one')])
  })
  assert.equal(find.remembered(rule, ['PROJ-1']).get('PROJ-1'), null)
  await find(rule, ['PROJ-1'])
  assert.equal(find.remembered(rule, ['PROJ-1']).get('PROJ-1')?.length, 1)
  assert.equal(calls, 1)
})

test('detectProviderFromRemote distinguishes GitHub, GitLab, self-hosted remotes, and invalid URLs', () => {
  assert.equal(detectProviderFromRemote('https://github.com/example-org/app.git'), 'github')
  assert.equal(detectProviderFromRemote('git@github.com:example-org/app.git'), 'github')
  assert.equal(detectProviderFromRemote('ssh://git@sub.github.com/example-org/app.git'), 'github')
  assert.equal(detectProviderFromRemote('https://github.example.com/example-org/app'), 'github')
  assert.equal(detectProviderFromRemote('https://gitlab.com/team/service.git'), 'gitlab')
  assert.equal(detectProviderFromRemote('git@git.example.com:team/service.git'), 'gitlab')
  assert.equal(detectProviderFromRemote('ssh://git@gitlab.example.com:2222/group/sub/service.git'), 'gitlab')
  assert.equal(detectProviderFromRemote(null), null)
  assert.equal(detectProviderFromRemote('   '), null)
  assert.equal(detectProviderFromRemote('/local/path/repo.git'), null)
  assert.equal(detectProviderFromRemote('file:///tmp/repo.git'), null)
  assert.equal(detectProviderFromRemote('https://github.com'), null)

  assert.equal(repoSlugFromRemote('git@git.example.com:team/service.git'), 'team/service')
  assert.equal(repoSlugFromRemote('https://github.com/example-org/app.git'), 'example-org/app')
  assert.equal(repoSlugFromRemote('ssh://git@gitlab.example.com:2222/group/sub/service.git'), 'group/sub/service')
})

test('parseBranchPullRequests normalizes GitHub PRs and GitLab MRs and skips invalid rows', () => {
  const gh = parseBranchPullRequests(
    'github',
    JSON.stringify([
      {
        number: 12,
        state: 'OPEN',
        isDraft: true,
        title: 'PROJ-42: webhooks',
        url: 'https://github.com/example-org/app/pull/12',
        headRepository: { name: 'app' },
        headRepositoryOwner: { login: 'example-org' }
      },
      {
        number: 9,
        state: 'MERGED',
        isDraft: false,
        title: 'PROJ-42: earlier work',
        url: 'https://github.com/example-org/app/pull/9'
      },
      {
        number: 13,
        state: 'CLOSED',
        isDraft: false,
        title: 'bad url',
        url: 'javascript:alert(1)'
      },
      {
        number: 14,
        state: 'WEIRD',
        isDraft: false,
        title: 'bad state',
        url: 'https://github.com/example-org/app/pull/14'
      }
    ]),
    'example-org/fallback'
  )
  assert.deepEqual(gh, [
    {
      repository: 'example-org/app',
      number: 12,
      state: 'open',
      draft: true,
      title: 'PROJ-42: webhooks',
      url: 'https://github.com/example-org/app/pull/12'
    },
    {
      repository: 'example-org/fallback',
      number: 9,
      state: 'merged',
      draft: false,
      title: 'PROJ-42: earlier work',
      url: 'https://github.com/example-org/app/pull/9'
    }
  ])

  const gl = parseBranchPullRequests(
    'gitlab',
    JSON.stringify([
      {
        iid: 21,
        state: 'opened',
        draft: false,
        work_in_progress: true,
        title: 'Draft: PROJ-42 webhooks',
        web_url: 'https://git.example.com/team/service/-/merge_requests/21',
        references: { full: 'team/service!21' }
      },
      {
        iid: 22,
        state: 'merged',
        draft: false,
        title: 'PROJ-42 cleanup',
        web_url: 'http://git.example.com/team/service/-/merge_requests/22'
      },
      {
        iid: 23,
        state: 'closed',
        draft: true,
        title: 'old attempt',
        web_url: 'https://git.example.com/team/service/-/merge_requests/23',
        references: { full: '!23' }
      },
      {
        iid: 24,
        state: 'opened',
        title: 'bad url',
        web_url: 'ftp://git.example.com/mr/24'
      }
    ]),
    'team/fallback'
  )
  assert.deepEqual(gl, [
    {
      repository: 'team/service',
      number: 21,
      state: 'open',
      draft: true,
      title: 'Draft: PROJ-42 webhooks',
      url: 'https://git.example.com/team/service/-/merge_requests/21'
    },
    {
      repository: 'team/fallback',
      number: 22,
      state: 'merged',
      draft: false,
      title: 'PROJ-42 cleanup',
      url: 'http://git.example.com/team/service/-/merge_requests/22'
    },
    {
      repository: 'team/fallback',
      number: 23,
      state: 'closed',
      draft: true,
      title: 'old attempt',
      url: 'https://git.example.com/team/service/-/merge_requests/23'
    }
  ])

  assert.equal(parseBranchPullRequests('github', 'not json', 'org/repo'), null)
  assert.equal(parseBranchPullRequests('gitlab', '{"not":"array"}', 'org/repo'), null)
})

test('branchPullRequestFinder skips all commands when off, on base branches, or for unsafe branch names', async () => {
  const calls: string[] = []
  const finder = branchPullRequestFinder(async (command, args) => {
    calls.push(`${command} ${args.join(' ')}`)
    return '[]'
  })

  const offQuery = {
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: { key: 'PROJ-42', url: null },
    config: { mode: 'off' as const }
  }
  assert.deepEqual(finder.remembered(offQuery), { pullRequests: null, unknown: false, pending: false })
  assert.deepEqual(await finder.find(offQuery), { pullRequests: null, unknown: false })

  for (const branch of [null, '', 'main', 'master', 'develop', 'trunk', 'HEAD', 'refs/heads/main', '-head', '--all', 'feat/\nbad']) {
    const query = {
      workspacePath: '/repo',
      branch,
      ticket: null,
      config: { mode: 'auto' as const, provider: 'auto' as const }
    }
    assert.deepEqual(finder.remembered(query), { pullRequests: null, unknown: false, pending: false }, String(branch))
    assert.deepEqual(await finder.find(query), { pullRequests: null, unknown: false }, String(branch))
  }
  assert.deepEqual(calls, [])
})

test('branchPullRequestFinder queries gh pr list on GitHub remotes and caches results', async () => {
  const calls: { command: string; args: string[]; options?: number | RunOptions }[] = []
  let clock = 0
  const finder = branchPullRequestFinder(
    async (command, args, options) => {
      calls.push({ command, args, options })
      if (command === 'git') {
        return 'https://github.com/example-org/app.git\n'
      }
      return JSON.stringify([
        {
          number: 42,
          state: 'OPEN',
          isDraft: false,
          title: 'PROJ-42: webhooks',
          url: 'https://github.com/example-org/app/pull/42',
          headRepository: { name: 'app' },
          headRepositoryOwner: { login: 'example-org' }
        }
      ])
    },
    () => clock
  )

  const query = {
    workspacePath: '/repo',
    branch: 'refs/heads/feat/proj-42',
    ticket: null,
    config: { mode: 'auto' as const, provider: 'auto' as const }
  }

  assert.deepEqual(finder.remembered(query), { pullRequests: null, unknown: false, pending: true })
  const first = await finder.find(query)
  assert.equal(first.unknown, false)
  assert.equal(first.pullRequests?.length, 1)
  assert.equal(first.pullRequests?.[0].number, 42)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], {
    command: 'git',
    args: ['remote', 'get-url', 'origin'],
    options: { cwd: '/repo', timeoutMs: 5_000 }
  })
  assert.deepEqual(calls[1], {
    command: 'gh',
    args: [
      'pr',
      'list',
      '--head',
      'feat/proj-42',
      '--state',
      'all',
      '--limit',
      '20',
      '--json',
      'number,state,isDraft,title,url,headRepository,headRepositoryOwner'
    ],
    options: { cwd: '/repo', timeoutMs: GH_TIMEOUT_MS }
  })
  assert.deepEqual(finder.remembered(query), {
    pullRequests: first.pullRequests,
    unknown: false,
    pending: false
  })

  await finder.find(query)
  assert.equal(calls.length, 2)

  clock = CACHE_MS
  assert.equal(finder.remembered(query).pending, true)
  await finder.find(query)
  assert.equal(calls.length, 4)

  await finder.find({ ...query, fresh: true })
  assert.equal(calls.length, 6)
})

test('branchPullRequestFinder queries glab mr list on self-hosted GitLab remotes and explicit gitlab auto mode', async () => {
  const calls: { command: string; args: string[]; options?: number | RunOptions }[] = []
  const finder = branchPullRequestFinder(async (command, args, options) => {
    calls.push({ command, args, options })
    if (command === 'git') {
      return 'git@git.example.com:team/service.git\n'
    }
    return JSON.stringify([
      {
        iid: 7,
        state: 'opened',
        draft: false,
        title: 'PROJ-42: self-hosted mr',
        web_url: 'https://git.example.com/team/service/-/merge_requests/7'
      }
    ])
  })

  const autoResult = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: null,
    config: { mode: 'auto', provider: 'auto' }
  })
  assert.deepEqual(autoResult, {
    pullRequests: [
      {
        repository: 'team/service',
        number: 7,
        state: 'open',
        draft: false,
        title: 'PROJ-42: self-hosted mr',
        url: 'https://git.example.com/team/service/-/merge_requests/7'
      }
    ],
    unknown: false
  })
  assert.deepEqual(calls[1], {
    command: 'glab',
    args: ['mr', 'list', '--source-branch', 'feat/proj-42', '--all', '--per-page', '20', '-F', 'json'],
    options: { cwd: '/repo', timeoutMs: GH_TIMEOUT_MS }
  })

  calls.length = 0
  await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: null,
    config: { mode: 'auto', provider: 'gitlab' }
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'glab')
})

test('branchPullRequestFinder degrades gracefully in auto mode and backs off for FAILURE_MS', async () => {
  let calls = 0
  let clock = 0
  const finder = branchPullRequestFinder(
    async (command) => {
      calls += 1
      if (command === 'git') {
        return 'https://github.com/example-org/app.git'
      }
      return null
    },
    () => clock
  )
  const query = {
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: null,
    config: { mode: 'auto' as const, provider: 'auto' as const }
  }
  assert.deepEqual(await finder.find(query), { pullRequests: null, unknown: false })
  assert.equal(calls, 2)
  assert.deepEqual(finder.remembered(query), { pullRequests: null, unknown: false, pending: false })

  await finder.find(query)
  assert.equal(calls, 2)
  clock = FAILURE_MS - 1
  await finder.find(query)
  assert.equal(calls, 2)

  clock = FAILURE_MS
  assert.equal(finder.remembered(query).pending, true)
  await finder.find(query)
  assert.equal(calls, 4)

  await finder.find({ ...query, fresh: true })
  assert.equal(calls, 6)
})

test('branchPullRequestFinder supports GitHub and GitLab ticket search and falls back to branch lookup without a ticket', async () => {
  const calls: { command: string; args: string[] }[] = []
  let fail = false
  let clock = 0
  const finder = branchPullRequestFinder(
    async (command, args) => {
      calls.push({ command, args })
      if (fail) {
        return null
      }
      if (command === 'gh' && args[0] === 'search') {
        return JSON.stringify([row(5, 'PROJ-42: found via search'), row(6, 'PROJ-420: other')])
      }
      if (command === 'glab' && args.includes('--search')) {
        return JSON.stringify([
          {
            iid: 11,
            state: 'merged',
            draft: false,
            title: 'PROJ-42: gitlab search match',
            web_url: 'https://git.example.com/team/service/-/merge_requests/11',
            references: { full: 'team/service!11' }
          },
          {
            iid: 12,
            state: 'opened',
            draft: false,
            title: 'PROJ-421: unrelated',
            web_url: 'https://git.example.com/team/service/-/merge_requests/12',
            references: { full: 'team/service!12' }
          }
        ])
      }
      if (command === 'gh' && args[0] === 'pr') {
        return JSON.stringify([
          {
            number: 99,
            state: 'OPEN',
            isDraft: false,
            title: 'Branch fallback PR',
            url: 'https://github.com/example-org/app/pull/99',
            repository: { nameWithOwner: 'example-org/app' }
          }
        ])
      }
      return '[]'
    },
    () => clock
  )

  const ghSearchConfig = { mode: 'search' as const, provider: 'github' as const, owner: 'example-org', search: '{ticket} in:title' }
  const glSearchConfig = { mode: 'search' as const, provider: 'gitlab' as const, owner: null, search: '{ticket}' }

  fail = true
  const ghFailed = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: { key: 'PROJ-42', url: null },
    config: ghSearchConfig
  })
  assert.deepEqual(ghFailed, { pullRequests: null, unknown: true })

  const glFailed = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: { key: 'PROJ-42', url: null },
    config: glSearchConfig
  })
  assert.deepEqual(glFailed, { pullRequests: null, unknown: true })

  fail = false
  clock = FAILURE_MS
  const ghFound = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: { key: 'PROJ-42', url: null },
    config: ghSearchConfig
  })
  assert.equal(ghFound.unknown, false)
  assert.deepEqual(ghFound.pullRequests?.map((pr) => pr.number), [5])

  const glFound = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/proj-42',
    ticket: { key: 'PROJ-42', url: null },
    config: glSearchConfig
  })
  assert.equal(glFound.unknown, false)
  assert.deepEqual(glFound.pullRequests?.map((pr) => [pr.repository, pr.number, pr.state]), [['team/service', 11, 'merged']])

  const fallbackBranch = await finder.find({
    workspacePath: '/repo',
    branch: 'feat/no-ticket',
    ticket: null,
    config: ghSearchConfig
  })
  assert.equal(fallbackBranch.unknown, false)
  assert.deepEqual(fallbackBranch.pullRequests?.map((pr) => pr.number), [99])

  calls.length = 0
  const fallbackBase = await finder.find({
    workspacePath: '/repo',
    branch: 'main',
    ticket: null,
    config: ghSearchConfig
  })
  assert.deepEqual(fallbackBase, { pullRequests: null, unknown: false })
  assert.deepEqual(calls, [])
})
