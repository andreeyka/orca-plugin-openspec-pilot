import { assert, test } from 'orca/testing'
import { DEFAULT_CONFIG, parseConfig } from '../../src/openspec/config'

test('no board.json keeps plain OpenSpec defaults', () => {
  assert.deepEqual(parseConfig(null), { config: DEFAULT_CONFIG, problems: [] })
})

test('broken JSON reports a problem and keeps the defaults', () => {
  const { config, problems } = parseConfig('{ not json')
  assert.deepEqual(config, DEFAULT_CONFIG)
  assert.equal(problems.length, 1)
})

test('a full config is read', () => {
  const { config, problems } = parseConfig(
    JSON.stringify({
      requiredArtifacts: ['proposal.md', 'tasks.md'],
      resumeLine: '^Next:',
      ticket: { pattern: '^proj-(\\d+)', key: 'PROJ-$1', url: 'https://tracker.example.com/browse/{ticket}' },
      pullRequests: { owner: 'example-org' },
      apply: '/work {ticket}',
      finish: '/close {ticket}',
      task: '/work {ticket} only {task}',
      agent: 'codex',
      applyAnywhere: true,
      files: { exclude: ['research'] }
    })
  )
  assert.deepEqual(problems, [])
  assert.deepEqual(config.requiredArtifacts, ['proposal.md', 'tasks.md'])
  assert.equal(config.procedures.finish, '/close {ticket}')
  // Retired fields from earlier versions load without a problem and are not used.
  assert.equal('task' in config, false)
  assert.equal('agent' in config, false)
  assert.equal('applyAnywhere' in config, false)
  assert.deepEqual(config.pullRequestsConfig, { mode: 'search', provider: 'github', owner: 'example-org', search: '{ticket}' })
  assert.equal(config.procedures.apply, '/work {ticket}')
  assert.deepEqual(config.exclude, ['research'])
})

test('invalid fields are reported one by one and fall back', () => {
  const { config, problems } = parseConfig(
    JSON.stringify({
      requiredArtifacts: ['../outside'],
      complete: 'never',
      resumeLine: '(',
      ticket: { pattern: '^x', key: 'X', url: 'javascript:alert(1)' },
      pullRequests: { owner: 'bad owner' },
      files: { exclude: 'research' }
    })
  )
  assert.equal(problems.length, 6)
  assert.deepEqual(config.requiredArtifacts, DEFAULT_CONFIG.requiredArtifacts)
  assert.equal(config.ticket, null)
  assert.deepEqual(config.pullRequestsConfig, DEFAULT_CONFIG.pullRequestsConfig)
})

test('the old complete setting is reported as no longer read', () => {
  const { config, problems } = parseConfig(JSON.stringify({ complete: 'pullRequests' }))
  assert.deepEqual(config, DEFAULT_CONFIG)
  assert.equal(problems.length, 1)
})

test('agent runs are off unless runs is configured', () => {
  assert.equal(parseConfig(null).config.runs, null)
  assert.equal(parseConfig('{}').config.runs, null)
  assert.deepEqual(parseConfig('{"runs": false}'), { config: DEFAULT_CONFIG, problems: [] })
})

test('runs: true reads the default file and no folders', () => {
  const { config, problems } = parseConfig('{"runs": true}')
  assert.deepEqual(problems, [])
  assert.deepEqual(config.runs, { file: 'agent-runs.jsonl', folders: [] })
})

test('runs reads its own file name and folders', () => {
  const { config, problems } = parseConfig(JSON.stringify({ runs: { file: 'spend.jsonl', folders: ['tmp/agent-runs', 'logs'] } }))
  assert.deepEqual(problems, [])
  assert.deepEqual(config.runs, { file: 'spend.jsonl', folders: ['tmp/agent-runs', 'logs'] })
})

