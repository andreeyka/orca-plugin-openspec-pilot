import { assert, test } from 'orca/testing'
import type { RunOptions, Runner } from '../../src/shared/pull-requests'
import { artifactViews, fallbackChangeStatus, readCliStatus, readCliValidation } from '../../src/openspec/cli'

test('readCliStatus runs openspec status with workspace cwd and parses artifact graph', async () => {
  const calls: { command: string; args: string[]; options?: number | RunOptions }[] = []
  const run: Runner = async (command, args, options) => {
    calls.push({ command, args, options })
    return JSON.stringify({
      schemaName: 'spec-driven',
      isPlanningComplete: false,
      isComplete: true,
      applyRequires: ['tasks'],
      artifacts: [
        { id: 'proposal', status: 'done', requires: [] },
        { id: 'specs', status: 'ready', requires: ['proposal'] },
        { id: 'design', status: 'ready', requires: ['proposal'] },
        { id: 'tasks', status: 'blocked', requires: ['specs', 'design'] }
      ]
    })
  }

  const status = await readCliStatus(run, '/work/proj-42', 'proj-42-webhooks')
  assert.deepEqual(calls, [
    {
      command: 'openspec',
      args: ['status', '--change', 'proj-42-webhooks', '--json'],
      options: { cwd: '/work/proj-42', timeoutMs: 10_000 }
    }
  ])
  assert.deepEqual(status, {
    schemaName: 'spec-driven',
    isPlanningComplete: false,
    applyRequires: ['tasks'],
    artifacts: [
      { id: 'proposal', status: 'done', requires: [] },
      { id: 'specs', status: 'ready', requires: ['proposal'] },
      { id: 'design', status: 'ready', requires: ['proposal'] },
      { id: 'tasks', status: 'blocked', requires: ['specs', 'design'] }
    ]
  })
})

test('readCliStatus falls back to isComplete and returns null on bad input or unsafe change names', async () => {
  let called = 0
  const run: Runner = async () => {
    called += 1
    return JSON.stringify({
      schemaName: 'custom-schema',
      isComplete: true,
      applyRequires: ['tasks'],
      artifacts: [{ id: 'tasks', status: 'done', requires: [] }]
    })
  }

  const fallbackComplete = await readCliStatus(run, '/work/app', 'add-dark-mode')
  assert.equal(fallbackComplete?.schemaName, 'custom-schema')
  assert.equal(fallbackComplete?.isPlanningComplete, true)
  assert.equal(called, 1)

  for (const unsafe of ['', '-flag', '--help', '../escape', 'bad name', 'a/b', 'a'.repeat(122)]) {
    assert.equal(await readCliStatus(run, '/work/app', unsafe), null)
  }
  assert.equal(called, 1)

  assert.equal(await readCliStatus(async () => null, '/work/app', 'add-dark-mode'), null)
  assert.equal(await readCliStatus(async () => 'not-json', '/work/app', 'add-dark-mode'), null)
  assert.equal(await readCliStatus(async () => JSON.stringify({ schemaName: 'spec-driven' }), '/work/app', 'add-dark-mode'), null)
  assert.equal(
    await readCliStatus(
      async () => JSON.stringify({ artifacts: [{ id: 'proposal', status: 'unknown', requires: [] }] }),
      '/work/app',
      'add-dark-mode'
    ),
    null
  )
})

