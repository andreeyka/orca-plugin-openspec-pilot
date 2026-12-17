import { assert, test } from 'orca/testing'
import {
  activeTaskProcedures,
  countTasks,
  emptyStartProcedures,
  isSkipSpecs,
  listArchivedChanges,
  listChangeFiles,
  listChanges,
  MAX_FILES,
  pilotStepOf,
  resumeLine,
  SUPERPOWERS_BLOCK_REASON,
  taskSections,
  ticketOf
} from './changes'
import { DEFAULT_CONFIG, parseConfig } from './config'
import { fakeFiles } from './fake-files'
import { fallbackChangeStatus, type CliChangeStatus } from './openspec-cli'
import type { PreflightReport, PullRequest } from './protocol'
import { parseChangeArtifacts } from './spec-parser'

const ROOT = '/repo/openspec'

const pr = (state: PullRequest['state']): PullRequest => ({
  repository: 'example-org/app',
  number: 1,
  state,
  draft: false,
  title: 'PROJ-7: dark mode',
  url: 'https://github.com/example-org/app/pull/1'
})

const CLEAN_PREFLIGHT: PreflightReport = {
  superpowers: null,
  openspecCli: true,
  installedSkills: ['explore', 'new', 'continue', 'propose', 'ff', 'update', 'apply', 'verify', 'sync', 'archive'],
  hasExtendedProfile: true,
  hasOrcaOpenspec: false,
  profileHint: null
}

const ours = parseConfig(
  JSON.stringify({
    requiredArtifacts: ['proposal.md', 'design.md', 'tasks.md'],
    resumeLine: '^Next:',
    ticket: { pattern: '^proj-(\\d+)', key: 'PROJ-$1', url: 'https://tracker.example.com/browse/{ticket}' },
    files: { exclude: ['research'] }
  })
).config

test('lists active change folders and archived folders separately, skipping dot folders and plain files', async () => {
  const files = fakeFiles({
    [`${ROOT}/changes/add-dark-mode/proposal.md`]: '',
    [`${ROOT}/changes/archive/2026-01-01-old/proposal.md`]: '',
    [`${ROOT}/changes/.cache/x.md`]: '',
    [`${ROOT}/changes/README.md`]: ''
  })
  assert.deepEqual(await listChanges(files, ROOT), ['add-dark-mode'])
  assert.deepEqual(await listArchivedChanges(files, ROOT), ['2026-01-01-old'])
  assert.equal(await listChanges(fakeFiles({}), ROOT), null)
})

test('isSkipSpecs detects skip_specs marker and ticketOf extracts configured ticket links', () => {
  assert.equal(isSkipSpecs('schema: spec-driven\nskip_specs: true\n'), true)
  assert.equal(isSkipSpecs('schema: spec-driven\n'), false)
  assert.deepEqual(ticketOf('proj-7-dark-mode', ours), {
    key: 'PROJ-7',
    url: 'https://tracker.example.com/browse/PROJ-7'
  })
})

