import { assert, test } from 'orca/testing'
import { collectCheckpoints, parseChangeArtifacts, pathsOverlap, reviewBlockers, independentPackages } from '../../src/openspec/spec-parser'

const SAMPLE_PROPOSAL = `# Proposal

## Why

<!-- Template hint that should be ignored -->

Teams need reliable outbound webhook delivery with clear retry semantics so partner integrations recover cleanly from brief outages.

Second paragraph stays out of the summary.

## Capabilities

### New Capabilities
<!-- Placeholder comment: - \`<capability-path>\`: ignored -->
- \`<capability-path>\`: placeholder ignored
- \`webhooks\`: Outbound event delivery and retries
- auth/oauth: Signed token exchange

### Modified Capabilities
- \`<existing-capability-path>\`: placeholder ignored
- billing: Track webhook usage counts

## Open Questions

<!-- Commented out question -->
- Should retry backoff cap at 15 minutes or 1 hour?
- [x] Resolved question that should not appear
`

const SAMPLE_SPEC_WEBHOOKS = `# Spec Delta

## ADDED Requirements

### Requirement: Idempotent retries
Deliveries SHALL carry a stable idempotency key and retry transient failures with backoff.

#### Scenario: Transient server error triggers retry
- **WHEN** the target endpoint responds with HTTP 503
- **THEN** the worker schedules an exponential retry keeping the same delivery key

## MODIFIED Requirements

### Requirement: Signature verification
Payloads SHALL include an HMAC-SHA256 signature header.

#### Scenario: Signed payload accepted
- **WHEN** a webhook event is dispatched
- **THEN** the request carries a valid signature header

## REMOVED Requirements

### Requirement: Legacy plain-text hooks
**Reason**: Replaced by signed JSON payloads.

## RENAMED Requirements

- FROM: \`### Requirement: Basic event push\`
- TO: \`### Requirement: Structured event delivery\`
`

const SAMPLE_DESIGN = `# Design

## Decisions

1. **Per-endpoint delivery queue**
   - *Decision:* Partition outbound deliveries by endpoint ID so one slow consumer never stalls others.
   - *Alternatives considered:* Single global queue.

2. **HMAC-SHA256 header signing**
   - *Rationale:* Standard verification without extra runtime dependencies.

- **Dead-letter retention**: Keep failed events for 7 days.

### Use deterministic jitter
- *Decision:* Spread retries smoothly.

## Open Questions

<!-- Ignored template comment -->
- What maximum payload size should be enforced?
`

const SAMPLE_TASKS = `# Tasks

## 1. Queue Core and Retry Policy

Covers: webhooks/Idempotent retries, billing
Files: src/webhooks/queue.ts, \`src/webhooks/retry.ts\`
Depends on: none

- [x] 1.1 Implement delivery queue and exponential backoff retry scheduler
- [ ] 1.2 Add unit tests verifying idempotent retry keys via vitest

## 2. Signature Verification

Covers: webhooks/Signature verification
Files: src/webhooks/sign.ts
Depends on: 1

- [ ] 2.1 Sign outbound payloads with HMAC-SHA256 and check headers in tests

## Workflow follow-up

- [ ] Archive change after review
`