test('fallbackChangeStatus computes standard spec-driven dependencies and skipSpecs handling', () => {
  const required = ['proposal.md', 'design.md', 'tasks.md', 'specs']

  const empty = fallbackChangeStatus([], required, false)
  assert.equal(empty.schemaName, 'spec-driven')
  assert.equal(empty.isPlanningComplete, false)
  assert.deepEqual(empty.applyRequires, ['tasks'])
  assert.deepEqual(empty.artifacts, [
    { id: 'proposal', status: 'ready', requires: [], output: 'proposal.md' },
    { id: 'specs', status: 'blocked', requires: ['proposal'], output: 'specs/**/*.md' },
    { id: 'design', status: 'blocked', requires: ['proposal'], output: 'design.md' },
    { id: 'tasks', status: 'blocked', requires: ['specs', 'design'], output: 'tasks.md' }
  ])

  const afterProposal = fallbackChangeStatus(['proposal.md', 'specs/notes.txt'], required, false)
  assert.deepEqual(
    afterProposal.artifacts.map((node) => [node.id, node.status]),
    [
      ['proposal', 'done'],
      ['specs', 'ready'],
      ['design', 'ready'],
      ['tasks', 'blocked']
    ]
  )
  assert.equal(afterProposal.isPlanningComplete, false)

  const skippedSpecs = fallbackChangeStatus(['proposal.md', 'design.md'], required, true)
  assert.deepEqual(
    skippedSpecs.artifacts.map((node) => [node.id, node.status]),
    [
      ['proposal', 'done'],
      ['specs', 'skipped'],
      ['design', 'done'],
      ['tasks', 'ready']
    ]
  )
  assert.equal(skippedSpecs.isPlanningComplete, false)

  const completeWithSkip = fallbackChangeStatus(['proposal.md', 'design.md', 'tasks.md'], required, true)
  assert.equal(completeWithSkip.isPlanningComplete, true)

  const completeAll = fallbackChangeStatus(
    ['proposal.md', 'specs/webhooks/spec.md', 'design.md', 'tasks.md'],
    required,
    false
  )
  assert.equal(completeAll.isPlanningComplete, true)
  assert.deepEqual(
    completeAll.artifacts.map((node) => [node.id, node.status]),
    [
      ['proposal', 'done'],
      ['specs', 'done'],
      ['design', 'done'],
      ['tasks', 'done']
    ]
  )
})

test('fallbackChangeStatus supports custom required artifacts and minimal sets', () => {
  const custom = fallbackChangeStatus(['proposal.md', 'adr.md'], ['proposal.md', 'adr.md', 'tasks.md'], false)
  assert.deepEqual(custom.artifacts, [
    { id: 'proposal', status: 'done', requires: [], output: 'proposal.md' },
    { id: 'tasks', status: 'ready', requires: ['proposal'], output: 'tasks.md' },
    { id: 'adr', status: 'done', requires: [], output: 'adr.md' }
  ])
  assert.equal(custom.isPlanningComplete, false)
})

test('readCliStatus keeps where an artifact is written and drops a path that leaves the change', async () => {
  const outputs = async (...paths: unknown[]) => {
    const artifacts = paths.map((outputPath, index) => ({ id: `a${index}`, status: 'done', requires: [], outputPath }))
    const status = await readCliStatus(async () => JSON.stringify({ artifacts }), '/work/app', 'add-dark-mode')
    return status?.artifacts.map((node) => node.output)
  }
  assert.deepEqual(await outputs('proposal.md', 'specs/**/*.md', './design.md'), ['proposal.md', 'specs/**/*.md', 'design.md'])
  assert.deepEqual(
    await outputs('/etc/tasks.md', '../tasks.md', 'specs/../../tasks.md', 'specs\\tasks.md', 'tasks\n.md', '', 7, 'a'.repeat(201)),
    [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined]
  )
})

test('artifactViews gives each artifact its own files from the listing and a pattern to show', () => {
  const listed = ['proposal.md', 'design.md', 'tasks.md', 'notes.md', 'specs/auth/spec.md', 'specs/billing/api/spec.md', 'research/a.md']
  const views = artifactViews([
    { id: 'proposal', status: 'done', requires: [], output: 'proposal.md' },
    { id: 'specs', status: 'done', requires: ['proposal'], output: 'specs/**/*.md' },
    { id: 'design', status: 'done', requires: ['proposal'] },
    { id: 'research', status: 'done', requires: [], output: 'research/*.md' },
    { id: 'tasks', status: 'blocked', requires: ['specs', 'design'], output: 'todo.md' }
  ], listed)
  assert.deepEqual(views.map((view) => [view.id, view.output, view.files]), [
    ['proposal', 'proposal.md', ['proposal.md']],
    ['specs', 'specs/**/*.md', ['specs/auth/spec.md', 'specs/billing/api/spec.md']],
    ['design', 'design.md', ['design.md']],
    ['research', 'research/*.md', ['research/a.md']],
    ['tasks', 'todo.md', []]
  ])
  assert.equal(views[1].status, 'done')
  assert.deepEqual(views[4].requires, ['specs', 'design'])

  // A dot or a bracket in a pattern is a plain character, and one star stays inside a folder.
  const strict = artifactViews([
    { id: 'plan', status: 'done', requires: [], output: 'plan.md' },
    { id: 'docs', status: 'done', requires: [], output: 'docs/*.md' },
    { id: 'specs', status: 'done', requires: [] }
  ], ['planXmd', 'plan.md', 'docs/a.md', 'docs/deep/b.md', 'specs/top.md', 'specs.md'])
  assert.deepEqual(strict.map((view) => view.files), [['plan.md'], ['docs/a.md'], ['specs/top.md']])
})