test('the resume line reads its whole paragraph, up to a blank line or a list', () => {
  const pattern = /^(#+\s*)?Next\b.*?:\s/m
  const markdown = 'Next (checked 08:36 UTC): hourly capacity\nand the overnight run.\n- [ ] one\n'
  assert.equal(resumeLine(markdown, pattern), 'hourly capacity and the overnight run.')
  assert.equal(resumeLine('Next: wire it\n\nlater text\n', /^Next:/m), 'wire it')
  assert.equal(resumeLine('nothing here', pattern), null)
})

test('tasks.md splits into sections by heading, skipping Workflow follow-up and keeping only sections with tasks', () => {
  const markdown =
    'Next: wire it\n\n## 1. Backend\n\n- [x] 1.1 store the flag\n- [ ] 1.2 read it\n\n## Workflow follow-up\n\n- Archive later\n\n## 2. Web\n* [X] 2.1 toggle\n'
  assert.deepEqual(taskSections(markdown), [
    { title: '1. Backend', tasks: [{ text: '1.1 store the flag', done: true }, { text: '1.2 read it', done: false }] },
    { title: '2. Web', tasks: [{ text: '2.1 toggle', done: true }] }
  ])
  const { packages } = parseChangeArtifacts({ proposal: null, design: null, tasks: markdown, specs: [] })
  assert.deepEqual(countTasks(packages), { done: 2, total: 3 })
})

test('the task count follows the task list: fenced examples, comments and Workflow follow-up stay out', () => {
  const markdown = [
    '## 1. Backend',
    '- [x] 1.1 store the flag',
    '- [x] 1.2 verify it',
    '',
    '```md',
    '- [ ] an example inside a fence',
    '```',
    '<!-- - [ ] a commented-out task -->',
    '',
    '## Workflow follow-up',
    '- [ ] open the merge request'
  ].join('\n')
  const { packages } = parseChangeArtifacts({ proposal: null, design: null, tasks: markdown, specs: [] })
  const tasks = countTasks(packages)
  assert.deepEqual(tasks, { done: 2, total: 2 })
  assert.equal(tasks.total, packages.flatMap((pkg) => pkg.tasks).length)
  assert.equal(
    pilotStepOf({ archived: false, isPlanningComplete: true, tasks, pullRequests: null, pullRequestsUnknown: false }),
    'verify-finish'
  )
  assert.deepEqual(countTasks([]), { done: 0, total: 0 })
})

test('parallel dispatch reads Depends on the way the overlap checkpoint does', () => {
  const offered = (...dependsOn: string[]): boolean => {
    const parsed = parseChangeArtifacts({
      proposal: null,
      design: null,
      specs: [],
      tasks: dependsOn
        .map((dependency, at) => {
          const number = at + 1
          return `## ${number}. Part ${number}\nFiles: src/part-${number}.ts\nDepends on: ${dependency}\n- [ ] ${number}.1 build it\n`
        })
        .join('\n')
    })
    return activeTaskProcedures({
      change: 'add-dark-mode',
      archived: false,
      step: 'review-plan',
      status: fallbackChangeStatus(['proposal.md', 'tasks.md'], ['proposal.md', 'tasks.md'], false),
      tasks: countTasks(parsed.packages),
      checkpoints: [],
      parsed,
      planDirty: false,
      ticket: null,
      branch: 'feat/add-dark-mode',
      config: DEFAULT_CONFIG,
      preflight: CLEAN_PREFLIGHT,
      agent: 'claude'
    }).some((action) => action.id === 'parallel')
  }
  assert.equal(offered('none', 'none'), true)
  assert.deepEqual(
    ['1', 'package 1', 'Group 1', '#1', 'serial'].map((dependency) => offered('none', dependency)),
    [false, false, false, false, false]
  )
  assert.equal(offered('none', 'package 1', '#2'), false)
  assert.equal(offered('none', 'package 1', 'none'), true)
})

test('pilotStepOf derives build-plan, review-plan, apply, and verify-finish accurately', () => {
  assert.equal(
    pilotStepOf({
      archived: false,
      isPlanningComplete: false,
      tasks: { done: 0, total: 0 },
      pullRequests: null,
      pullRequestsUnknown: false
    }),
    'build-plan'
  )
  assert.equal(
    pilotStepOf({
      archived: false,
      isPlanningComplete: true,
      tasks: { done: 0, total: 4 },
      pullRequests: null,
      pullRequestsUnknown: false
    }),
    'review-plan'
  )
  assert.equal(
    pilotStepOf({
      archived: false,
      isPlanningComplete: true,
      tasks: { done: 2, total: 4 },
      pullRequests: null,
      pullRequestsUnknown: false
    }),
    'apply'
  )
  assert.equal(
    pilotStepOf({
      archived: false,
      isPlanningComplete: true,
      tasks: { done: 2, total: 4 },
      pullRequests: [pr('open')],
      pullRequestsUnknown: false
    }),
    'verify-finish'
  )
  assert.equal(
    pilotStepOf({
      archived: true,
      isPlanningComplete: true,
      tasks: { done: 4, total: 4 },
      pullRequests: null,
      pullRequestsUnknown: false
    }),
    'verify-finish'
  )
})

test('procedures adapt across extended vs core profiles, validation gates, parallel packages, and agent syntax', () => {
  const step0 = emptyStartProcedures({
    hasOpenspecRoot: false,
    suggestedSlug: 'proj-42',
    ticket: null,
    branch: 'feat/proj-42',
    config: DEFAULT_CONFIG,
    preflight: { ...CLEAN_PREFLIGHT, hasOrcaOpenspec: true },
    agent: 'claude'
  })
  assert.equal(step0[0].id, 'init')
  assert.ok(step0[0].previewCommand.includes('orca-openspec'))

  const partialStatus = fallbackChangeStatus(['proposal.md'], DEFAULT_CONFIG.requiredArtifacts, false)
  const buildActions = activeTaskProcedures({
    change: 'proj-42',
    archived: false,
    step: 'build-plan',
    status: partialStatus,
    tasks: { done: 0, total: 0 },
    checkpoints: [],
    parsed: parseChangeArtifacts({ proposal: '# P', design: null, tasks: null, specs: [] }),
    planDirty: false,
    ticket: null,
    branch: 'feat/proj-42',
    config: DEFAULT_CONFIG,
    preflight: CLEAN_PREFLIGHT,
    agent: 'codex'
  })
  assert.equal(buildActions[0].id, 'continue')
  assert.equal(buildActions[0].label, 'Next artifact: specs')
  assert.equal(buildActions[0].previewCommand, '$openspec-continue-change proj-42')

  const coreOnly: PreflightReport = {
    ...CLEAN_PREFLIGHT,
    installedSkills: ['explore', 'propose', 'update', 'apply', 'sync', 'archive'],
    hasExtendedProfile: false
  }
  const coreActions = activeTaskProcedures({
    change: 'proj-42',
    archived: false,
    step: 'build-plan',
    status: partialStatus,
    tasks: { done: 0, total: 0 },
    checkpoints: [],
    parsed: parseChangeArtifacts({ proposal: '# P', design: null, tasks: null, specs: [] }),
    planDirty: false,
    ticket: null,
    branch: 'feat/proj-42',
    config: DEFAULT_CONFIG,
    preflight: coreOnly,
    agent: 'claude'
  })
  assert.equal(coreActions[0].id, 'propose')
  assert.equal(coreActions[0].previewCommand, '/openspec-propose proj-42')

  const conflictPreflight: PreflightReport = {
    ...CLEAN_PREFLIGHT,
    superpowers: { source: '~/.claude/settings.json', remediation: 'claude plugin disable superpowers' }
  }
  const blockedActions = activeTaskProcedures({
    change: 'proj-42',
    archived: false,
    step: 'build-plan',
    status: partialStatus,
    tasks: { done: 0, total: 0 },
    checkpoints: [],
    parsed: parseChangeArtifacts({ proposal: '# P', design: null, tasks: null, specs: [] }),
    planDirty: false,
    ticket: null,
    branch: 'feat/proj-42',
    config: DEFAULT_CONFIG,
    preflight: conflictPreflight,
    agent: 'claude'
  })
  assert.ok(blockedActions.every((action) => action.disabledReason === SUPERPOWERS_BLOCK_REASON))
})

test('change files: every markdown file, main ones first, excluded folders never walked', async () => {
  const dir = `${ROOT}/changes/proj-7-dark-mode`
  const files = fakeFiles({
    [`${dir}/tasks.md`]: '',
    [`${dir}/proposal.md`]: '',
    [`${dir}/evidence.md`]: '',
    [`${dir}/queries.sql`]: '',
    [`${dir}/specs/theme/spec.md`]: '',
    [`${dir}/research/huge/notes.md`]: ''
  })
  const result = await listChangeFiles(files, ROOT, 'proj-7-dark-mode', ['research'])
  assert.deepEqual(result, {
    files: ['proposal.md', 'tasks.md', 'evidence.md', 'specs/theme/spec.md'],
    truncated: false
  })
  assert.ok(!files.listed.some((path) => path.includes('research')))
})

test('change files stop at the cap', async () => {
  const dir = `${ROOT}/changes/big`
  const tree: Record<string, string> = {}
  for (let index = 0; index < MAX_FILES + 5; index += 1) {
    tree[`${dir}/note-${String(index).padStart(3, '0')}.md`] = ''
  }
  const result = await listChangeFiles(fakeFiles(tree), ROOT, 'big', [])
  assert.equal(result.files.length, MAX_FILES)
  assert.equal(result.truncated, true)
})

test('procedures localize labels, tooltips, and blockers in Russian while keeping English commands', () => {
  const startActions = emptyStartProcedures({
    hasOpenspecRoot: true,
    suggestedSlug: 'add-dark-mode',
    ticket: null,
    branch: 'feat/add-dark-mode',
    config: DEFAULT_CONFIG,
    preflight: CLEAN_PREFLIGHT,
    agent: 'claude',
    locale: 'ru'
  })
  assert.equal(startActions[0].label, 'Обсудить задачу')
  assert.match(startActions[0].tooltip ?? '', /без правки кода/)
  assert.match(startActions[0].previewCommand, /^\/openspec-explore Plan the change "add-dark-mode"/)

  const partialStatus: CliChangeStatus = {
    schemaName: 'spec-driven',
    isPlanningComplete: false,
    applyRequires: ['tasks'],
    artifacts: [
      { id: 'proposal', status: 'done', requires: [] },
      { id: 'specs', status: 'ready', requires: ['proposal'] }
    ]
  }
  const conflictPreflight: PreflightReport = {
    ...CLEAN_PREFLIGHT,
    superpowers: { source: '~/.claude/settings.json', remediation: 'claude plugin disable superpowers' }
  }
  const buildActions = activeTaskProcedures({
    change: 'add-dark-mode',
    archived: false,
    step: 'build-plan',
    status: partialStatus,
    tasks: { done: 0, total: 0 },
    checkpoints: [],
    parsed: parseChangeArtifacts({ proposal: '# P', design: null, tasks: null, specs: [] }),
    planDirty: false,
    ticket: null,
    branch: 'feat/add-dark-mode',
    config: DEFAULT_CONFIG,
    preflight: conflictPreflight,
    agent: 'codex',
    locale: 'ru'
  })
  assert.equal(buildActions[0].label, 'Следующий артефакт: specs')
  assert.match(buildActions[0].tooltip ?? '', /specs/)
  assert.equal(buildActions[0].previewCommand, '$openspec-continue-change add-dark-mode')
  assert.match(buildActions[0].disabledReason ?? '', /Отключите Superpowers/)
})