test('a runs file outside the change or a folder leaving the workspace is a problem', () => {
  const unsafeFile = parseConfig(JSON.stringify({ runs: { file: '../runs.jsonl' } }))
  assert.equal(unsafeFile.problems.length, 1)
  assert.equal(unsafeFile.config.runs?.file, 'agent-runs.jsonl')
  for (const folder of ['../outside', '/etc', 'a/../b', 'a//b', './a', 'a/', 'a\\b', '']) {
    const { config, problems } = parseConfig(JSON.stringify({ runs: { folders: [folder] } }))
    assert.equal(problems.length, 1, folder)
    assert.deepEqual(config.runs?.folders, [], folder)
  }
  assert.equal(parseConfig(JSON.stringify({ runs: { folders: 'tmp' } })).problems.length, 1)
})

test('runs of another kind is a problem and leaves the feature off', () => {
  for (const runs of ['yes', 3, ['x'], null]) {
    const { config, problems } = parseConfig(JSON.stringify({ runs }))
    assert.equal(problems.length, 1)
    assert.equal(config.runs, null)
  }
})

test('pullRequests defaults to automatic branch lookup, false turns it off, and gitlab needs no GitHub owner', () => {
  assert.deepEqual(parseConfig(null).config.pullRequestsConfig, { mode: 'auto', provider: 'auto' })
  assert.deepEqual(parseConfig('{"pullRequests": true}').config.pullRequestsConfig, { mode: 'auto', provider: 'auto' })
  const disabled = parseConfig('{"pullRequests": false}')
  assert.deepEqual(disabled.problems, [])
  assert.deepEqual(disabled.config.pullRequestsConfig, { mode: 'off' })
  const gitlab = parseConfig(JSON.stringify({ pullRequests: { provider: 'gitlab', search: '{ticket}' } }))
  assert.deepEqual(gitlab.problems, [])
  assert.deepEqual(gitlab.config.pullRequestsConfig, {
    mode: 'search',
    provider: 'gitlab',
    owner: null,
    search: '{ticket}'
  })
  const gitlabAuto = parseConfig(JSON.stringify({ pullRequests: { provider: 'gitlab' } }))
  assert.deepEqual(gitlabAuto.problems, [])
  assert.deepEqual(gitlabAuto.config.pullRequestsConfig, { mode: 'auto', provider: 'gitlab' })
})

test('procedures accepts custom pilot command templates and syncs top-level apply and finish', () => {
  const { config, problems } = parseConfig(
    JSON.stringify({
      apply: '/custom-apply {change}',
      procedures: {
        explore: '/opsx:explore focus on {change}',
        verify: '/opsx:verify {change}'
      }
    })
  )
  assert.deepEqual(problems, [])
  assert.equal(config.procedures.apply, '/custom-apply {change}')
  assert.equal(config.procedures.explore, '/opsx:explore focus on {change}')
  assert.equal(config.procedures.verify, '/opsx:verify {change}')
  const broken = parseConfig(JSON.stringify({ procedures: { explore: '' } }))
  assert.equal(broken.problems.length, 1)
  assert.equal(broken.config.procedures.explore, DEFAULT_CONFIG.procedures.explore)
  // A board written for the single-task run still loads: its template is ignored without a problem.
  const retired = parseConfig(JSON.stringify({ procedures: { task: '/opsx:apply {change} only task {task}', verify: '/v {change}' } }))
  assert.deepEqual(retired.problems, [])
  assert.equal(retired.config.procedures.verify, '/v {change}')
  assert.equal('task' in retired.config.procedures, false)
})

test('parseConfig localizes validation problems in Russian while keeping English procedure defaults', () => {
  const brokenJson = parseConfig('{bad', 'ru')
  assert.match(brokenJson.problems[0], /корректным JSON/)
  assert.equal(brokenJson.config.procedures.explore, DEFAULT_CONFIG.procedures.explore)

  const invalid = parseConfig(
    JSON.stringify({
      complete: 'done',
      procedures: { unknownProc: '/x' }
    }),
    'ru'
  )
  assert.ok(invalid.problems.some((p) => p.includes('complete')))
  assert.ok(invalid.problems.some((p) => p.includes('неизвестное имя процедуры')))
})