test('parseChangeArtifacts parses proposal, delta specs, design decisions, open questions, and task packages', () => {
  const parsed = parseChangeArtifacts({
    proposal: SAMPLE_PROPOSAL,
    design: SAMPLE_DESIGN,
    tasks: SAMPLE_TASKS,
    specs: [
      { path: 'specs/webhooks/spec.md', text: SAMPLE_SPEC_WEBHOOKS },
      {
        path: 'specs/auth/oauth/spec.md',
        text: `## ADDED Requirements\n\n### Requirement: Token exchange\nExchange signed tokens.\n\n#### Scenario: Valid grant\n- **WHEN** a grant arrives\n- **THEN** a token is issued\n`
      }
    ]
  })

  assert.equal(
    parsed.why,
    'Teams need reliable outbound webhook delivery with clear retry semantics so partner integrations recover cleanly from brief outages.'
  )
  assert.deepEqual(parsed.declaredCapabilities, ['webhooks', 'auth/oauth', 'billing'])
  assert.deepEqual(parsed.openQuestions, [
    { source: 'proposal.md', text: 'Should retry backoff cap at 15 minutes or 1 hour?' },
    { source: 'design.md', text: 'What maximum payload size should be enforced?' }
  ])
  assert.deepEqual(parsed.decisions.map((decision) => decision.text), [
    'Per-endpoint delivery queue',
    'HMAC-SHA256 header signing',
    'Dead-letter retention',
    'Use deterministic jitter'
  ])

  assert.equal(parsed.requirements.length, 5)
  assert.deepEqual(
    parsed.requirements.map((req) => [req.capability, req.delta, req.name]),
    [
      ['webhooks', 'ADDED', 'Idempotent retries'],
      ['webhooks', 'MODIFIED', 'Signature verification'],
      ['webhooks', 'REMOVED', 'Legacy plain-text hooks'],
      ['webhooks', 'RENAMED', 'Structured event delivery'],
      ['auth/oauth', 'ADDED', 'Token exchange']
    ]
  )
  assert.equal(parsed.requirements[0].summary, 'Deliveries SHALL carry a stable idempotency key and retry transient failures with backoff.')
  assert.deepEqual(parsed.requirements[0].scenarios, [
    {
      name: 'Transient server error triggers retry',
      steps: [
        '**WHEN** the target endpoint responds with HTTP 503',
        '**THEN** the worker schedules an exponential retry keeping the same delivery key'
      ]
    }
  ])
  assert.equal(parsed.requirements[3].summary, 'Renamed from Basic event push')

  assert.equal(parsed.packages.length, 2)
  assert.deepEqual(parsed.packages[0], {
    index: 1,
    title: '1. Queue Core and Retry Policy',
    covers: ['webhooks/Idempotent retries', 'billing'],
    files: ['src/webhooks/queue.ts', 'src/webhooks/retry.ts'],
    dependsOn: ['none'],
    parallel: true,
    tasks: [
      {
        id: '1.1',
        text: '1.1 Implement delivery queue and exponential backoff retry scheduler',
        line: lineOf(SAMPLE_TASKS, '1.1 Implement delivery queue'),
        done: true,
        hasVerification: false
      },
      {
        id: '1.2',
        text: '1.2 Add unit tests verifying idempotent retry keys via vitest',
        line: lineOf(SAMPLE_TASKS, '1.2 Add unit tests'),
        done: false,
        hasVerification: true
      }
    ]
  })
  assert.equal(parsed.packages[1].dependsOn[0], '1')
  assert.equal(parsed.packages[1].parallel, true)
  assert.equal(parsed.packages[1].tasks[0].hasVerification, true)

  assert.deepEqual(parsed.requirements[0].coveringTasks, ['1.1', '1.2'])
  assert.deepEqual(parsed.requirements[1].coveringTasks, ['2.1'])
  assert.deepEqual(parsed.requirements[4].coveringTasks, [])
})

// The line of the first line of `text` that holds `needle`, counted from 1.
const lineOf = (text: string, needle: string): number => text.split('\n').findIndex((line) => line.includes(needle)) + 1