test('fallbackChangeStatus reads a configured folder as a folder once it holds files', () => {
  const files = ['proposal.md', 'research/findings.md']
  const status = fallbackChangeStatus(files, ['proposal', 'research', 'adr'], false)
  assert.deepEqual(status.artifacts.map((node) => [node.id, node.status, node.output]), [
    ['proposal', 'done', 'proposal.md'], ['research', 'done', 'research/**/*.md'], ['adr', 'ready', 'adr.md']
  ])
  assert.deepEqual(artifactViews(status.artifacts, files).map((view) => view.files), [
    ['proposal.md'], ['research/findings.md'], []
  ])
})

test('only the known no-delta diagnostic is classified without changing strict validity', async () => {
  const diagnostic = { level: 'ERROR', path: 'file', message: 'Change must have at least one delta. No deltas found. More help' }
  const issues = [diagnostic, { ...diagnostic, path: 'proposal.md' }, { ...diagnostic, message: 'Cannot read plan' }]
  const result = await readCliValidation(async () => JSON.stringify({ items: [{ valid: false, issues }] }), '/repo', 'demo')
  assert.equal(result?.valid, false)
  assert.deepEqual(result?.issues.map(issue => issue.kind), ['missing-deltas', 'diagnostic', 'diagnostic'])
})

test('an unreadable strict failure remains visible beside an expected empty-change error', async () => {
  const missing = { level: 'ERROR', path: 'file', message: 'Change must have at least one delta. No deltas found.' }
  for (const issues of [[], [missing, { level: 'UNKNOWN' }], [missing, { level: 'ERROR', message: '' }]]) {
    const result = await readCliValidation(async () => JSON.stringify({ items: [{ valid: false, issues }] }), '/repo', 'demo')
    assert.equal(result?.valid, false)
    assert.ok(result?.issues.some(issue => issue.kind === 'diagnostic' && issue.level === 'ERROR'))
  }
})

test('readCliValidation passes allowNonZeroStdout and parses valid and failing strict reports', async () => {
  const calls: { command: string; args: string[]; options?: number | RunOptions }[] = []
  const runFailing: Runner = async (command, args, options) => {
    calls.push({ command, args, options })
    return JSON.stringify({
      items: [
        {
          id: 'proj-42-webhooks',
          type: 'change',
          valid: false,
          issues: [
            { level: 'ERROR', path: 'specs/webhooks/spec.md', message: 'Requirement must include a scenario' },
            { level: 'WARNING', path: 'proposal.md', message: 'Impact section is concise' },
            { level: 'INFO', path: '', message: 'Validated 1 spec file' }
          ]
        }
      ]
    })
  }

  const failed = await readCliValidation(runFailing, '/work/proj-42', 'proj-42-webhooks')
  assert.deepEqual(calls, [
    {
      command: 'openspec',
      args: ['validate', 'proj-42-webhooks', '--type', 'change', '--strict', '--json'],
      options: { cwd: '/work/proj-42', timeoutMs: 10_000, allowNonZeroStdout: true }
    }
  ])
  assert.deepEqual(failed, {
    valid: false,
    issues: [
      { kind: 'diagnostic', level: 'ERROR', path: 'specs/webhooks/spec.md', message: 'Requirement must include a scenario' },
      { kind: 'diagnostic', level: 'WARNING', path: 'proposal.md', message: 'Impact section is concise' },
      { kind: 'diagnostic', level: 'INFO', path: '', message: 'Validated 1 spec file' }
    ]
  })

  const passed = await readCliValidation(
    async () => JSON.stringify({ items: [{ valid: true, issues: [] }] }),
    '/work/proj-42',
    'proj-42-webhooks'
  )
  assert.deepEqual(passed, { valid: true, issues: [] })

  let invokedForUnsafe = false
  const guardRun: Runner = async () => {
    invokedForUnsafe = true
    return '{}'
  }
  assert.equal(await readCliValidation(guardRun, '/work/proj-42', '--strict'), null)
  assert.equal(invokedForUnsafe, false)
  assert.equal(await readCliValidation(async () => null, '/work/proj-42', 'proj-42-webhooks'), null)
  assert.equal(await readCliValidation(async () => JSON.stringify({ items: [] }), '/work/proj-42', 'proj-42-webhooks'), null)
  assert.equal(await readCliValidation(async () => 'invalid', '/work/proj-42', 'proj-42-webhooks'), null)
})