test('requirements, decisions and tasks carry the line they stand on in their file', () => {
  const parsed = parseChangeArtifacts({
    proposal: SAMPLE_PROPOSAL,
    design: SAMPLE_DESIGN,
    tasks: SAMPLE_TASKS,
    specs: [{ path: 'specs/webhooks/spec.md', text: SAMPLE_SPEC_WEBHOOKS }]
  })
  const specLines = SAMPLE_SPEC_WEBHOOKS.split('\n')
  for (const req of parsed.requirements) {
    assert.ok(req.line >= 1, req.name)
    assert.ok(specLines[req.line - 1].includes(req.name), `${req.name}: ${specLines[req.line - 1]}`)
  }
  assert.match(specLines[parsed.requirements[0].line - 1], /^### Requirement: Idempotent retries/)
  const designLines = SAMPLE_DESIGN.split('\n')
  assert.equal(parsed.decisions.length, 4)
  for (const decision of parsed.decisions) {
    assert.ok(designLines[decision.line - 1].includes(decision.text), decision.text)
  }
  const taskLines = SAMPLE_TASKS.split('\n')
  for (const item of parsed.packages.flatMap((pkg) => pkg.tasks)) {
    assert.match(taskLines[item.line - 1], /^- \[[ x]\] /)
    assert.ok(taskLines[item.line - 1].endsWith(item.text), item.text)
  }

  // A comment or a fenced block above an item, and Windows line ends, leave its line where it is.
  const shifted = parseChangeArtifacts({
    proposal: null,
    design: '## Decisions\r\n<!-- a note\r\nover two lines -->\r\n\r\n- **Keep one queue**: simpler\r\n',
    tasks: '## 1. Core\n\n```\n- [ ] not a task\n```\n<!--\n- [ ] nor this\n-->\n- [ ] 1.1 real task\n',
    specs: [{ path: 'specs/core/spec.md', text: '<!-- note -->\n\n## ADDED Requirements\n\n### Requirement: Stable lines\nText.\n' }]
  })
  assert.deepEqual(shifted.decisions, [{ text: 'Keep one queue', line: 5 }])
  assert.deepEqual(shifted.packages[0].tasks.map((item) => [item.text, item.line]), [['1.1 real task', 9]])
  assert.deepEqual(shifted.requirements.map((req) => [req.name, req.line]), [['Stable lines', 5]])
})

test('decisions given as subheadings keep the lists beneath them as their own text', () => {
  const design = `# Design

## Decisions

### 1. One bundle of theme tokens

The bundle ships as [one change](specs/theme-tokens/spec.md).

| Theme | Tokens |
| --- | ---: |
| dark | 42 |

- **Choice**: Publish the bundle from one repository.
- **Alternatives considered**: A second copy in the image.

### 2. Checks without a network

1. Read the bundle from a local path.
2. **Fail** when the bundle is missing.
   - Nested steps stay where they are.
- Plain bullets stay too.

#### Expected results

\`\`\`md
### Not a decision
1. Nor this
\`\`\`

### 3. Rollout behind a flag

Turn the flag on for one team first.

## Risks / Trade-offs

- **Two writers at once** → the second one reads again.
`
  const { decisions } = parseChangeArtifacts({ proposal: null, design, tasks: null, specs: [] })
  assert.deepEqual(decisions, [
    { text: '1. One bundle of theme tokens', line: lineOf(design, '### 1. ') },
    { text: '2. Checks without a network', line: lineOf(design, '### 2. ') },
    { text: '3. Rollout behind a flag', line: lineOf(design, '### 3. ') }
  ])
})

test('an item indented beneath an open question is part of that question', () => {
  const design = `## Open Questions

- Should retry backoff cap at 15 minutes or 1 hour?
  - 15 minutes keeps partners waiting less.
  - 1 hour spares the queue.
1. [ ] Which team owns the dead-letter queue?
   1. The platform team, as for other queues.
\t- Each product team for its own events.
 - Should failed events be kept for 7 days?
- [x] Resolved question that should not appear
  - Its note goes with it.
`
  const { openQuestions } = parseChangeArtifacts({ proposal: null, design, tasks: null, specs: [] })
  assert.deepEqual(openQuestions.map((question) => question.text), [
    'Should retry backoff cap at 15 minutes or 1 hour?',
    'Which team owns the dead-letter queue?',
    'Should failed events be kept for 7 days?'
  ])
})

test('parseChangeArtifacts handles plain markdown tasks without package metadata and links mentions', () => {
  const parsed = parseChangeArtifacts({
    proposal: null,
    design: null,
    tasks: `## Core work

- [ ] Implement Idempotent retries for outbound events
- [x] Verify dark mode toggle with orca plugin test .
`,
    specs: [
      {
        path: 'specs/webhooks/spec.md',
        text: `## ADDED Requirements\n\n### Requirement: Idempotent retries\nRetry safely.\n`
      }
    ]
  })

  assert.equal(parsed.packages.length, 1)
  assert.equal(parsed.packages[0].index, null)
  assert.equal(parsed.packages[0].parallel, false)
  assert.deepEqual(parsed.packages[0].files, [])
  assert.equal(parsed.packages[0].tasks[0].id, null)
  assert.equal(parsed.packages[0].tasks[0].hasVerification, false)
  assert.equal(parsed.packages[0].tasks[1].hasVerification, true)
  assert.equal(parsed.requirements[0].coveringTasks.length, 1)
})

test('pathsOverlap handles exact matches, directory containment, globs, and disjoint trees', () => {
  assert.equal(pathsOverlap('src/worker.ts', './src/worker.ts'), true)
  assert.equal(pathsOverlap('src/api', 'src/api/client.ts'), true)
  assert.equal(pathsOverlap('src/api/', 'src/api/v1/client.ts'), true)
  assert.equal(pathsOverlap('src/api', 'src/api-v2/client.ts'), false)
  assert.equal(pathsOverlap('src/*.ts', 'src/handlers.ts'), true)
  assert.equal(pathsOverlap('src/*.ts', 'src/handlers.tsx'), false)
  assert.equal(pathsOverlap('src/*.ts', 'src/api/client.ts'), false)
  assert.equal(pathsOverlap('src/*.ts', 'src/handlers.*'), true)
  assert.equal(pathsOverlap('src/api/**', 'src/api/v1/x.ts'), true)
  assert.equal(pathsOverlap('src/api/**', 'src/ui/**'), false)
  assert.equal(pathsOverlap('*.json', 'orca-plugin.json'), true)
  assert.equal(pathsOverlap('src/api', 'src/**/*.ts'), true)
  assert.equal(pathsOverlap('src/api.ts', 'src/**/*.json'), false)
  assert.equal(pathsOverlap('src/**/test.ts', 'src/a/b/test.ts'), true)
  assert.equal(pathsOverlap('', 'src/worker.ts'), false)
})

test('collectCheckpoints surfaces calm pre-code checkpoints and respects dependencies', () => {
  const parsed = parseChangeArtifacts({
    proposal: SAMPLE_PROPOSAL,
    design: SAMPLE_DESIGN,
    tasks: `# Tasks

## 1. Base Setup

Covers: webhooks/Idempotent retries
Files: src/api
Depends on: none

- [ ] 1.1 Set up base types

## 2. Client Adapter

Covers: webhooks/Signature verification
Files: src/api/client.ts
Depends on: none

- [ ] 2.1 Build client adapter

## 3. Dependent Integration

Files: src/api/client.ts
Depends on: 2

- [ ] 3.1 Wire adapter after package 2

## 4. Transitive Consumer

Files: src/api/client.ts
Depends on: 3

- [ ] 4.1 Verify integration after package 3
`,
    specs: [
      { path: 'specs/webhooks/spec.md', text: SAMPLE_SPEC_WEBHOOKS },
      {
        path: 'specs/auth/oauth/spec.md',
        text: `## ADDED Requirements\n\n### Requirement: Token exchange\nExchange signed tokens.\n`
      }
    ]
  })

  const checkpoints = collectCheckpoints({
    parsed,
    hasTasksFile: true,
    metadataOnly: false,
    listedFiles: ['proposal.md', 'design.md', 'specs/auth/oauth/spec.md', 'tasks.md'],
    skipSpecs: false,
    validation: {
      valid: false,
      issues: [
        { kind: 'diagnostic', level: 'ERROR', path: 'specs/auth/oauth/spec.md', message: 'Scenario is required' },
        { kind: 'diagnostic', level: 'WARNING', path: 'design.md', message: 'Consider noting rollback steps' }
      ]
    },
    planDirtyForParallel: true,
    tasksOlderThanSpecs: true
  })

  const byId = new Map(checkpoints.map((cp) => [cp.id, cp]))

  const valErr = byId.get('validation-0')
  assert.ok(valErr)
  assert.equal(valErr.kind, 'validation-error')
  assert.deepEqual(reviewBlockers(checkpoints, 'apply'), [valErr])
  assert.equal(reviewBlockers(checkpoints, 'parallel').length, 5)
  assert.equal(valErr.tone, 'warning')
  assert.equal(valErr.targetFile, 'specs/auth/oauth/spec.md')
  assert.equal(valErr.fixAction, 'update')

  const valWarn = byId.get('validation-1')
  assert.ok(valWarn)
  assert.equal(valWarn.kind, 'validation-note')
  assert.equal(valWarn.tone, 'accent')

  const openQuestions = checkpoints.filter((cp) => cp.id.startsWith('open-question-'))
  assert.equal(openQuestions.length, 2)
  assert.equal(openQuestions[0].targetFile, 'proposal.md')
  assert.equal(openQuestions[0].fixAction, null)
  assert.equal(openQuestions[1].targetFile, 'design.md')

  const missingSpec = byId.get('missing-spec-billing')
  assert.ok(missingSpec)
  assert.equal(missingSpec.targetFile, 'proposal.md')
  assert.equal(missingSpec.fixAction, 'update')

  const uncovered = checkpoints.filter((cp) => cp.id.startsWith('uncovered-req-'))
  assert.equal(uncovered.length, 1)
  assert.equal(uncovered[0].targetFile, 'specs/auth/oauth/spec.md')
  assert.equal(uncovered[0].targetItem, 'Requirement: Token exchange')
  assert.equal(uncovered[0].title, 'Requirement has no linked task yet')

  const overlaps = checkpoints.filter((cp) => cp.id.startsWith('parallel-overlap-'))
  assert.deepEqual(
    overlaps.map((cp) => cp.id),
    ['parallel-overlap-1-2', 'parallel-overlap-1-3', 'parallel-overlap-1-4']
  )
  assert.equal(byId.has('parallel-overlap-2-3'), false)
  assert.equal(byId.has('parallel-overlap-2-4'), false)
  assert.equal(byId.has('parallel-overlap-3-4'), false)

  assert.ok(byId.has('parallel-plan-uncommitted'))
  assert.equal(byId.get('parallel-plan-uncommitted')?.targetFile, 'tasks.md')

  assert.ok(byId.has('tasks-older-than-specs'))
  assert.equal(byId.get('tasks-older-than-specs')?.tone, 'accent')
  assert.equal(byId.get('tasks-older-than-specs')?.fixAction, 'update')

  for (const cp of checkpoints) {
    assert.ok(cp.tone === 'accent' || cp.tone === 'warning')
    assert.equal(/\b(hole|broken|danger)\b/i.test(`${cp.title} ${cp.detail}`), false)
  }
})

test('independent unnumbered sections keep their file checks and respect numeric dependencies', () => {
  const parsed = parseChangeArtifacts({
    proposal: null, design: null, specs: [],
    tasks: [
      '## 1. Model', 'Files: src/model', '- [ ] Add model',
      '## View', 'Files: src/model', 'Depends on: 1', '- [ ] Show data',
      '## Tests', 'Files: src/model/test.ts', 'Depends on: none', '- [ ] Verify changes',
      '## Examples', 'Files: src/model', '- [x] Write examples'
    ].join('\n')
  })
  const findings = collectCheckpoints({
    parsed, metadataOnly: false, hasTasksFile: true, listedFiles: ['tasks.md'],
    planDirtyForParallel: true, skipSpecs: false, validation: null, tasksOlderThanSpecs: false
  })
  assert.deepEqual(findings.map(f => f.kind), ['overlap', 'overlap', 'uncommitted'])
  assert.ok(findings.filter(f => f.kind === 'overlap').every(f => f.detail.includes('Tests')))
  assert.equal(new Set(findings.map(f => f.id)).size, 3)
})

test('empty guidance is selective and validation only targets an exact listed file', () => {
  const finding = (metadataOnly: boolean, listedFiles: string[]) => collectCheckpoints({
    parsed: parseChangeArtifacts({ proposal: null, tasks: null, design: null, specs: [] }),
    metadataOnly, listedFiles, hasTasksFile: false, skipSpecs: false, tasksOlderThanSpecs: false,
    planDirtyForParallel: false,
    validation: { valid: false, issues: [
      { kind: 'missing-deltas', level: 'ERROR', path: 'file', message: 'No deltas' },
      { kind: 'diagnostic', level: 'ERROR', path: 'file', message: 'Plan unreadable' },
      { kind: 'diagnostic', level: 'WARNING', path: 'specs', message: 'Warning' },
      { kind: 'diagnostic', level: 'ERROR', path: 'specs/b/spec.md', message: 'Bad scenario' }
    ] }
  })
  assert.equal(finding(true, [])[0].detail, 'file: Plan unreadable')
  assert.equal(finding(true, []).length, 3)
  assert.equal(finding(false, ['proposal.md']).length, 4)
  for (const files of [[], ['specs/a/spec.md'], ['specs/a/spec.md', 'specs/b/spec.md']]) {
    assert.deepEqual(finding(false, files).map(f => f.targetFile),
      [null, null, null, files.length === 2 ? 'specs/b/spec.md' : null])
  }
})

test('collectCheckpoints suppresses spec checks when skipSpecs is true and ignores serial/sequential plans for dirty check', () => {
  const parsed = parseChangeArtifacts({
    proposal: SAMPLE_PROPOSAL,
    design: null,
    tasks: `# Tasks

## 1. First

Files: src/a.ts
Depends on: none

- [ ] 1.1 Do first

## 2. Second

Files: src/a.ts
Depends on: 1

- [ ] 2.1 Do second

## 3. Serial

Files: src/a.ts
Depends on: serial

- [ ] 3.1 Do serial
`,
    specs: []
  })

  const checkpoints = collectCheckpoints({
    parsed,
    hasTasksFile: true,
    metadataOnly: false,
    listedFiles: ['proposal.md', 'design.md', 'specs/auth/oauth/spec.md', 'tasks.md'],
    skipSpecs: true,
    validation: null,
    planDirtyForParallel: true,
    tasksOlderThanSpecs: false
  })

  assert.equal(independentPackages(parsed.packages).next().done, true)
  assert.equal(checkpoints.some((cp) => cp.id.startsWith('missing-spec-')), false)
  assert.equal(checkpoints.some((cp) => cp.id.startsWith('uncovered-req-')), false)
  assert.equal(checkpoints.some((cp) => cp.id.startsWith('parallel-overlap-')), false)
  assert.equal(checkpoints.some((cp) => cp.id === 'parallel-plan-uncommitted'), false)
  assert.equal(checkpoints.some((cp) => cp.id === 'tasks-older-than-specs'), false)
})

test('collectCheckpoints and parseChangeArtifacts localize checkpoint copy in Russian while preserving raw CLI validation text', () => {
  const parsed = parseChangeArtifacts({
    proposal: SAMPLE_PROPOSAL,
    design: '# Design\n\n## Open Questions\n- Should we cache tokens?\n',
    tasks: `# Tasks\n\n## 1. First\nFiles: src/a.ts\nDepends on: none\n- [ ] 1.1 One\n\n## 2. Second\nFiles: src/a.ts\nDepends on: none\n- [ ] 2.1 Two\n`,
    specs: [
      {
        path: 'specs/offline-queue/spec.md',
        text: `## ADDED Requirements\n\n### Requirement: Local Edit Queue\nMust queue edits.\n\n## RENAMED Requirements\n- FROM: \`Old Queue\`\n- TO: \`New Queue\`\n`
      }
    ],
    locale: 'ru'
  })

  const renamed = parsed.requirements.find((r) => r.delta === 'RENAMED')
  assert.equal(renamed?.summary, 'Переименовано из Old Queue')

  const checkpoints = collectCheckpoints({
    parsed,
    hasTasksFile: true,
    listedFiles: ['proposal.md', 'design.md', 'tasks.md', 'specs/offline-queue/spec.md'],
    metadataOnly: false,
    skipSpecs: false,
    validation: {
      valid: false,
      issues: [
        { kind: 'diagnostic', level: 'ERROR', path: 'specs/offline-queue/spec.md', message: 'Requirement must contain SHALL' },
        { kind: 'diagnostic', level: 'ERROR', path: '', message: 'OpenSpec returned an unreadable diagnostic. Check the strict validation report.', unreadable: true }
      ]
    },
    planDirtyForParallel: true,
    tasksOlderThanSpecs: true,
    locale: 'ru'
  })

  const byId = new Map(checkpoints.map((cp) => [cp.id, cp]))
  assert.equal(byId.get('validation-0')?.title, 'Спека требует внимания')
  assert.equal(byId.get('validation-0')?.detail, 'specs/offline-queue/spec.md: Requirement must contain SHALL')
  assert.equal(byId.get('validation-1')?.title, 'Спека требует внимания')
  assert.equal(byId.get('validation-1')?.detail, 'OpenSpec вернул нераспознанную диагностику. Проверьте отчёт строгой валидации.')
  assert.equal(byId.get('open-question-0')?.title, 'Открытый вопрос')
  assert.equal(byId.get('missing-spec-billing')?.title, 'Спецификация возможности ещё не написана')
  assert.match(byId.get('missing-spec-billing')?.detail ?? '', /billing/)
  assert.equal(byId.get('parallel-overlap-1-2')?.title, 'Пересечение файлов в параллельных пакетах')
  assert.equal(byId.get('parallel-plan-uncommitted')?.title, 'Закоммитьте план перед параллельным запуском')
  assert.equal(byId.get('tasks-older-than-specs')?.title, 'Задачи могут отставать от правок в спеках')
})
